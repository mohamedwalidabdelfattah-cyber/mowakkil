// web/js/pay.js
// صفحة الدفع اليدوي

import { API_BASE, STORAGE_KEYS } from './config.js';
import { apiJson } from './api.js';

(function checkAuth() {
  const t = localStorage.getItem(STORAGE_KEYS.TOKEN);
  if (!t) {
    const urlParams = new URLSearchParams(window.location.search);
    const plan = urlParams.get('plan') || '';
    window.location.replace(plan ? `/signup?plan=${plan}` : '/signup');
  }
})();

// المكتب السعودي: تحويل بنكي دولي بالريال (لو بيانات الحساب متحطوطة في الإعدادات) + الدفع الأونلاين لو متفعّل،
// والواتساب دايماً موجود كاختيار. فودافون كاش وإنستاباي للمكاتب المصرية بس.
const IS_SA = localStorage.getItem('mowakkil_country') === 'SA';
const URLQ = new URLSearchParams(location.search);
// شهري أو سنوي (السنوي = سعر 10 شهور)
let selectedPeriod = URLQ.get('period') === 'yearly' ? 'yearly' : 'monthly';
const PLAN_NAMES = { starter: 'الأساسية', pro: 'الاحترافية', plus: 'المتقدمة', lifetime_basic: 'التأسيس (مدى الحياة)', lifetime_pro: 'المكتب المتكامل (مدى الحياة)' };
const SA_PRICES = { starter: [149, 1490], pro: [299, 2990], plus: [599, 5990] }; // [شهري، سنوي] — احتياطي لو الـ API ما ردّش
const periodLabel = (p) => (p === 'yearly' ? 'سنوي' : 'شهري');
const waMsg = (plan, period, price) => encodeURIComponent(`مرحباً، حابب أشترك في باقة ${PLAN_NAMES[plan] || plan} (${periodLabel(period)} · ${price} ر.س) لمكتبي في السعودية.`);
(function saudiOffice() {
  if (!IS_SA) return;
  const plan = SA_PRICES[URLQ.get('plan')] ? URLQ.get('plan') : 'pro';
  const name = PLAN_NAMES[plan];
  const price = SA_PRICES[plan][selectedPeriod === 'yearly' ? 1 : 0];
  const msg = waMsg(plan, selectedPeriod, price);
  const form = document.getElementById('pay-form');
  if (form) form.style.display = 'none'; // بيرجع يظهر لو التحويل البنكي متاح (saudiBankMode)
  const card = document.createElement('div');
  card.id = 'sa-card';
  card.className = 'card';
  card.style.cssText = 'margin-bottom:20px;text-align:center';
  card.innerHTML = `
    <div style="font-size:40px;margin-bottom:8px">🇸🇦</div>
    <h2 style="margin:0 0 6px" id="sa-plan-name">باقة ${name} · ${periodLabel(selectedPeriod)}</h2>
    <div style="font-size:30px;font-weight:900;margin:6px 0"><span id="sa-plan-price">${price.toLocaleString('en-US')}</span> <span style="font-size:16px">ر.س</span></div>
    <p class="meta" id="sa-pay-note" style="margin:0 0 16px">لتفعيل اشتراك مكتبك في السعودية، تواصل معنا على واتساب وسنرسل لك طريقة الدفع المناسبة ونفعّل الباقة فورًا.</p>
    <div id="sa-online-pay"></div>
    <a id="sa-wa" href="https://wa.me/201013917789?text=${msg}" target="_blank" rel="noopener" class="btn btn-primary" style="display:inline-block;text-decoration:none;padding:12px 28px">💬 اشترك عبر واتساب</a>`;
  form?.insertAdjacentElement('beforebegin', card);
  setupPaddle(plan, card).catch(() => {}); // لو الدفع الأونلاين مش متفعّل، يفضل زرار الواتساب زي ما هو
})();

// ============================================================
// الدفع الأونلاين (Paddle): بطاقة مدى/فيزا/ماستر، Apple Pay، Google Pay
// السعر في صفحة Paddle بالدولار (Paddle مش بيدعم الريال)، والضريبة بيحسبها Paddle
// ============================================================
async function loadPaddleJs() {
  if (window.Paddle) return window.Paddle;
  await new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.paddle.com/paddle/v2/paddle.js';
    s.onload = res; s.onerror = rej;
    document.head.appendChild(s);
  });
  return window.Paddle;
}

async function setupPaddle(plan, card) {
  const cfg = await fetch(API_BASE + '/api/paddle/config').then(r => r.json());
  if (!cfg?.enabled || !(cfg.plans || []).includes(plan)) return;

  const box = card.querySelector('#sa-online-pay');
  const note = card.querySelector('#sa-pay-note');
  const wa = card.querySelector('#sa-wa');
  note.textContent = 'ادفع أونلاين بالبطاقة أو Apple Pay، والباقة تتفعّل تلقائيًا أول ما الدفع يتم. المبلغ هيظهر في صفحة الدفع بالدولار الأمريكي.';
  wa.className = 'btn';
  wa.style.cssText = 'display:inline-block;text-decoration:none;padding:10px 20px;margin-top:10px';
  wa.textContent = '💬 أو اشترك عبر واتساب';
  box.innerHTML = `<button type="button" class="btn btn-primary" style="padding:12px 28px">💳 ادفع الآن (بطاقة / Apple Pay)</button>
    ${cfg.environment === 'sandbox' ? '<div class="meta" style="margin-top:6px">وضع تجربة — مفيش فلوس حقيقية بتتخصم</div>' : ''}`;
  const btn = box.querySelector('button');

  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      // fetch مباشر (مش apiJson) عشان الطلب ده ما يتحفظش في طابور "من غير نت"
      const r = await fetch(API_BASE + '/api/paddle/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + localStorage.getItem(STORAGE_KEYS.TOKEN) },
        body: JSON.stringify({ plan }),
      });
      const co = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(co.error || 'تعذّر بدء الدفع');
      const d = co.data || co;
      const Paddle = await loadPaddleJs();
      if (d.environment === 'sandbox') Paddle.Environment.set('sandbox');
      if (!window.__paddleInit) {
        Paddle.Initialize({
          token: d.client_token,
          eventCallback: (e) => {
            if (e?.name === 'checkout.completed') {
              note.textContent = '✅ تم الدفع. الباقة بتتفعّل خلال ثواني…';
              setTimeout(() => { location.href = '/'; }, 4000);
            }
          },
        });
        window.__paddleInit = true;
      }
      Paddle.Checkout.open({
        items: [{ priceId: d.price_id, quantity: 1 }],
        customData: d.custom_data,
        ...(d.email ? { customer: { email: d.email } } : {}),
        settings: { displayMode: 'overlay', locale: 'ar', allowLogout: false },
      });
    } catch (e) {
      note.textContent = '⚠️ ' + (e.message || 'تعذّر فتح صفحة الدفع، جرّب تاني أو تواصل معنا على واتساب');
    } finally {
      btn.disabled = false;
    }
  });
}

let paymentInfo = null;
let selectedPlan = null;
let selectedMethod = null;
let token = null;

document.addEventListener('DOMContentLoaded', async () => {
  token = localStorage.getItem(STORAGE_KEYS.TOKEN);
  if (!token) return;

  try {
    const data = await apiJson('/api/payment-requests/info');
    paymentInfo = data.data || data;
    // الأسعار الحقيقية من السيرفر (بتتعدّل من لوحة الإدارة): نحدّث بيها كارت السعودية بدل الاحتياطي المكتوب فوق
    for (const [k, v] of Object.entries(paymentInfo.plans || {})) {
      if (SA_PRICES[k] && v.price_sar > 0 && v.price_sar_year > 0) SA_PRICES[k] = [v.price_sar, v.price_sar_year];
    }
    if (IS_SA) {
      const p0 = SA_PRICES[URLQ.get('plan')] ? URLQ.get('plan') : 'pro';
      const amt = SA_PRICES[p0][selectedPeriod === 'yearly' ? 1 : 0];
      const pe = document.getElementById('sa-plan-price'); if (pe) pe.textContent = Number(amt).toLocaleString('en-US');
      const we = document.getElementById('sa-wa'); if (we) we.href = `https://wa.me/201013917789?text=${waMsg(p0, selectedPeriod, amt)}`;
      updateSaCard(); saudiBankMode();
    }
    renderPlans();
    renderMethods();
    await loadMyRequests();

    const urlParams = new URLSearchParams(window.location.search);
    const planFromUrl = urlParams.get('plan');
    if (planFromUrl && paymentInfo.plans[planFromUrl]) {
      selectedPlan = planFromUrl;
      const radio = document.querySelector(`input[name="plan"][value="${planFromUrl}"]`);
      if (radio) {
        radio.checked = true;
        radio.dispatchEvent(new Event('change'));
      }
    }
  } catch (e) {
    showStatus('⚠️ ' + e.message, 'bad');
  }
});

// ============================================================
// المكتب السعودي + التحويل البنكي متاح: نفس الفورم، بس بالريال وطريقة واحدة (تحويل بنكي دولي)
// ============================================================
function saudiBankMode() {
  if (!paymentInfo.bank_transfer?.enabled) return; // مقفول → يفضل كارت الواتساب بس
  const form = document.getElementById('pay-form');
  form.style.display = '';
  const note = document.getElementById('sa-pay-note');
  if (note) note.textContent = 'حوّل قيمة الباقة بالريال تحويل بنكي دولي على الحساب الموضّح بالأسفل، واكتب رقم العملية، ونفعّل الباقة بعد ما التحويل يوصل.';
  const wa = document.getElementById('sa-wa');
  if (wa) {
    wa.className = 'btn';
    wa.style.cssText = 'display:inline-block;text-decoration:none;padding:10px 20px;margin-top:10px';
    wa.textContent = '💬 عندك سؤال؟ كلّمنا واتساب';
  }
  const phone = document.getElementById('sender_phone');
  phone.required = false;
  phone.placeholder = '05xxxxxxxx';
  document.querySelector('label[for="sender_phone"]').textContent = 'رقم جوالك (اختياري)';
  document.querySelector('label[for="sender_name"]').textContent = 'اسم صاحب الحساب اللي حوّل منه';
  document.getElementById('sender_name').placeholder = 'الاسم زي ما هو في البنك';
  document.querySelector('label[for="transfer_ref"]').textContent = 'رقم العملية (المرجع) من إيصال التحويل *';
  document.getElementById('transfer_ref').required = true;
}

const bankLine = (label, value, copyable = false) => value ? `
  <div style="display:flex;justify-content:space-between;gap:10px;align-items:center;padding:6px 0;border-bottom:1px solid var(--border-soft)">
    <span style="color:var(--text-soft);font-size:13px">${label}</span>
    <span style="font-weight:800;font-family:var(--font-mono);direction:ltr;word-break:break-all">${esc(value)}
      ${copyable ? `<button type="button" class="btn btn-ghost btn-sm" data-copy="${esc(value)}" style="margin-inline-start:6px">📋</button>` : ''}</span>
  </div>` : '';

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ============================================================
// Render plans
// ============================================================
const useSar = () => IS_SA && paymentInfo?.bank_transfer?.enabled;
const fmt = (n) => Number(n).toLocaleString('en-US');
function planAmount(key, period = selectedPeriod) {
  const p = paymentInfo.plans[key];
  if (!p) return null;
  const y = period === 'yearly';
  return useSar() ? (y ? p.price_sar_year : p.price_sar) : (y ? p.price_year : p.price);
}
const curTxt = () => (useSar() ? 'ر.س' : 'ج');

function renderPlans() {
  const el = document.getElementById('plan-options');
  const plans = paymentInfo.plans || {};

  const toggle = `
    <div class="pay-period" role="radiogroup" aria-label="مدة الاشتراك">
      <button type="button" data-period="monthly" class="${selectedPeriod === 'monthly' ? 'active' : ''}">📅 شهري</button>
      <button type="button" data-period="yearly" class="${selectedPeriod === 'yearly' ? 'active' : ''}">🗓️ سنوي <span class="save-chip">وفّر شهرين</span></button>
    </div>`;

  el.innerHTML = toggle + Object.entries(plans).map(([key, p]) => {
    const yearly = selectedPeriod === 'yearly';
    const amount = planAmount(key);
    const monthly = planAmount(key, 'monthly');
    const saved = yearly && monthly ? monthly * 12 - amount : 0;
    return `
      <label class="pay-option ${key === selectedPlan ? 'selected' : ''}" data-plan="${key}">
        <input type="radio" name="plan" value="${key}" ${key === selectedPlan ? 'checked' : ''}>
        <div class="pay-option-body">
          <div class="pay-option-title">${p.name}</div>
          <div class="pay-option-price">${fmt(amount)} ${curTxt()} / ${yearly ? 'سنة' : 'شهر'}</div>
          ${saved > 0 ? `<div class="pay-option-save">وفّرت ${fmt(saved)} ${curTxt()} (شهرين مجاناً)</div>` : ''}
        </div>
      </label>
    `;
  }).join('');

  el.querySelectorAll('[data-period]').forEach(b => b.addEventListener('click', () => {
    selectedPeriod = b.dataset.period;
    renderPlans();
    updateInfoBox();
  }));

  el.querySelectorAll('input[name="plan"]').forEach(input => {
    input.addEventListener('change', () => {
      selectedPlan = input.value;
      el.querySelectorAll('.pay-option').forEach(o => {
        o.classList.toggle('selected', o.dataset.plan === selectedPlan);
      });
      updateInfoBox();
    });
  });
}

// كارت المكتب السعودي فوق: يتحدّث مع الباقة والمدة اللي اختارها
function updateSaCard() {
  if (!IS_SA || !selectedPlan) return;
  const n = document.getElementById('sa-plan-name');
  const pr = document.getElementById('sa-plan-price');
  const amount = useSar() ? planAmount(selectedPlan) : SA_PRICES[selectedPlan]?.[selectedPeriod === 'yearly' ? 1 : 0];
  if (n) n.textContent = `باقة ${PLAN_NAMES[selectedPlan] || selectedPlan} · ${periodLabel(selectedPeriod)}`;
  if (pr && amount != null) pr.textContent = fmt(amount);
  const wa = document.getElementById('sa-wa');
  if (wa && amount != null) wa.href = `https://wa.me/201013917789?text=${waMsg(selectedPlan, selectedPeriod, amount)}`;
}

// ============================================================
// Render methods
// ============================================================
function renderMethods() {
  const el = document.getElementById('method-options');
  const methods = IS_SA
    ? [{ key: 'bank_transfer', label: '🏦 تحويل بنكي دولي (بالريال)', enabled: paymentInfo.bank_transfer?.enabled }]
    : [
      { key: 'vodafone_cash', label: '📱 فودافون كاش', enabled: paymentInfo.vodafone_cash?.enabled },
      { key: 'instapay',      label: '⚡ إنستاباي',     enabled: paymentInfo.instapay?.enabled },
    ];

  el.innerHTML = methods.filter(m => m.enabled).map(m => `
    <label class="pay-option" data-method="${m.key}">
      <input type="radio" name="method" value="${m.key}">
      <div class="pay-option-body">
        <div class="pay-option-title">${m.label}</div>
      </div>
    </label>
  `).join('');

  el.querySelectorAll('input[name="method"]').forEach(input => {
    input.addEventListener('change', () => {
      selectedMethod = input.value;
      el.querySelectorAll('.pay-option').forEach(o => {
        o.classList.toggle('selected', o.dataset.method === selectedMethod);
      });
      updateInfoBox();
    });
  });
}

// ============================================================
// Update info box
// ============================================================
function updateInfoBox() {
  const box = document.getElementById('payment-info-box');
  const numEl = document.getElementById('pay-number');
  const nameEl = document.getElementById('pay-name');
  const copyBtn = document.getElementById('copy-number');
  updateSaCard();

  if (selectedPlan && selectedMethod === 'bank_transfer') {
    const bt = paymentInfo.bank_transfer;
    const price = fmt(planAmount(selectedPlan));
    numEl.innerHTML = `<div style="font-size:22px;margin-bottom:10px">${price} ر.س <span style="font-size:14px;font-weight:600">(${periodLabel(selectedPeriod)})</span></div>`;
    nameEl.innerHTML = `<div style="text-align:start;font-size:14px;margin-top:8px">
        ${bankLine('اسم المستفيد', bt.beneficiary)}
        ${bankLine('البنك', bt.bank_name)}
        ${bankLine('IBAN', bt.iban, true)}
        ${bankLine('SWIFT', bt.swift, true)}
      </div>
      <div style="text-align:start;margin-top:14px;padding:12px 14px;background:var(--surface,#fff);border:1px solid var(--border-soft);border-radius:12px;font-size:13.5px;line-height:1.8">
        <div style="font-weight:800;margin-bottom:4px">🧭 طريقة الدفع</div>
        <ol style="margin:0;padding-inline-start:20px">
          <li>من تطبيق بنكك (الراجحي، الأهلي، الرياض، الإنماء، أو أي بنك سعودي) اختر <b>«تحويل دولي»</b> ← <b>مصر</b> ← <b>حساب بنكي</b>.</li>
          <li>أضف المستفيد باسم المستفيد والآيبان والسويفت الموضحة أعلاه.</li>
          <li>حوّل <b>${price} ر.س</b>، واختر أن تكون الرسوم على حسابك (OUR) ليصل المبلغ كاملاً.</li>
          <li>اكتب رقم العملية من إيصال التحويل في الخانة بالأسفل واضغط «إرسال طلب التفعيل».</li>
        </ol>
        <div class="meta" style="margin-top:6px;font-size:12.5px">⏱️ يصل التحويل عادةً خلال يوم إلى يومي عمل، ونفعّل باقتك فور وصوله. لأي استفسار تواصل معنا عبر واتساب.</div>
      </div>`;
    copyBtn.style.setProperty('display', 'none', 'important'); // الستايل العام بيفرض inline-flex !important
    nameEl.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', () => {
      navigator.clipboard.writeText(b.dataset.copy).then(() => { showStatus('✅ اتنسخ', 'ok'); setTimeout(() => showStatus(''), 1500); });
    }));
    box.style.display = 'block';
  } else if (selectedPlan && selectedMethod) {
    const info = paymentInfo[selectedMethod];
    if (info) {
      copyBtn.style.removeProperty('display');
      numEl.textContent = info.number;
      nameEl.textContent = `${info.name ? '— ' + info.name + ' · ' : ''}المبلغ: ${fmt(planAmount(selectedPlan))} ج (${periodLabel(selectedPeriod)})`;
      box.style.display = 'block';
    }
  } else {
    box.style.display = 'none';
  }
}

// ============================================================
// Copy number
// ============================================================
document.getElementById('copy-number')?.addEventListener('click', () => {
  const num = document.getElementById('pay-number').textContent;
  navigator.clipboard.writeText(num).then(() => {
    showStatus('✅ اتنسخ', 'ok');
    setTimeout(() => showStatus(''), 1500);
  });
});

// ============================================================
// Submit
// ============================================================
document.getElementById('pay-form').addEventListener('submit', async (e) => {
  e.preventDefault();

  if (!selectedPlan) return showStatus('⚠️ اختار الباقة', 'bad');
  if (!selectedMethod) return showStatus('⚠️ اختار طريقة الدفع', 'bad');

  const sender_phone = document.getElementById('sender_phone').value.trim();
  const sender_name  = document.getElementById('sender_name').value.trim();
  const transfer_ref = document.getElementById('transfer_ref').value.trim();
  const notes        = document.getElementById('notes').value.trim();

  if (selectedMethod === 'bank_transfer') {
    if (!transfer_ref) return showStatus('⚠️ اكتب رقم العملية من إيصال التحويل', 'bad');
  } else if (!sender_phone) return showStatus('⚠️ اكتب رقم اللي حوّل', 'bad');

  const btn = document.getElementById('submit-btn');
  btn.disabled = true;
  btn.textContent = 'جاري الإرسال...';

  try {
    const res = await fetch(API_BASE + '/api/payment-requests', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'authorization': 'Bearer ' + token,
      },
      body: JSON.stringify({
        plan: selectedPlan,
        period: selectedPeriod,
        method: selectedMethod,
        sender_phone: sender_phone || null,
        sender_name: sender_name || null,
        transfer_ref: transfer_ref || null,
        notes: notes || null,
      }),
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'فشل الإرسال');

    document.getElementById('pay-form').style.display = 'none';
    document.getElementById('success-box').style.display = 'block';
    await loadMyRequests();

  } catch (err) {
    showStatus('⚠️ ' + err.message, 'bad');
    btn.disabled = false;
    btn.textContent = '📤 إرسال طلب التفعيل';
  }
});

// ============================================================
// Load my requests
// ============================================================
async function loadMyRequests() {
  const el = document.getElementById('my-requests');
  try {
    const list = await apiJson('/api/payment-requests/my');

    if (!list.length) {
      el.innerHTML = '<div class="empty">مفيش طلبات سابقة</div>';
      return;
    }

    const methodNames = { vodafone_cash: '📱 فودافون كاش', instapay: '⚡ إنستاباي', bank_transfer: '🏦 تحويل بنكي دولي' };
    const statusLabels = {
      pending:  '⏳ قيد المراجعة',
      approved: '✅ مقبول',
      rejected: '❌ مرفوض',
      cancelled: '↩️ ملغي',
    };

    el.innerHTML = list.map(r => `
      <div class="item" style="padding:12px 0;border-bottom:1px solid var(--border-soft)">
        <div class="top">
          <span class="name">${PLAN_NAMES[r.plan] || r.plan}${r.period === 'yearly' ? ' (سنوي)' : ''} — ${r.amount_egp} ${r.currency === 'SAR' ? 'ر.س' : 'ج'}</span>
          <span class="badge ${r.status === 'approved' ? 'active' : r.status === 'rejected' ? 'suspended' : 'trial'}">
            ${statusLabels[r.status] || r.status}
          </span>
        </div>
        <div class="meta" style="font-size:12.5px">
          ${methodNames[r.method] || r.method} · ${r.created_at?.slice(0, 16) || ''}
        </div>
        ${r.status === 'pending' ? `<button type="button" class="btn btn-ghost btn-sm" data-cancel-pr style="margin-top:6px;color:var(--danger)">↩️ إلغاء الطلب (لو اخترت باقة أو مدة غلط)</button>` : ''}
        ${r.rejection_reason ? `
          <div style="font-size:12px;color:var(--danger);margin-top:4px">
            السبب: ${esc(r.rejection_reason)}
          </div>
        ` : ''}
      </div>
    `).join('');
    el.querySelector('[data-cancel-pr]')?.addEventListener('click', async (ev) => {
      if (!confirm('متأكد إنك عايز تلغي طلب الدفع ده؟ لو كنت حوّلت فعلاً، ابعت طلب جديد ببيانات التحويل الصح.')) return;
      ev.target.disabled = true;
      try {
        const res = await fetch(API_BASE + '/api/payment-requests/my', { method: 'DELETE', headers: { authorization: 'Bearer ' + token } });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(j.error || 'تعذّر الإلغاء');
        showStatus('✅ اتلغى الطلب، تقدر تبعت طلب جديد', 'ok');
        document.getElementById('pay-form').style.display = '';
        document.getElementById('success-box').style.display = 'none';
        const btn = document.getElementById('submit-btn');
        btn.disabled = false; btn.textContent = '📤 إرسال طلب التفعيل';
        await loadMyRequests();
      } catch (err) { showStatus('⚠️ ' + err.message, 'bad'); ev.target.disabled = false; }
    });
  } catch (e) {
    el.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

// ============================================================
// Helpers
// ============================================================
function showStatus(msg, type = '') {
  const el = document.getElementById('pay-status');
  el.textContent = msg;
  el.className = 'status ' + type;
}