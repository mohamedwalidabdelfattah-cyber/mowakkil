// web/js/security-settings.js — كروت «الأمان» في «حسابي»: قفل التطبيق على الجهاز ده، والتحقق بخطوتين (للمدير).
// الاتنين اختياريين ومقفولين افتراضياً.
import { apiJson, getRole } from './api.js';
import { esc, toast } from './ui.js';
import { lockConfig, setPin, validPin, biometricAvailable, enableBiometric, disableBiometric, disableLock } from './app-lock.js';

export async function mountSecurity(host) {
  const wrap = document.createElement('div');
  host.appendChild(wrap);
  wrap.innerHTML = `<div class="card" id="sec-lock"></div>${getRole() === 'admin' ? '<div class="card" id="sec-2fa"></div>' : ''}`;
  renderLock(wrap.querySelector('#sec-lock'));
  if (getRole() === 'admin') render2fa(wrap.querySelector('#sec-2fa'));
}

// ── قفل التطبيق ──
async function renderLock(el) {
  const c = lockConfig();
  const bio = await biometricAvailable();
  el.innerHTML = `
    <h3>🔒 قفل التطبيق على الجهاز ده</h3>
    <p class="meta" style="margin:0 0 10px;line-height:1.8">لو حد مسك موبايلك وهو مفتوح، مش هيقدر يفتح موكّل غير بالـ PIN${bio ? ' أو البصمة' : ''}.
      بيقفل لما تفتح التطبيق، ولو فضل في الخلفية أكتر من 5 دقايق. ولو نسيت الـ PIN، تدخل بالباسورد عادي.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <b>${c?.pin || c?.cred ? '✅ متفعّل' : 'مقفول'}</b>
      ${c?.pin ? '<span class="badge">PIN</span>' : ''}${c?.cred ? '<span class="badge">بصمة</span>' : ''}
    </div>
    <div class="row" style="margin-top:8px">
      <div><label>${c?.pin ? 'غيّر الـ PIN' : 'PIN جديد'} (4 لـ 8 أرقام)</label><input id="sl-pin" type="password" inputmode="numeric" maxlength="8" autocomplete="new-password"></div>
      <div><label>اكتبه تاني</label><input id="sl-pin2" type="password" inputmode="numeric" maxlength="8" autocomplete="new-password"></div>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
      <button class="btn btn-primary btn-sm" id="sl-save">💾 ${c?.pin ? 'غيّر الـ PIN' : 'فعّل بالـ PIN'}</button>
      ${bio ? (c?.cred ? '<button class="btn btn-ghost btn-sm" id="sl-bio-off">شيل البصمة</button>' : '<button class="btn btn-ghost btn-sm" id="sl-bio">🔑 ضيف البصمة / الوش</button>') : ''}
      ${c ? '<button class="btn btn-ghost btn-sm" id="sl-off">إيقاف القفل</button>' : ''}
    </div>
    <div class="status" id="sl-st"></div>`;
  const st = el.querySelector('#sl-st');
  el.querySelector('#sl-save').addEventListener('click', async () => {
    const a = el.querySelector('#sl-pin').value, b = el.querySelector('#sl-pin2').value;
    if (!validPin(a)) { st.textContent = 'الـ PIN لازم يكون من 4 لـ 8 أرقام'; st.className = 'status bad'; return; }
    if (a !== b) { st.textContent = 'الرقمين مش زي بعض'; st.className = 'status bad'; return; }
    await setPin(a); toast('🔒 القفل اتفعّل على الجهاز ده', 'ok'); renderLock(el);
  });
  el.querySelector('#sl-bio')?.addEventListener('click', async () => {
    try { await enableBiometric(localStorage.getItem('mowakkil_name') || 'مُوكِّل'); toast('🔑 البصمة اتضافت', 'ok'); renderLock(el); }
    catch { st.textContent = 'ما اتفعّلتش — جرّب تاني، أو استخدم الـ PIN'; st.className = 'status bad'; }
  });
  el.querySelector('#sl-bio-off')?.addEventListener('click', () => { disableBiometric(); renderLock(el); });
  el.querySelector('#sl-off')?.addEventListener('click', () => { disableLock(); toast('القفل اتشال من الجهاز ده', 'ok'); renderLock(el); });
}

// ── التحقق بخطوتين ──
async function render2fa(el) {
  let s;
  try { s = await apiJson('/api/auth/2fa/status', { skipCache: true }); } catch { el.remove(); return; }
  el.innerHTML = `
    <h3>🔐 التحقق بخطوتين (لمدير المكتب)</h3>
    <p class="meta" style="margin:0 0 10px;line-height:1.8">مع الباسورد، الدخول هيطلب كود 6 أرقام من تطبيق زي Google Authenticator أو Microsoft Authenticator على موبايلك.
      كده لو حد عرف الباسورد، برضه مش هيقدر يدخل. اختياري، وتقدر توقفه في أي وقت.</p>
    ${s.enabled
      ? `<b>✅ متفعّل</b> <span class="meta">· أكواد الاسترجاع الباقية: ${s.recovery_left}</span>
         <label style="margin-top:10px">عشان توقفه، اكتب الباسورد</label><input id="tf-pw" type="password" autocomplete="current-password">
         <button class="btn btn-ghost btn-sm" id="tf-off" style="margin-top:8px">إيقاف التحقق بخطوتين</button>
         <details style="margin-top:10px"><summary style="cursor:pointer">🔄 أكواد استرجاع جديدة (لو ضاعوا أو خلصوا)</summary>
           <label style="margin-top:8px">اكتب الكود الحالي من التطبيق</label>
           <input id="tf-rc-code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="123456" style="text-align:center;letter-spacing:4px;direction:ltr">
           <button class="btn btn-ghost btn-sm" id="tf-rc" style="margin-top:8px">اعمل أكواد جديدة (القديمة هتبطل)</button>
         </details>`
      : '<button class="btn btn-primary btn-sm" id="tf-start">ابدأ التفعيل</button>'}
    <div id="tf-body"></div><div class="status" id="tf-st"></div>`;
  const st = el.querySelector('#tf-st');
  const bad = m => { st.textContent = m; st.className = 'status bad'; };
  el.querySelector('#tf-off')?.addEventListener('click', async () => {
    try { await apiJson('/api/auth/2fa/disable', { method: 'POST', body: JSON.stringify({ password: el.querySelector('#tf-pw').value }) }); toast('اتوقف التحقق بخطوتين', 'ok'); render2fa(el); }
    catch (e) { bad(e.message); }
  });
  el.querySelector('#tf-rc')?.addEventListener('click', async () => {
    try {
      const r = await apiJson('/api/auth/2fa/recovery', { method: 'POST', body: JSON.stringify({ code: el.querySelector('#tf-rc-code').value }) });
      showCodes(el, r.recovery_codes);
    } catch (e) { bad(e.message); }
  });
  el.querySelector('#tf-start')?.addEventListener('click', async () => {
    let d;
    try { d = await apiJson('/api/auth/2fa/setup', { method: 'POST', body: '{}' }); } catch (e) { return bad(e.message); }
    const key = d.secret.match(/.{1,4}/g).join(' ');
    el.querySelector('#tf-body').innerHTML = `
      <ol style="line-height:2;padding-inline-start:20px;margin:10px 0">
        <li>نزّل تطبيق مصادقة (Google Authenticator أو Microsoft Authenticator).</li>
        <li>${/Android|iPhone|iPad/i.test(navigator.userAgent) ? `<a class="btn btn-ghost btn-sm" href="${esc(d.uri)}">📲 افتح في التطبيق</a> أو ` : ''}ضيف حساب ← «إدخال مفتاح الإعداد» واكتب المفتاح ده:
          <div style="direction:ltr;text-align:center;font-family:var(--font-mono,monospace);font-size:16px;letter-spacing:2px;background:var(--gray-50);border-radius:10px;padding:8px;margin:6px 0;user-select:all">${esc(key)}</div></li>
        <li>اكتب الكود اللي ظهر في التطبيق:</li>
      </ol>
      <input id="tf-code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="123456" style="text-align:center;letter-spacing:4px;direction:ltr">
      <button class="btn btn-primary btn-sm" id="tf-enable" style="margin-top:8px">تأكيد وتفعيل</button>`;
    el.querySelector('#tf-start').remove();
    el.querySelector('#tf-enable').addEventListener('click', async () => {
      try {
        const r = await apiJson('/api/auth/2fa/enable', { method: 'POST', body: JSON.stringify({ code: el.querySelector('#tf-code').value }) });
        showCodes(el, r.recovery_codes);
      } catch (e) { bad(e.message); }
    });
  });
}

function showCodes(el, codes) {
  const text = codes.join('\n');
  el.innerHTML = `
    <h3>✅ أكواد الاسترجاع</h3>
    <p style="line-height:1.8;margin:0 0 8px"><b>احفظ أكواد الاسترجاع دي دلوقتي</b> (اكتبها في ورقة أو صوّرها واحفظها في مكان آمن). لو ضيّعت الموبايل، كل كود منهم بيدخّلك مرة واحدة. <b>مش هتظهر تاني.</b></p>
    <div style="direction:ltr;display:grid;grid-template-columns:repeat(2,1fr);gap:6px;font-family:var(--font-mono,monospace);background:var(--gray-50);border-radius:10px;padding:10px;user-select:all">${codes.map(c => `<span>${esc(c)}</span>`).join('')}</div>
    <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
      <button class="btn btn-ghost btn-sm" id="tf-copy">📋 نسخ</button>
      <button class="btn btn-primary btn-sm" id="tf-done">حفظتهم</button>
    </div>
    <p class="meta" style="font-size:12px;margin-top:8px">ولو ضيّعت الموبايل والأكواد كمان، كلّم الدعم الفني واتساب، وبعد التأكد من شخصيتك هيوقفوه مع باسورد جديد.</p>`;
  el.querySelector('#tf-copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(text); toast('📋 اتنسخت', 'ok'); } catch { toast('حدّدهم وانسخهم بإيدك', 'bad'); } });
  el.querySelector('#tf-done').addEventListener('click', () => render2fa(el));
}
