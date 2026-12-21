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
    const dueToday = Array.isArray(json.data) ? json.data : [];
    const overdue = Array.isArray(json.overdue) ? json.overdue : [];
    const allPending = Array.isArray(json.allPending) ? json.allPending : [...overdue, ...dueToday];
    const urgent = [...overdue, ...dueToday];
    if (urgent.length === 0 && (!force || allPending.length === 0)) return;

    const totalUrgent = urgent.reduce((acc, d) => acc + (Number(d.amount) || 0), 0);
    const totalPending = allPending.reduce((acc, d) => acc + (Number(d.amount) || 0), 0);
    let title = '';
    let body = '';
    if (overdue.length > 0 && dueToday.length > 0) {
      title = `🚨 PayControl: ${overdue.length} atrasada(s) y ${dueToday.length} vence(n) HOY`;
      body = `Urgente: S/ ${totalUrgent.toFixed(2)} (${urgent.map(d => d.provider).slice(0, 3).join(', ')}${urgent.length > 3 ? '...' : ''}).`;
    } else if (overdue.length > 0) {
      title = overdue.length === 1
        ? `🚨 PayControl: Deuda ATRASADA (${overdue[0].provider})`
        : `🚨 PayControl: ${overdue.length} deudas ATRASADAS`;
      body = overdue.length === 1
        ? `Venció el ${overdue[0].dueDate} • Importe: S/ ${Number(overdue[0].amount).toFixed(2)} • Recibo: ${overdue[0].receiptCode || '-'}.`
        : `Total atrasado: S/ ${totalUrgent.toFixed(2)} (${overdue.map(d => d.provider).slice(0, 3).join(', ')}${overdue.length > 3 ? '...' : ''}).`;
    } else if (dueToday.length > 0) {
      title = dueToday.length === 1
        ? `⚠️ PayControl: Deuda vence HOY (${dueToday[0].provider})`
        : `⚠️ PayControl: ${dueToday.length} deudas vencen HOY`;
      body = dueToday.length === 1
        ? `Importe: S/ ${Number(dueToday[0].amount).toFixed(2)} • Recibo: ${dueToday[0].receiptCode || '-'} • Vence hoy ${json.today}.`
        : `Total por vencer hoy (${json.today}): S/ ${totalUrgent.toFixed(2)} (${dueToday.map(d => d.provider).slice(0, 3).join(', ')}${dueToday.length > 3 ? '...' : ''}).`;
    } else {
      title = `📋 PayControl: ${allPending.length} deuda(s) pendiente(s) por pagar`;
      body = `Total pendiente: S/ ${totalPending.toFixed(2)} (${allPending.map(d => d.provider).slice(0, 3).join(', ')}${allPending.length > 3 ? '...' : ''}).`;
    }

    await self.registration.showNotification(title, {
      body,
      icon: '/assets/logo.jpg',
      badge: '/assets/logo.jpg',
      tag: force ? `paycontrol-due-${Date.now()}` : `paycontrol-due-${json.today}`,
      renotify: true,
      requireInteraction: true,
      silent: false,
      vibrate: [200, 100, 200],
      data: { url: '/', count: urgent.length || allPending.length, date: json.today }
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
