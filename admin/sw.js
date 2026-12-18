// admin/sw.js — service worker بسيط: يخلّي اللوحة قابلة للتثبيت.
// مفيش كاش لبيانات الـ API (بيانات عملاء)، والملفات بتتجاب من الشبكة الأول.
const CACHE = 'mowakkil-admin-v1';
const SHELL = ['/', '/index.html', '/admin.css', '/icons/icon-192.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // الـ API على دومين تاني: مالناش دعوة بيه
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok && SHELL.includes(u.pathname)) { const c = r.clone(); caches.open(CACHE).then(cc => cc.put(e.request, c)); }
    return r;
  }).catch(() => caches.match(e.request)));
});

// إشعارات الجهاز (مهام الفريق وتنبيهات التجديد) — بتتعرض دايماً (الآيفون بيلغي الاشتراك لو الإشعار ماظهرش)
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: 'مُوكِّل', body: event.data?.text() || '' }; }
  event.waitUntil(self.registration.showNotification(data.title || 'مُوكِّل', {
    body: data.body || '', tag: data.tag || 'mowakkil-admin', renotify: true,
    icon: '/icons/icon-192.png', lang: 'ar', dir: 'rtl', data: { link: data.link || '' },
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = event.notification.data?.link || '';
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) { try { await w.focus(); if (link) w.postMessage({ type: 'mowakkil-admin:go', link }); return; } catch {} }
    await self.clients.openWindow('/' + link);
  })());
});
