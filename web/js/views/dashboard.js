// web/js/views/dashboard.js
// الصفحة الرئيسية — كل حاجة بأقل ضغطات:
// كارت الترحيب (زي ما هو) ← إجراءات سريعة ← «يومك» (جلسات النهارده + المواعيد العاجلة) ← «محتاج انتباهك»
// ← أرقام بتتضغط ← آخر حاجات فتحتها. كل الأعداد من طلب واحد: /api/home.
// الرسوم المالية اتنقلت لـ «الإدارة المالية» (web/js/finance-performance.js).

import { apiJson, hasFeature, fetchSubscription, getToken, getRole } from '../api.js';
import { esc, fmtMoney, skeleton, cur } from '../ui.js';
import { icon } from '../icons.js';
import { openWhatsAppComposer, openTomorrowReminders } from '../whatsapp.js';
import { fmtDay, isSaudi } from '../country.js';
import { can, canView } from '../access.js';
import { mountProSlider } from '../pro-slider.js';
import { setFirstRun } from '../first-run.js';
import { recentItems } from '../recent.js';
import { isCompany } from '../org.js';

// آخر بيانات اتعرضت: الرجوع للرئيسية بيظهر فوراً وبعدين بيتحدث في الخلفية
const lastData = new Map();
const cacheKey = () => getToken().slice(-16);

export async function render(host) {
  const key = cacheKey();
  const cached = lastData.get(key);
  if (cached) paint(host, cached);
  else host.innerHTML = `
    <div class="card">${skeleton(2, 'card')}</div>
    <div class="card">${skeleton(3, 'list')}</div>
  `;
  await fetchSubscription().catch(() => {}); // متخزنة بعد أول مرة
  // من غير skipCache: الرجوع للرئيسية خلال 10 ثواني مش بيطلب تاني، وأي حفظ بيمسح النسخة دي
  const data = await apiJson('/api/home', { silent: true }).catch(() => null);
  if (!host.isConnected) return;
  if (!data) { if (!cached) paint(host, { today: '', can: {} }); return; }
  lastData.set(key, data);
  if (!cached || JSON.stringify(cached) !== JSON.stringify(data)) paint(host, data);
}

const dayDiff = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);
const inDays = (today, d) => { const n = dayDiff(today, d); return n <= 0 ? 'النهارده' : n === 1 ? 'بكرة' : `بعد ${n} يوم`; };
const count = v => (v > 99 ? '+99' : String(v));

// ====== الإجراءات السريعة: كل زرار بيفتح الفورم على طول، وبيظهر بس للي عنده صلاحيته ======
function quickActions() {
  const ai = hasFeature('ai') && can('ai.use');
  const list = [
    can('cases.create') && ['case', 'folder', 'قضية جديدة'],
    can('agenda.create') && can('cases.view') && ['session', 'calendar', 'جلسة'],
    can('clients.create') && ['client', 'users', 'موكل جديد'],
    !isCompany() && hasFeature('finance') && can('fees.create') && canView('money') && ['pay', 'banknote', 'دفعة من موكل'],
    hasFeature('finance') && can('expenses.create') && canView('money') && ['expense', 'receipt', 'مصروف'],
    canView('templates') && ['template', 'pencil', 'صيغة / مذكرة'],
    hasFeature('ai') && !isSaudi() && can('cases.create') && ['photo', 'camera', 'صوّر مستند'],
    ai && canView('search') && ['ai', 'sparkles', 'المساعد'],
    can('tasks.create') && ['task', 'check', 'مهمة'],
    !isCompany() && can('invoices.create') && hasFeature('finance') && ['invoice', 'file', 'فاتورة'],
  ].filter(Boolean);
  if (!list.length) return '';
  return `<div class="home-qa" id="home-qa" role="toolbar" aria-label="إجراءات سريعة">
    ${list.map(([k, ic, label]) => `<button type="button" class="quick-action-btn" data-qa="${k}"><span class="qa-icon">${icon(ic)}</span>${label}</button>`).join('')}
  </div>`;
}

// ====== «يومك»: جلسات النهارده + أقرب المواعيد العاجلة ======
function myDay(d) {
  if (!d.can?.agenda && !(d.urgent || []).length) return '';
  const today = d.today;
  const sessions = d.sessions_today || [];
  const canDecide = can('agenda.create') && canView('roll');
  const sessRow = s => `
    <div class="hm-sess">
      <button type="button" class="hm-sess-main" data-open-case="${s.case_id}">
        <span class="hm-time">${s.session_time ? esc(String(s.session_time).slice(0, 5)) : '—'}</span>
        <span class="hm-sess-txt"><b>${esc(s.case_number || 'قضية #' + s.case_id)}</b><small>${esc([s.court, s.client_name].filter(Boolean).join(' · ') || '—')}</small></span>
      </button>
      <span class="hm-sess-acts">
        ${s.decision_type ? '<span class="badge active">✅ اتسجل القرار</span>'
          : canDecide ? `<button type="button" class="btn btn-primary btn-sm" data-decide="${s.id}">${icon('pencil')} سجّل القرار</button>` : ''}
        ${s.client_name && s.client_phone ? `<button type="button" class="btn btn-ghost btn-sm wa-ghost" data-wa-session="${s.id}" title="تذكير الموكل على واتساب" aria-label="تذكير الموكل على واتساب">💬</button>` : ''}
      </span>
    </div>`;
  const URG = { appeal: ['gavel', 'آخر ميعاد طعن'], limitation: ['clock', 'تقادم'], poa: ['file', 'توكيل بيخلص'] };
  const urgent = (d.urgent || []).filter(u => u.kind === 'poa' ? canView('papers') : canView(u.kind === 'appeal' ? 'judgments' : 'limitations'));
  return `<section class="card hm-day">
    <div class="section-header" style="margin-bottom:8px;flex-wrap:wrap;gap:8px">
      <h3 style="margin:0">${icon('zap')} يومك — جلسات النهارده ${d.can?.agenda ? `<span class="meta">(${sessions.length})</span>` : ''}</h3>
      ${d.can?.agenda ? `<div style="display:flex;gap:6px;flex-wrap:wrap">
        ${canView('roll') ? `<button type="button" class="btn btn-ghost btn-sm" data-go="roll-tomorrow">📋 رول بكرة (${d.tomorrow_sessions || 0})</button>` : ''}
        ${d.tomorrow_sessions ? '<button type="button" class="btn btn-ghost btn-sm wa-ghost" id="wa-tomorrow-btn" title="تذكير موكلين جلسات بكرة على واتساب">💬 فكّر موكلين بكرة</button>' : ''}
      </div>` : ''}
    </div>
    ${d.can?.agenda ? (sessions.length ? `<div class="hm-list">${sessions.map(sessRow).join('')}</div>`
      : `<div class="hm-empty">📅 مفيش جلسات النهارده${d.week_sessions ? ` — <button type="button" class="hm-link" data-go="agenda">${d.week_sessions} جلسة الأسبوع ده ←</button>` : ''}</div>`) : ''}
    ${urgent.length ? `<div class="hm-urgent">
      <div class="hm-sub">⏳ أقرب المواعيد العاجلة</div>
      ${urgent.map((u, i) => `<button type="button" class="hm-urg" data-urgent="${i}">
        ${icon(URG[u.kind][0])}<span><b>${URG[u.kind][1]}</b> · ${esc(u.label || '')}${u.sub && u.kind === 'poa' ? ` (رقم ${esc(u.sub)})` : ''}</span>
        <em class="${dayDiff(today, u.date) <= 3 ? 'hot' : ''}">${inDays(today, u.date)}</em>
      </button>`).join('')}
    </div>` : ''}
  </section>`;
}

// ====== «محتاج انتباهك»: كل سطر عدد، والضغط بيفتح القايمة متفلترة ======
function attention(d) {
  const rows = [];
  const row = (go, tone, ic, n, label, extra = '') => rows.push(`
    <button type="button" class="md-tile ${tone}" data-go="${go}">
      <span class="md-ico">${icon(ic)}</span>
      <span class="md-body"><b>${count(n)}</b><span>${label}</span>${extra ? `<small>${extra}</small>` : ''}</span>
    </button>`);
  if (d.undecided?.n && canView('roll')) row('undecided', 'red', 'pencil', d.undecided.n, 'جلسات فاتت من غير قرار', 'سجّل القرار عشان الجلسة الجاية تنزل في الأجندة');
  if (d.appeal_soon) row('appeal', 'red', 'gavel', d.appeal_soon, 'ميعاد طعن قريب', 'خلال 14 يوم');
  if (d.late_fees?.n && canView('fees')) row('fees-late', 'gold', 'banknote', d.late_fees.n, 'أتعاب فات ميعادها', `${fmtMoney(d.late_fees.amount)} ${cur()} لسه ما اتحصلوش`);
  if (d.late_tasks && canView('tasks')) row('tasks-late', 'red', 'clock', d.late_tasks, 'مهام متأخرة');
  if (d.uncovered && canView('papers')) row('poa-uncovered', 'gold', 'alert', d.uncovered, 'قضايا من غير توكيل ساري');
  if (d.poa_soon && canView('papers')) row('poa', 'gold', 'file', d.poa_soon, 'توكيلات بتخلص', 'خلال 30 يوم');
  if (d.stale_cases) row('stale', 'blue', 'inbox', d.stale_cases, 'قضايا راكدة', 'مفيش جلسة جاية وآخر جلسة من أكتر من 30 يوم');
  const any = d.can && (d.can.cases || d.can.tasks || d.can.fees || d.can.agenda);
  if (!any) return '';
  return `<section class="my-day hm-attn">
    <h3>${icon('alert')} محتاج انتباهك</h3>
    ${rows.length ? `<div class="md-grid">${rows.join('')}</div>`
      : '<div class="card hm-empty" style="margin:0">✅ كله تمام — مفيش حاجة متأخرة ولا محتاجة متابعة دلوقتي</div>'}
  </section>`;
}

// ====== الأرقام: كل كارت بيفتح مكانه ======
function kpis(d) {
  const stat = (go, ic, label, value, hint = '', tone = '') => `
    <button type="button" class="stat hm-stat" data-go="${go}">
      <div class="stat-icon ${tone}">${icon(ic)}</div>
      <div class="stat-body">
        <div class="l">${label}</div>
        <div class="n">${value}</div>
        ${hint ? `<div class="meta" style="margin:0;font-size:12px">${hint}</div>` : ''}
      </div>
    </button>`;
  const out = [];
  if (d.can?.cases && canView('cases')) out.push(stat('cases', 'scale', 'القضايا النشطة', d.active_cases || 0));
  if (d.can?.agenda && canView('agenda')) out.push(stat('agenda', 'calendar', 'جلسات الأسبوع', d.week_sessions || 0, d.tomorrow_sessions ? `${d.tomorrow_sessions} بكرة` : ''));
  if (d.can?.tasks && canView('tasks')) out.push(stat('tasks', 'check', 'مهام مفتوحة', d.open_tasks || 0,
    d.late_tasks ? `<span style="color:var(--c-danger)">${d.late_tasks} متأخرة</span>` : ''));
  if (d.can?.fees && canView('fees')) out.push(stat('fees-pending', 'banknote', 'أتعاب لسه ما اتحصلتش', `${fmtMoney(d.unpaid_fees || 0)} <span style="font-size:13px;font-weight:500">${cur()}</span>`));
  return out.length ? `<div class="stats hm-stats">${out.join('')}</div>` : '';
}

// ====== آخر حاجات فتحتها (من الجهاز، من غير طلب للسيرفر) ======
function recent() {
  const items = recentItems().filter(r => canView(r.kind === 'case' ? 'cases' : 'clients')).slice(0, 5);
  if (!items.length) return '';
  return `<section class="card hm-recent">
    <h3 style="margin:0 0 8px">${icon('clock')} آخر حاجات فتحتها</h3>
    <div class="hm-list">${items.map((r, i) => `<button type="button" class="hm-rec" data-recent="${i}">
      ${icon(r.kind === 'case' ? 'scale' : 'user')}<span><b>${esc(r.label)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</span>
    </button>`).join('')}</div>
  </section>`;
}

// ====== الأداء المالي: لينك للإدارة المالية (الرسوم اتنقلت هناك) ======
function financeLink(d) {
  if (!can('fees.view')) return '';
  if (!d.can?.fees) {
    if (hasFeature('finance')) return '';
    return `<div class="card hm-fin" style="background:var(--gold-50) !important;border-color:var(--gold-100) !important">
      <div class="stat-icon">${icon('chart')}</div>
      <div style="flex:1;min-width:180px"><b>التقارير المالية والرسوم البيانية</b><div class="meta" style="margin:2px 0 0">متاحة في الباقة الأساسية</div></div>
      <button type="button" class="btn btn-gold btn-sm" data-go="subscription">${icon('gem')} ترقية الباقة</button>
    </div>`;
  }
  if (!canView('money')) return '';
  return `<button type="button" class="card hm-fin" data-go="money">
    <div class="stat-icon">${icon('chart')}</div>
    <div style="flex:1;min-width:0;text-align:start"><b>📊 الأداء المالي</b><div class="meta" style="margin:2px 0 0">الإيرادات والمصاريف ومصادر الدخل بالرسوم — في الإدارة المالية</div></div>
    <span class="hm-arrow">←</span>
  </button>`;
}

function paint(host, d) {
  const userName = localStorage.getItem('mowakkil_name') || 'مسؤول';
  const now = new Date();
  const greeting = now.getHours() < 12 ? 'صباح الخير' : 'مساء الخير';
  const hasFinance = !!d.can?.fees;
  const net = d.net_month;

  host.innerHTML = `
      <div class="welcome-hero">
        <div style="position:relative;z-index:1">
          <div class="welcome-label">${greeting}</div>
          <div class="welcome-title">${esc(userName)}</div>
          <div class="welcome-sub">${esc(fmtDay(now, 'long'))}</div>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;position:relative;z-index:1">
          ${hasFinance && net != null ? `
            <div class="welcome-badge" data-go="money" role="button" tabindex="0" style="cursor:pointer" title="افتح الإدارة المالية">
              <div class="badge-label">${net >= 0 ? 'اللي فضل معاك' : 'صرفت أكتر من اللي دخل'} · الشهر</div>
              <div class="badge-value">${fmtMoney(Math.abs(net))} <span style="font-size:13px;font-weight:500">${cur()}</span></div>
            </div>` : ''}
        </div>
      </div>

      ${quickActions()}

      <div class="home-grid">
        <div class="home-main">
          ${myDay(d)}
          ${attention(d)}
          ${isCompany() && canView('realestate') ? '<div id="re-slot"></div>' : ''}
          ${isCompany() && canView('requests') ? '<div id="requests-slot"></div>' : ''}
          ${isCompany() && canView('contracts') ? '<div id="contracts-slot"></div>' : ''}
          <div id="onb-slot"></div>
        </div>
        <div class="home-side">
          ${kpis(d)}
          ${recent()}
          ${financeLink(d)}
        </div>
      </div>

      <div id="pro-slider-slot"></div>
    `;

  mountOnboarding(host.querySelector('#onb-slot'));
  mountRealEstate(host.querySelector('#re-slot'));
  mountRequests(host.querySelector('#requests-slot'));
  mountContracts(host.querySelector('#contracts-slot'));
  mountProSlider(host.querySelector('#pro-slider-slot'));
  wire(host, d);
}

// ====== شركات العقارات: شيكات النهارده والمتأخرة والمرتدة ======
async function mountRealEstate(slot) {
  if (!slot) return;
  let s;
  try { s = await apiJson('/api/re/summary', { silent: true, skipCache: true }); } catch { return; }
  if (!slot.isConnected || !s) return;
  if (!s.projects) {
    slot.innerHTML = `<div class="card home-card"><div class="top" style="display:flex;justify-content:space-between;align-items:center;gap:8px">
      <h3 style="margin:0;font-size:15px">🏢 المشروعات والوحدات</h3><button class="ghost btn-sm" data-re-go="">سجّل أول مشروع</button></div>
      <div class="meta" style="margin:6px 0 0">سجّل وحدات مشروعاتك ومشتريها وجدول الشيكات، وهننبهك بالمستحق والمرتد ونفتح قضايا الشيكات بضغطة.</div></div>`;
  } else {
    const b = (f, n, label, color) => (n ? `<button class="ghost btn-sm" data-re-go="${f}" style="color:${color};font-weight:700">${label}</button>` : '');
    const any = s.due_today || s.overdue || s.bounced_open || s.due_week;
    slot.innerHTML = `<div class="card home-card">
      <div class="top" style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <h3 style="margin:0;font-size:15px">🏢 الشيكات والأقساط</h3><button class="ghost btn-sm" data-re-go="">${count(s.projects)} مشروع · ${count(s.units)} وحدة</button>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:8px 0 0">
        ${b('today', s.due_today, `📅 ${count(s.due_today)} مستحق النهارده (${fmtMoney(s.due_today_amount)})`, '#175CD3')}
        ${b('bounced_open', s.bounced_open, `⛔ ${count(s.bounced_open)} مرتد من غير قضية`, '#B42318')}
        ${b('overdue', s.overdue, `⏰ ${count(s.overdue)} متأخر مش متعلّم`, '#B54708')}
        ${b('week', s.due_week, `🗓 ${count(s.due_week)} خلال أسبوع`, '')}
        ${any ? '' : '<span class="meta" style="margin:0">✓ مفيش حاجة مستحقة النهارده</span>'}
      </div></div>`;
  }
  slot.querySelectorAll('[data-re-go]').forEach(x => x.addEventListener('click', () => nav('realestate', x.dataset.reGo ? { filter: x.dataset.reGo } : {})));
}

// ====== حسابات الشركات: كارت طلبات الإدارات (بيظهر بس لما يكون فيه طلبات مفتوحة) ======
async function mountRequests(slot) {
  if (!slot) return;
  let s;
  try { s = await apiJson('/api/legal-requests/summary', { silent: true, skipCache: true }); } catch { return; }
  if (!slot.isConnected || !s || !s.open) return;
  const b = (f, n, label, color) => (n ? `<button class="ghost btn-sm" data-rq-go="${f}" style="${color ? `color:${color};` : ''}font-weight:700">${label} ${count(n)}</button>` : '');
  slot.innerHTML = `<div class="card home-card">
    <div class="top" style="display:flex;justify-content:space-between;align-items:center;gap:8px">
      <h3 style="margin:0;font-size:15px">📨 طلبات الإدارات</h3><button class="ghost btn-sm" data-rq-go="open">المفتوحة (${count(s.open)})</button>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:8px 0 0">
      ${b('overdue', s.overdue, '⏰ متأخرة', '#B42318')}${b('new', s.new, '🆕 جديدة', '#175CD3')}${b('mine', s.mine, '👤 عليّا', '#B54708')}${b('unassigned', s.unassigned, 'من غير مسؤول', '')}
    </div></div>`;
  slot.querySelectorAll('[data-rq-go]').forEach(x => x.addEventListener('click', () => nav('requests', { filter: x.dataset.rqGo })));
}

// ====== حسابات الشركات: كارت العقود (مواعيد الإخطار والعقود اللي بتخلص) ======
async function mountContracts(slot) {
  if (!slot) return;
  let s;
  try { s = await apiJson('/api/contracts/summary', { silent: true, skipCache: true }); } catch { return; }
  if (!slot.isConnected || !s) return;
  if (!s.open && !s.notice30 && !s.expiring30) {
    slot.innerHTML = `<div class="card home-card"><div class="top" style="display:flex;justify-content:space-between;align-items:center;gap:8px">
      <h3 style="margin:0;font-size:15px">📑 العقود</h3><button class="ghost btn-sm" data-ct-go="">سجّل أول عقد</button></div>
      <div class="meta" style="margin:6px 0 0">سجّل عقود الشركة بتاريخ نهايتها ومدة الإخطار، وهننبهك قبل آخر ميعاد عشان العقد ميتجددش غصب عنك.</div></div>`;
  } else {
    const line = k => {
      const n = k.notice_date && k.notice_date >= s.today ? dayDiff(s.today, k.notice_date) : null;
      const e = k.end_date ? dayDiff(s.today, k.end_date) : null;
      const isNotice = n !== null && n <= 30 && (e === null || n <= e);
      return `<button class="ghost" data-ct-open="${k.id}" style="text-align:start;padding:8px 10px;display:block;width:100%">
        ${isNotice ? '⏰' : '📅'} <b>${esc(k.title)}</b>${k.client_name ? ` · ${esc(k.client_name)}` : ''}
        <span class="meta" style="display:block;margin:2px 0 0;color:${(isNotice ? n : e) <= 7 ? '#B42318' : '#B54708'}">${isNotice ? `آخر ميعاد للإخطار ${inDays(s.today, k.notice_date)}` : `بيخلص ${inDays(s.today, k.end_date)}`}</span></button>`;
    };
    slot.innerHTML = `<div class="card home-card">
      <div class="top" style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <h3 style="margin:0;font-size:15px">📑 العقود</h3><button class="ghost btn-sm" data-ct-go="open">كل العقود (${count(s.open)})</button>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:8px 0">
        ${s.notice30 ? `<button class="ghost btn-sm" data-ct-go="notice" style="color:#B42318;font-weight:700">⏰ ${count(s.notice30)} إخطار خلال 30 يوم</button>` : ''}
        ${s.expiring30 ? `<button class="ghost btn-sm" data-ct-go="expiring" style="color:#B54708;font-weight:700">📅 ${count(s.expiring30)} بيخلص خلال 30 يوم</button>` : ''}
        ${s.review ? `<button class="ghost btn-sm" data-ct-go="review">🔍 ${count(s.review)} مستني مراجعة</button>` : ''}
      </div>
      ${(s.soon || []).map(line).join('')}
    </div>`;
  }
  slot.querySelectorAll('[data-ct-go]').forEach(b => b.addEventListener('click', () => nav('contracts', { filter: b.dataset.ctGo })));
  slot.querySelectorAll('[data-ct-open]').forEach(b => b.addEventListener('click', () => nav('contracts', { open: b.dataset.ctOpen })));
}

async function nav(view, opts) {
  const { showView } = await import('../router.js');
  await showView(view, opts);
}

// نستنى الشاشة تترسم وندوس على زرار جواها (فورم الإضافة)
async function clickWhenReady(sel, { panel = true } = {}) {
  for (let i = 0; i < 40; i++) {
    const el = document.querySelector('#view-host ' + sel);
    if (el) {
      const p = panel && el.dataset.togglePanel && document.getElementById(el.dataset.togglePanel);
      if (!p || p.hidden) el.click();
      (p || el).scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      return el;
    }
    await new Promise(r => setTimeout(r, 100));
  }
  return null;
}

const GO = {
  cases: () => nav('cases', { filter: {} }),
  stale: () => nav('cases', { filter: { smart: 'stale' } }),
  appeal: () => nav('cases', { filter: { smart: 'appeal' } }),
  agenda: () => nav('agenda'),
  tasks: () => nav('tasks', { filter: {} }),
  'tasks-late': () => nav('tasks', { filter: { due: 'overdue' } }),
  'fees-late': () => nav('fees', { filter: { status: 'late' } }),
  'fees-pending': () => nav('fees', { filter: { status: 'pending' } }),
  poa: () => nav('papers', { tab: 'poa' }),
  'poa-uncovered': () => nav('papers', { tab: 'poa', focus: 'uncovered' }),
  money: () => nav('money'),
  subscription: () => nav('subscription'),
};

function wire(host, d) {
  host.querySelectorAll('[data-go]').forEach(b => {
    const go = () => {
      const k = b.dataset.go;
      if (k === 'roll-tomorrow') return nav('roll', { day: d.tomorrow });
      if (k === 'undecided') return nav('roll', { day: d.undecided?.last });
      return GO[k]?.();
    };
    b.addEventListener('click', go);
    if (b.getAttribute('role') === 'button') b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });

  host.querySelector('#wa-tomorrow-btn')?.addEventListener('click', () => openTomorrowReminders());
  host.querySelectorAll('[data-wa-session]').forEach(b => b.addEventListener('click', () => {
    const s = (d.sessions_today || []).find(x => String(x.id) === b.dataset.waSession);
    if (!s) return;
    openWhatsAppComposer({
      kind: 'session', kinds: ['session', 'update', 'general'],
      phone: s.client_phone, client_name: s.client_name, case_number: s.case_number,
      court: s.court, session_date: s.session_date,
    });
  }));
  host.querySelectorAll('[data-decide]').forEach(b => b.addEventListener('click', () => nav('roll', { day: d.today, decide: b.dataset.decide })));
  host.querySelectorAll('[data-open-case]').forEach(b => b.addEventListener('click', async () => {
    const { showCaseDetail } = await import('./cases.js');
    showCaseDetail(Number(b.dataset.openCase));
  }));
  host.querySelectorAll('[data-urgent]').forEach(b => b.addEventListener('click', () => {
    const u = (d.urgent || [])[Number(b.dataset.urgent)];
    if (!u) return;
    if (u.kind === 'poa') return nav('papers', { tab: 'poa' });
    return nav(u.kind === 'appeal' ? 'judgments' : 'limitations');
  }));
  const rec = recentItems().filter(r => canView(r.kind === 'case' ? 'cases' : 'clients')).slice(0, 5);
  host.querySelectorAll('[data-recent]').forEach(b => b.addEventListener('click', async () => {
    const r = rec[Number(b.dataset.recent)];
    if (!r) return;
    if (r.kind === 'case') (await import('./cases.js')).showCaseDetail(r.id);
    else (await import('./clients.js')).showProfile(r.id);
  }));

  host.querySelectorAll('[data-qa]').forEach(b => b.addEventListener('click', async () => {
    const k = b.dataset.qa;
    if (k === 'case') { await nav('cases'); return clickWhenReady('[data-toggle-panel="case-panel"]'); }
    if (k === 'session') { await nav('cases'); return clickWhenReady('[data-toggle-panel="session-panel"]'); }
    if (k === 'client') { await nav('clients'); return clickWhenReady('[data-toggle-panel="client-panel"]'); }
    if (k === 'task') { await nav('tasks'); return clickWhenReady('[data-toggle-panel="task-panel"]'); }
    if (k === 'pay') { await nav('money'); return clickWhenReady('[data-ms="pay"]', { panel: false }); }
    if (k === 'expense') return nav('money-expenses');
    if (k === 'invoice') return nav('money-invoices');
    if (k === 'template') return nav('templates');
    if (k === 'photo') { const m = await import('../intake-ui.js'); return m.openPhotoIntake(); }
    if (k === 'ai') {
      await nav('search');
      for (let i = 0; i < 40; i++) {
        const el = document.querySelector('#view-host #chat-input');
        if (el) { el.focus(); return; }
        await new Promise(r => setTimeout(r, 100));
      }
    }
  }));
}

// ============================================================
// خطوات البداية: كارت لمالك المكتب الجديد لحد ما يضيف أول موكل وقضية وجلسة وأتعاب
// (كتير بيسجّلوا ومبيعرفوش يبدأوا منين — الكارت بيفتحله الفورم على طول)
// ============================================================
const ONB_STEPS = [
  { key: 'client',  title: 'ضيف أول موكل', hint: 'الاسم ورقم الموبايل بس', view: 'clients', open: '[data-toggle-panel="client-panel"]' },
  { key: 'case',    title: 'ضيف أول قضية', hint: 'رقم القضية والمحكمة واختار الموكل', view: 'cases', open: '[data-toggle-panel="case-panel"]' },
  { key: 'session', title: 'سجّل ميعاد الجلسة الجاية', hint: 'هتنزل في الأجندة ويجيلك تذكير قبلها', view: 'cases', open: '[data-toggle-panel="session-panel"]' },
  { key: 'fee',     title: 'سجّل الأتعاب المتفق عليها', hint: 'وتابع اللي اتدفع واللي فاضل على الموكل', view: 'fees', open: '#add-fee', feature: 'finance', firmOnly: true },
  // الدعوة بتتبعت للموكل على واتساب على طول — فبنوريله الزرار بس ومبنضغطوش بداله
  { key: 'portal',  title: 'ادعي موكل لبوابة الموكل', hint: 'يتابع قضيته وجلساته من موبايله من غير ما يتصل بيك', view: 'clients', open: '[data-invite-client]', highlight: true, feature: 'portal', needs: 'client', firmOnly: true },
  { key: 'ai',      title: 'اسأل المساعد القانوني بالذكاء الاصطناعي', hint: 'اكتب أي سؤال قانوني وهيرد عليك بالمواد والأحكام', view: 'search', open: '#chat-input', focus: true, feature: 'ai' },
];
const onbKey = () => 'mowakkil_onb_hidden_' + getToken().slice(-12);
const onbGet = (k) => { try { return localStorage.getItem(k) === '1'; } catch { return false; } };
const onbSet = (k) => { try { localStorage.setItem(k, '1'); } catch {} };

async function mountOnboarding(slot) {
  if (!slot || getRole() !== 'admin' || onbGet(onbKey())) { setFirstRun(false); return; }
  let d;
  try { d = await apiJson('/api/office/onboarding', { silent: true, skipCache: true }); } catch { return; }
  if (!slot.isConnected) return;
  // مكتب لسه ماسجلش ولا قضية: خطوات البداية فوق الكروت، والشريط والفقاعات يستنوا
  const firstRun = !d.steps?.case;
  setFirstRun(firstRun);
  if (firstRun) {
    // مكتب جديد: الخطوات تطلع على طول تحت الإجراءات السريعة
    const grid = slot.closest('.home-grid');
    if (grid) grid.before(slot);
  }
  // الشركات: من غير أتعاب الموكل وبوابته
  const steps = ONB_STEPS.filter(s => (!s.feature || hasFeature(s.feature)) && !(s.firmOnly && isCompany()));
  const done = steps.filter(s => d.steps?.[s.key]).length;
  const allDone = done === steps.length;
  // اللي خلّص كل الخطوات: نهنّيه مرة في أول شهر، والمكاتب القديمة مش محتاجة الكارت أصلاً
  if (allDone) {
    const created = d.created_at ? new Date(String(d.created_at).replace(' ', 'T') + 'Z') : null;
    if (onbGet(onbKey() + '_done') || !created || (Date.now() - created) / 86400000 > 30) return;
  }
  const pct = Math.round((done / steps.length) * 100);
  const nextIdx = steps.findIndex(s => !d.steps?.[s.key]);
  slot.innerHTML = `
    <div class="card onb-card">
      <div class="onb-head">
        <div>
          <h3 style="margin:0">${allDone ? '🎉 مكتبك جاهز!' : '🚀 ابدأ مع مُوكِّل خطوة بخطوة'}</h3>
          <div class="meta" style="margin:4px 0 0">${allDone
            ? 'كده انت شغّال على مُوكِّل. الجلسات هتفكّرك لوحدها، وتقدر تبعت للموكل تذكير على واتساب من الأجندة.'
            : `خلّصت ${done} من ${steps.length} — كل خطوة بتفتحلك الفورم على طول`}</div>
        </div>
        <button class="icon-btn" data-onb="hide" title="إخفاء" aria-label="إخفاء خطوات البداية">✕</button>
      </div>
      ${!d.steps?.case ? `<div class="onb-start">
        <div style="font-weight:700;margin:10px 0 6px">نبدأ بأول قضية — اختار الأسهل ليك:</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${hasFeature('ai') && !isSaudi() ? '<button class="btn btn-primary btn-sm" data-onb-start="photo">📷 صوّر صحيفة الدعوى أو الرول</button>' : ''}
          <button class="btn btn-ghost btn-sm" data-onb-start="excel">📥 استورد من إكسل</button>
          ${d.demo ? '<button class="btn btn-ghost btn-sm" data-onb-start="demo-open">🧪 افتح القضية التجريبية</button><button class="btn btn-ghost btn-sm" data-onb-start="demo-remove" style="color:var(--danger)">🧹 امسح التجربة</button>'
            : '<button class="btn btn-ghost btn-sm" data-onb-start="demo">🧪 جرّب بقضية تجريبية</button>'}
        </div></div>` : ''}
      <div class="onb-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>
      <div class="onb-steps">
        ${steps.map((s, i) => {
          const ok = !!d.steps?.[s.key];
          return `<div class="onb-step ${ok ? 'done' : ''} ${i === nextIdx ? 'next' : ''}">
            <span class="onb-check">${ok ? '✓' : i + 1}</span>
            <div class="onb-text"><strong>${s.title}</strong><span>${s.hint}</span></div>
            ${ok ? '' : `<button class="btn ${i === nextIdx ? 'btn-primary' : 'btn-ghost'} btn-sm" data-onb-go="${s.key}">${i === nextIdx ? 'ابدأ' : 'افتح'}</button>`}
          </div>`;
        }).join('')}
      </div>
    </div>`;
  slot.querySelectorAll('[data-onb-start]').forEach(b => b.addEventListener('click', async () => {
    const m = await import('../intake-ui.js');
    const k = b.dataset.onbStart;
    const again = () => mountOnboarding(slot);
    try {
      if (k === 'photo') return m.openPhotoIntake();
      if (k === 'excel') return m.openExcelImport();
      if (k === 'demo-remove') { if (await m.removeDemo()) again(); return; }
      const caseId = k === 'demo' ? (await m.startDemo()).case_id : d.demo;
      const { showCaseDetail } = await import('./cases.js');
      const { showView } = await import('../router.js');
      await showView('cases');
      showCaseDetail(caseId);
    } catch (e) { const { toast } = await import('../ui.js'); toast(e.message, 'bad'); }
  }));
  slot.querySelector('[data-onb="hide"]').addEventListener('click', () => {
    onbSet(onbKey()); if (allDone) onbSet(onbKey() + '_done');
    slot.innerHTML = '';
  });
  slot.querySelectorAll('[data-onb-go]').forEach(b => b.addEventListener('click', async () => {
    const s = steps.find(x => x.key === b.dataset.onbGo);
    if (s.needs && !d.steps?.[s.needs]) {
      const { toast } = await import('../ui.js');
      return toast('ضيف موكل الأول عشان تقدر تبعتله دعوة', 'bad');
    }
    const { showView } = await import('../router.js');
    await showView(s.view);
    // نستنى الشاشة تترسم ونفتح فورم الإضافة (أو نوريله الزرار)
    for (let i = 0; i < 40; i++) {
      const el = document.querySelector('#view-host ' + s.open);
      if (el) {
        if (s.highlight) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.classList.add('onb-pulse');
          setTimeout(() => el.classList.remove('onb-pulse'), 6000);
        } else if (s.focus) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.focus();
        } else {
          const panel = el.dataset.togglePanel && document.getElementById(el.dataset.togglePanel);
          if (!panel || panel.hidden) el.click();
        }
        break;
      }
      await new Promise(r => setTimeout(r, 100));
    }
  }));
}
