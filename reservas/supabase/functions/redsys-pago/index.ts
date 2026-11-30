import { createClient } from 'jsr:@supabase/supabase-js@2';
import CryptoJS from 'npm:crypto-js@4.2.0';

// Página de pago: el cliente llega con su código de reserva y su token secreto (en el enlace del correo).
// accion 'ver'   → devuelve un resumen mínimo de la reserva para enseñarlo antes de pagar.
// accion 'pagar' → prepara y firma el formulario de Redsys. El importe SIEMPRE sale de la base de datos.

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
};
const FUC = '164239147';
const TERMINAL = '100';
const PAGINA = 'https://reservas.torresfiloso.com/reservas/pagar.html';
const PAGINA_REGALO = 'https://reservas.torresfiloso.com/reservas/regalo.html';
const NOTIFICACION = Deno.env.get('SUPABASE_URL') + '/functions/v1/redsys-notificacion';
const URL_TPV = {
  pruebas: 'https://sis-t.redsys.es:25443/sis/realizarPago',
  real: 'https://sis.redsys.es/sis/realizarPago',
};

function firmar(clave: string, pedido: string, params: string) {
  const k = CryptoJS.enc.Base64.parse(clave);
  const iv = CryptoJS.enc.Hex.parse('0000000000000000');
  const c = CryptoJS.TripleDES.encrypt(pedido, k, { iv, mode: CryptoJS.mode.CBC, padding: CryptoJS.pad.ZeroPadding });
  return CryptoJS.HmacSHA256(params, c.ciphertext).toString(CryptoJS.enc.Base64);
}
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const responder = (d: unknown, status = 200) =>
  new Response(JSON.stringify(d), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

function hoyMadrid() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date());
}

async function formularioRedsys(pedidoId: number | null, reservaId: number | null, importeEur: number, vuelta: string, descripcion: string, titular: string, en: boolean) {
  const { data: aj } = await sb.from('ajustes').select('valor').eq('clave', 'redsys_entorno').maybeSingle();
  const entorno = aj?.valor === 'real' ? 'real' : 'pruebas';
  const clave = Deno.env.get(entorno === 'real' ? 'REDSYS_CLAVE' : 'REDSYS_CLAVE_PRUEBAS');
  if (!clave) return responder({ error: 'tpv_no_configurado' }, 500);
  const pedido = (String(Date.now()).slice(-9) + String(Math.floor(Math.random() * 1000)).padStart(3, '0'));
  const importe = Math.round(importeEur * 100);
  const merchant = {
    DS_MERCHANT_AMOUNT: String(importe), DS_MERCHANT_ORDER: pedido, DS_MERCHANT_MERCHANTCODE: FUC, DS_MERCHANT_CURRENCY: '978',
    DS_MERCHANT_TRANSACTIONTYPE: '0', DS_MERCHANT_TERMINAL: TERMINAL, DS_MERCHANT_MERCHANTURL: NOTIFICACION,
    DS_MERCHANT_URLOK: vuelta + '&r=ok', DS_MERCHANT_URLKO: vuelta + '&r=ko', DS_MERCHANT_MERCHANTNAME: 'Bodegas Torres Filoso',
    DS_MERCHANT_PRODUCTDESCRIPTION: descripcion, DS_MERCHANT_TITULAR: titular.slice(0, 60),
    DS_MERCHANT_CONSUMERLANGUAGE: en ? '002' : '001', DS_MERCHANT_PAYMETHODS: 'C',
  };
  const params = b64(JSON.stringify(merchant));
  const firma = firmar(clave, pedido, params);
  const { error } = await sb.from('pagos').insert({ reserva_id: reservaId, pedido_regalo_id: pedidoId, pedido, importe: importe / 100, entorno });
  if (error) return responder({ error: 'no_se_pudo_iniciar' }, 500);
  return responder({ url: URL_TPV[entorno], entorno, campos: { Ds_SignatureVersion: 'HMAC_SHA256_V1', Ds_MerchantParameters: params, Ds_Signature: firma } });
}

// Entradas regalo compradas online (códigos RG-…)
async function pagoRegalo(codigo: string, token: string, body: any) {
  const { data: p } = await sb.from('pedidos_regalo').select('id,codigo,token,cantidad,importe,estado,comprador_nombre,para_nombre').eq('codigo', codigo).maybeSingle();
  if (!p || p.token !== token) return responder({ error: 'enlace_no_valido' }, 404);
  const resumen = { codigo: p.codigo, cantidad: p.cantidad, importe: Number(p.importe), pagado: p.estado === 'pagado', estado: p.estado,
    nombre: String(p.comprador_nombre || '').trim().split(/\s+/)[0] || '', para: p.para_nombre || '' };
  if (body.accion !== 'pagar') return responder(resumen);
  if (p.estado !== 'pendiente') return responder({ ...resumen, error: p.estado === 'pagado' ? 'ya_pagada' : 'no_disponible' }, 409);
  const vuelta = `${PAGINA_REGALO}?c=${encodeURIComponent(p.codigo)}&t=${token}`;
  return await formularioRedsys(p.id, null, Number(p.importe), vuelta, `Entradas regalo ${p.codigo}`, String(p.comprador_nombre || ''), false);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return responder({ error: 'metodo' }, 405);
  const body = await req.json().catch(() => ({}));
  const codigo = String(body.codigo || '').toUpperCase().trim();
  const token = String(body.token || '').trim();
  if (/^RG-[A-F0-9]{6}$/.test(codigo) && /^[a-f0-9]{32}$/.test(token)) return await pagoRegalo(codigo, token, body);
  if (!/^TF-[A-F0-9]{6}$/.test(codigo) || !/^[a-f0-9]{32}$/.test(token)) return responder({ error: 'enlace_no_valido' }, 400);

  const { data: r } = await sb.from('reservas')
    .select('id,codigo,tipo,fecha,hora,personas,menores,peques,idioma,estado,precio_total,importe_pagado,pagado,pago_token,retener_hasta,clientes(nombre)')
    .eq('codigo', codigo).maybeSingle();
  // Mismo error si no existe o si el token no coincide, para no dar pistas
  if (!r || r.pago_token !== token) return responder({ error: 'enlace_no_valido' }, 404);

  const pendiente = Math.round((Number(r.precio_total) - Number(r.importe_pagado || 0)) * 100) / 100;
  let motivo: string | null = null;
  if (r.pagado || pendiente <= 0) motivo = 'ya_pagada';
  else if (r.estado === 'cancelada' && r.retener_hasta) motivo = 'caducada';
  else if (['cancelada', 'no_show', 'asistida'].includes(r.estado)) motivo = 'no_disponible';
  else if (r.tipo === 'privada' && r.estado !== 'confirmada') motivo = 'pendiente_confirmar';
  else if (r.fecha < hoyMadrid()) motivo = 'fecha_pasada';
  else if (!(Number(r.precio_total) > 0)) motivo = 'sin_importe';

  const resumen = {
    codigo: r.codigo, tipo: r.tipo, fecha: r.fecha, hora: r.hora ? String(r.hora).slice(0, 5) : null,
    personas: r.personas, menores: r.menores, peques: r.peques, idioma: r.idioma,
    total: Number(r.precio_total), ya_pagado: Number(r.importe_pagado || 0), pendiente: Math.max(pendiente, 0),
    pagado: r.pagado || pendiente <= 0, estado: r.estado,
    retener_hasta: r.estado !== 'cancelada' ? r.retener_hasta : null,
    nombre: String((r as any).clientes?.nombre || '').trim().split(/\s+/)[0] || '',
    puede_pagar: !motivo, motivo,
  };
  if (body.accion !== 'pagar') return responder(resumen);
  if (motivo) return responder({ ...resumen, error: motivo }, 409);

  const { data: aj } = await sb.from('ajustes').select('valor').eq('clave', 'redsys_entorno').maybeSingle();
  const entorno = aj?.valor === 'real' ? 'real' : 'pruebas';
  const clave = Deno.env.get(entorno === 'real' ? 'REDSYS_CLAVE' : 'REDSYS_CLAVE_PRUEBAS');
  if (!clave) return responder({ error: 'tpv_no_configurado' }, 500);

  // Pedido: 12 dígitos, único por intento
  const pedido = (String(Date.now()).slice(-9) + String(Math.floor(Math.random() * 1000)).padStart(3, '0'));
  const importe = Math.round(pendiente * 100);
  const vuelta = `${PAGINA}?c=${encodeURIComponent(r.codigo)}&t=${token}`;
  const en = r.idioma === 'en';
  const merchant = {
    DS_MERCHANT_AMOUNT: String(importe),
    DS_MERCHANT_ORDER: pedido,
    DS_MERCHANT_MERCHANTCODE: FUC,
    DS_MERCHANT_CURRENCY: '978',
    DS_MERCHANT_TRANSACTIONTYPE: '0',
    DS_MERCHANT_TERMINAL: TERMINAL,
    DS_MERCHANT_MERCHANTURL: NOTIFICACION,
    DS_MERCHANT_URLOK: vuelta + '&r=ok',
    DS_MERCHANT_URLKO: vuelta + '&r=ko',
    DS_MERCHANT_MERCHANTNAME: 'Bodegas Torres Filoso',
    DS_MERCHANT_PRODUCTDESCRIPTION: (en ? 'Winery visit ' : 'Visita a la bodega ') + r.codigo,
    DS_MERCHANT_TITULAR: String((r as any).clientes?.nombre || '').slice(0, 60),
    DS_MERCHANT_CONSUMERLANGUAGE: en ? '002' : '001',
    DS_MERCHANT_PAYMETHODS: 'C',
  };
  const params = b64(JSON.stringify(merchant));
  const firma = firmar(clave, pedido, params);

  const { error } = await sb.from('pagos').insert({ reserva_id: r.id, pedido, importe: importe / 100, entorno });
  if (error) return responder({ error: 'no_se_pudo_iniciar' }, 500);

  return responder({
    url: URL_TPV[entorno], entorno,
    campos: { Ds_SignatureVersion: 'HMAC_SHA256_V1', Ds_MerchantParameters: params, Ds_Signature: firma },
  });
});
