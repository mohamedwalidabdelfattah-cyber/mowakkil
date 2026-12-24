// admin/js/app.js — تشغيل لوحة الإدارة: الدخول ← /me ← التابات حسب الصلاحيات
import { saApiJson, login, loginSecondStep, getSAToken, clearSAToken, onAuthExpired } from './api.js';
import { start } from './views/superadmin.js';
import { installDialer } from './dial.js';
import { installClientCard } from './views/sa-clients.js';
import { installHelp } from './help.js';

const $ = (id) => document.getElementById(id);

function showLogin(msg = '') {
  $('adm-app').hidden = true;
  $('adm-login').hidden = false;
  $('adm-status').textContent = msg;
  $('adm-status').className = msg ? 'status bad' : 'status';
  setTimeout(() => $('adm-email')?.focus(), 50);
}

async function boot() {
  if (!getSAToken()) return showLogin();
  try {
    const me = await saApiJson('/api/superadmin/me');
    $('adm-login').hidden = true;
    $('adm-app').hidden = false;
    await start(me);
  } catch (e) {
    // بنخرج بس لو السيرفر قال إن الجلسة مش صالحة. أي عطل تاني (نت، ملف ماتحمّلش) مايمسحش الدخول
    const auth = e.status === 401 || e.status === 403;
    if (auth) clearSAToken();
    showLogin(auth ? 'سجّل دخول تاني' : 'حصلت مشكلة في الفتح، جرّب تحدّث الصفحة: ' + (e.message || ''));
  }
}

let expired = false;
onAuthExpired(() => {
  if (expired) return;
  expired = true;
  clearSAToken();
  location.reload();
});

$('adm-login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const st = $('adm-status');
  st.textContent = 'جاري الدخول...'; st.className = 'status';
  try {
    const d = await login($('adm-email').value.trim(), $('adm-pass').value);
    $('adm-pass').value = '';
    if (d?.need_2fa) { st.textContent = ''; return askCode(d.ticket); }
    await boot();
  } catch (err) {
    st.textContent = err.message || 'مش قادر يتصل بالسيرفر'; st.className = 'status bad';
  }
});

// التحقق بخطوتين: خانة الكود تحت فورم الدخول
function askCode(ticket) {
  $('adm-2fa')?.remove();
  const st = $('adm-status');
  const box = document.createElement('form');
  box.id = 'adm-2fa';
  box.style.marginTop = '14px';
  box.innerHTML = `
    <label class="label" for="adm-2fa-code">🔐 كود التحقق (6 أرقام من تطبيق المصادقة)</label>
    <input id="adm-2fa-code" class="input" inputmode="numeric" autocomplete="one-time-code" maxlength="11" dir="ltr" style="text-align:center;letter-spacing:4px" required>
    <button class="btn btn-primary btn-block" type="submit" style="margin-top:10px">تأكيد</button>
    <p class="meta" style="font-size:12.5px;margin-top:8px">ضيّعت الموبايل؟ اكتب واحد من أكواد الاسترجاع مكان الكود.</p>`;
  st.before(box);
  $('adm-2fa-code').focus();
  box.addEventListener('submit', async (e) => {
    e.preventDefault();
    st.textContent = 'جاري التأكد...'; st.className = 'status';
    try { await loginSecondStep(ticket, $('adm-2fa-code').value.trim()); box.remove(); st.textContent = ''; await boot(); }
    catch (err) { st.textContent = err.message; st.className = 'status bad'; if (err.expired) box.remove(); }
  });
}

installDialer(); // أزرار «اتصل»/«واتساب» في كل الشاشات → فورم نتيجة المكالمة
installClientCard(); // «ملف العميل» من أي شاشة
installHelp(); // زرار «شرح» للموظفين
document.addEventListener('adm-logout', () => { clearSAToken(); location.reload(); });

// PWA: تثبيت لوحة الإدارة كتطبيق لوحده بأيقونته
// زرار «📲 تنزيل التطبيق» بيظهر في صفحة الدخول وجوه اللوحة (للموظفين) طول ما اللوحة مفتوحة من المتصفح مش من التطبيق المتثبّت.
// أندرويد/كروم/إيدج: بيفتح نافذة التثبيت على طول. آيفون (مفيهوش نافذة تثبيت): بيظهر الخطوات.
let deferred = null;
const installed = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
const syncInstallButtons = () => {
  document.querySelectorAll('#adm-install, [data-adm-install]').forEach(b => { b.hidden = installed(); });
};
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; syncInstallButtons(); });
window.addEventListener('appinstalled', () => { deferred = null; syncInstallButtons(); });
new MutationObserver(syncInstallButtons).observe(document.body, { childList: true, subtree: true });
syncInstallButtons();

function showInstallHelp() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const steps = ios
    ? ['افتح اللوحة من <b>Safari</b> (مش من جوه واتساب أو تطبيق تاني)', 'اضغط زرار المشاركة <b>⬆️</b> تحت', 'اختار <b>«إضافة إلى الشاشة الرئيسية»</b> ← «إضافة»']
    : ['افتح اللوحة من <b>Chrome</b> أو <b>Edge</b>', 'اضغط القايمة <b>⋮</b> فوق', 'اختار <b>«تثبيت التطبيق»</b> أو «إضافة إلى الشاشة الرئيسية»'];
  document.getElementById('adm-install-help')?.remove();
  const m = document.createElement('div');
  m.id = 'adm-install-help';
  m.className = 'modal-overlay show';
  m.innerHTML = `<div class="modal-card" style="max-width:420px">
      <div class="modal-header" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
        <h3 style="margin:0">📲 تنزيل تطبيق الإدارة</h3><button class="icon-btn" data-close>✕</button>
      </div>
      <ol style="line-height:2;margin:0;padding-inline-start:20px">${steps.map(s => `<li>${s}</li>`).join('')}</ol>
      <p class="meta" style="margin-top:12px;line-height:1.8">بعدها هتلاقي أيقونة «إدارة موكّل» على الشاشة، تفتح على طول من غير متصفح، وتوصلك عليها الإشعارات.</p>
      <button class="btn btn-ghost btn-block" style="margin-top:10px" data-copy>🔗 انسخ رابط اللوحة</button>
    </div>`;
  document.body.appendChild(m);
  m.addEventListener('click', async (e) => {
    if (e.target === m || e.target.closest('[data-close]')) m.remove();
    if (e.target.closest('[data-copy]')) { try { await navigator.clipboard.writeText(location.origin); e.target.textContent = '✅ اتنسخ'; } catch {} }
  });
}
document.addEventListener('click', async (e) => {
  if (!e.target.closest('#adm-install, [data-adm-install]')) return;
  if (deferred) { deferred.prompt(); await deferred.userChoice; deferred = null; syncInstallButtons(); }
  else showInstallHelp();
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
// ضغطة على إشعار الجهاز والصفحة مفتوحة: نروح للصفحة المطلوبة
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'mowakkil-admin:go' && /^#\/[\w/-]*$/.test(e.data.link || '')) location.hash = e.data.link; });

boot();
