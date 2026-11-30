import { createClient } from 'jsr:@supabase/supabase-js@2';
import CryptoJS from 'npm:crypto-js@4.2.0';

// Redsys llama aquí (servidor a servidor) cuando termina cada pago.
// Solo se marca una reserva como pagada si la firma es válida con nuestra clave secreta,
// el comercio y el importe coinciden y el código de respuesta es de pago autorizado (0000-0099).

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const FUC = '164239147';

function firmar(clave: string, pedido: string, params: string) {
  const k = CryptoJS.enc.Base64.parse(clave);
  const iv = CryptoJS.enc.Hex.parse('0000000000000000');
  const c = CryptoJS.TripleDES.encrypt(pedido, k, { iv, mode: CryptoJS.mode.CBC, padding: CryptoJS.pad.ZeroPadding });
  return CryptoJS.HmacSHA256(params, c.ciphertext).toString(CryptoJS.enc.Base64);
}
const normal = (s: string) => s.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
function igualSeguro(a: string, b: string) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
function decodificar(p: string) {
  const bin = atob(normal(p) + '==='.slice((normal(p).length + 3) % 4));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
}
const ok = () => new Response('OK', { status: 200 });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return ok();
  let version = '', params = '', firma = '';
  try {
    const tipo = req.headers.get('content-type') || '';
    if (tipo.includes('application/json')) {
      const j = await req.json();
      version = j.Ds_SignatureVersion; params = j.Ds_MerchantParameters; firma = j.Ds_Signature;
    } else {
      const f = new URLSearchParams(await req.text());
      version = f.get('Ds_SignatureVersion') || ''; params = f.get('Ds_MerchantParameters') || ''; firma = f.get('Ds_Signature') || '';
    }
  } catch { return ok(); }
  if (version !== 'HMAC_SHA256_V1' || !params || !firma) return ok();

  let d: Record<string, string>;
  try { d = decodificar(params); } catch { return ok(); }
  const pedido = decodeURIComponent(String(d.Ds_Order || ''));
  const { data: pago } = await sb.from('pagos').select('*').eq('pedido', pedido).maybeSingle();
  if (!pago) return ok();

  const clave = Deno.env.get(pago.entorno === 'real' ? 'REDSYS_CLAVE' : 'REDSYS_CLAVE_PRUEBAS');
  if (!clave) return ok();
  if (!igualSeguro(normal(firmar(clave, pedido, params)), normal(firma))) {
    await sb.from('pagos').update({ datos: { aviso: 'firma_no_valida' }, updated_at: new Date().toISOString() }).eq('id', pago.id).eq('estado', 'iniciado');
    return ok();
  }

  const respuesta = parseInt(String(d.Ds_Response ?? '9999'), 10);
  const importeOk = String(d.Ds_Amount) === String(Math.round(Number(pago.importe) * 100));
  const comercioOk = String(d.Ds_MerchantCode) === FUC && String(d.Ds_Currency) === '978';
  const pagado = respuesta >= 0 && respuesta <= 99 && importeOk && comercioOk;

  // Nunca se "despaga": si ya estaba pagado, no se toca
  const { data: upd } = await sb.from('pagos').update({
    estado: pagado ? 'pagado' : 'fallido',
    ds_response: String(d.Ds_Response ?? ''),
    autorizacion: d.Ds_AuthorisationCode ? String(d.Ds_AuthorisationCode).trim() : null,
    datos: { ...d, importe_ok: importeOk, comercio_ok: comercioOk },
    updated_at: new Date().toISOString(),
  }).eq('id', pago.id).neq('estado', 'pagado').select('id');

  if (pagado && upd?.length && pago.pedido_regalo_id) {
    // Entradas regalo: se crean las entradas y se mandan los vales (lo hace la base de datos)
    await sb.rpc('registrar_pago_regalo', { p_pedido: pago.pedido_regalo_id, p_importe: Number(pago.importe) });
    return ok();
  }
  if (pagado && upd?.length) {
    await sb.rpc('registrar_pago', { p_reserva: pago.reserva_id, p_importe: Number(pago.importe) });
    const token = (await sb.from('secretos').select('valor').eq('clave', 'aviso_token').single()).data?.valor;
    // Aviso al móvil de la bodega
    await fetch(Deno.env.get('SUPABASE_URL') + '/functions/v1/aviso-reserva', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aviso-token': token ?? '' },
      body: JSON.stringify({ reserva_id: pago.reserva_id, evento: 'pago', importe: pago.importe, entorno: pago.entorno }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => {});
  }
  return ok();
});
