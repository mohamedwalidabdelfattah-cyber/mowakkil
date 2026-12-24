// admin/js/views/sa-my2fa.js — «🛡️ التحقق بخطوتين» لحسابي في لوحة الإدارة (اختياري).
// بعد التفعيل، الدخول بيطلب كود من تطبيق المصادقة مع الباسورد. أكواد الاسترجاع بتظهر مرة واحدة.
import { saApiJson } from '../api.js';
import { toast } from '../ui.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function openMy2fa() {
  document.getElementById('adm-my2fa-modal')?.remove();
  const md = document.createElement('div');
  md.id = 'adm-my2fa-modal'; md.className = 'modal-overlay show';
  md.innerHTML = `<div class="modal-card" style="max-width:460px">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><h3 style="margin:0">🛡️ التحقق بخطوتين لحسابي</h3><button class="icon-btn" data-x type="button" aria-label="إغلاق">✕</button></div>
    <div data-body>جاري التحميل…</div><div class="status" data-st></div>
  </div>`;
  document.body.appendChild(md);
  md.addEventListener('click', (e) => { if (e.target === md || e.target.closest('[data-x]')) md.remove(); });
  render(md);
}

async function render(md) {
  const body = md.querySelector('[data-body]'), st = md.querySelector('[data-st]');
  const bad = m => { st.className = 'status bad'; st.textContent = m; };
  st.textContent = '';
  let s;
  try { s = await saApiJson('/api/superadmin/me/2fa'); } catch (e) { body.textContent = e.message; return; }
  body.innerHTML = `
    <p class="meta" style="line-height:1.8;margin:0 0 10px">مع الباسورد، الدخول للوحة هيطلب كود 6 أرقام من تطبيق زي Google Authenticator على موبايلك. كده لو حد عرف الباسورد مش هيقدر يدخل.</p>
    ${s.enabled ? `
      <b>✅ متفعّل</b> <span class="meta">· أكواد الاسترجاع الباقية: ${Number(s.recovery_left)}</span>
      <label class="label" style="margin-top:12px" for="m2-rc">أكواد استرجاع جديدة؟ اكتب الكود الحالي من التطبيق</label>
      <input class="input" id="m2-rc" inputmode="numeric" maxlength="6" dir="ltr" style="text-align:center;letter-spacing:4px">
      <button class="btn btn-ghost btn-sm" data-rc style="margin-top:6px">🔄 اعمل أكواد جديدة (القديمة هتبطل)</button>
      <label class="label" style="margin-top:12px" for="m2-pw">عشان توقفه، اكتب الباسورد</label>
      <input class="input" id="m2-pw" type="password" dir="ltr" autocomplete="current-password">
      <button class="btn btn-ghost btn-sm" data-off style="margin-top:6px">إيقاف التحقق بخطوتين</button>`
    : '<b>مقفول</b><div style="margin-top:10px"><button class="btn btn-primary" data-start>ابدأ التفعيل</button></div>'}`;
  body.querySelector('[data-off]')?.addEventListener('click', async () => {
    try { await saApiJson('/api/superadmin/me/2fa/disable', { method: 'POST', body: JSON.stringify({ password: body.querySelector('#m2-pw').value }) }); toast('اتوقف التحقق بخطوتين', 'ok'); render(md); }
    catch (e) { bad(e.message); }
  });
  body.querySelector('[data-rc]')?.addEventListener('click', async () => {
    try { const r = await saApiJson('/api/superadmin/me/2fa/recovery', { method: 'POST', body: JSON.stringify({ code: body.querySelector('#m2-rc').value }) }); showCodes(md, r.recovery_codes); }
    catch (e) { bad(e.message); }
  });
  body.querySelector('[data-start]')?.addEventListener('click', async () => {
    let d;
    try { d = await saApiJson('/api/superadmin/me/2fa/setup', { method: 'POST', body: '{}' }); } catch (e) { return bad(e.message); }
    const key = d.secret.match(/.{1,4}/g).join(' ');
    body.innerHTML = `
      <ol style="line-height:2;padding-inline-start:20px;margin:6px 0">
        <li>افتح تطبيق المصادقة ← إضافة حساب ← «إدخال مفتاح الإعداد».</li>
        <li>${/Android|iPhone|iPad/i.test(navigator.userAgent) ? `<a class="btn btn-ghost btn-sm" href="${esc(d.uri)}">📲 افتح في التطبيق</a> أو ` : ''}اكتب المفتاح ده:
          <div style="direction:ltr;text-align:center;font-family:var(--font-mono,monospace);font-size:16px;letter-spacing:2px;background:var(--gray-50,#f4f4f6);border-radius:10px;padding:8px;margin:6px 0;user-select:all">${esc(key)}</div></li>
        <li>اكتب الكود اللي ظهر:</li>
      </ol>
      <input class="input" id="m2-code" inputmode="numeric" maxlength="6" dir="ltr" style="text-align:center;letter-spacing:4px">
      <button class="btn btn-primary" data-enable style="margin-top:8px;width:100%">تأكيد وتفعيل</button>`;
    body.querySelector('[data-enable]').addEventListener('click', async () => {
      try { const r = await saApiJson('/api/superadmin/me/2fa/enable', { method: 'POST', body: JSON.stringify({ code: body.querySelector('#m2-code').value }) }); showCodes(md, r.recovery_codes); }
      catch (e) { bad(e.message); }
    });
  });
}

function showCodes(md, codes) {
  const body = md.querySelector('[data-body]');
  body.innerHTML = `
    <p style="line-height:1.8;margin:0 0 8px"><b>احفظ أكواد الاسترجاع دي دلوقتي</b> في مكان آمن بعيد عن الموبايل. كل كود بيدخّلك مرة واحدة لو ضيّعت الموبايل. <b>مش هتظهر تاني.</b></p>
    <div style="direction:ltr;display:grid;grid-template-columns:repeat(2,1fr);gap:6px;font-family:var(--font-mono,monospace);background:var(--gray-50,#f4f4f6);border-radius:10px;padding:10px;user-select:all">${codes.map(c => `<span>${esc(c)}</span>`).join('')}</div>
    <div style="display:flex;gap:8px;margin-top:10px"><button class="btn btn-ghost btn-sm" data-copy>📋 نسخ</button><button class="btn btn-primary btn-sm" data-done>حفظتهم</button></div>
    <p class="meta" style="font-size:12px;margin-top:8px">ولو ضاع الموبايل والأكواد: مالك تاني في اللوحة، أو الاسترجاع من حساب Cloudflare.</p>`;
  body.querySelector('[data-copy]').addEventListener('click', async () => { try { await navigator.clipboard.writeText(codes.join('\n')); toast('📋 اتنسخت', 'ok'); } catch { toast('انسخهم بإيدك', 'bad'); } });
  body.querySelector('[data-done]').addEventListener('click', () => render(md));
}
