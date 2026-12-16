import { createClient } from 'jsr:@supabase/supabase-js@2';

// Feed de reservas para Google Calendar (iCal o JSON para el script de sincronización).
// Protegido con un token secreto guardado en la tabla ajustes (clave ics_token).

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

function esc(t: string) {
  return (t ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}
function plegar(linea: string) {
  const out: string[] = [];
  let l = linea;
  while (new TextEncoder().encode(l).length > 74) {
    let corte = 74;
    while (new TextEncoder().encode(l.slice(0, corte)).length > 74) corte--;
    out.push(l.slice(0, corte));
    l = ' ' + l.slice(corte);
  }
  out.push(l);
  return out.join('\r\n');
}
const fechaCompacta = (f: string) => f.replaceAll('-', '');
const horaCompacta = (h: string) => h.slice(0, 5).replace(':', '') + '00';
function sumarMinutos(fecha: string, hora: string, min: number) {
  const [hh, mm] = hora.split(':').map(Number);
  const total = hh * 60 + mm + min;
  const h2 = String(Math.floor(total / 60) % 24).padStart(2, '0');
  const m2 = String(total % 60).padStart(2, '0');
  return fechaCompacta(fecha) + 'T' + h2 + m2 + '00';
}
function diaSiguiente(fecha: string) {
  const d = new Date(fecha + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10).replaceAll('-', '');
}
function personasTexto(r: any) {
  let t = `${r.personas} adultos`;
  if (r.menores) t += ` + ${r.menores} menores`;
  if (r.peques) t += ` + ${r.peques} peques`;
  return t;
}
// «Cata 3 personas · Laura (pagado 66€)»; por la tarde «Cata TARDE 3 personas · …»; «¿?» si está pendiente de aceptar
// Alergias o dietas en el título, para verlas de un vistazo
function alergiaTitulo(r: any) {
  const a = String(r.alergias ?? '').trim();
  if (!a) return ' · 🍽️ alergias sin indicar';
  if (/^(no\b|ninguna|nada|comen de todo)/i.test(a)) return '';
  return ` · ⚠️ ${a.length > 70 ? a.slice(0, 67) + '…' : a}`;
}
function tituloCata(r: any) {
  const nombre = (r.clientes?.nombre ?? '').trim();
  const n = r.personas + (r.menores || 0) + (r.peques || 0);
  const tarde = r.hora && Number(String(r.hora).slice(0, 2)) >= 14;
  const pagado = Number(r.importe_pagado || 0), total = Number(r.precio_total || 0);
  const eur = (v: number) => v.toLocaleString('es-ES', { maximumFractionDigits: 2 }) + '€';
  const pago = pagado > 0 ? ` (pagado ${eur(pagado)}${pagado < total ? ` de ${eur(total)}` : ''})` : (total > 0 ? ' (sin pagar)' : '');
  const ev = r.sesiones?.titulo_evento;
  if (ev) return `${r.estado === 'solicitada' ? '¿? ' : ''}${ev} ${n} persona${n === 1 ? '' : 's'} · ${nombre}${pago}${alergiaTitulo(r)}`;
  return `${r.estado === 'solicitada' ? '¿? ' : ''}Cata ${tarde ? 'TARDE ' : ''}${n} persona${n === 1 ? '' : 's'} · ${nombre}${pago}${alergiaTitulo(r)}`;
}
function lineaReserva(r: any) {
  const c = r.clientes || {};
  const partes = [`${c.nombre ?? ''} · ${personasTexto(r)} · ${r.estado}${r.pagado ? ' · pagado' : (Number(r.precio_total) > 0 ? ` · pendiente ${Number(r.precio_total) - Number(r.importe_pagado || 0)} €` : '')} · ${r.codigo}`];
  if (c.telefono) partes.push(`Tel: ${c.telefono}`);
  if (c.email && !c.email.endsWith('.local')) partes.push(`Email: ${c.email}`);
  if (r.alergias) partes.push(`Alergias: ${r.alergias}`);
  if (r.notas_cliente) partes.push(`Nota: ${r.notas_cliente}`);
  if (r.notas_internas) partes.push(`Interno: ${r.notas_internas}`);
  return partes.join('\n');
}

Deno.serve(async (req) => {
  const token = new URL(req.url).searchParams.get('token') ?? '';
  const { data: aj } = await sb.from('ajustes').select('valor').eq('clave', 'ics_token').single();
  if (!aj || !token || token !== aj.valor) return new Response('No autorizado', { status: 401 });

  const desde = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
  const { data: reservas, error } = await sb
    .from('reservas')
    .select('*, clientes(nombre,email,telefono), experiencias(nombre_es,duracion_min), sesiones(titulo_evento,duracion_min)')
    .gte('fecha', desde)
    .neq('estado', 'cancelada')
    .is('retener_hasta', null) // las que aún esperan el pago no salen en el calendario
    .order('fecha');
  if (error) return new Response('Error', { status: 500 });

  const ahora = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const eventos: string[] = [];
  const json: any[] = [];
  const conHora = (f: string, h: string) => `${f}T${h.slice(0, 5)}:00`;
  const masMin = (f: string, h: string, m: number) => { const [hh, mm] = h.split(':').map(Number); const t = hh * 60 + mm + m;
    return `${f}T${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}:00`; };

  // Sesiones de grupo: un evento por sesión con todas sus reservas
  const porSesion = new Map<number, any[]>();
  for (const r of reservas ?? []) {
    if (r.sesion_id) {
      if (!porSesion.has(r.sesion_id)) porSesion.set(r.sesion_id, []);
      porSesion.get(r.sesion_id)!.push(r);
    }
  }
  for (const [sid, lista] of porSesion) {
    const r0 = lista[0];
    const adultos = lista.reduce((a, r) => a + r.personas, 0);
    const total = lista.reduce((a, r) => a + r.personas + r.menores + r.peques, 0);
    const pendientes = lista.filter((r) => r.estado === 'solicitada').length;
    const dur = r0.sesiones?.duracion_min ?? r0.experiencias?.duracion_min ?? 120;
    const alG = lista.map((r) => alergiaTitulo(r)).filter((x) => x.includes('⚠️')).map((x) => x.replace(' · ⚠️ ', '')).join(' / ');
    const tituloG = `${r0.sesiones?.titulo_evento ?? 'Cata en grupo'} · ${adultos} adultos (${total} en total)${pendientes ? ` · ${pendientes} pendientes` : ''}${alG ? ` · ⚠️ ${alG}` : ''}`;
    // Google Calendar: un evento por reserva, con el total del grupo en la descripción
    for (const r of lista) {
      json.push({ uid: `reserva-${r.id}`, titulo: tituloCata(r), inicio: conHora(r.fecha, r.hora), fin: masMin(r.fecha, r.hora, dur),
        descripcion: lineaReserva(r) + `\n\nGrupo de ese día: ${total} personas en ${lista.length} reserva${lista.length > 1 ? 's' : ''}` });
    }
    eventos.push([
      'BEGIN:VEVENT',
      `UID:sesion-${sid}@torresfiloso`,
      `DTSTAMP:${ahora}`,
      `DTSTART;TZID=Europe/Madrid:${fechaCompacta(r0.fecha)}T${horaCompacta(r0.hora)}`,
      `DTEND;TZID=Europe/Madrid:${sumarMinutos(r0.fecha, r0.hora, dur)}`,
      plegar(`SUMMARY:${esc(tituloG)}`),
      plegar(`DESCRIPTION:${esc(lista.map(lineaReserva).join('\n\n'))}`),
      'LOCATION:C/ Nueva\\, 9\\, Villarrobledo',
      'END:VEVENT',
    ].join('\r\n'));
  }

  // Visitas privadas: un evento por reserva
  for (const r of (reservas ?? []).filter((r) => !r.sesion_id)) {
    const c = r.clientes || {};
    const dur = r.experiencias?.duracion_min ?? 120;
    const titulo = `${r.estado === 'solicitada' ? '¿? Solicitud privada' : 'Visita privada'} · ${c.nombre ?? ''} · ${personasTexto(r)}${alergiaTitulo(r)}`;
    const inicio = r.hora
      ? [`DTSTART;TZID=Europe/Madrid:${fechaCompacta(r.fecha)}T${horaCompacta(r.hora)}`, `DTEND;TZID=Europe/Madrid:${sumarMinutos(r.fecha, r.hora, dur)}`]
      : [`DTSTART;VALUE=DATE:${fechaCompacta(r.fecha)}`, `DTEND;VALUE=DATE:${diaSiguiente(r.fecha)}`];
    json.push({ uid: `reserva-${r.id}`, titulo: tituloCata(r),
      inicio: r.hora ? conHora(r.fecha, r.hora) : r.fecha, fin: r.hora ? masMin(r.fecha, r.hora, dur) : null,
      todoElDia: !r.hora, descripcion: lineaReserva(r) });
    eventos.push([
      'BEGIN:VEVENT',
      `UID:reserva-${r.id}@torresfiloso`,
      `DTSTAMP:${ahora}`,
      ...inicio,
      plegar(`SUMMARY:${esc(titulo)}`),
      plegar(`DESCRIPTION:${esc(lineaReserva(r))}`),
      'LOCATION:C/ Nueva\\, 9\\, Villarrobledo',
      'END:VEVENT',
    ].join('\r\n'));
  }

  if (new URL(req.url).searchParams.get('formato') === 'json') {
    return new Response(JSON.stringify({ zona: 'Europe/Madrid', eventos: json }), {
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' },
    });
  }
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Torres Filoso//Reservas//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Reservas Torres Filoso',
    'X-WR-TIMEZONE:Europe/Madrid',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
    ...eventos,
    'END:VCALENDAR',
  ].join('\r\n') + '\r\n';

  return new Response(ics, {
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-cache' },
  });
});
