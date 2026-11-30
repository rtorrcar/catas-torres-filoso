import { createClient } from 'jsr:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

// Envía una notificación push a los móviles de la bodega cuando entra una reserva.
// La llama el trigger reservas_aviso (con x-aviso-token) o el panel para una prueba (con la sesión de un admin).

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-aviso-token',
};

async function secreto(clave: string) {
  const { data } = await sb.from('secretos').select('valor').eq('clave', clave).single();
  return data?.valor as string | undefined;
}
async function esAdmin(req: Request) {
  const jwt = (req.headers.get('authorization') || '').replace('Bearer ', '');
  if (!jwt) return false;
  const { data } = await sb.auth.getUser(jwt);
  const email = data?.user?.email?.toLowerCase();
  if (!email || !data?.user?.email_confirmed_at) return false;
  const { data: a } = await sb.from('admins').select('email').eq('email', email).maybeSingle();
  return !!a;
}
const fechaLarga = (iso: string) =>
  new Date(iso + 'T12:00:00Z').toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const body = await req.json().catch(() => ({}));

  const tokenOk = req.headers.get('x-aviso-token') && req.headers.get('x-aviso-token') === (await secreto('aviso_token'));
  if (!tokenOk && !(await esAdmin(req))) return new Response('No autorizado', { status: 401, headers: cors });

  let titulo = 'Prueba de avisos';
  let texto = 'Si ves esto, los avisos de reservas funcionan en este móvil.';
  let url = './panel.html';

  if (body.reserva_id) {
    const { data: r } = await sb.from('reservas')
      .select('*, clientes(nombre,telefono)').eq('id', body.reserva_id).single();
    if (!r) return new Response('No existe', { status: 404, headers: cors });
    const gente = `${r.personas} adultos${r.menores ? ` + ${r.menores} menores` : ''}${r.peques ? ` + ${r.peques} peques` : ''}`;
    const hora = r.hora ? ' · ' + String(r.hora).slice(0, 5) : '';
    titulo = r.tipo === 'privada' ? '🍷 Nueva solicitud privada' : '🍷 Nueva reserva de grupo';
    texto = `${r.clientes?.nombre ?? ''} · ${gente}\n${fechaLarga(r.fecha)}${hora}${r.tipo === 'privada' ? ` · cata en ${r.idioma_cata === 'en' ? 'inglés' : 'español'}` : ''}${r.precio_total != null ? ` · ${r.precio_total} €` : ''}`;
    url = './panel.html?reserva=' + r.codigo;
    if (body.evento === 'nueva_pagada') titulo = `🍷 Nueva reserva pagada${r.importe_pagado ? ` (${Number(r.importe_pagado).toLocaleString('es-ES')} €)` : ''}`;
    // El pago de una reserva web recién hecha ya se avisa como «Nueva reserva pagada»: no repetimos el aviso
    if (body.evento === 'pago' && r.origen === 'web' && r.tipo === 'compartida' && Date.now() - new Date(r.created_at).getTime() < 3 * 3600e3) {
      return new Response(JSON.stringify({ enviados: 0, omitido: true }), { headers: { ...cors, 'Content-Type': 'application/json' } });
    }
    if (body.evento === 'cambio') {
      titulo = '📅 Cambio de fecha';
      const antes = /^\d{4}-\d{2}-\d{2}$/.test(String(body.antes || '')) ? fechaLarga(body.antes) + ' → ' : '';
      texto = `${r.clientes?.nombre ?? ''} · ${gente} · ${r.codigo}\n${antes}${fechaLarga(r.fecha)}${hora}`;
    }
    if (body.evento === 'pago') {
      titulo = body.entorno === 'pruebas' ? '💳 Pago de PRUEBA recibido' : '💳 Pago recibido';
      texto = `${r.clientes?.nombre ?? ''} · ${Number(body.importe ?? r.precio_total).toLocaleString('es-ES')} € · ${r.codigo}\n${fechaLarga(r.fecha)}${hora}`;
    }
  }

  // Avisos que no son de una reserva (p. ej. entradas regalo vendidas), solo desde el servidor
  if (!body.reserva_id && body.titulo && tokenOk) {
    titulo = String(body.titulo).slice(0, 80);
    texto = String(body.texto || '').slice(0, 200);
  }
  webpush.setVapidDetails('mailto:rocio@torresfiloso.com', (await secreto('vapid_public'))!, (await secreto('vapid_private'))!);
  const { data: subs } = await sb.from('push_suscripciones').select('*');
  let enviados = 0;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify({ titulo, texto, url }),
        { TTL: 86400, urgency: 'high' },
      );
      enviados++;
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) await sb.from('push_suscripciones').delete().eq('id', s.id);
    }
  }
  return new Response(JSON.stringify({ enviados, dispositivos: subs?.length ?? 0 }), {
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
});
