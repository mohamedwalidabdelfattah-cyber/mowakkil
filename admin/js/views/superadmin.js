// admin/js/views/superadmin.js
// لوحة الإدارة (تطبيق منفصل: mowakkil-admin) — التابات بتظهر حسب صلاحيات الحساب

import { saApiJson } from '../api.js';
import { esc, toast, fmtMoney, fmtDate } from '../ui.js';
import { mountWork, mountCrm } from './sa-work.js';
import { mountClients } from './sa-clients.js';
import { mountMyGoal, mountSalesControl } from './sa-sales.js';
import { mountTeam } from './sa-team.js';
import { waLinkFor, normalizePhone } from '../phone.js';
import { mountFollowup } from './sa-followup.js';
import { mountSources } from './sa-sources.js';
import { mountAlerts } from './sa-alerts.js';
import { mountLaws } from './sa-laws.js';
import { mountSubscriptions } from './sa-subscriptions.js';
import { mountNotify } from './sa-notify.js';
import { mountLeads } from './sa-leads.js';
import { mountChat, startChatBadgePolling } from './sa-chat.js';
import { mountPlans } from './sa-plans.js';
import { mountBroadcast } from './sa-broadcast.js';
import { mountRevenue } from './sa-revenue.js';
import { mountReferrals } from './sa-referrals.js';
import { mountOverviewExtras, mountUsers, mountAudit, mountSettings, installPalette } from './sa-insights.js';
import { toExcel } from '../exporter.js';
import { contactButtons } from '../dial.js';

let currentFilter = { search: '', plan: '', status: '', country: '' };
// دولة المكتب (بتظهر كشارة جنب اسمه، وفيه فلتر بيها)
const COUNTRY_BADGE = { SA: '🇸🇦 السعودية', EG: '🇪🇬 مصر' };
let currentOfficeId = null;
let currentPRStatus = 'pending';

// القايمة الجانبية: مجموعات، وكل قسم له رابط خاص (#/offices …) وعنوان ووصف
const SA_NAV = [
  ['الرئيسية', [
    ['overview', '🏠', 'نظرة عامة', 'أرقام المنصة وأهم اللي محتاج تدخّل'],
    ['work', '📞', 'شغلي', 'مهامك ومتابعاتك النهارده'],
    ['chat', '💬', 'شات الفريق', 'محادثات جماعية وخاصة مع زمايلك'],
    ['leads', '📥', 'عملاء محتملين', 'استورد من Excel ووزّع على الفريق'],
    ['notify', '🔔', 'الإشعارات', 'إشعارات جهازك وإعدادات التنبيهات'],
  ]],
  ['المبيعات والعملاء', [
    ['clients', '👥', 'كل العملاء', 'مكاتب ومحتملين في مكان واحد: مين اتكلم، مين لسه، ومين عليه متابعة'],
    ['crm', '🎯', 'العملاء والمكالمات', 'فلترة المكاتب المسجلة وتوزيعها على الفريق'],
    ['followup', '📣', 'متابعة التجربة', 'المكاتب في الفترة التجريبية ورسايل المتابعة'],
    ['sources', '📊', 'مصادر التسجيل', 'العملاء بييجوا منين'],
    ['broadcast', '📣', 'رسالة جماعية', 'إشعار لكل المكاتب أو فئة منهم'],
    ['team', '👥', 'الفريق', 'موظفين المبيعات وصلاحياتهم ونشاطهم'],
  ]],
  ['المكاتب والإيرادات', [
    ['offices', '🏢', 'المكاتب', 'كل المكاتب المسجلة: بحث، فلاتر، وتحكم كامل'],
    ['users', '👤', 'المستخدمين', 'ابحث في مستخدمين كل المكاتب وغيّر كلمات السر'],
    ['subs', '💎', 'الاشتراكات', 'الباقات والتجديدات والمنتهية'],
    ['plans', '💲', 'الباقات والأسعار', 'تعديل أسعار الباقات (شهري/سنوي، مصر/السعودية)'],
    ['revenue', '💰', 'الإيرادات', 'إيرادات بالشهر والباقة وطريقة الدفع + تصدير'],
    ['payments', '💳', 'طلبات الدفع', 'مراجعة التحويلات وتفعيل الاشتراكات'],
    ['referrals', '🎁', 'ادعُ واكسب', 'برنامج الدعوات: الإعدادات والمكافآت والمراجعة'],
  ]],
  ['النظام', [
    ['ai', '🤖', 'الذكاء الاصطناعي', 'فحص النماذج وفهرسة القوانين'],
    ['laws', '📚', 'القوانين', 'مكتبة المواد والمصادر القانونية'],
    ['alerts', '🚨', 'التنبيهات', 'أعطال وتنبيهات آخر 24 ساعة'],
    ['audit', '🧾', 'سجل العمليات', 'مين عمل إيه من اللوحة، وإمتى'],
    ['settings', '⚙️', 'الإعدادات', 'التحويل البنكي وروابط وإعدادات المنصة'],
  ]],
];
const SA_TABS = SA_NAV.flatMap(([, items]) => items.map(([k, ic, label]) => [k, `${ic} ${label}`]));
const SA_META = Object.fromEntries(SA_NAV.flatMap(([g, items]) => items.map(([k, ic, label, desc]) => [k, { ic, label, desc, group: g }])));
SA_META.office = { ic: '🏢', label: 'تفاصيل المكتب', desc: 'بيانات المكتب والاشتراك والمستخدمين والمتابعة', group: 'المكاتب والإيرادات', nav: 'offices' };
const SA_TAB_KEY = 'mowakkil_sa_tab';

// ============================================================
// الحساب الحالي (دوره وصلاحياته من السيرفر — والسيرفر بيتحقق تاني في كل طلب)
// ============================================================
let ME = { role: 'owner', permissions: [] };
const can = (p) => ME.role === 'owner' || (ME.permissions || []).includes(p);
const isOwner = () => ME.role === 'owner';

// كل تاب ومين يشوفه (null = كل الفريق)
const TAB_PERM = {
  overview: null, chat: null, leads: null, notify: null, work: null, clients: null, crm: null, offices: null,
  followup: 'followup.send', team: 'team.monitor', payments: 'payments.view', subs: 'payments.view',
  sources: 'sources.view', ai: 'system.manage', laws: 'system.manage', alerts: 'system.manage',
  users: 'users.reset_password', referrals: 'offices.manage', revenue: 'payments.approve', audit: 'owner', broadcast: 'owner', plans: 'owner', settings: 'system.manage',
};

export async function start(me) {
  ME = me;
  await renderSABody();
}

// ============================================================
// Main SA body
// ============================================================
async function renderSABody() {
  const host = document.getElementById('sa-body');
  const navItems = SA_NAV.map(([g, items]) => [g, items.filter(([k]) => !TAB_PERM[k] || can(TAB_PERM[k]))]).filter(([, items]) => items.length);
  host.innerHTML = `
    <div class="adm-shell">
    <aside class="adm-side" id="adm-side" aria-label="القايمة الرئيسية">
      <div class="adm-brand"><img src="/icons/icon-192.png" alt="" width="36" height="36"><div><b>مُوكِّل</b><span>لوحة الإدارة</span></div></div>
      <nav class="adm-nav" role="navigation">
        ${navItems.map(([g, items]) => `<div class="adm-nav-group">${g}</div>` + items.map(([k, ic, label]) => `<a class="adm-nav-link" href="#/${k}" data-sa-tab="${k}"><span class="adm-nav-ic">${ic}</span><span class="adm-nav-lb">${label}</span><span class="sa-tab-badge" data-badge="${k}" hidden></span></a>`).join('')).join('')}
      </nav>
      <div class="adm-side-foot">
        <div class="adm-user"><span class="adm-avatar">${esc((ME.name || 'م').trim().charAt(0))}</span><div><b>${esc(ME.name || '')}</b><span>${isOwner() ? '👑 المالك' : '🧑‍💼 ' + esc(ME.job_title || 'فريق المبيعات')}</span></div></div>
        <button class="btn btn-ghost btn-sm adm-install-app" data-adm-install title="ثبّت لوحة الإدارة على موبايلك أو الكمبيوتر كتطبيق" hidden>📲 تنزيل التطبيق</button>
        <button class="btn btn-ghost btn-sm" data-action="sa-mypass">🔐 كلمة السر بتاعتي</button>
        <button class="btn btn-ghost btn-sm" data-action="sa-my2fa">🛡️ التحقق بخطوتين</button>
        <button class="btn btn-ghost btn-sm" data-action="sa-logout">🚪 خروج</button>
      </div>
    </aside>
    <div class="adm-scrim" id="adm-scrim" hidden></div>
    <div class="adm-main">
      <header class="adm-topbar">
        <button class="adm-burger" id="adm-burger" aria-label="فتح القايمة" aria-controls="adm-side" aria-expanded="false">☰</button>
        <div class="adm-crumb"><span id="adm-crumb-group"></span><h2 id="adm-title"></h2><p id="adm-desc"></p></div>
        <button class="adm-search-btn" id="adm-search" type="button" aria-label="بحث سريع">🔎 <span>بحث سريع</span><kbd>Ctrl K</kbd></button>
      </header>
      <div class="adm-content">

    <!-- 🏠 نظرة عامة -->
    <div class="sa-pane" data-pane="overview" hidden>
      <div id="sa-stats" class="stats"></div>
      <div id="sa-overview-extra" style="margin-top:14px"></div>
      <div id="sa-pw-requests"></div>
      <h3 class="adm-h3">اختصارات</h3>
      <div class="adm-shortcuts">
        ${navItems.flatMap(([, items]) => items).filter(([k]) => k !== 'overview').map(([k, ic, label, desc]) => `<a class="adm-shortcut" href="#/${k}"><span class="adm-nav-ic">${ic}</span><div><b>${label}</b><span>${desc}</span></div><span class="sa-tab-badge" data-badge="${k}" hidden></span></a>`).join('')}
      </div>
    </div>

    <!-- 🤖 أدوات الذكاء الاصطناعي -->
    <div class="card sa-pane" data-pane="ai" hidden>
      <div class="section-header" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <h3 style="margin:0">🤖 الذكاء الاصطناعي (نماذج مجانية)</h3>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-ghost" data-action="ai-health">🩺 فحص النماذج</button>
          <button class="btn btn-primary" data-action="ai-reindex">📚 فهرسة المواد القانونية</button>
        </div>
      </div>
      <div id="sa-ai-out" style="font-size:13.5px;margin-top:10px;color:var(--text-soft)">
        افحص النماذج للتأكد إن مفاتيح Groq وGemini شغالة. الفهرسة مطلوبة مرة واحدة عشان البحث الدلالي في المواد القانونية يشتغل.
      </div>
    </div>

    <!-- 💳 طلبات الدفع -->
    <div class="card sa-pane" data-pane="payments" hidden>
      <div class="section-header" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <h3 style="margin:0">💳 طلبات الدفع</h3>
        ${isOwner() ? '<button type="button" class="btn btn-ghost btn-sm" id="sa-bank-settings">🏦 إعدادات التحويل البنكي (السعودية)</button>' : ''}
        <select id="sa-pr-status" class="select" style="max-width:180px">
          <option value="pending" selected>⏳ قيد المراجعة</option>
          <option value="approved">✅ مقبولة</option>
          <option value="rejected">❌ مرفوضة</option>
          <option value="cancelled">↩️ العميل لغاها</option>
          <option value="all">الكل</option>
        </select>
      </div>
      <div id="sa-payment-requests"></div>
    </div>

    <!-- 📞 شغلي / 🎯 العملاء والمكالمات / 👥 الفريق -->
    <div class="card sa-pane" data-pane="work" hidden>
      <div class="adm-seg" data-work-tabs>
        <button class="adm-chip on" type="button" data-wt="mine">🎯 متابعاتي وعملائي</button>
        <button class="adm-chip" type="button" data-wt="tasks">📌 المهام وأرقامي النهارده</button>
      </div>
      <div id="sa-goal"></div>
      <div id="sa-work-mine"></div>
      <div id="sa-work" hidden></div>
    </div>
    <div class="card sa-pane" id="sa-clients" data-pane="clients" hidden></div>
    <div class="card sa-pane" id="sa-crm" data-pane="crm" hidden></div>
    <div class="card sa-pane" data-pane="team" hidden><div id="sa-sales"></div><div id="sa-team"></div></div>

    <!-- 📣 متابعة الفترة التجريبية -->
    <div class="card sa-pane" id="sa-followup" data-pane="followup" hidden></div>
    <!-- 💎 الاشتراكات -->
    <div class="card sa-pane" id="sa-subs" data-pane="subs" hidden></div>

    <!-- 📊 مصادر التسجيل -->
    <div class="card sa-pane" id="sa-sources" data-pane="sources" hidden></div>
    <div class="card sa-pane" id="sa-alerts" data-pane="alerts" hidden></div>
    <div class="card sa-pane" id="sa-laws" data-pane="laws" hidden></div>

    <div class="card sa-pane" id="sa-notify" data-pane="notify" hidden></div>
    <div class="card sa-pane" id="sa-leads" data-pane="leads" hidden></div>
    <div class="sa-pane adm-chat-pane" id="sa-chat" data-pane="chat" hidden></div>
    <div class="card sa-pane" id="sa-plans" data-pane="plans" hidden></div>
    <div class="card sa-pane" id="sa-broadcast" data-pane="broadcast" hidden></div>
    <div class="card sa-pane" id="sa-revenue" data-pane="revenue" hidden></div>
    <div class="card sa-pane" id="sa-referrals" data-pane="referrals" hidden></div>
    <div class="card sa-pane" id="sa-users" data-pane="users" hidden></div>
    <div class="card sa-pane" id="sa-audit" data-pane="audit" hidden></div>
    <div class="card sa-pane" id="sa-settings" data-pane="settings" hidden></div>

    <!-- 🏢 تفاصيل مكتب (صفحة كاملة) -->
    <div class="sa-pane" data-pane="office" hidden><div id="sa-office-page"></div></div>

    <!-- 🏢 المكاتب -->
    <div class="card sa-pane" data-pane="offices" hidden>
      <div class="section-header" style="display:flex;flex-wrap:wrap;gap:12px;align-items:center">
        <h3 style="margin:0">🏢 المكاتب</h3>
        <input id="sa-search" class="input" placeholder="ابحث باسم المكتب..." style="max-width:240px">
        <select id="sa-filter-plan" class="select" style="max-width:180px">
          <option value="">كل الباقات</option>
          <option value="starter">أساسية</option>
          <option value="pro">احترافية</option>
          <option value="plus">متقدمة</option>
          <option value="lifetime_basic">تأسيس (مدى الحياة · قديم)</option>
          <option value="lifetime_pro">متكامل (مدى الحياة · قديم)</option>
        </select>
        <select id="sa-filter-country" class="select" style="max-width:150px" aria-label="الدولة">
          <option value="">كل الدول</option>
          <option value="EG">🇪🇬 مصر</option>
          <option value="SA">🇸🇦 السعودية</option>
        </select>
        <select id="sa-filter-status" class="select" style="max-width:140px">
          <option value="">كل الحالات</option>
          <option value="trial">تجربة</option>
          <option value="active">نشط</option>
          <option value="expired">منتهي</option>
          <option value="cancelled">ملغي</option>
        </select>
        <button class="btn btn-ghost" data-action="sa-export" ${can('offices.export') ? '' : 'hidden'} style="margin-inline-start:auto" title="بيصدّر المكاتب اللي ظاهرة بالفلاتر الحالية">⬇️ تصدير للتليسيلز (Excel)</button>
      </div>
      <div id="sa-offices-list"></div>
    </div>
      </div>
    </div>
    </div>
  `;

  host.querySelector('[data-action="sa-logout"]').addEventListener('click', () => document.dispatchEvent(new CustomEvent('adm-logout')));
  host.querySelector('[data-action="sa-mypass"]').addEventListener('click', () => import('./sa-mypass.js').then(m => m.openMyPassword()));
  host.querySelector('[data-action="sa-my2fa"]').addEventListener('click', () => import('./sa-my2fa.js').then(m => m.openMy2fa()));
  host.querySelector('[data-action="ai-health"]').addEventListener('click', runAiHealth);
  host.querySelector('[data-action="ai-reindex"]').addEventListener('click', runReindex);
  host.querySelector('[data-action="sa-export"]').addEventListener('click', (e) => exportOfficesXlsx(e.currentTarget));

  const searchInput = host.querySelector('#sa-search');
  const planSelect = host.querySelector('#sa-filter-plan');
  const statusSelect = host.querySelector('#sa-filter-status');

  let debounce;
  searchInput.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      currentFilter.search = searchInput.value.trim();
      loadOffices();
    }, 300);
  });
  planSelect.addEventListener('change', () => {
    currentFilter.plan = planSelect.value;
    loadOffices();
  });
  statusSelect.addEventListener('change', () => {
    currentFilter.status = statusSelect.value;
    loadOffices();
  });
  host.querySelector('#sa-filter-country').addEventListener('change', (e) => {
    currentFilter.country = e.target.value;
    loadOffices();
  });

  host.querySelector('#sa-bank-settings')?.addEventListener('click', openBankSettings);

  host.querySelector('#sa-pr-status').addEventListener('change', (e) => {
    currentPRStatus = e.target.value;
    loadPaymentRequests();
  });

  // كل تاب بيتحمّل أول مرة يتفتح بس
  const loaders = {
    overview: () => mountOverviewExtras(host.querySelector('#sa-overview-extra'), { can }),
    chat: () => mountChat(host.querySelector('#sa-chat')),
    notify: () => mountNotify(host.querySelector('#sa-notify'), ME),
    leads: () => mountLeads(host.querySelector('#sa-leads'), ME),
    plans: () => mountPlans(host.querySelector('#sa-plans')),
    broadcast: () => mountBroadcast(host.querySelector('#sa-broadcast')),
    revenue: () => mountRevenue(host.querySelector('#sa-revenue')),
    referrals: () => mountReferrals(host.querySelector('#sa-referrals'), { isOwner: isOwner() }),
    users: () => mountUsers(host.querySelector('#sa-users'), { resetAndShow }),
    audit: () => mountAudit(host.querySelector('#sa-audit')),
    settings: () => mountSettings(host.querySelector('#sa-settings'), { openBank: openBankSettings, isOwner: isOwner(), go: (k) => { location.hash = '#/' + k; } }),
    office: () => { const id = Number((location.hash.match(/^#\/office\/(\d+)/) || [])[1]); if (id) renderOfficePage(id); else location.hash = '#/offices'; },
    work: () => {
      const mine = host.querySelector('#sa-work-mine'), tasks = host.querySelector('#sa-work');
      mountMyGoal(host.querySelector('#sa-goal'));
      mountClients(mine, ME, { mine: true });
      let tasksMounted = false;
      host.querySelectorAll('[data-wt]').forEach(b => b.addEventListener('click', () => {
        const isTasks = b.dataset.wt === 'tasks';
        mine.hidden = isTasks; tasks.hidden = !isTasks;
        host.querySelectorAll('[data-wt]').forEach(x => x.classList.toggle('on', x === b));
        if (isTasks && !tasksMounted) { tasksMounted = true; mountWork(tasks, ME); }
      }));
    },
    clients: () => mountClients(host.querySelector('#sa-clients'), ME),
    crm: () => mountCrm(host.querySelector('#sa-crm'), ME),
    team: () => { mountSalesControl(host.querySelector('#sa-sales')); mountTeam(host.querySelector('#sa-team'), ME); },
    offices: () => loadOffices(),
    followup: () => mountFollowup(host.querySelector('#sa-followup')),
    payments: () => loadPaymentRequests(),
    subs: () => mountSubscriptions(host.querySelector('#sa-subs'), { canManage: can('offices.manage') }),
    sources: () => mountSources(host.querySelector('#sa-sources')),
    ai: () => {},
    alerts: () => mountAlerts(host.querySelector('#sa-alerts')),
    laws: () => mountLaws(host.querySelector('#sa-laws')),
  };
  const loaded = new Set();
  const allowed = (k) => loaders[k] && (!TAB_PERM[k] || can(TAB_PERM[k]));
  const openTab = (k) => {
    if (k !== 'overview' && !allowed(k)) k = 'overview';
    const m = SA_META[k] || SA_META.overview;
    host.querySelector('#adm-title').textContent = `${m.ic} ${m.label}`;
    host.querySelector('#adm-desc').textContent = m.desc;
    host.querySelector('#adm-crumb-group').textContent = m.group;
    document.title = `${m.label} · إدارة مُوكِّل`;
    window.__admCloseDrawer?.();
    window.scrollTo({ top: 0 });
    host.querySelectorAll('[data-sa-tab]').forEach(b => {
      const on = b.dataset.saTab === (SA_META[k]?.nav || k);
      b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on));
    });
    host.querySelectorAll('.sa-pane').forEach(p => { p.hidden = p.dataset.pane !== k; });
    try { localStorage.setItem(SA_TAB_KEY, k); } catch {}
    if (k === 'office') loaders.office();
    else if (!loaded.has(k)) { loaded.add(k); loaders[k](); }
  };
  // كل قسم ليه رابط (#/offices): زرار الرجوع بيشتغل، والرابط ينفع يتبعت ويتفتح على طول
  const keyFromHash = () => (location.hash.match(/^#\/([a-z]+)/) || [])[1];
  window.addEventListener('hashchange', () => openTab(keyFromHash() || 'overview'));
  const side = host.querySelector('#adm-side'), scrim = host.querySelector('#adm-scrim'), burger = host.querySelector('#adm-burger');
  const setDrawer = (open) => { side.classList.toggle('open', open); scrim.hidden = !open; burger.setAttribute('aria-expanded', String(open)); document.body.classList.toggle('adm-lock', open); };
  burger.addEventListener('click', () => setDrawer(!side.classList.contains('open')));
  scrim.addEventListener('click', () => setDrawer(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setDrawer(false); });
  window.__admCloseDrawer = () => setDrawer(false);
  const openPalette = installPalette({
    sections: navItems.flatMap(([, items]) => items).map(([key, ic, label]) => ({ key, ic, label })),
    go: (k) => { location.hash = '#/' + k; },
    openOffice: (id) => { location.hash = '#/office/' + id; },
  });
  host.querySelector('#adm-search').addEventListener('click', openPalette);
  let first = keyFromHash();
  if (!first) { try { first = localStorage.getItem(SA_TAB_KEY); } catch {} }
  if (!first || !allowed(first) && first !== 'overview') first = 'overview';
  if (!location.hash.startsWith('#/' + first)) history.replaceState(null, '', '#/' + first);
  openTab(first);
  // أي تاب تاني ممكن يطلب فتح المكتب
  document.addEventListener('adm-open-office', (e) => openOfficeModal(Number(e.detail)));

  if (can('sources.view')) loadStats(); else document.getElementById('sa-stats').remove();
  loadTabBadges(host);
  startChatBadgePolling();
  if (can('users.reset_password')) loadPasswordRequests();
}

// أرقام صغيرة على التابات: كام مكتب مستني رسالة النهارده، وكام طلب دفع مستني مراجعة
async function loadTabBadges(host) {
  const set = (k, n) => host.querySelectorAll(`[data-badge="${k}"]`).forEach(el => { el.textContent = n; el.hidden = !n; });
  saApiJson('/api/superadmin/work/tasks?due=today').then(d => set('work', (d.rows || []).length)).catch(() => {});
  if (can('followup.send')) saApiJson('/api/superadmin/followups').then(d => set('followup', d.due_today || 0)).catch(() => {});
  if (can('payments.view')) saApiJson('/api/superadmin/payment-requests?status=pending').then(l => set('payments', (l || []).length)).catch(() => {});
  // تنبيهات آخر 24 ساعة
  if (can('system.manage')) saApiJson('/api/superadmin/alerts').then(d => set('alerts', (d.alerts || []).filter(a => a.key !== 'test' && Date.now() - new Date(a.at) < 864e5).length)).catch(() => {});
}

// ============================================================
// AI tools
// ============================================================
async function runAiHealth() {
  const out = document.getElementById('sa-ai-out');
  out.textContent = '⏳ جاري فحص النماذج...';
  try {
    const d = await saApiJson('/api/superadmin/ai/health');
    // ⏳ = مشكلة مؤقتة عند المزود (الطلبات بتعدّي للي بعده لوحدها) — ❌ = محتاجة تدخّل (مفتاح/اشتراك)
    const BUSY = { overloaded: 'ضغط مؤقت عند المزود — بيرجع لوحده', quota: 'الحصة خلصت مؤقتاً — بترجع لوحدها', slow: 'بطيء دلوقتي — ماردّش في 20 ثانية' };
    const rows = (d.providers || []).map(p => `
      <div style="display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid var(--border-soft)">
        <span>${p.ok ? '✅' : p.busy ? '⏳' : '❌'} <strong>${esc(p.provider)}</strong> <span class="mono" style="font-size:12px">${esc(p.model || '')}</span></span>
        <span style="font-size:12px" title="${esc(p.error || '')}">${p.ok ? esc(p.ms + 'ms') : p.busy ? esc(BUSY[p.busy] || 'مؤقت') : esc(p.error || '')}</span>
      </div>`).join('');
    const anyBusy = (d.providers || []).some(p => !p.ok && p.busy);
    const v = d.vectorize || {};
    out.innerHTML = `${rows}
      ${anyBusy ? '<div style="margin-top:6px;font-size:12px;color:var(--text-soft)">⏳ مشكلة مؤقتة من ناحية المزود: الطلبات بتروح للمزود اللي بعده لوحدها، ومفيش حاجة محتاجة تتعمل.</div>' : ''}
      <div style="margin-top:8px">📚 المواد في الداتابيز: <strong>${esc(d.law_articles)}</strong> ·
        المفهرس في Vectorize: <strong>${esc(v.count ?? (v.error ? 'خطأ' : '—'))}</strong> ·
        بحث الويب (Tavily): ${d.tavily ? '✅' : '❌'}</div>`;
  } catch (e) {
    out.innerHTML = `<span style="color:var(--danger)">${esc(e.message)}</span>`;
  }
}

// لو الفهرسة وقفت في النص (حصة/نت) الضغطة الجاية بتكمّل من نفس المكان بدل ما تبدأ من الأول
let reindexAfter = 0;
async function runReindex() {
  const out = document.getElementById('sa-ai-out');
  const resume = reindexAfter > 0;
  if (!confirm(resume
    ? `هنكمّل الفهرسة من بعد المادة رقم ${reindexAfter}. نكمل؟`
    : 'هيتم فهرسة كل المواد القانونية على دفعات (ممكن ياخد كام دقيقة). نكمل؟')) return;
  let count = 0;
  try {
    for (;;) {
      const d = await saApiJson('/api/superadmin/ai/reindex-laws', {
        method: 'POST',
        body: JSON.stringify({ after_id: reindexAfter, limit: 50 }),
      });
      reindexAfter = d.last_id;
      count += d.indexed || 0;
      out.textContent = `⏳ اتفهرس ${count} مادة (وصلنا لرقم ${d.progress || reindexAfter} من ${d.total || '؟'})...`;
      if (d.done) break;
    }
    reindexAfter = 0;
    out.textContent = `✅ خلصت الفهرسة (${count} مادة). ممكن الأرقام في Vectorize تاخد دقيقة عشان تتحدث.`;
  } catch (e) {
    out.innerHTML = `<span style="color:var(--danger)">${esc(e.message)}</span> — اضغط الزرار تاني عشان تكمل.`;
  }
}

// ============================================================
// Stats
// ============================================================
async function loadStats() {
  const el = document.getElementById('sa-stats');
  el.innerHTML = '<div class="stat"><div class="n">—</div><div class="l">جاري التحميل</div></div>';

  try {
    const s = await saApiJson('/api/superadmin/stats');
    el.innerHTML = `
      <div class="stat"><div class="l">🏢 المكاتب</div><div class="n primary">${s.total_offices}</div></div>
      <div class="stat"><div class="l">👥 المستخدمين</div><div class="n">${s.total_users}</div></div>
      <div class="stat"><div class="l">✅ اشتراكات نشطة</div><div class="n success">${s.by_status.active || 0}</div>${s.by_period ? `<div class="meta" style="font-size:11.5px">📅 ${s.by_period.monthly || 0} شهري · 🗓️ ${s.by_period.yearly || 0} سنوي · ♾️ ${s.by_period.lifetime || 0} مدى الحياة</div>` : ''}</div>
      <div class="stat"><div class="l">🎁 تجارب</div><div class="n warning">${s.by_status.trial || 0}</div></div>
      <div class="stat" title="الشهري بسعره، والسنوي بسعر السنة ÷ 12، ومدى الحياة مش محسوب"><div class="l">💰 MRR (شهري)</div><div class="n">${fmtMoney(s.mrr_egp)} ج</div></div>
      <div class="stat"><div class="l">📈 ARR (سنوي)</div><div class="n success">${fmtMoney(s.arr_egp)} ج</div></div>
    `;
  } catch (e) {
    el.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

// ============================================================
// Payment Requests
// ============================================================
async function loadPaymentRequests() {
  const el = document.getElementById('sa-payment-requests');
  if (!el) return;
  el.innerHTML = '<div class="skeleton"></div>';

  try {
    const list = await saApiJson(`/api/superadmin/payment-requests?status=${currentPRStatus}`);
    if (!list.length) {
      el.innerHTML = '<div class="empty">مفيش طلبات في القسم ده</div>';
      return;
    }

    const planNames = {
      starter: 'الأساسية', pro: 'الاحترافية', plus: 'المتقدمة',
      lifetime_basic: 'تأسيس (مدى الحياة)', lifetime_pro: 'متكامل (مدى الحياة)'
    };
    const methodNames = { vodafone_cash: '📱 فودافون كاش', instapay: '⚡ إنستاباي', bank_transfer: '🏦 تحويل بنكي دولي' };
    const statusLabels = {
      pending:  { label: '⏳ قيد المراجعة', cls: 'trial' },
      approved: { label: '✅ مقبول',       cls: 'active' },
      rejected: { label: '❌ مرفوض',       cls: 'suspended' },
      cancelled: { label: '↩️ العميل لغاه', cls: 'expired' },
    };

    el.innerHTML = list.map(r => {
      const st = statusLabels[r.status] || { label: r.status, cls: 'trial' };
      return `
        <div class="item" data-pr-id="${r.id}" style="cursor:pointer">
          <div class="top">
            <span class="name">${esc(r.office_name_ar || r.office_name || 'مكتب #' + r.office_id)}</span>
            <span class="badge ${st.cls}">${st.label}</span>
          </div>
          <div class="meta">💎 ${planNames[r.plan] || r.plan}${r.period === 'yearly' ? ' (سنوي)' : ''} · 💰 ${fmtMoney(r.amount_egp)} ${r.currency === 'SAR' ? 'ر.س' : 'ج'}</div>
          <div class="meta" style="font-size:12.5px">
            ${methodNames[r.method] || r.method} · 📱 ${esc(r.sender_phone || '—')} · 📅 ${esc(fmtDate(r.created_at))}
          </div>
        </div>
      `;
    }).join('');

    el.querySelectorAll('[data-pr-id]').forEach(item => {
      item.addEventListener('click', () => openPRModal(Number(item.dataset.prId)));
    });

  } catch (e) {
    el.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

// ============================================================
// إعدادات التحويل البنكي الدولي (للمالك): بيانات الحساب اللي بتظهر للمكاتب السعودية في صفحة الدفع
// ============================================================
async function openBankSettings() {
  document.getElementById('sa-bank-modal')?.remove();
  const modal = document.createElement('div');
  modal.id = 'sa-bank-modal';
  modal.className = 'modal-overlay show';
  modal.innerHTML = `
    <div class="modal-card" style="max-width:480px">
      <div class="modal-header" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
        <h3 style="margin:0">🏦 التحويل البنكي الدولي</h3>
        <button class="icon-btn" data-action="close">✕</button>
      </div>
      <div id="sa-bank-content"><div class="skeleton"></div><div class="skeleton"></div></div>
    </div>`;
  document.body.appendChild(modal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal || e.target.closest('[data-action="close"]')) modal.remove();
  });

  const field = (id, label, value, ph, ltr = true) => `
    <div class="form-row" style="margin-bottom:12px">
      <label class="label" for="${id}">${label}</label>
      <input id="${id}" class="input" type="text" value="${esc(value || '')}" placeholder="${ph}" ${ltr ? 'dir="ltr"' : ''}>
    </div>`;

  try {
    const d = await saApiJson('/api/superadmin/payment-settings');
    const t = d.bank_transfer || {};
    document.getElementById('sa-bank-content').innerHTML = `
      <p class="meta" style="margin:0 0 14px;font-size:13px">البيانات دي بتظهر للمكاتب السعودية في صفحة الدفع. العميل بيحوّل بالريال ويكتب رقم العملية، وإنت بتوافق من «طلبات الدفع».</p>
      <label style="display:flex;gap:8px;align-items:center;margin-bottom:14px;font-weight:700">
        <input type="checkbox" id="bt-enabled" ${t.enabled ? 'checked' : ''}> تشغيل التحويل البنكي للمكاتب السعودية
      </label>
      ${field('bt-beneficiary', 'اسم المستفيد (زي ما هو في البنك) *', t.beneficiary, 'Mohamed ...')}
      ${field('bt-bank', 'اسم البنك', t.bank_name, 'Mashreq Bank - Egypt')}
      ${field('bt-iban', 'رقم IBAN *', t.iban, 'EG..')}
      ${field('bt-swift', 'كود SWIFT', t.swift, 'XXXXEGCX')}
      <div class="meta" id="bt-live" style="margin:6px 0 14px;font-size:12.5px">الحالة دلوقتي: ${d.live?.enabled ? '🟢 شغال وظاهر للعملاء' : '⚪ مقفول (العميل السعودي بيشوف الواتساب)'}</div>
      <button type="button" class="btn btn-primary btn-block" id="bt-save">💾 حفظ</button>`;

    document.getElementById('bt-save').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const r = await saApiJson('/api/superadmin/payment-settings', {
          method: 'PUT',
          body: JSON.stringify({ bank_transfer: {
            enabled: document.getElementById('bt-enabled').checked,
            beneficiary: document.getElementById('bt-beneficiary').value,
            bank_name: document.getElementById('bt-bank').value,
            iban: document.getElementById('bt-iban').value,
            swift: document.getElementById('bt-swift').value,
          } }),
        });
        toast(r.live?.enabled ? '✅ اتحفظ — التحويل البنكي شغال للمكاتب السعودية' : '✅ اتحفظ — التحويل البنكي مقفول', 'ok');
        modal.remove();
      } catch (err) { toast(err.message, 'bad'); btn.disabled = false; }
    });
  } catch (e) {
    document.getElementById('sa-bank-content').innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

// ============================================================
// PR Modal
// ============================================================
async function openPRModal(prId) {
  document.getElementById('sa-pr-modal')?.remove();

  const modal = document.createElement('div');
  modal.id = 'sa-pr-modal';
  modal.className = 'modal-overlay show';
  modal.innerHTML = `
    <div class="modal-card" style="max-width:480px">
      <div class="modal-header" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
        <h3 style="margin:0">💳 تفاصيل طلب الدفع</h3>
        <button class="icon-btn" data-action="close">✕</button>
      </div>
      <div id="sa-pr-content"><div class="skeleton"></div><div class="skeleton"></div></div>
    </div>
  `;
  document.body.appendChild(modal);

  modal.addEventListener('click', (e) => {
    if (e.target === modal || e.target.closest('[data-action="close"]')) {
      modal.remove();
    }
  });

  try {
    const r = await saApiJson(`/api/superadmin/payment-requests/${prId}`);
    const planNames = {
      starter: 'الأساسية', pro: 'الاحترافية', plus: 'المتقدمة',
      lifetime_basic: 'تأسيس (مدى الحياة)', lifetime_pro: 'متكامل (مدى الحياة)'
    };
    const methodNames = { vodafone_cash: '📱 فودافون كاش', instapay: '⚡ إنستاباي', bank_transfer: '🏦 تحويل بنكي دولي' };
    const statusLabels = { pending: '⏳ قيد المراجعة', approved: '✅ مقبول', rejected: '❌ مرفوض', cancelled: '↩️ العميل لغاه' };
    const isPending = r.status === 'pending';

    document.getElementById('sa-pr-content').innerHTML = `
      <div style="text-align:center;padding:8px 0 16px;border-bottom:1px solid var(--border-soft);margin-bottom:16px">
        <div style="font-size:18px;font-weight:800">${esc(r.office_name_ar || r.office_name || 'مكتب #' + r.office_id)}</div>
        <div style="font-size:12.5px;color:var(--text-soft);margin-top:4px">طلب #${r.id} · ${esc(fmtDate(r.created_at))}</div>
      </div>

      <div class="card" style="margin-bottom:16px;background:var(--gray-50)">
        <div style="display:flex;justify-content:space-between;margin-bottom:10px;font-size:14px">
          <span>الباقة:</span><strong>${planNames[r.plan] || r.plan} · ${r.period === 'yearly' ? '🗓️ سنوي' : '📅 شهري'}</strong>
        </div>
        <div style="display:flex;justify-content:space-between;margin-bottom:10px;font-size:14px">
          <span>المبلغ:</span><strong style="color:var(--primary)">${fmtMoney(r.amount_egp)} ${r.currency === 'SAR' ? 'ر.س' : 'ج'}</strong>
        </div>
        <div style="display:flex;justify-content:space-between;margin-bottom:10px;font-size:14px">
          <span>طريقة الدفع:</span><strong>${methodNames[r.method] || r.method}</strong>
        </div>
        <div style="display:flex;justify-content:space-between;margin-bottom:10px;font-size:14px">
          <span>رقم اللي حوّل:</span><strong style="font-family:var(--font-mono)">${esc(r.sender_phone || '—')}</strong>
        </div>
        ${r.sender_name ? `<div style="display:flex;justify-content:space-between;margin-bottom:10px;font-size:14px"><span>اسم اللي حوّل:</span><strong>${esc(r.sender_name)}</strong></div>` : ''}
        ${r.transfer_ref ? `<div style="display:flex;justify-content:space-between;margin-bottom:10px;font-size:14px"><span>رقم العملية:</span><strong style="font-family:var(--font-mono)">${esc(r.transfer_ref)}</strong></div>` : ''}
        ${r.notes ? `<div style="padding-top:10px;border-top:1px solid var(--border);font-size:13px"><strong>ملاحظات:</strong> ${esc(r.notes)}</div>` : ''}
      </div>

      <div style="text-align:center;margin-bottom:12px;font-size:14px;font-weight:700;color:var(--text-soft)">
        الحالة: ${statusLabels[r.status] || r.status}
      </div>

      ${isPending && can('payments.approve') ? `
        <div style="display:flex;flex-direction:column;gap:8px">
          <label class="label">مدة الاشتراك بعد الموافقة (يوم)</label>
          <input id="sa-pr-days" class="input" type="number" value="${r.period === 'yearly' ? 365 : 30}" min="1" max="400">
          <button class="btn btn-primary btn-block" data-action="approve" style="margin-top:8px">✅ موافقة وتفعيل الاشتراك</button>
          <label class="label" style="margin-top:8px">سبب الرفض (لو هترفض)</label>
          <input id="sa-pr-reason" class="input" type="text" placeholder="مثلاً: لم يصل المبلغ">
          <button class="btn btn-ghost btn-block" data-action="reject" style="color:var(--danger)">❌ رفض الطلب</button>
        </div>
      ` : `
        ${r.rejection_reason ? `
          <div class="card" style="background:var(--danger-50,#FEF2F2);border:1px solid #FCA5A5">
            <div style="font-size:13px;color:#991B1B"><strong>سبب الرفض:</strong> ${esc(r.rejection_reason)}</div>
          </div>
        ` : ''}
      `}
    `;

    if (isPending && can('payments.approve')) {
      modal.querySelector('[data-action="approve"]').addEventListener('click', async () => {
        const days = Number(document.getElementById('sa-pr-days').value) || (r.period === 'yearly' ? 365 : 30);
        if (!confirm(`متأكد من الموافقة؟\nهيتم تفعيل الاشتراك لمدة ${days} يوم.`)) return;
        try {
          await saApiJson(`/api/superadmin/payment-requests/${prId}/approve`, {
            method: 'POST',
            body: JSON.stringify({ days }),
          });
          toast('✅ تم التفعيل', 'ok');
          modal.remove();
          await Promise.all([can('sources.view') && loadStats(), loadOffices(), loadPaymentRequests()]);
        } catch (e) { toast(e.message, 'bad'); }
      });

      modal.querySelector('[data-action="reject"]').addEventListener('click', async () => {
        const reason = document.getElementById('sa-pr-reason').value.trim();
        if (!reason) return toast('اكتب سبب الرفض', 'bad');
        if (!confirm('متأكد من الرفض؟')) return;
        try {
          await saApiJson(`/api/superadmin/payment-requests/${prId}/reject`, {
            method: 'POST',
            body: JSON.stringify({ reason }),
          });
          toast('❌ تم الرفض', 'ok');
          modal.remove();
          await loadPaymentRequests();
        } catch (e) { toast(e.message, 'bad'); }
      });
    }
  } catch (e) {
    document.getElementById('sa-pr-content').innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

// ============================================================
// Offices list
// ============================================================
async function loadOffices() {
  const el = document.getElementById('sa-offices-list');
  el.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>';

  try {
    const params = new URLSearchParams();
    if (currentFilter.search) params.set('search', currentFilter.search);
    if (currentFilter.plan)   params.set('plan', currentFilter.plan);
    if (currentFilter.status) params.set('status', currentFilter.status);
    if (currentFilter.country) params.set('country', currentFilter.country);

    const list = await saApiJson('/api/superadmin/offices?' + params.toString());
    if (!list.length) {
      el.innerHTML = '<div class="empty">مفيش مكاتب مطابقة</div>';
      return;
    }

    el.innerHTML = list.map(o => {
      const planLabels = {
        free: 'مجانية', starter: 'أساسية', pro: 'احترافية', plus: 'متقدمة',
        lifetime_basic: 'تأسيس (مدى الحياة)', lifetime_pro: 'متكامل (مدى الحياة)'
      };
      const statusLabels = { trial: '🎁 تجربة', active: '✅ نشط', expired: '⏰ منتهي', cancelled: '❌ ملغي' };


      return `
        <div class="item" data-office-id="${o.id}" style="cursor:pointer">
          <div class="top">
            <span class="name">${esc(o.name_ar || o.name || 'مكتب #' + o.id)} <span class="sa-country sa-country-${o.country || 'EG'}">${COUNTRY_BADGE[o.country] || COUNTRY_BADGE.EG}</span></span>
            <span class="badge ${o.status === 'active' ? 'active' : o.status === 'trial' ? 'trial' : 'suspended'}">
              ${o.status === 'active' ? '✅ مشترك' : o.status === 'trial' ? '🎁 تجربة' : '⛔ موقوف'}
            </span>
          </div>
          <div class="meta">
            💎 ${planLabels[o.sub_plan] || o.sub_plan || '—'}
            · 👥 ${o.users_count} مستخدم · 📁 ${o.cases_count} قضية · 👤 ${o.clients_count} موكل
          </div>
          <div class="meta" style="font-size:12px">
            ${o.owner_name ? `👤 ${esc(o.owner_name)}` : ''}

            ${o.owner_email ? ` · ✉️ ${esc(o.owner_email)}` : ''}
          </div>
          ${(() => {
            // المشترك: نهاية الاشتراك — غير كده: نهاية التجربة (من offices)
            if (o.status === 'active') return /^lifetime_/.test(o.sub_plan || '') ? '<div class="meta" style="font-size:12px">♾️ مدى الحياة</div>'
              : o.sub_expires_at ? `<div class="meta" style="font-size:12px">📅 الاشتراك لحد: ${esc(fmtDate(o.sub_expires_at))}</div>` : '';
            const t = o.trial_ends_at || o.sub_trial_ends_at;
            return t ? `<div class="meta" style="font-size:12px">📅 ${o.status === 'trial' ? 'تنتهي التجربة' : 'التجربة خلصت'}: ${esc(fmtDate(t))}</div>` : '';
          })()}
          ${o.owner_phone ? `<div class="adm-actions">${contactButtons({ phone: o.owner_phone, country: o.country, officeId: o.id, officeName: o.name_ar || o.name, name: o.owner_name, waText: `مرحباً ${o.owner_name || ''}، أنا من منصة مُوكِّل. حابب أطمن على تجربتك للمنصة وأجاوب على أي استفسار.` })}</div>` : ''}
        </div>
      `;
    }).join('');

    el.querySelectorAll('[data-office-id]').forEach(item => {
      item.addEventListener('click', () => openOfficeModal(Number(item.dataset.officeId)));
    });
  } catch (e) {
    el.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

// ============================================================
// ⬇️ تصدير المكاتب لفريق التليسيلز (Excel بالعربي، بنفس مُصدِّر باقي الشاشات)
// ============================================================
const EXPORT_PLAN = {
  free: 'مجانية', starter: 'أساسية', pro: 'احترافية', plus: 'متقدمة',
  lifetime_basic: 'تأسيس (مدى الحياة)', lifetime_pro: 'متكامل (مدى الحياة)',
};
const EXPORT_STATUS = { trial: 'تجربة', active: 'نشط', expired: 'منتهي', cancelled: 'ملغي' };

// رقم دولي بـ + حسب دولة المكتب نفسه (مش دولة اللي بيصدّر)
export function intlPhone(phone, officeCountry) {
  const s = String(phone || '').trim();
  if (!s) return '';
  const d = s.replace(/\D/g, '');
  if (officeCountry === 'SA' && !s.startsWith('+') && !d.startsWith('00')) {
    if (/^966\d{8,9}$/.test(d)) return '+' + d;
    if (/^0\d{8,9}$/.test(d)) return '+966' + d.slice(1);    // موبايل 05… أو أرضي 01…
    if (/^5\d{8}$/.test(d)) return '+966' + d;
  }
  const n = normalizePhone(s);
  return n ? '+' + n : '';
}

const dayTime = (s) => (s ? String(s).replace('T', ' ').slice(0, 16) : '');

// الأعمدة بالترتيب اللي فريق المبيعات بيحتاجه: مين وإزاي نوصله، وبعدين وضعه واستخدامه
export const EXPORT_COLUMNS = [
  { label: 'رقم المكتب', value: o => o.id, type: 'number' },
  { label: 'اسم المكتب', value: o => o.name_ar || o.name || '' },
  { label: 'الدولة', value: o => (o.country === 'SA' ? 'السعودية' : 'مصر') },
  { label: 'صاحب المكتب', value: o => o.owner_name || '' },
  { label: 'موبايل صاحب المكتب', value: o => intlPhone(o.owner_phone, o.country) },
  { label: 'رابط واتساب', value: o => { const p = intlPhone(o.owner_phone, o.country); return p ? 'https://wa.me/' + p.slice(1) : ''; } },
  { label: 'إيميل صاحب المكتب', value: o => o.owner_email || '' },
  { label: 'تليفون المكتب', value: o => intlPhone(o.office_phone, o.country) },
  { label: 'إيميل المكتب', value: o => o.office_email || '' },
  { label: 'الباقة', value: o => EXPORT_PLAN[o.sub_plan] || o.sub_plan || '' },
  { label: 'حالة الاشتراك', value: o => EXPORT_STATUS[o.sub_status] || o.sub_status || '' },
  { label: 'مرحلة التجربة', value: o => o.segment_label || '' },
  { label: 'باقي على التجربة (يوم)', value: o => (o.days_left == null ? '' : Math.max(0, o.days_left)), type: 'number' },
  { label: 'تاريخ التسجيل', value: o => o.created_at, type: 'date' },
  { label: 'أيام من التسجيل', value: o => o.days_since_signup ?? '', type: 'number' },
  { label: 'نهاية التجربة', value: o => o.trial_ends_at, type: 'date' },
  { label: 'نهاية الاشتراك', value: o => o.expires_at, type: 'date' },
  { label: 'المدفوع', value: o => o.amount_paid || 0, type: 'number' },
  { label: 'المستخدمين', value: o => o.users_count ?? 0, type: 'number' },
  { label: 'القضايا', value: o => o.cases_count ?? 0, type: 'number' },
  { label: 'الموكلين', value: o => o.clients_count ?? 0, type: 'number' },
  { label: 'آخر حركة', value: o => dayTime(o.last_activity_at) },
  { label: 'آخر دخول', value: o => dayTime(o.last_login_at) },
  { label: 'مصدر التسجيل', value: o => o.source_label || '' },
  { label: 'الحملة', value: o => o.signup_campaign || '' },
  { label: 'رسايل متابعة اتبعتت', value: o => o.sent_count ?? 0, type: 'number' },
  { label: 'آخر رسالة متابعة', value: o => dayTime(o.last_sent_at) },
  { label: 'المتابعة موقوفة', value: o => (o.stopped ? 'أيوه' : '') },
  { label: 'ملاحظات المتابعة', value: o => o.note || '' },
];

async function exportOfficesXlsx(btn) {
  const params = new URLSearchParams();
  for (const k of ['search', 'plan', 'status', 'country']) if (currentFilter[k]) params.set(k, currentFilter[k]);
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = '⏳ بيجهّز الملف…';
  try {
    const { rows } = await saApiJson('/api/superadmin/offices/export?' + params.toString());
    if (!rows?.length) return toast('مفيش مكاتب مطابقة للفلاتر', 'bad');
    await toExcel({
      title: 'مكاتب مُوكِّل',
      blocks: [{ type: 'table', columns: EXPORT_COLUMNS, rows }],
    }, 'mowakkil-offices');
    toast(`✅ اتصدّر ${rows.length} مكتب`, 'ok');
  } catch (e) {
    toast(e.message, 'bad');
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

// ============================================================
// Office Modal
// ============================================================
// تفاصيل المكتب بقت صفحة كاملة ليها رابط (#/office/123) بدل نافذة صغيرة
function openOfficeModal(officeId) { location.hash = '#/office/' + officeId; }

async function renderOfficePage(officeId) {
  currentOfficeId = officeId;
  const modal = document.getElementById('sa-office-page');
  modal.innerHTML = '<div id="sa-office-content"><div class="skeleton"></div><div class="skeleton"></div></div>';
  const leave = () => { location.hash = '#/offices'; };
  const refreshLists = () => Promise.all([can('sources.view') && loadStats(), loadOffices()]);

  try {
    const data = await saApiJson(`/api/superadmin/offices/${officeId}`);
    const { office, subscription: sub, history } = data;

    const planLabels = {
      free: 'المجانية', starter: 'الأساسية', pro: 'الاحترافية', plus: 'المتقدمة',
      lifetime_basic: 'التأسيس (مدى الحياة)', lifetime_pro: 'المكتب المتكامل (مدى الحياة)'
    };
    const statusLabels = { trial: '🎁 تجربة', active: '✅ نشط', expired: '⏰ منتهي', cancelled: '❌ ملغي' };


    document.getElementById('sa-office-content').innerHTML = `
      <a class="adm-back" href="#/offices">← كل المكاتب</a>
      <div class="adm-office-head">
        <div>
          <h3>${esc(office.name_ar || office.name)}</h3>
          <div class="adm-office-sub">رقم ${office.id} · اتسجّل ${esc(fmtDate(office.created_at))}${office.country ? ' · ' + esc(COUNTRY_BADGE[office.country] || office.country) : ''} · ${office.org_type === 'company' ? '🏢 شركة' : '⚖️ مكتب / محامي'}</div>
        </div>
        <span class="badge">${esc(statusLabels[sub?.status] || '')}</span>
      </div>

      <div class="stats" style="margin-bottom:16px">
        <div class="stat"><div class="l">👥 مستخدمين</div><div class="n">${office.users_count}</div></div>
        <div class="stat"><div class="l">📁 قضايا</div><div class="n">${office.cases_count}</div></div>
        <div class="stat"><div class="l">👤 موكلين</div><div class="n">${office.clients_count}</div></div>
      </div>

      <div class="adm-office-grid"><div class="adm-col">

      ${office.owner_name || office.owner_phone || office.owner_email ? `
        <div class="card" style="margin-bottom:12px;background:var(--gray-50)">
          <h4 style="margin:0 0 12px;font-size:14px">👤 بيانات صاحب المكتب</h4>
          ${office.owner_name ? `<div style="display:flex;justify-content:space-between;margin-bottom:8px;font-size:13.5px"><span>الاسم:</span><strong>${esc(office.owner_name)}</strong></div>` : ''}
          ${office.owner_phone ? `<div class="adm-actions" style="margin-bottom:8px">${contactButtons({ phone: office.owner_phone, country: office.country, officeId: office.id, officeName: office.name_ar || office.name, name: office.owner_name, waText: `مرحباً ${office.owner_name || ''}، أنا من منصة مُوكِّل. حابب أطمن على تجربتك للمنصة وأجاوب على أي استفسار.` })}</div>` : office.contact_hidden ? '<div style="font-size:12.5px">🔒 التليفون مخفي</div>' : ''}
          ${office.owner_email ? `<div style="display:flex;justify-content:space-between;font-size:13.5px"><span>الإيميل:</span><strong>${esc(office.owner_email)}</strong></div>` : ''}

        </div>
      ` : ''}

      <div class="card" style="margin-bottom:12px;background:var(--gray-50)">
        <h4 style="margin:0 0 12px;font-size:14px">💎 الاشتراك الحالي</h4>
        <div style="display:flex;justify-content:space-between;margin-bottom:8px;font-size:13.5px"><span>الباقة:</span><strong>${planLabels[sub?.plan] || sub?.plan || '—'}</strong></div>
        
        ${(() => {
          // المكتب المشترك: تاريخ نهاية الاشتراك (مش تاريخ التجربة القديم) — المكتب في التجربة: نهاية التجربة
          const paid = office.status === 'active' || /الاشتراك/.test(office.suspended_reason || '');
          const d = paid ? sub?.expires_at : (office.trial_ends_at || sub?.trial_ends_at);
          if (paid && /^lifetime_/.test(sub?.plan || '')) return '<div style="display:flex;justify-content:space-between;font-size:13.5px"><span>المدة:</span><strong>♾️ مدى الحياة</strong></div>';
          return d ? `<div style="display:flex;justify-content:space-between;font-size:13.5px"><span>${paid ? 'الاشتراك لحد' : 'التجربة لحد'}:</span><strong>${esc(fmtDate(d))}</strong></div>` : '';
        })()}
        <div style="display:flex;justify-content:space-between;font-size:13.5px;margin-top:8px"><span>حالة المكتب:</span><strong>${office.status === 'active' ? '✅ مشترك' : office.status === 'trial' ? '🎁 تجربة' : '⛔ موقوف' + (office.suspended_reason ? ' (' + esc(office.suspended_reason) + ')' : '')}</strong></div>
        <button class="btn btn-ghost btn-sm" style="margin-top:10px" data-action="goto-subs">🎛️ إدارة الاشتراك (تفعيل · مد · تاريخ · إيقاف)</button>
      </div>

      <div class="card" style="margin-bottom:12px;background:var(--gray-50)">
        <h4 style="margin:0 0 10px;font-size:14px">👥 مستخدمين المكتب</h4>
        <div id="sa-office-users" style="font-size:13px;color:var(--text-soft)">جاري التحميل…</div>
      </div>

      <div class="card" style="margin-bottom:12px;background:var(--gray-50)">
        <h4 style="margin:0 0 10px;font-size:14px">📞 المتابعة والمكالمات</h4>
        <div id="sa-office-history" style="font-size:13px;color:var(--text-soft)">جاري التحميل…</div>
      </div>

      </div><div class="adm-col">
      ${can('offices.manage') ? `
      <div class="card" style="margin-bottom:12px"><h4 style="margin:0 0 12px;font-size:14px">🎛️ التحكم في الاشتراك</h4>
      <label class="label">🎛️ تغيير الباقة</label>
      <select id="sa-plan-select" class="select">
        <option value="starter" ${sub?.plan === 'starter' ? 'selected' : ''}>الأساسية</option>
        <option value="pro" ${sub?.plan === 'pro' ? 'selected' : ''}>الاحترافية</option>
        <option value="plus" ${sub?.plan === 'plus' ? 'selected' : ''}>المتقدمة</option>
        ${/^lifetime_/.test(sub?.plan || '') ? `<option value="${sub.plan}" selected>${sub.plan === 'lifetime_pro' ? 'المكتب المتكامل' : 'التأسيس'} (مدى الحياة · مشترك قديم)</option>` : ''}
      </select>
      <label class="label" style="margin-top:8px">🗓️ مدة الاشتراك</label>
      <select id="sa-plan-days" class="select">
        <option value="30">شهري (30 يوم)</option>
        <option value="365">سنوي (365 يوم)</option>
      </select>

      <button class="btn btn-primary btn-block" style="margin-top:12px" data-action="change-plan">
        💾 حفظ الباقة
      </button>

      <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap">
        <button class="btn btn-ghost" data-action="extend" data-days="15">+15 يوم</button>
        <button class="btn btn-ghost" data-action="extend" data-days="30">+30 يوم</button>
        <button class="btn btn-ghost" data-action="suspend" style="color:var(--danger)">⛔ إيقاف</button>
        <button class="btn btn-ghost" data-action="activate" style="color:var(--success)">✅ تفعيل</button>
      </div></div>
      <div class="card" style="margin-bottom:12px"><h4 style="margin:0 0 8px;font-size:14px">🏷️ نوع الحساب</h4>
        <p style="font-size:12.5px;color:var(--text-soft);margin:0 0 8px;line-height:1.7">لو العميل اختار غلط وقت التسجيل. التغيير بيغيّر الكلمات والقوايم بس — مفيش أي بيانات بتتمسح، وبيتسجل في السجل.</p>
        <select id="sa-org-select" class="select">
          <option value="firm" ${office.org_type !== 'company' ? 'selected' : ''}>⚖️ محامي / مكتب محاماة</option>
          <option value="company" ${office.org_type === 'company' ? 'selected' : ''}>🏢 شركة (إدارة قانونية)</option>
        </select>
        <button class="btn btn-ghost btn-block" style="margin-top:8px" data-action="change-org">💾 حفظ نوع الحساب</button>
      </div>` : ''}

      ${isOwner() ? `
      <button class="btn btn-ghost btn-block" data-action="delete-office" style="color:var(--danger);margin-top:8px;border-color:var(--danger)">
        🗑️ حذف المكتب نهائيًا
      </button>` : ''}

      ${history?.length ? `
        <details style="margin-top:16px">
          <summary style="cursor:pointer;font-size:13px;color:var(--text-soft)">📜 سجل التغييرات (${history.length})</summary>
          <div style="margin-top:8px;font-size:12.5px">
            ${history.map(h => `
              <div style="padding:6px 0;border-bottom:1px solid var(--border-soft)">
                ${esc(h.old_plan || '—')} → ${esc(h.new_plan)}
                <span style="color:var(--text-soft)"> · ${esc(fmtDate(h.created_at))}</span>
              </div>
            `).join('')}
          </div>
        </details>
      ` : ''}
      </div></div>
    `;

    loadOfficeUsers(officeId);
    loadOfficeHistory(officeId);

    modal.querySelector('[data-action="goto-subs"]')?.addEventListener('click', () => { location.hash = '#/subs'; });

    modal.querySelector('[data-action="change-org"]')?.addEventListener('click', async () => {
      const org = document.getElementById('sa-org-select').value;
      if (org === (office.org_type === 'company' ? 'company' : 'firm')) return toast('ده نوع الحساب الحالي', 'info');
      if (!confirm(`تغيير نوع الحساب لـ «${org === 'company' ? 'شركة' : 'مكتب / محامي'}»؟\nالكلمات والقوايم هتتغيّر عند العميل — ومفيش أي بيانات هتتمسح.`)) return;
      try {
        await saApiJson(`/api/superadmin/offices/${officeId}`, { method: 'PATCH', body: JSON.stringify({ org_type: org }) });
        toast('✅ اتغيّر نوع الحساب', 'ok');
        renderOfficePage(officeId);
      } catch (e) { toast(e.message, 'bad'); }
    });

    modal.querySelector('[data-action="change-plan"]')?.addEventListener('click', async () => {
      const plan = document.getElementById('sa-plan-select').value;
      try {
        await saApiJson(`/api/superadmin/offices/${officeId}/change-plan`, {
          method: 'POST',
          body: JSON.stringify({ plan, status: 'active', days: Number(document.getElementById('sa-plan-days')?.value) || 30 }),
        });
        toast('✅ تم تحديث الباقة', 'ok');
        await refreshLists();
        renderOfficePage(officeId);
      } catch (e) { toast(e.message, 'bad'); }
    });

    modal.querySelectorAll('[data-action="extend"]').forEach(b => {
      b.addEventListener('click', async () => {
        try {
          await saApiJson(`/api/superadmin/offices/${officeId}`, {
            method: 'PATCH',
            body: JSON.stringify({ extend_days: Number(b.dataset.days) }),
          });
          toast(`✅ اتمدّد ${b.dataset.days} يوم`, 'ok');
          renderOfficePage(officeId);
        } catch (e) { toast(e.message, 'bad'); }
      });
    });

    modal.querySelector('[data-action="suspend"]')?.addEventListener('click', async () => {
      try {
        await saApiJson(`/api/superadmin/offices/${officeId}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'suspended' }),
        });
        toast('⛔ تم الإيقاف', 'ok');
        await refreshLists();
        renderOfficePage(officeId);
      } catch (e) { toast(e.message, 'bad'); }
    });

    modal.querySelector('[data-action="activate"]')?.addEventListener('click', async () => {
      try {
        await saApiJson(`/api/superadmin/offices/${officeId}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'active' }),
        });
        toast('✅ تم التفعيل', 'ok');
        await refreshLists();
        renderOfficePage(officeId);
      } catch (e) { toast(e.message, 'bad'); }
    });

    modal.querySelector('[data-action="delete-office"]')?.addEventListener('click', async () => {
      if (!confirm('⚠️ متأكد؟ هيتم حذف كل بيانات المكتب:\n- القضايا\n- الموكلين\n- الفواتير\n- المستخدمين\n- الاشتراكات\n\nلا يمكن التراجع!')) return;
      if (!confirm('⚠️ تأكيد أخير — هل أنت متأكد 100%؟')) return;

      try {
        await saApiJson(`/api/superadmin/offices/${officeId}`, { method: 'DELETE' });
        toast('🗑️ تم حذف المكتب', 'ok');
        leave();
        await refreshLists();
      } catch (e) {
        toast(e.message, 'bad');
      }
    });

  } catch (e) {
    document.getElementById('sa-office-content').innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

// ============================================================
// Render (fallback)
// ============================================================
// سجل المتابعة للمكتب: مين ماسكه، والمكالمات والرسايل ونتايجها
async function loadOfficeHistory(officeId) {
  const box = document.getElementById('sa-office-history');
  if (!box) return;
  try {
    const d = await saApiJson(`/api/superadmin/offices/${officeId}/history`);
    const fu = d.followup || {};
    const items = [
      ...d.contacts.map(c => ({ at: c.created_at, html: `${c.channel === 'whatsapp' ? '💬' : c.channel === 'meeting' ? '🤝' : '📞'} <strong>${esc(d.outcomes[c.outcome] || c.outcome)}</strong> — ${esc(c.agent_name || '')}${c.note ? `<div style="color:var(--text)">${esc(c.note)}</div>` : ''}` })),
      ...d.messages.map(m => ({ at: m.sent_at, html: `📣 رسالة «${esc(m.title || m.template_key)}»${m.agent_name ? ' — ' + esc(m.agent_name) : ''}` })),
    ].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 30);
    const open = d.tasks.filter(t => t.status === 'open');
    box.innerHTML = `
      <div style="margin-bottom:6px">👤 المسؤول: <strong>${esc(fu.assigned_name || 'مش متوزّع')}</strong>
        ${fu.next_followup_at ? ` · 📅 المتابعة الجاية: <strong>${esc(fmtDate(fu.next_followup_at))}</strong>` : ''}</div>
      <div class="adm-note">
        <label class="label" for="sa-off-note">📝 ملاحظات داخلية (مش بتظهر للعميل)</label>
        <textarea id="sa-off-note" class="input" rows="3" maxlength="1000" placeholder="مثلاً: طلب يكلمه بعد الظهر، مهتم بالباقة السنوية…">${esc(fu.note || '')}</textarea>
        <button class="btn btn-ghost btn-sm" id="sa-off-note-save" type="button" style="margin-top:6px">💾 حفظ الملاحظة</button>
      </div>
      ${open.length ? `<div style="margin-bottom:6px">📌 مهام مفتوحة: ${open.map(t => `${esc(d.kinds[t.kind] || t.kind)} (${esc(t.agent_name || '')} · ${esc(fmtDate(t.due_at))})`).join('، ')}</div>` : ''}
      ${items.length ? items.map(i => `<div style="padding:6px 0;border-top:1px solid var(--border-soft)">${i.html}<div style="font-size:11.5px">${esc(fmtDate(i.at))}</div></div>`).join('') : '<div>لسه مفيش تواصل متسجّل</div>'}`;
    box.querySelector('#sa-off-note-save')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      try {
        await saApiJson(`/api/superadmin/followups/${officeId}`, { method: 'PATCH', body: JSON.stringify({ note: box.querySelector('#sa-off-note').value.trim() }) });
        toast('✅ اتحفظت الملاحظة', 'ok');
      } catch (e) { toast(e.message, 'bad'); }
      btn.disabled = false;
    });
  } catch (e) { box.textContent = e.message; }
}
// ============================================================
// مستخدمين المكتب + إعادة تعيين كلمة السر (للعميل اللي نسيها)
// ============================================================
const ROLE_LABELS = { admin: 'صاحب المكتب', lawyer: 'محامي', secretary: 'سكرتير', accountant: 'محاسب' };

function tempPassword() {
  // من غير حروف بتتلخبط (0/O و1/l/I)
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const a = crypto.getRandomValues(new Uint32Array(8));
  return 'Mw-' + [...a].map(n => chars[n % chars.length]).join('');
}

async function loadOfficeUsers(officeId) {
  const box = document.getElementById('sa-office-users');
  if (!box) return;
  try {
    const users = await saApiJson(`/api/superadmin/offices/${officeId}/users`);
    if (!users.length) { box.textContent = 'مفيش مستخدمين'; return; }
    box.innerHTML = users.map(u => `
      <div style="display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--border-soft);flex-wrap:wrap">
        <div style="flex:1;min-width:150px">
          <div style="font-weight:700;color:var(--text)">${esc(u.full_name || '—')} <span style="font-weight:400;font-size:12px;color:var(--text-soft)">· ${esc(ROLE_LABELS[u.role] || u.role || '')}${u.active ? '' : ' · موقوف'}</span></div>
          <div style="font-size:12px;font-family:var(--font-mono)">${esc(u.phone || u.email || (u.contact_hidden ? '🔒 التليفون مخفي' : ''))}</div>
        </div>
        ${can('users.reset_password') ? `<button class="btn btn-ghost btn-sm" data-reset-user="${u.id}">🔑 إعادة تعيين كلمة السر</button>` : ''}
        <div style="width:100%;font-size:12px;color:var(--text-soft);display:flex;gap:10px;flex-wrap:wrap">${securityLine(u)}</div>
        ${can('users.reset_password') ? `<div style="width:100%;display:flex;gap:6px;flex-wrap:wrap">
          ${isLocked(u) || u.failed_logins > 0 ? `<button class="btn btn-ghost btn-sm" data-support="unlock" data-uid="${u.id}">🔓 فك القفل</button>` : ''}
          ${u.totp_on ? `<button class="btn btn-ghost btn-sm" data-support="clear_2fa" data-uid="${u.id}">🔐 إيقاف التحقق بخطوتين</button>` : ''}
          <button class="btn btn-ghost btn-sm" data-support="logout_all" data-uid="${u.id}">🚪 خروج من كل الأجهزة</button>
        </div>` : ''}
        <div data-reset-result="${u.id}" style="width:100%"></div>
      </div>`).join('');

    box.querySelectorAll('[data-support]').forEach(btn => btn.addEventListener('click', async () => {
      const u = users.find(x => x.id === Number(btn.dataset.uid));
      if (await supportAction(u, btn.dataset.support)) loadOfficeUsers(officeId);
    }));
    box.querySelectorAll('[data-reset-user]').forEach(btn => btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.resetUser);
      const u = users.find(x => x.id === id);
      const res = box.querySelector(`[data-reset-result="${id}"]`);
      await resetAndShow(u, btn, res);
    }));
  } catch (e) { box.textContent = e.message; }
}

// 🛟 حالة أمان المستخدم + أدوات الدعم
const isLocked = u => !!u.locked_until && new Date(u.locked_until.replace(' ', 'T') + (u.locked_until.endsWith('Z') ? '' : 'Z')) > new Date();
function securityLine(u) {
  return [
    `آخر دخول: ${u.last_login_at ? esc(String(u.last_login_at).slice(0, 16)) : 'لسه'}`,
    u.totp_on ? '🔐 التحقق بخطوتين متفعّل' : 'التحقق بخطوتين مقفول',
    isLocked(u) ? '<b style="color:var(--danger)">🔒 الحساب مقفول مؤقتاً من كتر المحاولات</b>' : '',
    u.failed_logins > 0 ? `محاولات غلط: ${Number(u.failed_logins)}` : '',
  ].filter(Boolean).map(x => `<span>${x}</span>`).join('');
}
const SUPPORT_TEXT = {
  unlock: { title: 'فك قفل الحساب', note: 'الحساب بيتقفل مؤقتاً بعد محاولات دخول غلط كتير. فك القفل بيصفّر العداد، والعميل يدخل بالباسورد عادي.' },
  clear_2fa: { title: 'إيقاف التحقق بخطوتين', note: 'استخدمه بس لو العميل ضيّع الموبايل وأكواد الاسترجاع كمان. بعدها هيدخل بالباسورد بس، ويقدر يفعّله تاني من «حسابي».' },
  logout_all: { title: 'خروج من كل الأجهزة', note: 'كل الأجهزة الداخلة على الحساب ده هتخرج (مثلاً موبايل اتسرق، أو موظف ساب المكتب).' },
};
const VERIFY_CHECKLIST = `قبل ما تكمّل، اتأكد إنه صاحب الحساب فعلاً:
• بيكلّمك من رقم الموبايل المسجّل أو بعت من الإيميل المسجّل
• قالك اسم المكتب واسمه بالظبط
• قالك اسم موكل أو قضية من عنده
• لو مش متأكد: ما تكمّلش، واطلب منه يكلّم صاحب المكتب`;
async function supportAction(u, kind) {
  const t = SUPPORT_TEXT[kind];
  if (!u || !t) return false;
  if (!confirm(`${t.title} — «${u.full_name || ''}»\n\n${t.note}\n\n${VERIFY_CHECKLIST}\n\nتكمّل؟`)) return false;
  const reason = prompt('اكتب السبب وإزاي اتأكدت من شخصيته (بيتسجل، وصاحب المكتب بيشوفه):', '');
  if (reason == null) return false;
  if (reason.trim().length < 5) { toast('لازم تكتب السبب', 'bad'); return false; }
  try {
    await saApiJson(`/api/superadmin/users/${u.id}/support`, { method: 'POST', body: JSON.stringify({ action: kind, reason: reason.trim() }) });
    toast(`✅ ${t.title}: تم`, 'ok');
    return true;
  } catch (e) { toast(e.message, 'bad'); return false; }
}

// بيعمل كلمة سر مؤقتة للمستخدم ويعرضها مع «نسخ» و«ابعتها واتساب»
async function resetAndShow(u, btn, res) {
      const id = u.id;
      if (!confirm(`هتتغير كلمة السر بتاعة «${u.full_name || ''}» لكلمة سر مؤقتة جديدة، والقديمة مش هتشتغل تاني. تكمّل؟`)) return false;
      const pass = tempPassword();
      btn.disabled = true;
      try {
        await saApiJson(`/api/superadmin/users/${id}/reset-password`, { method: 'PATCH', body: JSON.stringify({ new_password: pass }) });
        const login = u.phone || u.email || '';
        const msg = `أهلاً ${u.full_name || ''}، اتعملت لحضرتك كلمة سر مؤقتة على مُوكِّل:\n${pass}\n\nادخل برقمك (${login}) وكلمة السر دي، وبعدين غيّرها من «حسابي» ← تغيير كلمة السر.`;
        const wa = u.phone ? (waLinkFor(u.phone, msg) || '') : '';
        res.innerHTML = `
          <div style="background:var(--gray-100, #eef6f0);border:1px solid var(--success);border-radius:8px;padding:10px;margin-top:6px;color:var(--text)">
            <div style="font-size:12.5px;margin-bottom:6px">✅ كلمة السر المؤقتة (ابعتها للعميل):</div>
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
              <code style="font-size:16px;font-weight:700;direction:ltr;user-select:all">${esc(pass)}</code>
              <button class="btn btn-ghost btn-sm" data-copy-pass>📋 نسخ</button>
              ${wa ? `<a class="btn btn-sm" href="${esc(wa)}" target="_blank" rel="noopener" style="background:#25D366;border-color:#25D366;color:#fff;text-decoration:none">💬 ابعتها واتساب</a>` : ''}
            </div>
          </div>`;
        res.querySelector('[data-copy-pass]').addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(pass); toast('📋 اتنسخت', 'ok'); } catch { toast('انسخها يدوي', 'bad'); }
        });
        toast('✅ اتغيرت كلمة السر', 'ok');
        return true;
      } catch (e) { toast(e.message, 'bad'); return false; }
      finally { btn.disabled = false; }
}

async function loadPasswordRequests() {
  const box = document.getElementById('sa-pw-requests');
  if (!box) return;
  let list = [];
  try { list = await saApiJson('/api/superadmin/password-requests'); } catch { return; }
  if (!list.length) { box.innerHTML = ''; return; }
  box.innerHTML = `
    <div class="card" style="margin:12px 0;border:2px solid var(--warning, #f59e0b)">
      <h3 style="margin:0 0 6px;font-size:16px">🔑 طلبات «نسيت كلمة السر» (${list.length})</h3>
      <p style="margin:0 0 10px;font-size:12.5px;color:var(--text-soft)">اضغط «اعمل كلمة سر» وبعدين «ابعتها واتساب». الطلب بيتقفل لوحده.</p>
      ${list.map(r => `
        <div data-req="${r.id}" style="display:flex;align-items:center;gap:8px;padding:8px 0;border-top:1px solid var(--border-soft);flex-wrap:wrap">
          <div style="flex:1;min-width:170px">
            <div style="font-weight:700">${esc(r.full_name || '—')} <span style="font-weight:400;font-size:12px;color:var(--text-soft)">· ${esc(ROLE_LABELS[r.role] || r.role || '')} · ${esc(r.office_name_ar || r.office_name || '')}</span></div>
            <div style="font-size:12px"><span style="font-family:var(--font-mono)">${esc(r.phone || r.email || r.identifier || '')}</span> · <span style="color:var(--text-soft)">${esc(fmtDate(r.created_at))}</span></div>
          </div>
          <button class="btn btn-primary btn-sm" data-req-reset="${r.id}">🔑 اعمل كلمة سر</button>
          <button class="btn btn-ghost btn-sm" data-req-dismiss="${r.id}" title="تجاهل الطلب">✕</button>
          <div data-req-result="${r.id}" style="width:100%"></div>
        </div>`).join('')}
    </div>`;
  box.querySelectorAll('[data-req-reset]').forEach(btn => btn.addEventListener('click', async () => {
    const r = list.find(x => x.id === Number(btn.dataset.reqReset));
    const done = await resetAndShow({ id: r.user_id, full_name: r.full_name, phone: r.phone, email: r.email }, btn, box.querySelector(`[data-req-result="${r.id}"]`));
    if (done) { btn.remove(); box.querySelector(`[data-req-dismiss="${r.id}"]`)?.remove(); }
  }));
  box.querySelectorAll('[data-req-dismiss]').forEach(btn => btn.addEventListener('click', async () => {
    if (!confirm('تتجاهل الطلب ده من غير ما تغيّر كلمة السر؟')) return;
    try {
      await saApiJson(`/api/superadmin/password-requests/${btn.dataset.reqDismiss}/dismiss`, { method: 'POST' });
      loadPasswordRequests();
    } catch (e) { toast(e.message, 'bad'); }
  }));
}
