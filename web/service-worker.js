// service-worker.js — مُوكِّل
//
// ⚠️ مش محتاج تغيّر أي رقم إصدار يدوي بعد كل تعديل:
//  - الكود (HTML / JS / CSS / manifest): من الشبكة الأول دايماً، والنسخة المحفوظة بس لو مفيش إنترنت.
//    → أي deploy جديد بيوصل للمستخدم من أول تحميل للصفحة.
//  - الصور والخطوط: من المحفوظ فوراً، وبتتحدث في الخلفية (stale-while-revalidate).
//  - مفيش إعادة تحميل تلقائية للصفحة، ومفيش تحميل مسبق لملفات تقيلة.
//
// غيّر CACHE_PREFIX بس لو غيّرت طريقة التخزين نفسها (نادر جداً).

const CACHE_PREFIX = 'mowakkil-v2';
const CODE_CACHE = `${CACHE_PREFIX}-code`;
const ASSET_CACHE = `${CACHE_PREFIX}-assets`;
// لو الملف محفوظ عندنا ومستنيين الشبكة أكتر من كده → بنفتح بالمحفوظ (الأبلكيشن كان بيبان معلّق على نت الموبايل الضعيف).
// الملفات لسه بتتحدث من الشبكة في الخلفية، فالنسخة الجديدة بتوصل في الفتحة اللي بعدها.
const NETWORK_TIMEOUT_MS = 1500;

// مكتبات الأجندة والرسوم: بتتحفظ من أول تثبيت عشان الأجندة تفتح من غير نت حتى لو اتفتحت أول مرة أوفلاين
const PRECACHE_LIBS = [
  'https://cdn.jsdelivr.net/npm/@toast-ui/calendar@2.1.3/dist/toastui-calendar.min.js',
  'https://cdn.jsdelivr.net/npm/@toast-ui/calendar@2.1.3/dist/toastui-calendar.min.css',
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js',
  'https://cdn.sheetjs.com/xlsx-0.20.2/package/dist/xlsx.full.min.js', // تصدير Excel من غير نت
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  // الصفحة الرئيسية + مكتبات الأجندة (لو فشل التحميل مش بيوقف التثبيت)
  event.waitUntil(Promise.all([
    caches.open(CODE_CACHE).then(c => c.add('/').catch(() => {})),
    caches.open(`${CACHE_PREFIX}-libs`).then(c => Promise.all(PRECACHE_LIBS.map(u =>
      fetch(u, { mode: 'cors' }).then(r => (r.ok ? c.put(u, r) : null)).catch(() => {})))),
  ]));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => !k.startsWith(CACHE_PREFIX)).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const isCode = (url, req) =>
  req.mode === 'navigate' || /\.(html|js|mjs|css|webmanifest|json)$/.test(url.pathname) || url.pathname === '/';
const isAsset = url => /\.(png|jpe?g|webp|svg|ico|gif|woff2?|ttf)$/.test(url.pathname);

function networkFirst(req, event) {
  return new Promise((resolve) => {
    let settled = false;
    const fromCache = () => caches.match(req).then(r => r || (req.mode === 'navigate' ? caches.match('/') : null));
    const timer = setTimeout(async () => {
      const cached = await fromCache();
      if (cached && !settled) { settled = true; resolve(cached); }
    }, NETWORK_TIMEOUT_MS);

    const net = fetch(req).then(res => {
      clearTimeout(timer);
      // النسخة لازم تتاخد قبل ما الرد يروح للصفحة (بعدها الـ body بيبقى اتقرا)
      const copy = (res && res.ok && res.type === 'basic') ? res.clone() : null;
      const saved = copy ? caches.open(CODE_CACHE).then(c => c.put(req, copy)).catch(() => {}) : null;
      if (!settled) { settled = true; resolve(res); }
      return saved;
    });
    // لو فتحنا بالمحفوظ، تحميل النسخة الجديدة بيكمّل في الخلفية لحد ما يتحفظ
    event?.waitUntil(net.catch(() => {}));
    net.catch(async () => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      resolve((await fromCache()) || new Response('أنت غير متصل بالإنترنت', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } }));
    });
  });
}

function staleWhileRevalidate(req) {
  return caches.open(ASSET_CACHE).then(cache => cache.match(req).then(cached => {
    const network = fetch(req).then(res => {
      if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
      return res;
    }).catch(() => cached);
    return cached || network;
  }));
}

const LIB_CACHE = `${CACHE_PREFIX}-libs`;
function cacheFirst(req) {
  return caches.open(LIB_CACHE).then(cache => cache.match(req).then(cached => cached || fetch(req).then(res => {
    // opaque (no-cors) أو ok — الاتنين ينفع يتخزنوا
    if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone()).catch(() => {});
    return res;
  })));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // مكتبات CDN بإصدار ثابت (التقويم، الرسوم البيانية...) → من المحفوظ الأول عشان الأجندة تشتغل من غير نت.
  // الإصدار مكتوب في الرابط (@2.1.3) فمش بتتغير — تحديث الإصدار = رابط جديد.
  if (url.hostname === 'cdn.jsdelivr.net' && /@\d/.test(url.pathname)) { event.respondWith(cacheFirst(req)); return; }
  if (url.hostname === 'cdn.sheetjs.com' && /xlsx-\d/.test(url.pathname)) { event.respondWith(cacheFirst(req)); return; }

  // API، ملف الـ APK، ملفات التحقق، وأي دومين خارجي تاني → المتصفح يتصرف عادي
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/downloads/') || url.pathname.startsWith('/.well-known/')) return;

  if (isAsset(url)) { event.respondWith(staleWhileRevalidate(req)); return; }
  if (isCode(url, req)) { event.respondWith(networkFirst(req, event)); return; }
});

// ============================================================
// إشعارات الجهاز (Web Push): بتوصل حتى لو التطبيق مقفول
// السيرفر بيبعت { title, body, link, tag } مشفّرة (worker/services/push-digest.js)
// ============================================================
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: 'مُوكِّل', body: event.data?.text() || '' }; }
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // الجرس اللي جوه التطبيق بيتحدث لو مفتوح
    wins.forEach(w => w.postMessage({ type: 'mowakkil:push', data }));
    // الإشعار بيتعرض دايماً: الآيفون (Safari) بيلغي اشتراك الجهاز لو وصله push ومتعرضش إشعار،
    // وكروم بيعرض بداله "الموقع اتحدّث في الخلفية". وكمان النافذة ممكن تكون "مفتوحة" والموبايل مقفول.
    await self.registration.showNotification(data.title || 'مُوكِّل', {
      body: data.body || '',
      tag: data.tag || 'mowakkil',
      renotify: true,
      icon: '/assets/app/icon-192.png',
      lang: 'ar', dir: 'rtl',
      data: { link: data.link || '' },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = event.notification.data?.link || '';
  const url = '/' + (link ? '?open=' + encodeURIComponent(link) : '');
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find(w => new URL(w.url).origin === self.location.origin);
    if (win) {
      await win.focus().catch(() => {});
      win.postMessage({ type: 'mowakkil:open', link });
      return;
    }
    await self.clients.openWindow(url);
  })());
});

// المتصفح جدّد مفاتيح الاشتراك → نسجّل الجديد (الصفحة هتبعته للسيرفر أول ما تفتح)
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then(wins => wins.forEach(w => w.postMessage({ type: 'mowakkil:resubscribe' }))));
});
