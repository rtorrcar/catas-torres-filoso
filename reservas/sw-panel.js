// Service worker del panel de reservas: recibe los avisos y abre la reserva al tocarlos.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {}); // sin caché: siempre la versión más nueva

self.addEventListener('push', (event) => {
  let d = { titulo: 'Reservas Torres Filoso', texto: 'Hay novedades en las reservas', url: './panel.html' };
  try { d = Object.assign(d, event.data.json()); } catch (e) {}
  event.waitUntil(self.registration.showNotification(d.titulo, {
    body: d.texto, icon: '../icon-192.png', badge: '../icon-192.png',
    data: { url: d.url }, vibrate: [200, 100, 200], requireInteraction: true
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data && event.notification.data.url || './panel.html', self.registration.scope).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((lista) => {
    for (const c of lista) { if (c.url.includes('panel.html')) { c.navigate(url); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});
