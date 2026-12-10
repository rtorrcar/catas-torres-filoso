import { createClient } from 'jsr:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.16';

// Aviso de pago para facturar: cada pago con tarjeta que entra (reservas, eventos, privadas, entradas regalo)
// manda un correo al buzón de facturación (ajustes.email_facturacion) con lo que se ha pagado y quién.
// Lo llama la base de datos (trigger en pagos) con x-aviso-token.

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const REMITE = 'enoturismo@torresfiloso.com';
const transporte = nodemailer.createTransport({ host: 'smtp.serviciodecorreo.es', port: 465, secure: true, auth: { user: REMITE, pass: Deno.env.get('SMTP_PASSWORD') } });
const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const eur = (v: number) => Number(v).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const fechaLarga = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const fechaHora = (ts: string) => new Date(ts).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'metodo' }, 405);
  const token = (await sb.from('secretos').select('valor').eq('clave', 'aviso_token').single()).data?.valor;
  if (!token || req.headers.get('x-aviso-token') !== token) return json({ error: 'no_autorizado' }, 401);
  const body = await req.json().catch(() => ({}));
  const { data: p } = await sb.from('pagos').select('*').eq('id', Number(body.pago_id)).maybeSingle();
  if (!p || p.estado !== 'pagado') return json({ ok: true, omitido: true });

  const { data: aj } = await sb.from('ajustes').select('valor').eq('clave', 'email_facturacion').maybeSingle();
  let destinos = String(aj?.valor || '').split(/[,;\s]+/).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
  if (body.prueba) destinos = ['rocio@torresfiloso.com'];
  if (!destinos.length) return json({ error: 'sin_destino' }, 400);

  let concepto = '', quien: any = {}, filas: [string, string][] = [], ref = '';
  if (p.pedido_regalo_id) {
    const { data: g } = await sb.from('pedidos_regalo').select('*').eq('id', p.pedido_regalo_id).single();
    const { data: e } = await sb.from('entradas_regalo').select('numero').eq('pedido_id', g.id).order('numero');
    concepto = `${g.cantidad} entrada${g.cantidad > 1 ? 's' : ''} regalo (vale digital) para la visita con cata`;
    quien = { nombre: g.comprador_nombre, email: g.comprador_email, telefono: g.comprador_telefono };
    ref = g.codigo;
    filas = [
      ['Entradas', `${g.cantidad} × ${eur(g.precio_unidad)}`],
      ...(Number(g.descuento) > 0 ? [['Descuento', `cupón ${g.cupon} · −${eur(g.descuento)}`] as [string, string]] : []),
      ...(e?.length ? [['Nº de entrada', e.map((x: any) => String(x.numero).padStart(4, '0')).join(', ')] as [string, string]] : []),
      ...(g.para_nombre ? [['Para', g.para_nombre] as [string, string]] : []),
      ...(g.factura ? [['🧾 PIDE FACTURA', 'Sí'], ['Razón social', g.factura.razon_social], ['NIF / CIF', g.factura.nif], ['Dirección fiscal', g.factura.direccion]] as [string, string][] : []),
    ];
  } else {
    const { data: r } = await sb.from('reservas').select('*, clientes(nombre,email,telefono,factura), sesiones(titulo_evento)').eq('id', p.reserva_id).single();
    const ev = r.sesiones?.titulo_evento;
    const n = r.personas + (r.menores || 0) + (r.peques || 0);
    const tipo = ev ? `evento «${ev}»` : r.tipo === 'privada' ? 'visita privada con cata' : 'visita con cata en grupo';
    concepto = `${r.personas} ${r.personas === 1 ? 'plaza' : 'plazas'} de adulto${r.menores ? ` + ${r.menores} de 6 a 17 años` : ''}${r.peques ? ` + ${r.peques} de 0 a 5 años` : ''} · ${tipo}`;
    quien = r.clientes || {};
    ref = r.codigo;
    const total = Number(r.precio_total || 0), pagado = Number(r.importe_pagado || 0);
    filas = [
      ['Fecha de la visita', `${fechaLarga(r.fecha)}${r.hora ? ' · ' + String(r.hora).slice(0, 5) : ''}`],
      ['Personas', String(n)],
      ['Total de la reserva', eur(total)],
      ...(pagado < total ? [['Queda por pagar', eur(total - pagado)] as [string, string]] : []),
      ...(r.cupon ? [['Descuento', `cupón ${r.cupon} · −${eur(r.descuento || 0)}`] as [string, string]] : []),
      ...(r.entradas_usadas?.length ? [['Entradas regalo usadas', String(r.entradas_usadas.length)] as [string, string]] : []),
      ...(r.clientes?.factura?.nif ? [['🧾 PIDE FACTURA', 'Sí'], ['Razón social', r.clientes.factura.razon_social], ['NIF / CIF', r.clientes.factura.nif], ['Dirección fiscal', r.clientes.factura.direccion], ...(r.clientes.factura.email ? [['Correo para la factura', r.clientes.factura.email]] : [])] as [string, string][] : []),
    ];
  }
  const email = quien.email && !String(quien.email).endsWith('.local') ? quien.email : '—';
  const todas: [string, string][] = [
    ['Importe cobrado', `${eur(p.importe)} (IVA incluido)`],
    ['Fecha del pago', fechaHora(p.updated_at || p.created_at)],
    ['Concepto', concepto],
    ['Cliente', quien.nombre || '—'],
    ['Correo', email],
    ['Teléfono', quien.telefono || '—'],
    ...filas,
    [p.pedido_regalo_id ? 'Pedido' : 'Código de reserva', ref],
    ['Nº de pedido (Redsys)', p.pedido],
    ...(p.autorizacion ? [['Autorización', p.autorizacion] as [string, string]] : []),
    ...(p.entorno !== 'real' ? [['⚠️ Atención', 'Pago de PRUEBA, no es dinero real'] as [string, string]] : []),
  ];
  const tabla = todas.map(([a, b]) => `<tr><td style="padding:8px 12px 8px 0;border-bottom:1px solid #e5dccd;color:#6b645b;vertical-align:top;white-space:nowrap">${esc(a)}</td><td style="padding:8px 0;border-bottom:1px solid #e5dccd;font-weight:700">${esc(b)}</td></tr>`).join('');
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#f6f1e8;font-family:Arial,sans-serif;color:#1c1a17">
  <div style="max-width:620px;margin:0 auto;padding:20px 16px"><div style="background:#fff;padding:22px;font-size:17px;line-height:1.5">
  <p style="margin:0 0 4px;font-size:15px;color:#6b645b;text-transform:uppercase;letter-spacing:1px">Pago recibido para facturar${body.prueba ? ' · PRUEBA' : ''}</p>
  <p style="margin:0 0 6px;font-size:30px;font-weight:700">${esc(eur(p.importe))}</p>
  <p style="margin:0 0 16px;font-size:18px">${esc(concepto)} · <strong>${esc(quien.nombre || '')}</strong></p>
  <table style="width:100%;border-collapse:collapse;font-size:16px">${tabla}</table>
  <p style="margin:16px 0 0;font-size:14px;color:#6b645b">Pago con tarjeta por la web. Si respondes a este correo, la respuesta le llega al cliente.</p>
  </div></div></body></html>`;
  const texto = todas.map(([a, b]) => `${a}: ${b}`).join('\n');
  const asunto = `${body.prueba ? '[PRUEBA] ' : ''}💶 Pago recibido: ${eur(p.importe)} · ${p.pedido_regalo_id ? 'Entradas regalo' : concepto.split(' · ').pop()} · ${quien.nombre || ''}`;
  await transporte.sendMail({ from: `"Reservas Torres Filoso" <${REMITE}>`, to: destinos.join(', '), replyTo: email !== '—' ? email : undefined, subject: asunto, html, text: texto });
  await sb.from('correos_log').insert({ reserva_id: p.reserva_id, tipo: 'facturacion', para: destinos.join(', '), ok: true });
  return json({ ok: true, para: destinos });
});
