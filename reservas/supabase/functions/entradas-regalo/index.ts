import { createClient } from 'jsr:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.16';
import { crearVales } from './vale.ts';

// Entradas regalo compradas online.
// POST {accion:'enviar', pedido_id}  (con x-aviso-token, lo llama la base de datos al pagarse): crea el PDF y lo envía
// POST {accion:'reenviar', pedido_id} (administradora desde el panel): vuelve a enviar el PDF al comprador
// GET ?c=RG-XXXXXX&t=token: descarga del PDF para el comprador

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-aviso-token' };
const REMITE = 'enoturismo@torresfiloso.com';
const RESPONDER_A = 'rocio@torresfiloso.com';
const BASE = 'https://reservas.torresfiloso.com/reservas/regalo/';
const FUENTE = 'https://cdn.jsdelivr.net/npm/@fontsource/playfair-display@5/files/playfair-display-latin-';
const LOGO_CORREO = 'https://reservas.torresfiloso.com/reservas/icono-192.png';
const DESCARGA = Deno.env.get('SUPABASE_URL') + '/functions/v1/entradas-regalo';

const transporte = nodemailer.createTransport({ host: 'smtp.serviciodecorreo.es', port: 465, secure: true, auth: { user: REMITE, pass: Deno.env.get('SMTP_PASSWORD') } });
const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const eur = (v: number) => Number(v).toLocaleString('es-ES', { maximumFractionDigits: 2 }) + ' €';
const fechaES = (iso: string) => { const [a, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${a}`; };
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function secreto(clave: string) { return (await sb.from('secretos').select('valor').eq('clave', clave).single()).data?.valor as string | undefined; }
async function esAdmin(req: Request) {
  const jwt = (req.headers.get('authorization') || '').replace('Bearer ', '');
  if (!jwt) return false;
  const { data } = await sb.auth.getUser(jwt);
  const email = data?.user?.email?.toLowerCase();
  if (!email || !data?.user?.email_confirmed_at) return false;
  return !!(await sb.from('admins').select('email').eq('email', email).maybeSingle()).data;
}
let cache: any = null;
async function recursos() {
  if (cache) return cache;
  const bajar = async (u: string) => { const r = await fetch(u); if (!r.ok) throw new Error('No se pudo descargar ' + u); return new Uint8Array(await r.arrayBuffer()); };
  const [logo, foto, normal, cursiva, negrita] = await Promise.all([
    bajar(BASE + 'logo-vale.jpg'), bajar(BASE + 'foto-vale.jpg'),
    bajar(FUENTE + '400-normal.woff'), bajar(FUENTE + '400-italic.woff'), bajar(FUENTE + '700-normal.woff'),
  ]);
  cache = { logo, foto, fuentes: { normal, cursiva, negrita } };
  return cache;
}
async function datosPedido(id: number) {
  const { data: p } = await sb.from('pedidos_regalo').select('*').eq('id', id).single();
  const { data: e } = await sb.from('entradas_regalo').select('numero,codigo,valida_hasta').eq('pedido_id', id).order('numero');
  return { p, e: e ?? [] };
}
async function pdfDe(p: any, e: any[]) {
  const r = await recursos();
  return await crearVales({ ...r, entradas: e, pedido: { para: p.para_nombre, de: p.de_nombre, dedicatoria: p.dedicatoria } });
}

function correoComprador(p: any, e: any[]) {
  const n = e.length, nombre = esc(String(p.comprador_nombre || '').trim().split(/\s+/)[0]);
  const enlace = `${DESCARGA}?c=${encodeURIComponent(p.codigo)}&t=${p.token}`;
  const boton = `<a href="${enlace}" style="display:inline-block;background:#a5532f;color:#ffffff;text-decoration:none;font-weight:700;font-size:19px;padding:14px 30px;border-radius:0">Descargar ${n > 1 ? 'los vales' : 'el vale'}</a>`;
  const filas = [['Pedido', p.codigo], ['Entradas', `${n} × ${eur(p.precio_unidad)}`], ...(Number(p.descuento) > 0 ? [['Descuento', `${p.cupon} · −${eur(p.descuento)}`]] : []), ['Total pagado', eur(p.importe)],
    ...(p.para_nombre ? [['Para', p.para_nombre]] : []), ...(p.de_nombre ? [['De parte de', p.de_nombre]] : []),
    ['Válidas hasta', fechaES(e[0]?.valida_hasta)], ['Nº de entrada', e.map((x) => String(x.numero).padStart(4, '0')).join(', ')]]
    .map(([a, b]) => `<tr><td style="padding:8px 0;border-bottom:1px solid #e5dccd;color:#6b645b">${esc(a)}</td><td style="padding:8px 0;border-bottom:1px solid #e5dccd;text-align:right;font-weight:700">${esc(b)}</td></tr>`).join('');
  const parrafos = [
    `¡Hola ${nombre}!`,
    `Muchísimas gracias por regalar una visita a nuestra bodega 🎁 Te adjuntamos ${n > 1 ? `los ${n} vales en PDF, uno por página` : 'el vale en PDF'}, listo para imprimir o para reenviarlo por WhatsApp o por correo a quien se lo regalas.`,
    'Para reservar, solo hay que escanear el QR del vale (o entrar en reservas.torresfiloso.com) y elegir un sábado: la entrada ya va metida. Y si prefiere, que nos llame y se la apuntamos.',
    `Si no te llega el adjunto, también puedes descargarlo aquí:<br><br>${boton}`,
  ];
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#f6f1e8;font-family:Georgia,'Times New Roman',serif;color:#1c1a17">
  <div style="max-width:600px;margin:0 auto;padding:24px 18px"><div style="text-align:center;margin-bottom:18px"><img src="${LOGO_CORREO}" width="110" height="110" alt="Bodegas Torres Filoso"></div>
  <div style="background:#ffffff;padding:26px 24px;font-size:18px;line-height:1.6">${parrafos.map((x) => `<p style="margin:0 0 16px">${x}</p>`).join('')}
  <table style="width:100%;border-collapse:collapse;font-size:17px;margin:8px 0 18px">${filas}</table>
  <p style="margin:0">¡Gracias por pensar en nosotros para regalar!</p>
  <p style="margin:18px 0 0;font-size:16px;color:#6b645b">Rocío · Bodegas Torres Filoso<br>C/ Nueva, 9 · Villarrobledo<br>967 14 44 26 · 686 93 07 60</p></div></div></body></html>`;
  const texto = html.replace(/<br>/g, '\n').replace(/<\/p>|<\/tr>/g, '\n').replace(/<\/td>/g, '  ').replace(/<a [^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/g, '$2 ($1)').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();
  return { asunto: `🎁 ${n > 1 ? 'Tus entradas regalo' : 'Tu entrada regalo'} para Bodegas Torres Filoso · ${p.codigo}`, html, texto };
}

async function enviar(id: number, avisarBodega: boolean) {
  const { p, e } = await datosPedido(id);
  if (!p || p.estado !== 'pagado' || !e.length) return json({ error: 'no_disponible' }, 409);
  const pdf = await pdfDe(p, e);
  const m = correoComprador(p, e);
  await transporte.sendMail({ from: `"Bodegas Torres Filoso" <${REMITE}>`, to: p.comprador_email, replyTo: RESPONDER_A, subject: m.asunto, html: m.html, text: m.texto,
    attachments: [{ filename: `Vale-regalo-Torres-Filoso-${p.codigo}.pdf`, content: pdf, contentType: 'application/pdf' }] });
  await sb.from('pedidos_regalo').update({ enviado_at: new Date().toISOString() }).eq('id', id);
  await sb.from('correos_log').insert({ tipo: 'regalo', para: p.comprador_email, ok: true });
  if (avisarBodega) {
    const { data: aj } = await sb.from('ajustes').select('valor').eq('clave', 'email_avisos').maybeSingle();
    const destinos = String(aj?.valor || RESPONDER_A).split(/[,;\s]+/).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
    const filas = [['Pedido', p.codigo], ['Comprador', p.comprador_nombre], ['Correo', p.comprador_email], ['Teléfono', p.comprador_telefono || '—'],
      ['Entradas', `${e.length} × ${eur(p.precio_unidad)}`], ...(Number(p.descuento) > 0 ? [['🏷️ Cupón', `${p.cupon} · −${eur(p.descuento)}`]] : []), ['Total pagado', eur(p.importe)], ['Nº de entrada', e.map((x) => String(x.numero).padStart(4, '0')).join(', ')],
      ...(p.para_nombre ? [['Para', p.para_nombre]] : []), ...(p.de_nombre ? [['De parte de', p.de_nombre]] : []), ...(p.dedicatoria ? [['Dedicatoria', p.dedicatoria]] : []),
      ['Válidas hasta', fechaES(e[0].valida_hasta)],
      ...(p.factura ? [['🧾 FACTURA', 'Sí, la ha pedido'], ['Razón social', p.factura.razon_social], ['NIF / CIF', p.factura.nif], ['Dirección fiscal', p.factura.direccion]] : [])]
      .map(([a, b]) => `<tr><td style="padding:7px 12px 7px 0;border-bottom:1px solid #e5dccd;color:#6b645b">${esc(a)}</td><td style="padding:7px 0;border-bottom:1px solid #e5dccd;font-weight:700">${esc(b)}</td></tr>`).join('');
    const html = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;font-size:17px"><p style="font-size:22px;font-weight:700;margin:0 0 8px">🎁 Entradas regalo vendidas</p>
      <p>Alguien ha comprado entradas regalo en la web. Ya le hemos enviado los vales en PDF; te los adjunto también.</p><table style="width:100%;border-collapse:collapse">${filas}</table></div>`;
    await transporte.sendMail({ from: `"Reservas Torres Filoso" <${REMITE}>`, to: destinos.join(', '), replyTo: p.comprador_email,
      subject: `🎁 Entradas regalo vendidas: ${e.length} entrada${e.length > 1 ? 's' : ''} · ${eur(p.importe)} · ${p.comprador_nombre} · ${p.codigo}${p.factura ? ' · 🧾 PIDE FACTURA' : ''}`, html,
      attachments: [{ filename: `Vale-regalo-${p.codigo}.pdf`, content: pdf, contentType: 'application/pdf' }] }).catch(() => {});
    const token = await secreto('aviso_token');
    await fetch(Deno.env.get('SUPABASE_URL') + '/functions/v1/aviso-reserva', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aviso-token': token ?? '' },
      body: JSON.stringify({ titulo: '🎁 Entradas regalo vendidas', texto: `${p.codigo} · ${p.comprador_nombre} · ${e.length} entrada${e.length > 1 ? 's' : ''} · ${eur(p.importe)}${p.para_nombre ? ' · para ' + p.para_nombre : ''}` }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => {});
  }
  return json({ ok: true, para: p.comprador_email });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    if (req.method === 'GET') {
      const u = new URL(req.url);
      const c = String(u.searchParams.get('c') || '').toUpperCase(), t = String(u.searchParams.get('t') || '');
      if (!/^RG-[A-F0-9]{6}$/.test(c) || !/^[a-f0-9]{32}$/.test(t)) return new Response('Enlace no válido', { status: 400 });
      const { data: p } = await sb.from('pedidos_regalo').select('id,token,estado').eq('codigo', c).maybeSingle();
      if (!p || p.token !== t) return new Response('Enlace no válido', { status: 404 });
      if (p.estado !== 'pagado') return new Response('Este pedido todavía no está pagado', { status: 409 });
      const { p: ped, e } = await datosPedido(p.id);
      const pdf = await pdfDe(ped, e);
      return new Response(pdf, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="Vale-regalo-Torres-Filoso-${c}.pdf"`, 'Cache-Control': 'private, no-store' } });
    }
    const body = await req.json().catch(() => ({}));
    const id = Number(body.pedido_id);
    if (!Number.isInteger(id) || id <= 0) return json({ error: 'pedido_no_valido' }, 400);
    const tokenOk = !!req.headers.get('x-aviso-token') && req.headers.get('x-aviso-token') === (await secreto('aviso_token'));
    if (body.accion === 'enviar' && tokenOk) return await enviar(id, true);
    if (body.accion === 'reenviar' && (tokenOk || (await esAdmin(req)))) return await enviar(id, false);
    return json({ error: 'no_autorizado' }, 401);
  } catch (err: any) {
    await sb.from('correos_log').insert({ tipo: 'regalo', ok: false, error: String(err?.message || err).slice(0, 300) });
    return json({ error: 'fallo', detalle: String(err?.message || err).slice(0, 200) }, 500);
  }
});
