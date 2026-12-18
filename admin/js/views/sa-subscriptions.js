// admin/js/views/sa-subscriptions.js
// تاب «💎 الاشتراكات»: حالة كل مكتب + فلاتر وأعداد + إجراءات (تفعيل باقة / مد التجربة / تاريخ النهاية / إيقاف / تشغيل)
// + زرار واتساب برسالة جاهزة حسب حالة المكتب. كل إجراء بيتسجل في سجل الاشتراك وبيوصل للعميل إشعار (لو اخترت).
import { saApiJson } from '../api.js';
import { esc, toast } from '../ui.js';
import { contactButtons } from '../dial.js';

const STATES = {
  trial:         { label: '🎁 تجربة شغالة',          cls: '' },
  trial_ending:  { label: '⏳ التجربة بتخلص (≤ 7 أيام)', cls: 'badge-warning' },
  trial_expired: { label: '🔒 التجربة خلصت',          cls: 'badge-danger' },
  paid:          { label: '✅ مشترك',                 cls: 'badge-success' },
  paid_ending:   { label: '💎 الاشتراك بيخلص قريب',   cls: 'badge-warning' },
  paid_expired:  { label: '⚠️ الاشتراك خلص',          cls: 'badge-danger' },
  lifetime:      { label: '♾️ مدى الحياة',            cls: 'badge-success' },
  suspended:     { label: '⛔ موقوف',                 cls: 'badge-danger' },
};
const ORDER = ['trial_ending', 'trial_expired', 'paid_ending', 'paid_expired', 'trial', 'paid', 'lifetime', 'suspended'];
// الأسعار بتتغيّر من «الباقات والأسعار» فمش مكتوبة هنا. مدى الحياة اتقفل للبيع الجديد: بيظهر بس للمكتب اللي مشترك فيه فعلاً
const PLANS = [
  ['starter', 'الأساسية'], ['pro', 'الاحترافية'], ['plus', 'المتقدمة'],
  ['lifetime_basic', 'التأسيس — مدى الحياة (مشتركين قدام)'], ['lifetime_pro', 'المكتب المتكامل — مدى الحياة (مشتركين قدام)'],
];

const arDate = (d) => { try { return new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'long', year: 'numeric', numberingSystem: 'latn' }).format(new Date(d)); } catch { return d ? String(d).slice(0, 10) : '—'; } };
const dayInput = (d) => { const t = new Date(d || Date.now()); return new Date(t.getTime() + 2 * 3600e3).toISOString().slice(0, 10); };

// الرسايل الجاهزة للعميل حسب حالته (بتتفتح في واتساب وتقدر تعدّلها قبل الإرسال)
export function messageFor(r) {
  const n = r.owner_name ? `أ/ ${r.owner_name}` : '';
  const d = r.end ? arDate(r.end) : '';
  switch (r.state) {
    case 'trial':
    case 'trial_ending':
      return `أهلاً ${n} 👋\nمعاك فريق مُوكِّل. تجربتك المجانية بتخلص يوم ${d}${r.days ? ` (فاضل ${r.days} يوم)` : ''}.\nعشان شغلك ما يقفش وكل قضاياك وجلساتك تفضل زي ما هي، تقدر تشترك من صفحة «الاشتراك» في التطبيق — والدفع فودافون كاش أو إنستاباي.\nلو عندك أي سؤال أو محتاج مساعدة في حاجة، أنا معاك 🙏`;
    case 'trial_expired':
      return `أهلاً ${n} 👋\nتجربة مُوكِّل المجانية خلصت${d ? ` يوم ${d}` : ''} — وبياناتك كلها محفوظة ومفيش حاجة اتمسحت.\nتقدر تفعّل اشتراكك من صفحة «الاشتراك» وتكمّل شغلك على طول. ولو محتاج كام يوم كمان تجرّب، قولّي وأنا أمدّهالك.`;
    case 'paid_ending':
      return `أهلاً ${n} 👋\nاشتراكك في مُوكِّل (الباقة ${r.plan_label}) بيخلص يوم ${d}.\nتقدر تجدّد من صفحة «الاشتراك» — التجديد بيبدأ من آخر يوم في اشتراكك الحالي، فمش هتخسر ولا يوم. شكراً لثقتك 🙏`;
    case 'paid_expired':
      return `أهلاً ${n} 👋\nاشتراكك في مُوكِّل خلص${d ? ` يوم ${d}` : ''}. بياناتك محفوظة — جدّد من صفحة «الاشتراك» عشان شغلك يفضل ماشي، ولو فيه أي مشكلة في الدفع كلّمني هنا.`;
    case 'paid':
    case 'lifetime':
      return `أهلاً ${n} ✅\nاتفعّل اشتراكك في مُوكِّل — الباقة ${r.plan_label}${r.end ? ` لحد ${d}` : ' (مدى الحياة)'}.\nشكراً لثقتك 🙏 لو احتجت أي حاجة أو عندك اقتراح، أنا معاك.`;
    default:
      return `أهلاً ${n}، معاك فريق مُوكِّل.`;
  }
}

let DATA = null;
let filter = { state: '', q: '' };

export async function mountSubscriptions(host, { canManage = false } = {}) {
  host.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>';
  try { DATA = await saApiJson('/api/superadmin/subscriptions'); }
  catch (e) { host.innerHTML = `<div class="empty">تعذر تحميل الاشتراكات: ${esc(e.message)}</div>`; return; }
  draw(host, canManage);
}

function draw(host, canManage) {
  const c = DATA.counts || {};
  const total = DATA.rows.length;
  host.innerHTML = `
    <div class="section-header" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
      <h3 style="margin:0">💎 الاشتراكات</h3>
      <input class="input" data-q placeholder="ابحث باسم المكتب أو صاحبه..." style="max-width:240px" value="${esc(filter.q)}">
    </div>
    <p class="meta" style="line-height:1.8;margin:6px 0 12px">
      العميل بيوصله تذكير لوحده قبل نهاية التجربة بـ 3 أيام ويوم، وقبل نهاية الاشتراك بأسبوع و3 أيام ويوم، وإنت بيوصلك ملخص كل يوم الصبح.
      ${DATA.enforce_paid_expiry ? 'الاشتراك المدفوع اللي يخلص بيتقفل بعد 3 أيام سماح.' : '<b>الاشتراك المدفوع اللي يخلص لسه مش بيتقفل لوحده</b> (التجربة بس اللي بتتقفل) — بيظهر هنا «الاشتراك خلص» عشان تتابعه.'}
    </p>
    <div class="sa-sub-chips" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">
      <button class="btn btn-sm ${filter.state ? 'btn-ghost' : 'btn-primary'}" data-state="">الكل (${total})</button>
      ${ORDER.filter(k => c[k]).map(k => `<button class="btn btn-sm ${filter.state === k ? 'btn-primary' : 'btn-ghost'}" data-state="${k}">${STATES[k].label} (${c[k]})</button>`).join('')}
    </div>
    <div data-list></div>`;
  host.querySelectorAll('[data-state]').forEach(b => b.addEventListener('click', () => { filter.state = b.dataset.state; draw(host, canManage); }));
  const q = host.querySelector('[data-q]');
  q.addEventListener('input', () => { filter.q = q.value; drawList(host, canManage); });
  drawList(host, canManage);
}

function drawList(host, canManage) {
  const q = filter.q.trim().toLowerCase();
  const rows = DATA.rows
    .filter(r => !filter.state || r.state === filter.state)
    .filter(r => !q || `${r.name} ${r.owner_name || ''} ${r.id}`.toLowerCase().includes(q))
    .sort((a, b) => (ORDER.indexOf(a.state) - ORDER.indexOf(b.state)) || (new Date(a.end || 8e15) - new Date(b.end || 8e15)));
  const box = host.querySelector('[data-list]');
  if (!rows.length) { box.innerHTML = '<div class="empty">مفيش مكاتب بالحالة دي</div>'; return; }
  box.innerHTML = rows.slice(0, 300).map(r => `
    <div class="item" style="padding:12px 0;border-bottom:1px solid var(--border)" data-row="${r.id}">
      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center">
        <div>
          <strong style="cursor:pointer" data-open="${r.id}">${esc(r.name)}</strong>
          <span class="meta"> · #${r.id}${r.country === 'SA' ? ' · 🇸🇦' : ''}</span>
          ${r.pending_request ? '<span class="badge badge-warning" style="margin-inline-start:6px">💳 طلب دفع مستني</span>' : ''}
        </div>
        <span class="badge ${STATES[r.state]?.cls || ''}">${STATES[r.state]?.label || r.state}</span>
      </div>
      <div class="meta" style="margin-top:4px;line-height:1.8">
        ${r.state.startsWith('trial') ? 'التجربة' : 'الباقة ' + esc(r.plan_label)}
        ${r.end ? ` · ${r.state.endsWith('expired') ? 'خلصت' : 'لحد'} ${esc(arDate(r.end))}` : r.state === 'lifetime' ? ' · من غير تاريخ نهاية' : ''}
        ${r.days != null && r.days > 0 ? ` · فاضل ${r.days} يوم` : r.days != null && r.days < 0 ? ` · من ${-r.days} يوم` : ''}
        ${r.state === 'suspended' && r.suspended_reason ? ` · السبب: ${esc(r.suspended_reason)}` : ''}
        ${r.owner_name ? ` · 👤 ${esc(r.owner_name)}` : ''}
        · 🧑‍💼 ${r.assigned_name ? esc(r.assigned_name) : 'مش متوزّع'}${r.next_followup_at ? ` · 🔔 متابعة ${esc(arDate(r.next_followup_at))}` : ''}
      </div>
      <div class="adm-actions" style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap;align-items:center">
        ${r.owner_phone ? contactButtons({ phone: r.owner_phone, country: r.country, officeId: r.id, officeName: r.name, name: r.owner_name, waText: messageFor(r) }, { compact: true }) : r.contact_hidden ? '<span class="meta">🔒 التليفون مخفي</span>' : ''}
        ${canManage ? `<button class="btn btn-ghost btn-sm" data-manage="${r.id}">🎛️ إدارة الاشتراك</button>` : ''}
      </div>
    </div>`).join('') + (rows.length > 300 ? `<div class="meta" style="padding:10px 0">بيظهر أول 300 — استخدم البحث أو الفلاتر</div>` : '');
  box.querySelectorAll('[data-manage]').forEach(b => b.addEventListener('click', () => openManage(Number(b.dataset.manage), host, canManage)));
  box.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => document.dispatchEvent(new CustomEvent('adm-open-office', { detail: Number(b.dataset.open) }))));
}

function openManage(id, host, canManage) {
  const r = DATA.rows.find(x => x.id === id);
  if (!r) return;
  document.getElementById('sa-sub-modal')?.remove();
  const m = document.createElement('div');
  m.id = 'sa-sub-modal';
  m.className = 'modal-overlay show';
  const isPaid = ['paid', 'paid_ending', 'paid_expired', 'lifetime'].includes(r.state);
  m.innerHTML = `
    <div class="modal-card" style="max-width:500px">
      <div class="modal-header" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
        <h3 style="margin:0">🎛️ اشتراك ${esc(r.name)}</h3>
        <button class="icon-btn" data-close>✕</button>
      </div>
      <div class="meta" style="margin-bottom:12px;line-height:1.8">
        الحالة: <b>${STATES[r.state]?.label || r.state}</b>${r.end ? ` · ${esc(arDate(r.end))}` : ''}
      </div>

      <div class="card" style="background:var(--gray-50);margin-bottom:10px">
        <h4 style="margin:0 0 8px;font-size:14px">✅ تفعيل باقة</h4>
        <select class="select" data-plan>${PLANS.filter(([k]) => !/^lifetime_/.test(k) || r.plan === k).map(([k, l]) => `<option value="${k}" ${r.plan === k && isPaid ? 'selected' : k === 'starter' && !isPaid ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap;align-items:center" data-period>
          <select class="select" data-days style="max-width:150px">
            <option value="30">شهر (اشتراك شهري)</option><option value="365">سنة (اشتراك سنوي)</option><option value="90">3 شهور</option><option value="180">6 شهور</option>
            <option value="until">لحد تاريخ…</option>
          </select>
          <input type="date" class="input" data-until style="max-width:170px" hidden min="${dayInput()}">
        </div>
        <div class="meta" style="margin-top:6px">المدة بتبدأ من النهارده، أو من نهاية اشتراكه الحالي لو لسه شغال (التجديد مش بيضيّع أيام).</div>
        <button class="btn btn-primary btn-block" style="margin-top:8px" data-do="activate">✅ فعّل</button>
      </div>

      <div class="card" style="background:var(--gray-50);margin-bottom:10px">
        <h4 style="margin:0 0 8px;font-size:14px">📅 المدة</h4>
        ${isPaid ? '' : `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
          ${[3, 7, 14, 30].map(n => `<button class="btn btn-ghost btn-sm" data-extend="${n}">+${n} يوم تجربة</button>`).join('')}
        </div>`}
        ${r.state === 'lifetime' ? '<div class="meta">مدى الحياة — ملهاش تاريخ نهاية</div>' : `
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
          <span class="meta">${isPaid ? 'نهاية الاشتراك' : 'نهاية التجربة'}:</span>
          <input type="date" class="input" data-end style="max-width:170px" min="${dayInput()}" value="${r.end && new Date(r.end) > new Date() ? dayInput(r.end) : ''}">
          <button class="btn btn-ghost btn-sm" data-do="set_end">💾 حفظ التاريخ</button>
        </div>`}
      </div>

      <div class="card" style="background:var(--gray-50);margin-bottom:10px">
        <h4 style="margin:0 0 8px;font-size:14px">⛔ إيقاف / تشغيل</h4>
        <input class="input" data-reason placeholder="سبب الإيقاف (بيظهر في السجل)">
        <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">
          <button class="btn btn-ghost btn-sm" data-do="suspend" style="color:var(--danger)">⛔ إيقاف</button>
          <button class="btn btn-ghost btn-sm" data-do="resume" style="color:var(--success)">▶️ تشغيل تاني</button>
        </div>
      </div>

      <label style="display:flex;gap:8px;align-items:center;font-size:13.5px;margin-top:4px">
        <input type="checkbox" data-notify checked> ابعت للعميل إشعار في التطبيق وعلى موبايله
      </label>
    </div>`;
  document.body.appendChild(m);
  m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) m.remove(); });
  const days = m.querySelector('[data-days]'), until = m.querySelector('[data-until]'), plan = m.querySelector('[data-plan]');
  const syncPeriod = () => { m.querySelector('[data-period]').hidden = /^lifetime_/.test(plan.value); until.hidden = days.value !== 'until'; };
  days.addEventListener('change', syncPeriod); plan.addEventListener('change', syncPeriod); syncPeriod();

  const run = async (body, btn) => {
    body.notify = m.querySelector('[data-notify]').checked;
    if (btn) btn.disabled = true;
    try {
      await saApiJson(`/api/superadmin/offices/${id}/subscription`, { method: 'POST', body: JSON.stringify(body) });
      toast('✅ تم', 'ok');
      m.remove();
      await mountSubscriptions(host, { canManage });
    } catch (e) { toast(e.message, 'bad'); if (btn) btn.disabled = false; }
  };
  m.querySelector('[data-do="activate"]').addEventListener('click', (e) => {
    const b = { action: 'activate', plan: plan.value };
    if (days.value === 'until') { if (!until.value) return toast('اختار التاريخ', 'bad'); b.until = until.value; }
    else b.days = Number(days.value);
    if (!confirm(`تفعيل ${plan.selectedOptions[0].textContent} لمكتب ${r.name}؟`)) return;
    run(b, e.currentTarget);
  });
  m.querySelectorAll('[data-extend]').forEach(btn => btn.addEventListener('click', () => run({ action: 'extend_trial', days: Number(btn.dataset.extend) }, btn)));
  m.querySelector('[data-do="set_end"]')?.addEventListener('click', (e) => {
    const v = m.querySelector('[data-end]').value;
    if (!v) return toast('اختار التاريخ', 'bad');
    run({ action: 'set_end', date: v }, e.currentTarget);
  });
  m.querySelector('[data-do="suspend"]').addEventListener('click', (e) => {
    if (!confirm(`إيقاف مكتب ${r.name}؟ مش هيقدر يستخدم التطبيق لحد ما تشغّله تاني.`)) return;
    run({ action: 'suspend', reason: m.querySelector('[data-reason]').value }, e.currentTarget);
  });
  m.querySelector('[data-do="resume"]').addEventListener('click', (e) => run({ action: 'resume' }, e.currentTarget));
}
