// web/js/app-lock.js — قفل التطبيق على الجهاز ده (اختياري، مقفول افتراضياً).
// PIN (متخزن hash بـ PBKDF2 على الجهاز بس) و/أو البصمة/الوش (WebAuthn على الجهاز).
// ده قفل للجهاز (لو حد مسك الموبايل وهو مفتوح) — مش بديل للباسورد. ومحدش بيتقفل برّه:
// زرار «دخول بالباسورد» دايماً موجود، و5 محاولات PIN غلط = خروج عادي وتدخل بالباسورد.
const KEY = 'mowakkil_app_lock';
const IDLE_MS = 5 * 60 * 1000; // لو التطبيق فضل في الخلفية أكتر من 5 دقايق
const MAX_TRIES = 5;

const enc = s => new TextEncoder().encode(s);
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export function lockConfig() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}
const save = c => (c ? localStorage.setItem(KEY, JSON.stringify(c)) : localStorage.removeItem(KEY));
export const lockEnabled = () => !!(lockConfig()?.pin || lockConfig()?.cred);

export async function hashPin(pin, saltB64) {
  const salt = saltB64 ? unb64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc(String(pin)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' }, key, 256);
  return { hash: b64(bits), salt: b64(salt) };
}
export const validPin = p => /^\d{4,8}$/.test(String(p || ''));

export async function setPin(pin) {
  if (!validPin(pin)) throw new Error('الـ PIN لازم يكون من 4 لـ 8 أرقام');
  const h = await hashPin(pin);
  save({ ...(lockConfig() || {}), pin: h, tries: 0 });
}
export async function checkPin(pin) {
  const c = lockConfig();
  if (!c?.pin) return false;
  const h = await hashPin(pin, c.pin.salt);
  return h.hash === c.pin.hash;
}

export async function biometricAvailable() {
  try { return !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); }
  catch { return false; }
}
export async function enableBiometric(userLabel = 'مُوكِّل') {
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    rp: { name: 'مُوكِّل', id: location.hostname },
    user: { id: crypto.getRandomValues(new Uint8Array(16)), name: userLabel, displayName: userLabel },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
    timeout: 60000,
  } });
  if (!cred) throw new Error('ما اتفعّلتش');
  save({ ...(lockConfig() || {}), cred: b64(cred.rawId) });
}
async function biometricUnlock() {
  const c = lockConfig();
  const a = await navigator.credentials.get({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    allowCredentials: [{ type: 'public-key', id: unb64(c.cred), transports: ['internal'] }],
    userVerification: 'required', timeout: 60000,
  } });
  // الجهاز نفسه اتأكد من البصمة/الوش (userVerification: required) قبل ما يرجّع الرد
  return !!a && (new Uint8Array(a.response.authenticatorData)[32] & 0x04) !== 0;
}
export function disableLock() { save(null); }
export function disableBiometric() { const c = lockConfig(); if (c) { delete c.cred; save(c.pin ? c : null); } }

// ── شاشة القفل ──
let shown = false;
async function showLock(onLogout) {
  if (shown || !lockEnabled()) return;
  shown = true;
  const c = lockConfig();
  const el = document.createElement('div');
  el.id = 'app-lock';
  el.setAttribute('role', 'dialog');
  el.style.cssText = 'position:fixed;inset:0;z-index:99999;background:var(--bg,#0b1630);display:flex;align-items:center;justify-content:center;padding:20px';
  el.innerHTML = `
    <div class="card" style="max-width:340px;width:100%;text-align:center">
      <div style="font-size:34px">🔒</div>
      <h3 style="margin:6px 0 4px">التطبيق مقفول</h3>
      <p class="meta" style="margin:0 0 12px">افتحه عشان تكمل.</p>
      ${c.cred ? '<button class="btn btn-primary btn-block" id="al-bio">🔑 افتح بالبصمة</button>' : ''}
      ${c.pin ? `<input id="al-pin" type="password" inputmode="numeric" maxlength="8" autocomplete="off" placeholder="PIN" style="text-align:center;letter-spacing:6px;margin-top:10px">
        <button class="btn ${c.cred ? 'btn-ghost' : 'btn-primary'} btn-block" id="al-go" style="margin-top:8px">فتح</button>` : ''}
      <div id="al-st" class="status" style="min-height:20px"></div>
      <button class="gate-link" id="al-out" style="margin-top:6px">نسيت؟ دخول بالباسورد</button>
    </div>`;
  document.body.appendChild(el);
  const st = el.querySelector('#al-st');
  const done = () => { el.remove(); shown = false; const x = lockConfig(); if (x) { x.tries = 0; save(x); } };
  const out = () => { el.remove(); shown = false; disableLock(); onLogout(); };
  el.querySelector('#al-out').addEventListener('click', out);
  el.querySelector('#al-bio')?.addEventListener('click', async () => {
    try { if (await biometricUnlock()) done(); else st.textContent = 'ما اتأكدتش'; }
    catch { st.textContent = 'البصمة ما اشتغلتش — جرّب تاني أو استخدم الـ PIN'; }
  });
  const go = async () => {
    const inp = el.querySelector('#al-pin');
    if (await checkPin(inp.value)) return done();
    const x = lockConfig(); x.tries = (x.tries || 0) + 1; save(x);
    inp.value = '';
    if (x.tries >= MAX_TRIES) return out();
    st.textContent = `غلط — فاضل ${MAX_TRIES - x.tries} محاولات وبعدها هتدخل بالباسورد`;
  };
  el.querySelector('#al-go')?.addEventListener('click', go);
  el.querySelector('#al-pin')?.addEventListener('keypress', e => { if (e.key === 'Enter') go(); });
  (el.querySelector('#al-pin') || el.querySelector('#al-bio'))?.focus();
  if (c.cred && !c.pin) el.querySelector('#al-bio').click();
}

/** بيتنادى مرة بعد الدخول: بيقفل عند الفتح، وبعد 5 دقايق في الخلفية */
export function initAppLock(onLogout, now = true) {
  if (!lockEnabled()) return;
  if (now) showLock(onLogout);
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > IDLE_MS) showLock(onLogout);
  });
}

/** بعد الدخول بالباسورد على طول: من غير قفل دلوقتي، بس بيقفل لو التطبيق راح الخلفية 5 دقايق */
export const initAppLockLater = onLogout => initAppLock(onLogout, false);
