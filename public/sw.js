/**
 * PayControl Enterprise - Service Worker (Web Push VAPID RFC 8291/8292)
 * Recibe notificaciones push del servidor y las muestra en el Centro de
 * Notificaciones de Windows / Android / macOS incluso con la pestaña cerrada.
 */
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

async function checkAndNotifyDueToday(force = false) {
  try {
    const res = await fetch('/api/debts/due-today', { cache: 'no-store' });
    if (!res.ok) return;
    const json = await res.json();
    const list = Array.isArray(json.data) ? json.data : [];
    if (list.length === 0) return;

    const total = list.reduce((acc, d) => acc + (Number(d.amount) || 0), 0);
    const title = list.length === 1
      ? `⚠️ PayControl: Deuda vence HOY (${list[0].provider})`
      : `⚠️ PayControl: ${list.length} deudas vencen HOY`;

    const body = list.length === 1
      ? `Importe: S/ ${Number(list[0].amount).toFixed(2)} • Recibo: ${list[0].receiptCode || '-'} • Vence hoy ${json.today}.`
      : `Total por vencer hoy (${json.today}): S/ ${total.toFixed(2)} (${list.map(d => d.provider).slice(0, 3).join(', ')}${list.length > 3 ? '...' : ''}).`;

    await self.registration.showNotification(title, {
      body,
      icon: '/assets/logo.jpg',
      badge: '/assets/logo.jpg',
      tag: force ? `paycontrol-due-today-${Date.now()}` : `paycontrol-due-today-${json.today}`,
      renotify: true,
      requireInteraction: true,
      silent: false,
      vibrate: [200, 100, 200],
      data: { url: '/', count: list.length, date: json.today }
    });
  } catch (err) {
    // Ignore transient offline errors
  }
}

// EVENTO WEB PUSH REAL DEL SERVIDOR (funciona con la pestaña cerrada)
self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let payload = null;
    if (event.data) {
      try {
        payload = event.data.json();
      } catch {
        try {
          payload = { title: 'PayControl Alerta', body: event.data.text() };
        } catch {
          payload = null;
        }
      }
    }

    if (payload && payload.title) {
      await self.registration.showNotification(payload.title, {
        body: payload.body || 'Tienes deudas pendientes que vencen hoy.',
        icon: '/assets/logo.jpg',
        badge: '/assets/logo.jpg',
        tag: payload.tag || `paycontrol-push-${Date.now()}`,
        renotify: true,
        requireInteraction: true,
        silent: false,
        vibrate: [200, 100, 200],
        data: { url: payload.url || '/', count: payload.count || 0, date: payload.today || '' }
      });
      return;
    }

    // Si el push llegó vacío, consultar las deudas que vencen hoy al servidor
    await checkAndNotifyDueToday(true);
  })());
});

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'paycontrol-due-check') {
    event.waitUntil(checkAndNotifyDueToday(false));
  }
});

self.addEventListener('message', (event) => {
  const msg = event.data || {};
  if (msg.type === 'CHECK_DUE_TODAY') {
    event.waitUntil(checkAndNotifyDueToday(!!msg.force));
  } else if (msg.type === 'SHOW_CUSTOM_NOTIFICATION') {
    event.waitUntil(
      self.registration.showNotification(msg.title || 'PayControl Alerta', {
        body: msg.body || '',
        icon: '/assets/logo.jpg',
        badge: '/assets/logo.jpg',
        tag: msg.tag || `paycontrol-${Date.now()}`,
        renotify: true,
        requireInteraction: true,
        silent: false,
        vibrate: [200, 100, 200],
        data: { url: '/' }
      })
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});
