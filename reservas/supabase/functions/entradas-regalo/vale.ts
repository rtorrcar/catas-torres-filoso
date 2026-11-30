// @ts-nocheck
// Genera los vales regalo (un A4 por entrada) con el diseño de Torres Filoso.
// Mismo código para Node (pruebas) y Deno (función del servidor).
import { PDFDocument, rgb } from 'npm:pdf-lib@1.17.1';
import fontkit from 'npm:@pdf-lib/fontkit@1.1.1';
import QRCode from 'npm:qrcode@1.5.4';

const NEGRO = rgb(0x3c / 255, 0x3c / 255, 0x3b / 255);
const GRIS = rgb(0.43, 0.42, 0.40);
const MARRON = rgb(0xa6 / 255, 0x85 / 255, 0x72 / 255);
const W = 595.28, H = 841.89, M = 48;

function partir(texto: any, fuente: any, tam: number, ancho: number) {
  const lineas = [];
  for (const parrafo of String(texto).split(/\n+/)) {
    let l = '';
    for (const p of parrafo.split(/\s+/).filter(Boolean)) {
      const t = l ? l + ' ' + p : p;
      if (fuente.widthOfTextAtSize(t, tam) > ancho && l) { lineas.push(l); l = p; } else l = t;
    }
    if (l) lineas.push(l);
  }
  return lineas;
}
const fechaES = (iso: any) => { const [a, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${a}`; };

export async function crearVales({ logo, foto, fuentes, entradas, pedido }: any) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle('Vale regalo · Bodegas Torres Filoso');
  pdf.setAuthor('Bodegas Torres Filoso');
  const F = {
    normal: await pdf.embedFont(fuentes.normal, { subset: true }),
    cursiva: await pdf.embedFont(fuentes.cursiva, { subset: true }),
    negrita: await pdf.embedFont(fuentes.negrita, { subset: true }),
  };
  const imgLogo = await pdf.embedJpg(logo);
  const imgFoto = await pdf.embedJpg(foto);
  const ladoLogo = 96, altoFoto = W * imgFoto.height / imgFoto.width;
  const altoCab = 16 + ladoLogo + 14 + altoFoto;

  for (const e of entradas) {
    const pg = pdf.addPage([W, H]);
    pg.drawImage(imgLogo, { x: (W - ladoLogo) / 2, y: H - 16 - ladoLogo, width: ladoLogo, height: ladoLogo });
    pg.drawImage(imgFoto, { x: 0, y: H - altoCab, width: W, height: altoFoto });
    let y = H - altoCab - 34;

    // Para / De / dedicatoria
    const centro = (t, f, tam, color = NEGRO) => { const w = f.widthOfTextAtSize(t, tam); pg.drawText(t, { x: (W - w) / 2, y, size: tam, font: f, color }); };
    const para = (pedido.para || '').trim(), de = (pedido.de || '').trim(), ded = (pedido.dedicatoria || '').trim();
    if (para || de) {
      const t = [para && `Para ${para}`, de && `de parte de ${de}`].filter(Boolean).join(', ');
      for (const l of partir(t, F.cursiva, 22, W - 2 * M)) { centro(l, F.cursiva, 22); y -= 28; }
      y += 4;
    }
    if (ded) {
      for (const l of partir(`«${ded}»`, F.cursiva, 14, W - 2 * M - 40).slice(0, 5)) { centro(l, F.cursiva, 14, GRIS); y -= 19; }
    }
    if (para || de || ded) {
      y -= 6;
      pg.drawLine({ start: { x: W / 2 - 40, y }, end: { x: W / 2 + 40, y }, thickness: 1, color: MARRON });
      y -= 26;
    } else y -= 4;

    // Columna izquierda: cómo usarla
    const xI = M, anchoI = W - 2 * M - 160;
    const top = y;
    const linea = (t, f = F.normal, tam = 12, color = NEGRO, sang = 0) => {
      for (const l of partir(t, f, tam, anchoI - sang)) { pg.drawText(l, { x: xI + sang, y, size: tam, font: f, color }); y -= tam + 3.5; }
    };
    const vineta = (t) => { pg.drawText('·', { x: xI, y, size: 14, font: F.negrita, color: MARRON }); linea(t, F.normal, 12, NEGRO, 12); y -= 1; };
    linea('Cómo usar tu entrada', F.negrita, 15); y -= 4;
    vineta(`Válida hasta el ${fechaES(e.valida_hasta)} para una persona adulta.`);
    vineta('Para nuestras catas en grupo de los sábados a las 12:00 (unas 2 horas).');
    vineta('Reserva tu fecha en reservas.torresfiloso.com: escanea el QR y la entrada ya va metida. O llámanos y te la apuntamos.');
    vineta('Visita en español o en inglés: avísanos al reservar.');
    vineta('Te recomendamos no llevar perfume, para disfrutar bien de la cata.');
    vineta('Avísanos de alergias e intolerancias (frutos secos, lactosa…).');

    // Columna derecha: número y QR
    const url = `https://reservas.torresfiloso.com/?entrada=${encodeURIComponent(e.codigo)}`;
    const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
    const n = qr.modules.size, lado = 112, celda = lado / n, xQ = W - M - lado, yQ = top - 22 - lado;
    const tNum = `ENTRADA Nº ${String(e.numero).padStart(4, '0')}`;
    pg.drawText(tNum, { x: xQ + (lado - F.normal.widthOfTextAtSize(tNum, 12)) / 2, y: top, size: 12, font: F.normal, color: NEGRO });
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (qr.modules.get(r, c)) pg.drawRectangle({ x: xQ + c * celda, y: yQ + (n - 1 - r) * celda, width: celda + 0.15, height: celda + 0.15, color: rgb(0, 0, 0) });
    }
    pg.drawText(e.codigo, { x: xQ + (lado - F.normal.widthOfTextAtSize(e.codigo, 10)) / 2, y: yQ - 14, size: 10, font: F.normal, color: GRIS });
    const yA = yQ - 22;

    // Contacto al pie
    y = Math.min(y, yA) - 6;
    pg.drawLine({ start: { x: M, y: y + 10 }, end: { x: W - M, y: y + 10 }, thickness: 0.6, color: MARRON });
    y -= 12;
    pg.drawText('Contacto', { x: M, y, size: 15, font: F.negrita, color: NEGRO }); y -= 17;
    const contacto = [
      '967 144 426 · WhatsApp 686 930 760 · hola@torresfiloso.com · @bodegastorresfiloso',
      'C/ Nueva, 9 · Villarrobledo (Albacete) · www.torresfiloso.com',
      'Horario: lunes a viernes de 10 a 14 h, sábados de 11 a 14 h',
      'Aparcamiento gratuito en Travesía de la Estación y en Calle Molino Nuevo',
    ];
    for (const l of contacto) { pg.drawText(l, { x: M, y, size: 11, font: F.normal, color: NEGRO }); y -= 15; }
    pg.drawText('Entrada válida para una sola visita y una persona adulta. No canjeable por dinero.', { x: M, y: Math.max(y - 2, 20), size: 9, font: F.cursiva, color: GRIS });
    if (y < 30) console.warn('vale: el contenido llega al borde', y);
  }
  return await pdf.save();
}
