// admin/js/app.js — تشغيل لوحة الإدارة: الدخول ← /me ← التابات حسب الصلاحيات
import { saApiJson, login, getSAToken, clearSAToken, onAuthExpired } from './api.js';
import { start } from './views/superadmin.js';
import { installDialer } from './dial.js';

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
    clearSAToken();
    showLogin(e.status === 401 || e.status === 403 ? 'سجّل دخول تاني' : e.message);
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
    await login($('adm-email').value.trim(), $('adm-pass').value);
    $('adm-pass').value = '';
    await boot();
  } catch (err) {
    st.textContent = err.message || 'مش قادر يتصل بالسيرفر'; st.className = 'status bad';
  }
});

installDialer(); // أزرار «اتصل»/«واتساب» في كل الشاشات → فورم نتيجة المكالمة
document.addEventListener('adm-logout', () => { clearSAToken(); location.reload(); });

// PWA: تثبيت لوحة الإدارة كتطبيق لوحده بأيقونته
let deferred = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; $('adm-install').hidden = false; });
$('adm-install').addEventListener('click', async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('adm-install').hidden = true; });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

boot();
