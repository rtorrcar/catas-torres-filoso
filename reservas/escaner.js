// Lector de códigos QR con la cámara del móvil (sin instalar nada).
// Uso: escanearQR({titulo, cancelar}).then(texto => ...)   → texto o null si se cancela
(function () {
  let jsqr = null;
  function cargarJsQR() {
    if (jsqr) return jsqr;
    jsqr = new Promise((ok, ko) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
      s.onload = () => ok(window.jsQR);
      s.onerror = () => { jsqr = null; ko(new Error('No se pudo cargar el lector')); };
      document.head.appendChild(s);
    });
    return jsqr;
  }

  window.escanearQR = function (op = {}) {
    return new Promise(async (resolver) => {
      const capa = document.createElement('div');
      capa.style.cssText = 'position:fixed;inset:0;background:#1c1a17;z-index:9999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:20px;color:#f6f1e8;font-family:inherit';
      const titulo = document.createElement('div');
      titulo.textContent = op.titulo || 'Apunta la cámara al código QR';
      titulo.style.cssText = 'font-size:20px;font-weight:600;text-align:center';
      const marco = document.createElement('div');
      marco.style.cssText = 'position:relative;width:min(86vw,420px);aspect-ratio:1;border-radius:18px;overflow:hidden;background:#000';
      const video = document.createElement('video');
      video.setAttribute('playsinline', ''); video.muted = true;
      video.style.cssText = 'width:100%;height:100%;object-fit:cover';
      const guia = document.createElement('div');
      guia.style.cssText = 'position:absolute;inset:14%;border:3px solid #f1e2d6;border-radius:14px';
      marco.append(video, guia);
      const msg = document.createElement('div');
      msg.style.cssText = 'font-size:16px;text-align:center;min-height:22px;color:#f1e2d6';
      const boton = document.createElement('button');
      boton.type = 'button';
      boton.textContent = op.cancelar || 'Cancelar';
      boton.style.cssText = 'font:inherit;font-size:18px;padding:12px 28px;border-radius:999px;border:0;background:#f6f1e8;color:#1c1a17;font-weight:600;cursor:pointer';
      capa.append(titulo, marco, msg, boton);
      document.body.appendChild(capa);

      let stream = null, vivo = true;
      const cerrar = (valor) => {
        if (!vivo) return; vivo = false;
        if (stream) stream.getTracks().forEach((t) => t.stop());
        capa.remove(); resolver(valor);
      };
      boton.onclick = () => cerrar(null);

      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      } catch (e) {
        msg.textContent = op.sinCamara || 'No se ha podido abrir la cámara. Revisa los permisos del navegador.';
        return;
      }
      video.srcObject = stream;
      await video.play().catch(() => {});

      let detector = null;
      if ('BarcodeDetector' in window) {
        try { detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch (e) { detector = null; }
      }
      let lector = null;
      if (!detector) { try { lector = await cargarJsQR(); } catch (e) { msg.textContent = e.message; } }
      const lienzo = document.createElement('canvas');
      const ctx = lienzo.getContext('2d', { willReadFrequently: true });

      const mirar = async () => {
        if (!vivo) return;
        try {
          if (video.readyState >= 2) {
            if (detector) {
              const r = await detector.detect(video);
              if (r.length && r[0].rawValue) return cerrar(r[0].rawValue);
            } else if (lector) {
              const w = video.videoWidth, h = video.videoHeight;
              const lado = Math.min(w, h, 720);
              lienzo.width = lado; lienzo.height = lado;
              ctx.drawImage(video, (w - Math.min(w, h)) / 2, (h - Math.min(w, h)) / 2, Math.min(w, h), Math.min(w, h), 0, 0, lado, lado);
              const img = ctx.getImageData(0, 0, lado, lado);
              const r = lector(img.data, lado, lado, { inversionAttempts: 'dontInvert' });
              if (r && r.data) return cerrar(r.data);
            }
          }
        } catch (e) {}
        setTimeout(mirar, 180);
      };
      mirar();
    });
  };
})();
