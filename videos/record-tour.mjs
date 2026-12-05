// videos/record-tour.mjs
// بيسجّل فيديو شرح لكل صفحة من الجولة نفسها (وضع autoplay في web/js/tour.js):
// كارت عنوان ← الجولة بتمشي لوحدها بمؤشر وهمي وكتابة تجريبية ← كارت ختام. الناتج WebM 1280×720 في videos/.
//
// ⚠️ التسجيل على مكتب تجريبي محلي ببيانات وهمية بس — أبداً على الموقع الحي أو بيانات عملاء حقيقيين.
//
// التشغيل (3 خطوات):
//   1) السيرفر المحلي:  npx wrangler dev --local --port 8787 --var "JWT_SECRET:local-test-only" --var "ALLOWED_ORIGINS:http://localhost:3000"
//   2) الموقع المحلي:    npx serve web -l 3000
//   3) التسجيل:
//        $env:PUPPETEER_DIR="<فولدر فيه node_modules/puppeteer-core>"   (أو: npm i --no-save puppeteer-core)
//        $env:DEMO_EMAIL="..."; $env:DEMO_PASSWORD="..."              (حساب المكتب التجريبي المحلي)
//        node videos/record-tour.mjs                 ← كل الصفحات
//        node videos/record-tour.mjs cases agenda    ← صفحات معيّنة
//
// بيستخدم Chrome المتثبت على الجهاز (CHROME_PATH لو في مكان تاني)، ومش بيحفظ أي حاجة في النظام:
// الجولة بتفتح الفورم وتكتب بيانات تجريبية من غير ما تدوس حفظ.

import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const req = createRequire(process.env.PUPPETEER_DIR ? path.join(process.env.PUPPETEER_DIR, 'x.js') : import.meta.url);
const puppeteer = req('puppeteer-core');

const BASE = process.env.BASE || 'http://localhost:3000';
const API = process.env.API || 'http://localhost:8787';
if (!/^http:\/\/(localhost|127\.0\.0\.1)/.test(BASE) || !/^http:\/\/(localhost|127\.0\.0\.1)/.test(API)) {
  console.error('التسجيل على localhost بس (مكتب تجريبي).'); process.exit(1);
}
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const EMAIL = process.env.DEMO_EMAIL, PASSWORD = process.env.DEMO_PASSWORD;
if (!EMAIL || !PASSWORD) { console.error('حط DEMO_EMAIL و DEMO_PASSWORD للمكتب التجريبي المحلي.'); process.exit(1); }

// الصفحات بالترتيب (اسم الملف = اسم الصفحة)
const ALL = ['dashboard', 'cases', 'clients', 'agenda', 'fees', 'tasks', 'lawyers', 'search', 'money', 'money-expenses',
  'money-income', 'money-invoices', 'money-profit', 'accounting-journal', 'accounting-accounts', 'accounting-pl',
  'accounting-bs', 'reports', 'calc', 'team', 'settings', 'subscription', 'account'];
const views = process.argv.slice(2).length ? process.argv.slice(2) : ALL;

const login = await (await fetch(API + '/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
})).json();
if (!login.token) { console.error('الدخول فشل:', login.error || login); process.exit(1); }

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  protocolTimeout: 20 * 60 * 1000, // جولة القضايا لوحدها حوالي 6 دقايق
  defaultViewport: { width: 1280, height: 720 },
  args: ['--window-size=1280,720', '--auto-accept-this-tab-capture', '--autoplay-policy=no-user-gesture-required', '--lang=ar', '--hide-scrollbars'],
});
const page = await browser.newPage();
let chunks = [];
await page.exposeFunction('__recChunk', b64 => { chunks.push(Buffer.from(b64, 'base64')); });

await page.goto(BASE + '/?tour=autoplay', { waitUntil: 'networkidle2' });
await page.evaluate(({ token, role, office_id, name }) => {
  localStorage.setItem('mowakkil_token', token);
  localStorage.setItem('mowakkil_role', role);
  localStorage.setItem('mowakkil_office', String(office_id));
  localStorage.setItem('mowakkil_name', name || '');
}, login);
await page.goto(BASE + '/?tour=autoplay', { waitUntil: 'networkidle2' });
await page.waitForSelector('#view-host', { timeout: 20000 });
await new Promise(r => setTimeout(r, 2500));

for (const view of views) {
  const out = path.join(here, `${view}.webm`);
  console.log('🎬', view);
  chunks = [];
  const ok = await page.evaluate(async (view) => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const { showView } = await import('/js/router.js');
    const { TOURS } = await import('/js/tours.js');
    const { startTour, tourFor } = await import('/js/tour.js');
    if (!tourFor(view)) return 'no-tour';
    document.querySelectorAll('.modal-backdrop, .help-hint, .help-menu').forEach(e => e.remove());
    await showView(view);
    await sleep(2500);
    window.scrollTo(0, 0);

    // كارت العنوان والختام (فوق الصفحة)
    const card = (html) => {
      const c = document.createElement('div');
      c.setAttribute('data-no-msa', '');
      c.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:14px;background:linear-gradient(135deg,#0f1f3d,#1b2f57);color:#fff;font-family:inherit;text-align:center;padding:40px';
      c.innerHTML = html;
      document.body.appendChild(c);
      return c;
    };
    const title = (TOURS[view] || tourFor(view)).title || 'شرح الصفحة';

    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 30, width: 1280, height: 720 }, audio: false, preferCurrentTab: true,
    });
    const rec = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp9', videoBitsPerSecond: 3_000_000 });
    const done = new Promise(r => { rec.onstop = r; });
    rec.ondataavailable = async e => {
      if (!e.data.size) return;
      const buf = new Uint8Array(await e.data.arrayBuffer());
      let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      await window.__recChunk(btoa(s));
    };
    const intro = card(`<div style="font-size:22px;color:#d4af37;font-weight:700">مُوكِّل — نظام إدارة مكاتب المحاماة</div>
      <div style="font-size:44px;font-weight:800">${title}</div>`);
    rec.start(1000);
    await sleep(3000);
    intro.remove();
    await sleep(600);

    await startTour(view, { autoplay: true });

    const outro = card(`<div style="font-size:40px;font-weight:800">جرّب مُوكِّل مجاناً 15 يوم</div>
      <div style="font-size:22px;opacity:.9">الشرح ده موجود جوه النظام في كل صفحة: زرار <b style="color:#d4af37">▶ شرح</b> تحت، فوق زرار الواتساب</div>
      <div style="font-size:20px;color:#d4af37">mowakkil-2026.pages.dev</div>`);
    await sleep(4500);
    rec.stop();
    stream.getTracks().forEach(t => t.stop());
    await done;
    await sleep(1500); // آخر chunk يوصل
    outro.remove();
    return 'ok';
  }, view);
  if (ok !== 'ok') { console.log('   ⏭️', ok); continue; }
  await new Promise(r => setTimeout(r, 800));
  fs.writeFileSync(out, Buffer.concat(chunks));
  console.log('   ✅', path.basename(out), (fs.statSync(out).size / 1e6).toFixed(1) + ' MB');
}

await browser.close();
