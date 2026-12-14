/**
 * PayControl Enterprise - Service Worker
 * Permite notificaciones nativas en el dispositivo (Windows / Android / macOS)
 * para deudas que vencen el día actual sin necesidad de entrar al sistema ni al correo.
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
      vibrate: [200, 100, 200],
      data: { url: '/', count: list.length, date: json.today }
    });
  } catch (err) {
    // Ignore transient offline errors
  }
}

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

