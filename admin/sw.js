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
