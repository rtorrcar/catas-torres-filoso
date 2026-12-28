import { createClient } from 'jsr:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.16';

// Envía los correos a clientes desde enoturismo@torresfiloso.com.
// tipos: 'recibida' (al reservar en la web), 'confirmacion' (cuando la bodega confirma), 'prueba'.
// La llama el trigger de reservas (x-aviso-token) o el panel (sesión de una administradora).

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-aviso-token',
};
const REMITE = 'enoturismo@torresfiloso.com';
const RESPONDER_A = 'rocio@torresfiloso.com';
const MAPS = 'https://maps.app.goo.gl/8Kc5cuT3JJLXF7nj6';
const PARKING = 'https://maps.app.goo.gl/52wijkhJGVecuZWr9';
const LOGO = 'https://reservas.torresfiloso.com/reservas/icono-192.png';
const PAGAR = 'https://reservas.torresfiloso.com/reservas/pagar.html';
const MI_RESERVA = 'https://reservas.torresfiloso.com/reservas/mi-reserva.html';
const GUIA = 'https://reservas.torresfiloso.com/guia/';
const RESENA = 'https://g.page/r/CUksIh43PmKjEBE/review';
const SORTEO = 'https://docs.google.com/forms/d/1gGKbBQAye5RQemRHjgp6YziSsgMUHCy75gT4Tc4vuxg/viewform';
const POLITICA_ES = 'Puedes cancelar o cambiar la fecha sin coste hasta 48 horas antes de la visita. Después de ese plazo, o si no te presentas, se cobra la visita completa.';
const POLITICA_EN = 'You can cancel or change the date free of charge up to 48 hours before the visit. After that, or if you do not show up, the full visit is charged.';
const durTexto = (m: number, en: boolean) => { const h = Math.floor(m / 60), mm = m % 60;
  return h ? `${h}${en ? ' h' : ' h'}${mm ? ` ${mm} min` : ''}` : `${mm} min`; };
const guia = (en: boolean) => en
  ? `<span style="display:block;background:#f6f1e8;padding:14px 16px">📍 <strong>Coming with time to spare?</strong> We have prepared a guide to Villarrobledo with where to eat, where to stay and what to see. <a href="${GUIA}" style="color:#a5532f;font-weight:700">Download the guide</a></span>`
  : `<span style="display:block;background:#f6f1e8;padding:14px 16px">📍 <strong>¿Venís con tiempo?</strong> Te hemos preparado una guía de Villarrobledo con dónde comer, dónde dormir y qué ver. <a href="${GUIA}" style="color:#a5532f;font-weight:700">Descargar la guía</a></span>`;
const pendienteDe = (r: any) => Math.max(Number(r.precio_total || 0) - Number(r.importe_pagado || 0), 0);
const enlaceMiReserva = (r: any) => `${MI_RESERVA}?c=${encodeURIComponent(r.codigo)}&t=${r.pago_token}`;
const enlacePago = (r: any) => `${PAGAR}?c=${encodeURIComponent(r.codigo)}&t=${r.pago_token}`;
const boton = (href: string, txt: string) =>
  `<a href="${href}" style="display:inline-block;background:#a5532f;color:#ffffff;text-decoration:none;font-weight:700;font-size:19px;padding:14px 30px;border-radius:0">${txt}</a>`;

const transporte = nodemailer.createTransport({
  host: 'smtp.serviciodecorreo.es', port: 465, secure: true,
  auth: { user: REMITE, pass: Deno.env.get('SMTP_PASSWORD') },
});

async function secreto(clave: string) {
  const { data } = await sb.from('secretos').select('valor').eq('clave', clave).single();
  return data?.valor as string | undefined;
}
async function esAdmin(req: Request) {
  const jwt = (req.headers.get('authorization') || '').replace('Bearer ', '');
  if (!jwt) return false;
  const { data } = await sb.auth.getUser(jwt);
  const u = data?.user;
  if (!u?.email || !u.email_confirmed_at) return false;
  const { data: a } = await sb.from('admins').select('email').eq('email', u.email.toLowerCase()).maybeSingle();
  return !!a;
}
const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const nombreCorto = (n: string) => {
  const p = String(n || '').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return '';
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  // «Mª José», «M.ª Ángeles»: con «Mª» solo queda raro, se coge también el segundo nombre
  return /^m(\.?ª|a?\.)$/i.test(p[0]) && p[1] ? 'Mª ' + cap(p[1]) : cap(p[0]);
};
const fechaLarga = (iso: string, en: boolean) =>
  new Date(iso + 'T12:00:00Z').toLocaleDateString(en ? 'en-GB' : 'es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const eur = (v: number) => Number(v).toLocaleString('es-ES', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + ' €';

function plantilla(parrafos: string[], resumen: [string, string][], en: boolean) {
  const filas = resumen.map(([a, b]) =>
    `<tr><td style="padding:8px 0;border-bottom:1px solid #e5dccd;color:#6b645b">${esc(a)}</td><td style="padding:8px 0;border-bottom:1px solid #e5dccd;text-align:right;font-weight:700">${esc(b)}</td></tr>`).join('');
  const cuerpo = parrafos.map((p) => `<p style="margin:0 0 16px">${p}</p>`).join('');
  return `<!DOCTYPE html><html><body style="margin:0;background:#f6f1e8;font-family:Georgia,'Times New Roman',serif;color:#1c1a17">
  <div style="max-width:600px;margin:0 auto;padding:24px 18px">
    <div style="text-align:center;margin-bottom:18px"><img src="${LOGO}" width="110" height="110" alt="Bodegas Torres Filoso"></div>
    <div style="background:#ffffff;border-radius:0;padding:26px 24px;font-size:18px;line-height:1.6">
      ${cuerpo}
      <table style="width:100%;border-collapse:collapse;font-size:17px;margin:8px 0 18px">${filas}</table>
      <p style="margin:0">${en ? 'See you very soon!' : '¡Nos vemos muy pronto!'}</p>
      <p style="margin:18px 0 0;font-size:16px;color:#6b645b">Rocío · Bodegas Torres Filoso<br>C/ Nueva, 9 · Villarrobledo<br>967 14 44 26 · 686 93 07 60</p>
    </div>
  </div></body></html>`;
}
// Agradecimiento después de la visita: sobrio, con logo, sorteo, reseña y petición de reenviarlo al grupo
function correoGracias(r: any) {
  const en = r.idioma === 'en';
  const nombre = esc(nombreCorto(r.clientes?.nombre));
  const pagina = 'https://reservas.torresfiloso.com/gracias/' + (en ? '?lang=en' : '');
  const waTexto = (en ? 'Here is the link to tell Bodegas Torres Filoso how the visit was and enter their giveaway: '
    : 'Os paso el enlace para contar cómo fue la visita a Bodegas Torres Filoso y participar en su sorteo: ') + pagina;
  const bloque = (titulo: string, texto: string, href: string, txt: string, lleno: boolean) => `
      <div style="border-top:1px solid #e5dccd;padding:24px 0 26px;text-align:center">
        <p style="margin:0 0 8px;font-size:23px;line-height:1.3;font-style:italic;font-weight:700;color:#1c1a17">${titulo}</p>
        <p style="margin:0 0 18px;font-size:18px;line-height:1.6">${texto}</p>
        <a href="${href}" style="display:inline-block;background:${lleno ? '#1c1a17' : '#ffffff'};color:${lleno ? '#ffffff' : '#1c1a17'};border:2px solid #1c1a17;text-decoration:none;font-family:Arial,sans-serif;font-weight:700;font-size:17px;padding:14px 28px">${txt}</a>
      </div>`;
  const resena = en
    ? bloque('If you enjoyed it, share it', 'A Google review helps us a lot so that more people get to know us.', RESENA, 'Write a review', false)
    : bloque('Si lo disfrutaste, compártelo', 'Una reseña en Google nos ayuda muchísimo a que nos conozca más gente.', RESENA, 'Escribir una reseña', false);
  const sorteo = en
    ? bloque('Tell us how it was and enter our giveaway', 'Tell us what you liked most and what you would change. You will be entered into our big annual giveaway, with our organic wine as part of the prize.', SORTEO, 'Tell us how it was', true)
    : bloque('Cuéntanos cómo fue y opta a un premio', 'Dinos qué es lo que más te gustó y qué cambiarías. Entrarás en nuestro Gran Sorteo anual, con nuestro vino ecológico como parte del premio.', SORTEO, 'Contar cómo fue', true);
  const compartir = (en
    ? bloque('Did you come with more people?', 'Share this link with them so they can take part too.', 'https://wa.me/?text=' + encodeURIComponent(waTexto), 'Share on WhatsApp', false)
    : bloque('¿Viniste con más gente?', 'Compárteles este enlace para que también puedan participar.', 'https://wa.me/?text=' + encodeURIComponent(waTexto), 'Compartir por WhatsApp', false))
    .replace('</a>\n      </div>', `</a>\n        <p style="margin:16px 0 0;font-size:16px;color:#5a534b">${en ? 'Or copy it' : 'O cópialo'}: <a href="${pagina}" style="color:#1c1a17">reservas.torresfiloso.com/gracias</a></p>\n      </div>`);
  const html = `<!DOCTYPE html><html lang="${en ? 'en' : 'es'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;background:#f6f1e8;font-family:Georgia,'Times New Roman',serif;color:#1c1a17">
  <div style="max-width:600px;margin:0 auto;padding:28px 16px">
    <div style="background:#ffffff;padding:26px 26px 28px;font-size:18px;line-height:1.65">
      <div style="text-align:center;margin-bottom:18px"><img src="${LOGO}" width="130" height="130" alt="Bodegas Torres Filoso"></div>
      <h1 style="margin:0 0 20px;font-size:31px;line-height:1.25;font-weight:700;font-style:italic;text-align:center">${en ? 'Thank you for coming' : 'Gracias por venir'}</h1>
      <p style="margin:0 0 16px">${en ? `Hi ${nombre},` : `Hola, ${nombre}:`}</p>
      <p style="margin:0 0 26px">${en
        ? 'Thank you so much for visiting Bodegas Torres Filoso. We loved sharing our winery, our stories and our wines with you and, best of all, such a good time.'
        : 'Muchísimas gracias por venir a Bodegas Torres Filoso. Nos encantó compartir contigo nuestra bodega, nuestras historias y nuestros vinos y, lo mejor de todo, un rato tan bueno.'}</p>
      ${sorteo}
      ${resena}
      ${compartir}
      <div style="border-top:1px solid #e5dccd;padding-top:24px">
        <p style="margin:0 0 20px">${en ? 'This is your home whenever you want to come back.' : 'Aquí tienes tu casa siempre que quieras volver.'}</p>
        <p style="margin:0">${en ? 'A big hug,' : 'Un abrazo fuerte,'}<br><strong>${en ? 'The Torres Filoso family' : 'La familia Torres Filoso'}</strong></p>
      </div>
    </div>
    <p style="margin:20px 0 0;text-align:center;font-size:15px;line-height:1.6;color:#5a534b">Bodegas Torres Filoso · C/ Nueva, 9 · Villarrobledo<br>967 14 44 26 · 686 93 07 60 · <a href="https://torresfiloso.com" style="color:#5a534b">torresfiloso.com</a></p>
  </div></body></html>`;
  return { asunto: en ? 'Thank you for visiting Bodegas Torres Filoso' : 'Gracias por venir a Bodegas Torres Filoso', html };
}
function aTexto(html: string) {
  return html.replace(/<br>/g, '\n').replace(/<\/p>|<\/tr>/g, '\n').replace(/<\/td>/g, '  ').replace(/<a [^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/g, '$2 ($1)')
    .replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/\n{3,}/g, '\n\n').trim();
}

function componer(tipo: string, r: any, extra: any = {}) {
  if (tipo === 'gracias') return correoGracias(r);
  const en = r.idioma === 'en';
  const c = r.clientes || {};
  const nombre = esc(nombreCorto(c.nombre));
  const fecha = fechaLarga(r.fecha, en);
  const hora = r.hora ? String(r.hora).slice(0, 5) : (en ? 'to be confirmed' : 'por confirmar');
  const grupo = r.tipo === 'compartida';
  const ev = r.sesiones?.titulo_evento ? esc(r.sesiones.titulo_evento) : '';
  const minimo = Number(r.sesiones?.minimo_personas || 5);
  const dura = ev && r.sesiones?.duracion_min ? durTexto(r.sesiones.duracion_min, en) : (en ? '2 hours' : '2 horas');
  const gente = `${r.personas} ${en ? 'adults' : 'adultos'}${r.menores ? ` + ${r.menores} ${en ? 'aged 6-17' : 'de 6 a 17 años'}` : ''}${r.peques ? ` + ${r.peques} ${en ? 'aged 0-5' : 'de 0 a 5 años'}` : ''}`;
  const resumen: [string, string][] = [
    [en ? 'Booking code' : 'Código de reserva', r.codigo],
    [en ? 'Visit' : 'Visita', r.sesiones?.titulo_evento
      ? `${r.sesiones.titulo_evento}${r.sesiones.duracion_min ? ` · ${durTexto(r.sesiones.duracion_min, en)}` : ''}`
      : (en ? 'Full visit: 2 hours, 3 wines and Manchego cheese' : 'Visita completa: 2 horas, 3 vinos y quesos manchegos')],
    [en ? 'Date' : 'Fecha', `${fecha} · ${hora}`],
    [en ? 'Guests' : 'Personas', gente],
  ];
  resumen.push([en ? 'Tasting language' : 'Idioma de la cata', grupo ? (en ? 'Spanish (group tasting)' : 'Español') : (r.idioma_cata === 'en' ? 'English' : 'Español')]);
  if (r.cupon && Number(r.descuento) > 0) resumen.push([en ? 'Discount' : 'Descuento', `${r.cupon} · −${eur(r.descuento)}`]);
  if (r.precio_total != null && (Number(r.precio_total) > 0 || !r.sesiones?.titulo_evento)) resumen.push([en ? 'Total (VAT incl.)' : 'Total (IVA incluido)', eur(r.precio_total)]);
  else if (r.sesiones?.titulo_evento) resumen.push([en ? 'Price' : 'Precio', en ? 'Free entry' : 'Entrada gratuita']);
  const ubic = `<a href="${MAPS}" style="color:#a5532f">C/ Nueva, 9, Villarrobledo</a>`;
  const cambiar = grupo && !ev && r.pago_token
    ? [`<span style="font-size:16px;color:#6b645b">${en ? 'Need to change the date? You can do it yourself up to 48 hours before the visit' : '¿Necesitas cambiar la fecha? Puedes hacerlo tú mismo hasta 48 horas antes de la visita'}: <a href="${enlaceMiReserva(r)}" style="color:#a5532f">${en ? 'manage my booking' : 'gestionar mi reserva'}</a>.</span>`]
    : [];

  if (tipo === 'cambio') {
    const antes = extra.antes ? `${fechaLarga(extra.antes, en)}${extra.antes_hora ? ` · ${extra.antes_hora}` : ''}` : '';
    const p = en
      ? [`Hi ${nombre}!`, `The date of your visit to Bodegas Torres Filoso has been changed.`,
        ...(antes ? [`Before: <s>${antes}</s>`] : []), `<strong>New date: ${fecha} at ${hora}</strong>, at ${ubic}.`,
        'Everything else stays the same. If anything does not suit you, just reply to this email or call us.', ...cambiar]
      : [`¡Hola ${nombre}!`, `La fecha de tu visita a Bodegas Torres Filoso ha cambiado.`,
        ...(antes ? [`Antes: <s>${antes}</s>`] : []), `<strong>Nueva fecha: ${fecha} a las ${hora}</strong>, en ${ubic}.`,
        'Todo lo demás sigue igual. Si algo no te encaja, responde a este correo o llámanos.', ...cambiar];
    return { asunto: en ? `New date for your visit · ${r.codigo}` : `Nueva fecha de tu visita · ${r.codigo}`, html: plantilla(p, resumen, en) };
  }

  if (tipo === 'alternativa') {
    const props: any[] = Array.isArray(r.propuestas) ? r.propuestas : [];
    const motivo = extra.motivo ? esc(extra.motivo) : (en ? 'that day we are not available at the winery' : 'ese día justo no estamos disponibles en la bodega');
    const opciones = props.map((p: any, i: number) =>
      `<strong>${fechaLarga(p.fecha, en)} ${en ? 'at' : 'a las'} ${esc(p.hora)}</strong><br>${boton(`${enlaceMiReserva(r)}&propuesta=${i}`, en ? 'This date suits me' : 'Me viene bien esta fecha')}`);
    const sab = extra.sabados ? [en
      ? `You can also join one of our group tastings on Saturdays at 12:00: <a href="https://reservas.torresfiloso.com/" style="color:#a5532f">see available Saturdays</a>.`
      : `También puedes venir a una de nuestras catas en grupo de los sábados a las 12:00: <a href="https://reservas.torresfiloso.com/" style="color:#a5532f">ver sábados disponibles</a>.`] : [];
    const p = en
      ? [`Hi ${nombre}!`, `Thank you so much for wanting to visit us. Unfortunately, ${motivo}, so we cannot welcome you on ${fecha} at ${hora}.`,
        ...(opciones.length ? ['We would love to have you, so we suggest these alternatives:', ...opciones] : []), ...sab,
        'If none of them suits you, just reply to this email or call us and we will find another day together.']
      : [`¡Hola ${nombre}!`, `Muchas gracias por querer visitarnos. Lo sentimos mucho: ${motivo}, así que no podemos recibiros el ${fecha} a las ${hora}.`,
        ...(opciones.length ? ['Nos encantaría que vinierais, así que te proponemos estas alternativas:', ...opciones] : []), ...sab,
        'Si ninguna te encaja, responde a este correo o llámanos y buscamos otro día juntos.'];
    const res = resumen.filter(([k]) => ![en ? 'Date' : 'Fecha'].includes(k));
    return { asunto: en ? `About your visit request · other dates for you · ${r.codigo}` : `Sobre tu solicitud de visita · te proponemos otras fechas · ${r.codigo}`, html: plantilla(p, res, en) };
  }

  if (tipo === 'aceptada' && r.tipo !== 'privada') {
    // Reserva de grupo o evento que mete la bodega a mano: primero el enlace de pago, la confirmación llega sola al pagar
    const falta = pendienteDe(r);
    const que = ev ? (en ? `<strong>${ev}</strong>` : `<strong>${ev}</strong>`) : (en ? 'our group tasting' : 'nuestra cata en grupo');
    const p = en
      ? [`Hi ${nombre}!`,
        `We have saved your place for ${que} on <strong>${fecha} at ${hora}</strong>.`,
        `To confirm your booking, please complete the payment${falta > 0 ? ` (${eur(falta)})` : ''} here:<br><br>${boton(enlacePago(r), 'Pay now')}`,
        'As soon as we receive it, we will send you the confirmation with every detail of your visit.',
        `<span style="font-size:16px;color:#6b645b">${POLITICA_EN}</span>`]
      : [`¡Hola ${nombre}!`,
        `Te hemos guardado tu plaza para ${que} del <strong>${fecha} a las ${hora}</strong>.`,
        `Para confirmar tu reserva, completa el pago${falta > 0 ? ` (${eur(falta)})` : ''} aquí:<br><br>${boton(enlacePago(r), 'Pagar ahora')}`,
        'En cuanto lo recibamos, te enviaremos la confirmación con todos los detalles de tu visita.',
        `<span style="font-size:16px;color:#6b645b">${POLITICA_ES}</span>`];
    return { asunto: en ? `Complete the payment for your visit · ${r.codigo}` : `Completa el pago de tu visita · ${r.codigo}`, html: plantilla(p, resumen, en) };
  }
  if (tipo === 'aceptada') {
    const falta = pendienteDe(r);
    const p = en
      ? [`Hi ${nombre}!`,
        `Good news: <strong>the date you asked for is available</strong>. We will be delighted to welcome you on <strong>${fecha} at ${hora}</strong>.`,
        `To secure your private visit, please complete the payment${falta > 0 ? ` (${eur(falta)})` : ''} here:<br><br>${boton(enlacePago(r), 'Pay now')}`,
        'As soon as we receive it, we will send you the confirmation with every detail of your visit.',
        `<span style="font-size:16px;color:#6b645b">${POLITICA_EN}</span>`]
      : [`¡Hola ${nombre}!`,
        `¡Buenas noticias! <strong>Tenemos disponible la fecha que nos pediste</strong>: te esperamos el <strong>${fecha} a las ${hora}</strong>.`,
        `Para cerrar tu visita privada, completa el pago${falta > 0 ? ` (${eur(falta)})` : ''} aquí:<br><br>${boton(enlacePago(r), 'Pagar ahora')}`,
        'En cuanto lo recibamos, te enviaremos la confirmación con todos los detalles de tu visita.',
        `<span style="font-size:16px;color:#6b645b">${POLITICA_ES}</span>`];
    return { asunto: en ? `Your date is available · pay to secure your visit · ${r.codigo}` : `Tu fecha está disponible · completa el pago · ${r.codigo}`, html: plantilla(p, resumen, en) };
  }

  if (tipo === 'recibida') {
    const p = en
      ? [`Hi ${nombre}!`,
        grupo ? `We have received your booking${ev ? ` for «${ev}» on` : ' for'} ${fecha} at ${hora}. Thank you for choosing Bodegas Torres Filoso.`
              : `We have received your private visit request for ${fecha} at ${hora}. We will review it and confirm as soon as possible.`,
        grupo ? (ev && minimo <= 1 ? 'We will send you the confirmation with every detail closer to the date.' : `${ev ? 'This event runs' : 'Group visits run'} from ${minimo} ${ev ? 'people' : 'adults'}. We will send you the confirmation with every detail; if the minimum is not reached, we will let you know at least 72 hours ahead and refund your payment in full.`)
              : 'This is a request: the booking and payment stay pending until we confirm the date is available by email.',
        ...(grupo && !r.pagado && pendienteDe(r) > 0 ? [`To secure your places, please complete the payment here:<br><br>${boton(enlacePago(r), 'Pay now')}`] : []),
        ...(r.pagado ? [guia(true)] : []), ...cambiar, `<span style="font-size:16px;color:#6b645b">${POLITICA_EN}</span>`]
      : [`¡Hola ${nombre}!`,
        grupo ? `Hemos recibido tu reserva${ev ? ` para «${ev}» el` : ' para el'} ${fecha} a las ${hora}. Gracias por elegir Bodegas Torres Filoso.`
              : `Hemos recibido tu solicitud de visita privada para el ${fecha} a las ${hora}. La revisamos y te confirmamos en cuanto podamos.`,
        grupo ? (ev && minimo <= 1 ? 'Te enviaremos la confirmación con todos los detalles cuando se acerque la fecha.' : `${ev ? 'Este evento se hace' : 'Las visitas en grupo se hacen'} a partir de ${minimo} ${ev ? 'personas' : 'adultos'}. Te enviaremos la confirmación con todos los detalles y, si no se llega al mínimo, te avisamos con al menos 72 horas y te devolvemos el importe íntegro.`)
              : 'Es una solicitud: la reserva y el pago quedan pendientes hasta que te confirmemos disponibilidad de fecha por correo.',
        ...(grupo && !r.pagado && pendienteDe(r) > 0 ? [`Para asegurar tus plazas, completa el pago aquí:<br><br>${boton(enlacePago(r), 'Pagar ahora')}`] : []),
        ...(r.pagado ? [guia(false)] : []), ...cambiar, `<span style="font-size:16px;color:#6b645b">${POLITICA_ES}</span>`];
    return {
      asunto: en ? (grupo ? `Booking received · ${r.codigo}` : `Request received · ${r.codigo}`) : (grupo ? `Reserva recibida · ${r.codigo}` : `Solicitud recibida · ${r.codigo}`),
      html: plantilla(p, resumen, en),
    };
  }

  // confirmación (texto de Rocío)
  const falta = pendienteDe(r);
  const pago = (r.pagado || falta <= 0)
    ? (Number(r.precio_total) > 0 ? (en ? 'Your payment is confirmed. Thank you!' : 'Tu pago está confirmado. ¡Gracias!') : '')
    : Number(r.importe_pagado) > 0
      ? (en ? `There is ${eur(falta)} left to pay. You can pay securely by card here:<br><br>${boton(enlacePago(r), 'Pay now')}`
            : `Quedan ${eur(falta)} por pagar. Puedes pagarlos con tarjeta aquí:<br><br>${boton(enlacePago(r), 'Pagar ahora')}`)
      : (en ? `You can pay securely by card here:<br><br>${boton(enlacePago(r), 'Pay now')}`
            : `Puedes pagar de forma segura con tarjeta aquí:<br><br>${boton(enlacePago(r), 'Pagar ahora')}`);
  const politica = `<span style="font-size:16px;color:#6b645b">${en ? POLITICA_EN : POLITICA_ES}</span>`;
  if (ev) {
    // Eventos especiales (cenas, catas especiales...): texto propio, sin lo de comer por la zona
    const pe = en
      ? [`Hi ${nombre}!`,
        `<strong>Your booking is confirmed by the winery.</strong> Your place at <strong>${ev}</strong> is ready and we can't wait to share this evening with you.`,
        `We look forward to seeing you on <strong>${fecha} at ${hora}</strong> at ${ubic}.`,
        `It lasts about ${dura}. We will be sharing the table with other guests, so please be on time. Please avoid strong perfumes, so you can enjoy every wine to the full.`,
        `If you come by car, there is usually space in the nearby streets, <a href="${PARKING}" style="color:#a5532f">especially here</a>.`,
        'Come hungry and ready to raise a glass! 🍷',
        ...(pago ? [pago] : []), guia(true), politica]
      : [`¡Hola ${nombre}!`,
        `<strong>Tu reserva está confirmada por parte de la bodega.</strong> Ya tienes tu sitio en <strong>${ev}</strong> y estamos deseando compartir esta noche contigo.`,
        `Te esperamos el <strong>${fecha} a las ${hora}</strong> en ${ubic}.`,
        `La experiencia dura unas ${dura}. Compartiremos mesa con más gente, así que os pedimos puntualidad. Os recomendamos evitar perfumes fuertes, para disfrutar bien de cada vino.`,
        `Si venís en coche, para aparcar siempre suele haber hueco en las calles de alrededor, <a href="${PARKING}" style="color:#a5532f">en especial aquí</a>.`,
        '¡Venid con hambre y con ganas de brindar! 🍷',
        ...(pago ? [pago] : []), guia(false), politica];
    return { asunto: en ? `Booking confirmed · ${r.sesiones?.titulo_evento} · ${r.codigo}` : `Reserva confirmada · ${r.sesiones?.titulo_evento} · ${r.codigo}`, html: plantilla(pe, resumen, en) };
  }
  const p = en
    ? [`Hi ${nombre}!`,
      '<strong>Your booking is confirmed by the winery.</strong> Your visit to Bodegas Torres Filoso is just around the corner, and we wanted to share a few details so you enjoy it to the full.',
      `We look forward to seeing you on <strong>${fecha} at ${hora}</strong> at ${ubic}.`,
      `The experience lasts about ${dura}.${grupo ? ' Other guests will join, so please be on time.' : ''} Please avoid strong perfumes, as they can interfere with the tasting.`,
      `If you come by car, there is usually space in the nearby streets, <a href="${PARKING}" style="color:#a5532f">especially here</a>.`,
      ...(pago ? [pago] : []), guia(true), ...cambiar, politica]
    : [`¡Hola ${nombre}!`,
      '<strong>Tu reserva está confirmada por parte de la bodega.</strong> Ya queda muy poquito para tu visita a Bodegas Torres Filoso y queríamos enviarte unos detalles para que disfrutes al máximo.',
      `Te esperamos el <strong>${fecha} a las ${hora}</strong> en ${ubic}.`,
      `La experiencia dura unas ${dura}${grupo ? ', y asistirá más gente, por lo que rogamos puntualidad' : ''}. Te pedimos evitar el uso de perfumes fuertes, ya que pueden interferir en la cata.`,
      `Si venís en coche, para aparcar siempre suele haber hueco en las calles de alrededor, <a href="${PARKING}" style="color:#a5532f">en especial aquí</a>.`,
      ...(pago ? [pago] : []), guia(false), ...cambiar, politica];
  return { asunto: en ? `Booking confirmed · Your visit to Bodegas Torres Filoso · ${r.codigo}` : `Reserva confirmada · Tu visita a Bodegas Torres Filoso · ${r.codigo}`, html: plantilla(p, resumen, en) };
}

// Aviso interno a la bodega (nueva reserva, solicitud privada o cambio de fecha hecho por el cliente)
function avisoBodega(r: any, body: any) {
  const c = r.clientes || {};
  const ev = r.sesiones?.titulo_evento;
  const n = r.personas + (r.menores || 0) + (r.peques || 0);
  const fechaCorta = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const hora = r.hora ? String(r.hora).slice(0, 5) : 'por confirmar';
  const pagado = Number(r.importe_pagado || 0), total = Number(r.precio_total || 0);
  const pagoTxt = pagado > 0 ? `pagado ${eur(pagado)}${pagado < total ? ` de ${eur(total)}` : ''}` : (total > 0 ? 'sin pagar' : 'gratis');
  const propuesta = body.evento === 'propuesta';
  const cambio = body.evento === 'cambio' || propuesta;
  const privada = r.tipo === 'privada';
  const titulo = propuesta ? '✅ Ha aceptado la fecha que le propusiste' : cambio ? '📅 Cambio de fecha' : privada ? '🍷 Nueva solicitud de visita privada' : `🍷 Nueva reserva${ev ? ' · ' + ev : ''}`;
  const asunto = `${fechaCorta(r.fecha)} ${hora} · ${titulo}: ${c.nombre || ''} · ${n} pers.${privada ? '' : ' · ' + pagoTxt}`;
  const intro = propuesta ? 'El cliente ha elegido una de las fechas alternativas que le propusiste. La reserva queda aceptada y le ha llegado el correo con el enlace para pagar.'
    : cambio ? 'Un cliente ha cambiado él mismo la fecha de su reserva desde su enlace.'
    : privada ? 'Ha entrado una solicitud de visita privada. Tienes que aceptarla (o rechazarla) en el panel; hasta entonces no paga.'
    : 'Ha entrado una reserva nueva desde la web.';
  const antes = cambio && /^\d{4}-\d{2}-\d{2}$/.test(String(body.antes || '')) ? `${fechaLarga(body.antes, false)}${body.antes_hora ? ' · ' + body.antes_hora : ''}` : '';
  const pagos = (r.pagos || []).filter((p: any) => p.estado === 'pagado');
  const filas: [string, string][] = [
    ['Código', r.codigo],
    ['Cliente', c.nombre || ''],
    ['Teléfono', c.telefono || '—'],
    ['Correo', c.email && !String(c.email).endsWith('.local') ? c.email : '—'],
    ...(antes ? [['Fecha anterior', antes] as [string, string]] : []),
    ['Visita', ev ? ev : privada ? `Visita privada · cata en ${r.idioma_cata === 'en' ? 'inglés' : 'español'}` : 'Cata en grupo'],
    ['Personas', `${r.personas} adultos${r.menores ? ` + ${r.menores} de 6 a 17` : ''}${r.peques ? ` + ${r.peques} de 0 a 5` : ''}`],
    ...(r.precio_total != null ? [['Total', eur(total)] as [string, string]] : []),
    ...(r.cupon ? [['Cupón', `${r.cupon} (−${eur(r.descuento || 0)})`] as [string, string]] : []),
    ['Pago', privada && !pagado && r.estado === 'solicitada' ? 'pendiente de aceptar' : pagoTxt],
    ...pagos.map((p: any) => ['Pago con tarjeta', `${eur(p.importe)} · pedido ${p.pedido}${p.autorizacion ? ' · aut. ' + p.autorizacion : ''}`] as [string, string]),
    ...(r.alergias ? [['Alergias', r.alergias] as [string, string]] : []),
    ...(r.notas_cliente ? [['Nota del cliente', r.notas_cliente] as [string, string]] : []),
    ...(r.idioma === 'en' ? [['Idioma', 'Cliente en inglés'] as [string, string]] : []),
  ];
  const panel = `https://reservas.torresfiloso.com/reservas/panel.html?reserva=${encodeURIComponent(r.codigo)}`;
  const tabla = filas.map(([a, b]) => `<tr><td style="padding:7px 12px 7px 0;border-bottom:1px solid #e5dccd;color:#6b645b;vertical-align:top">${esc(a)}</td><td style="padding:7px 0;border-bottom:1px solid #e5dccd;font-weight:700">${esc(b)}</td></tr>`).join('');
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#f6f1e8;font-family:Arial,sans-serif;color:#1c1a17">
  <div style="max-width:600px;margin:0 auto;padding:20px 16px"><div style="background:#fff;padding:22px;font-size:17px;line-height:1.5">
    <p style="margin:0 0 2px;font-size:15px;color:#6b645b;text-transform:uppercase;letter-spacing:1px">${cambio ? 'Fecha nueva' : 'Fecha'}</p>
    <p style="margin:0 0 14px;font-size:28px;font-weight:700;line-height:1.2">${esc(fechaLarga(r.fecha, false))} · ${esc(hora)}</p>
    <p style="margin:0 0 6px;font-size:20px;font-weight:700">${esc(titulo)}</p>
    <p style="margin:0 0 14px">${esc(intro)}</p>
    <table style="width:100%;border-collapse:collapse;font-size:16px;margin:0 0 18px">${tabla}</table>
    ${boton(panel, 'Abrir en el panel')}
    <p style="margin:18px 0 0;font-size:14px;color:#6b645b">Si respondes a este correo, la respuesta le llega al cliente.</p>
  </div></div></body></html>`;
  return { asunto, html };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const body = await req.json().catch(() => ({}));
  const tokenOk = !!req.headers.get('x-aviso-token') && req.headers.get('x-aviso-token') === (await secreto('aviso_token'));
  const admin = tokenOk ? false : await esAdmin(req);
  if (!tokenOk && !admin) return new Response('No autorizado', { status: 401, headers: cors });

  const tipo = String(body.tipo || '');
  const responder = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

  try {
    if (tipo === 'prueba') {
      if (!admin && !tokenOk) return responder({ error: 'no_autorizado' }, 401);
      const para = RESPONDER_A;
      await transporte.sendMail({
        from: `"Bodegas Torres Filoso" <${REMITE}>`, to: para, replyTo: RESPONDER_A,
        subject: 'Prueba de correo de reservas',
        text: 'Si lees esto, los correos de reservas salen bien desde enoturismo@torresfiloso.com.',
      });
      await sb.from('correos_log').insert({ tipo, para, ok: true });
      return responder({ ok: true, para });
    }
    if (tipo === 'aviso_bodega') {
      if (!tokenOk) return responder({ error: 'no_autorizado' }, 401);
      const { data: aj } = await sb.from('ajustes').select('valor').eq('clave', 'email_avisos').maybeSingle();
      const destinos = String(aj?.valor || RESPONDER_A).split(/[,;\s]+/).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
      const { data: r } = await sb.from('reservas')
        .select('*, clientes(nombre,email,telefono), sesiones(titulo_evento), pagos(pedido,estado,autorizacion,importe)').eq('id', body.reserva_id).single();
      if (!r || !destinos.length) return responder({ error: 'no_existe' }, 404);
      const m = avisoBodega(r, body);
      const emailCliente = r.clientes?.email && !String(r.clientes.email).endsWith('.local') ? r.clientes.email : RESPONDER_A;
      await transporte.sendMail({ from: `"Reservas Torres Filoso" <${REMITE}>`, to: destinos.join(', '), replyTo: emailCliente, subject: m.asunto, html: m.html, text: aTexto(m.html) });
      await sb.from('correos_log').insert({ reserva_id: r.id, tipo, para: destinos.join(', '), ok: true });
      return responder({ ok: true, para: destinos.join(', ') });
    }
    if (!['recibida', 'confirmacion', 'cambio', 'aceptada', 'alternativa', 'gracias'].includes(tipo)) return responder({ error: 'tipo_no_valido' }, 400);
    // Las confirmaciones y aceptaciones las pide una administradora desde el panel
    // (o el sistema, con su token, cuando se paga una visita privada ya aceptada)
    if (['alternativa', 'gracias'].includes(tipo) && !admin) return responder({ error: 'no_autorizado' }, 401);
    if (['confirmacion', 'aceptada'].includes(tipo) && !admin && !tokenOk) return responder({ error: 'no_autorizado' }, 401);

    let q = sb.from('reservas').select('*, clientes(nombre,email,acepta_comunicaciones), sesiones(titulo_evento,duracion_min,minimo_personas)');
    q = body.reserva_id ? q.eq('id', body.reserva_id) : q.eq('codigo', String(body.codigo || ''));
    const { data: r } = await q.single();
    if (!r) return responder({ error: 'no_existe' }, 404);
    if (tipo === 'recibida' && (r.origen !== 'web' || r.recibida_enviada_at)) return responder({ ok: true, omitido: true });
    if (tipo === 'gracias' && (r.estado === 'cancelada' || r.fecha > new Date().toISOString().slice(0, 10))) return responder({ error: 'la visita todavía no se ha hecho o está cancelada' }, 400);
    const para = r.clientes?.email;
    if (!para || para.endsWith('.local')) return responder({ error: 'sin_correo' }, 400);

    const m = componer(tipo, r, { antes: /^\d{4}-\d{2}-\d{2}$/.test(String(body.antes || '')) ? body.antes : null,
      antes_hora: /^\d{2}:\d{2}$/.test(String(body.antes_hora || '')) ? body.antes_hora : null,
      motivo: String(body.motivo || '').trim().slice(0, 300), sabados: !!body.sabados });
    await transporte.sendMail({ from: `"Bodegas Torres Filoso" <${REMITE}>`, to: para, replyTo: RESPONDER_A, subject: m.asunto, html: m.html, text: aTexto(m.html) });
    const marca: Record<string, string> = { recibida: 'recibida_enviada_at', confirmacion: 'confirmacion_enviada_at', aceptada: 'aceptada_enviada_at', alternativa: 'propuesta_enviada_at', gracias: 'gracias_enviada_at' };
    if (marca[tipo]) await sb.from('reservas').update({ [marca[tipo]]: new Date().toISOString() }).eq('id', r.id);
    await sb.from('correos_log').insert({ reserva_id: r.id, tipo, para, ok: true });
    return responder({ ok: true, para });
  } catch (e: any) {
    await sb.from('correos_log').insert({ reserva_id: body.reserva_id ?? null, tipo, ok: false, error: String(e?.message || e).slice(0, 300) });
    return responder({ error: 'envio_fallido', detalle: String(e?.message || e).slice(0, 200) }, 500);
  }
});
