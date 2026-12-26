// web/js/main.js
import { getToken, getRoleFromToken, clearSession, fetchSubscription } from './api.js';
import { registerView, showView, prefetchViews } from './router.js';
import { toast, showTrialBanner, setOfficeMoneyPrefs } from './ui.js';
import { initDrawer, menuItems } from './drawer.js';
import { startNotifications, openNotifications } from './notifications.js';
import { openSearch, initSearch } from './search.js';
import { startIconify, icon } from './icons.js';
import { applyChartTheme } from './chart-theme.js';
import { applyAppearance, initThemeButton } from './appearance.js';
import { loadAccess, canView, guardActions, clearAccess } from './access.js';
import { menuLabel, clearOrg } from './org.js';
import { startOrgTerms } from './org-terms.js';
import { startOffline } from './offline.js';
import { apiJson } from './api.js';
import { startMSA } from './msa.js';
import { startDateDom } from './date-dom.js';
import { getCurrentView } from './router.js';
import { initHelp } from './help.js';
import { initFeatureTips } from './feature-tips.js';

applyChartTheme();
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startIconify);
else startIconify();

// الشاشات اللي بنحتاجها من أول لحظة (الدخول + بيانات المكتب) — لوحة الإدارة بقت تطبيق لوحدها (admin/)
import * as loginView        from './views/login.js';
import * as accountView      from './views/account.js';

// سنة الفوتر
document.querySelectorAll('.sf-year').forEach(el => { el.textContent = String(new Date().getFullYear()); });

registerView('account',    accountView);

// باقي الشاشات بتتحمل أول ما تتفتح بس (أسرع بكتير في أول تحميل)
registerView('dashboard',    () => import('./views/dashboard.js'));
registerView('agenda',       () => import('./views/agenda.js'));
registerView('cases',        () => import('./views/cases.js'));
registerView('clients',      () => import('./views/clients.js'));
registerView('counsel',      () => import('./views/counsel.js'));
registerView('contracts',    () => import('./views/contracts.js'));
registerView('requests',     () => import('./views/requests.js'));
registerView('lreport',      () => import('./views/legal-overview.js'));
registerView('realestate',   () => import('./views/realestate.js'));
registerView('lawyers',      () => import('./views/lawyers.js'));
registerView('fees',         () => import('./views/fees.js'));
registerView('tasks',        () => import('./views/tasks.js'));
registerView('judgments',    () => import('./views/judgments.js'));
registerView('limitations',  () => import('./views/limitations.js'));
registerView('tools',        () => import('./views/tools.js'));
registerView('papers',       () => import('./views/papers.js'));
registerView('roll',         () => import('./views/roll.js'));
registerView('reports',      () => import('./views/reports.js'));
registerView('calc',         () => import('./views/calc.js'));
registerView('quicktools',   () => import('./views/quicktools.js'));
registerView('search',       () => import('./views/search.js'));
registerView('templates',    () => import('./views/templates.js'));
registerView('library',      () => import('./views/library.js'));
registerView('money',        () => import('./views/money.js'));
registerView('accounting',   () => import('./views/accounting.js'));
registerView('subscription', () => import('./views/subscription.js'));
registerView('settings',     () => import('./views/settings.js'));
registerView('team',         () => import('./views/team.js'));

// ✅ "المزيد" كـ view مخصّص
const moreView = {
  render(host) {
    const role = getRoleFromToken();
    const isAdmin = role === 'admin';

    // نفس أيقونات القائمة الجانبية (web/js/icons.js) — مقسّمة مجموعات
    const groups = [
      { title: 'العمل اليومي', items: [
        { id: 'dashboard', icon: 'home',      label: 'الرئيسية' },
        { id: 'cases',     icon: 'briefcase', label: 'القضايا' },
        { id: 'clients',   icon: 'users',     label: 'الموكلون' },
        { id: 'agenda',    icon: 'calendar',  label: 'الأجندة' },
        { id: 'roll',      icon: 'printer',   label: 'رول الجلسات' },
        { id: 'tasks',     icon: 'check',     label: 'المهام' },
        { id: 'judgments', icon: 'gavel',     label: 'الأحكام ومواعيد الطعن' },
        { id: 'limitations', icon: 'clock',   label: 'حاسبة التقادم' },
        { id: 'papers',    icon: 'file', label: 'التوكيلات والتنفيذ' },
        { id: 'lawyers',   icon: 'gavel',     label: 'المحامون' },
        { id: 'contracts', icon: 'file',      label: 'العقود' },
        { id: 'requests',  icon: 'inbox',     label: 'طلبات الإدارات' },
        { id: 'realestate', icon: 'building', label: 'المشروعات والوحدات' },
        { id: 'counsel',   icon: 'briefcase', label: 'المحامون الخارجيون' },
        { id: 'lreport',   icon: 'chart',     label: 'تقرير الإدارة القانونية' },
        { id: 'templates', icon: 'clipboard', label: 'الصيغ' },
        { id: 'search',    icon: 'scale',     label: 'البحث القانوني' },
        { id: 'library',   icon: 'book',      label: 'المكتبة القانونية' },
      ] },
      { title: 'المالية والتقارير', items: [
        { id: 'fees',    icon: 'banknote',   label: 'التحصيل' },
        { id: 'money',   icon: 'wallet',     label: 'الإدارة المالية' },
        { id: 'reports', icon: 'chart',      label: 'التقارير' },
        { id: 'calc',    icon: 'calculator', label: 'حاسبة الرسوم' },
        { id: 'tools',   icon: 'calculator', label: 'كل الأدوات' },
      ] },
      { title: 'الحساب', items: [
        { id: 'team',         icon: 'shield',   label: 'الفريق والصلاحيات' },
        { id: 'settings',     icon: 'settings', label: 'الإعدادات' },
        { id: 'subscription', icon: 'gem',      label: 'اشتراكي' },
        { id: 'account',      icon: 'user',     label: 'حسابي' },
      ] },
    ].map(g => ({ ...g, items: g.items.filter(it => (!it.adminOnly || isAdmin) && canView(it.id)).map(it => ({ ...it, label: menuLabel(it.id, it.label) })) }))
     .filter(g => g.items.length);

    // تابات كل قسم (القضايا: مفتوحة/مؤرشفة، الإدارة المالية: المصاريف/الإيرادات…) — نفس القائمة الجانبية بنفس الصلاحيات
    const subs = Object.fromEntries(menuItems().filter(m => m.sub?.length > 1).map(m => [m.id, m.sub]));

    host.innerHTML = `
      <div class="app-top">
        <h2>المزيد</h2>
      </div>
      ${groups.map(g => `
        <section class="more-group">
          <div class="more-group-title">${g.title}</div>
          <div class="more-grid">
            ${g.items.map(it => `
              <button class="more-item${subs[it.id] ? ' has-sub' : ''}" data-more-view="${it.id}" ${subs[it.id] ? 'aria-expanded="false"' : ''}>
                <span class="more-icon">${icon(it.icon)}${subs[it.id] ? `<span class="more-badge">${icon('chevronLeft')}</span>` : ''}</span>
                <span class="more-label">${it.label}</span>
              </button>
            `).join('')}
          </div>
          ${g.items.filter(it => subs[it.id]).map(it => `
            <div class="more-sub" data-sub-for="${it.id}" hidden>
              <div class="more-sub-head">${icon(it.icon)}<span>${it.label}</span></div>
              <div class="more-sub-list">
                ${subs[it.id].map(s => `<button class="more-sub-item" data-more-view="${s.id}">${s.label}${icon('chevronLeft')}</button>`).join('')}
              </div>
            </div>
          `).join('')}
        </section>
      `).join('')}
    `;

    host.querySelectorAll('[data-more-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.moreView;
        // قسم ليه تابات → يفتح تاباته تحت المجموعة (وضغطة تانية تقفلها)
        if (btn.classList.contains('has-sub')) {
          const panel = host.querySelector(`.more-sub[data-sub-for="${id}"]`);
          const open = panel.hidden;
          host.querySelectorAll('.more-sub').forEach(p => { p.hidden = true; });
          host.querySelectorAll('.more-item.has-sub').forEach(b => { b.classList.remove('open'); b.setAttribute('aria-expanded', 'false'); });
          if (open) {
            panel.hidden = false;
            btn.classList.add('open');
            btn.setAttribute('aria-expanded', 'true');
            panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
          return;
        }
        showView(id);
      });
    });
  }
};

registerView('more', moreView);

// ============================================================
// View Switcher
// ============================================================
// بعد ما الـ JS يشتغل، الـ hidden هو المتحكم الوحيد (data-boot كان للحظة الأولى بس)
function clearBoot() { document.documentElement.removeAttribute('data-boot'); window.scrollTo(0, 0); }

function showLanding() {
  clearBoot();
  applyAppearance(false);
  if (location.hash === '#login') history.replaceState(null, '', location.pathname);
  document.getElementById('landing-view').hidden = false;
  document.getElementById('login-gate-view').hidden = true;
  document.getElementById('app-body').hidden = true;
  const nav = document.getElementById('bottom-nav');
  if (nav) nav.hidden = true;
}

function showLoginGate() {
  clearBoot();
  applyAppearance(false);
  document.getElementById('landing-view').hidden = true;
  document.getElementById('login-gate-view').hidden = false;
  document.getElementById('app-body').hidden = true;
  const nav = document.getElementById('bottom-nav');
  if (nav) nav.hidden = true;
}

function showApp() {
  document.documentElement.removeAttribute('data-boot');
  applyAppearance(true);
  initThemeButton();
  document.getElementById('landing-view').hidden = true;
  document.getElementById('login-gate-view').hidden = true;
  document.getElementById('app-body').hidden = false;
  const nav = document.getElementById('bottom-nav');
  if (nav && getToken()) nav.hidden = false;
}

window.showLanding = showLanding;
window.showLoginGate = showLoginGate;
window.showApp = showApp;

// ============================================================
// Bottom Navigation (Mobile)
// ============================================================
function initBottomNav() {
  const nav = document.getElementById('bottom-nav');
  if (!nav) return;
  if (!getToken()) return;

  nav.hidden = false;

  nav.querySelectorAll('.bottom-nav-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.nav;

      if (target === 'menu') {
        showView('more');
        return;
      }

      showView(target);
    });
  });

  document.addEventListener('mowakkil:view-changed', (e) => {
    const viewName = e.detail?.name;
    if (!viewName) return;

    nav.querySelectorAll('.bottom-nav-item').forEach(b => b.classList.remove('active'));

    if (viewName === 'more') {
      nav.querySelector('[data-nav="menu"]')?.classList.add('active');
      return;
    }

    const btn = nav.querySelector(`[data-nav="${viewName}"]`);
    if (btn) btn.classList.add('active');
  });
}

// التصدير والطباعة بقوا في أماكنهم المخصصة بس (web/js/exporter.js) — مفيش أزرار بتتحقن في كل الصفحات

// ============================================================
// Events
// ============================================================
document.addEventListener('mowakkil:auth-expired', () => {
  toast('انتهت الجلسة. سجّل دخول من جديد', 'bad');
  showLoginGate();
});

document.addEventListener('mowakkil:goto-subscription', () => {
  // ✅ إخفاء الـ trial-blocker قبل ما نظهر الاشتراك
  document.getElementById('trial-blocker')?.classList.remove('show');
  showApp();
  showView('subscription');
});

document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  const actions = {
    'login':            () => loginView.doLogin(),
    'forgot-pass':      () => loginView.openForgot(),
    'logout':           () => loginView.doLogout(),
    'goto-subscription':() => {
      document.getElementById('trial-blocker')?.classList.remove('show');
      showApp();
      showView('subscription');
    },
    'show-login':       () => showLoginGate(),
    'show-landing':     () => showLanding(),
    'goto-view':        () => { if (el.dataset.view) showView(el.dataset.view); },
  };
  actions[action]?.();
});

document.getElementById('logout-btn')?.addEventListener('click', () => {
  clearAccess();
  clearOrg();
  clearSession();
  location.reload();
});

// ✅ زرار الإعدادات في الـ topbar
document.getElementById('cfg-btn')?.addEventListener('click', () => {
  showView('settings');
});

// ✅ زرار البحث في الـ topbar
document.getElementById('search-btn')?.addEventListener('click', () => {
  openSearch();
});

// ============================================================
// Init
// ============================================================
initDrawer();
initSearch();
initHelp();
initFeatureTips(); // شريط «هل تعلم؟» لمميزات كل صفحة (للفترة التجريبية)
loginView.bindForm();

// السطر اللي تحت اسم المكتب في القائمة الجانبية: من حالة الاشتراك الحقيقية، مش نص ثابت
// تجربة → الأيام الباقية · مشترك → اسم الباقة · غير كده (أو مفيش بيانات) → مفيش سطر
const PLAN_NAMES = { free: 'المجانية', starter: 'الأساسية', pro: 'الاحترافية', plus: 'المتقدمة',
  lifetime_basic: 'التأسيس', lifetime_pro: 'المكتب المتكامل' };
function drawerPlanLabel(sub) {
  const el = document.getElementById('drawer-trial');
  if (!el) return;
  let text = '';
  if (sub?.status === 'trial') {
    const d = sub.days_remaining;
    text = d == null ? '🎁 فترة تجربة مجانية' : d > 0 ? `🎁 باقي ${d} يوم تجربة` : '🎁 التجربة خلصت النهارده';
  } else if (sub?.status === 'active' && PLAN_NAMES[sub.plan] && sub.plan !== 'free') {
    text = `💎 الباقة ${PLAN_NAMES[sub.plan]}`;
  }
  el.textContent = text;
  el.hidden = !text;
}

async function initSubscription() {
  const sub = await fetchSubscription(true);
  // القايمة الجانبية تتظبط على ميزات الباقة (مثلاً المحاسبة الكاملة)
  document.dispatchEvent(new CustomEvent('mowakkil:access-changed'));
  drawerPlanLabel(sub);
  if (sub) {
    if (sub.status === 'trial' && sub.days_remaining <= 7) {
      showTrialBanner(sub.days_remaining, sub.plan);
    }
  }
}

if (getToken()) {
  showApp();
  accountView.loadOffice();
  guardActions(document.getElementById('view-host'));
  // الصلاحيات (بتعيد بناء القايمة لما توصل) — والتحميل للاستخدام من غير نت بيستناها،
  // عشان ميطلبش قوايم الدور ممنوع منها (أول دخول مفيش صلاحيات محفوظة)
  loadAccess().finally(() => startOffline(apiJson)); // الأجندة من غير نت + إرسال اللي اتسجل من غير نت
  document.addEventListener('mowakkil:synced', (e) => {
    const { sent, failed } = e.detail || {};
    if (sent) toast(`✅ اتبعت ${sent} عملية كانت مستنية النت`, 'ok');
    (failed || []).forEach(f => toast(`⚠️ «${f.label}» اترفضت: ${f.error}`, 'bad'));
    const v = getCurrentView();
    if (v) showView(v); // نحدّث الشاشة بالبيانات الجديدة
  });
  showView('dashboard');
  // قفل التطبيق (لو المستخدم مفعّله على الجهاز ده) — مش بعد الدخول بالباسورد على طول
  const fresh = sessionStorage.getItem('mowakkil_just_logged_in');
  sessionStorage.removeItem('mowakkil_just_logged_in');
  if (localStorage.getItem('mowakkil_app_lock')) {
    import('./app-lock.js').then(m => (fresh ? m.initAppLockLater(() => loginView.doLogout()) : m.initAppLock(() => loginView.doLogout()))).catch(() => {});
  }
  // الشاشات الأكتر استخداماً تتحمل في الخلفية عشان التنقل يبقى فوري
  // كل الشاشات بتتحمّل في الخلفية (وبتتحفظ على الجهاز) عشان أي شاشة تفتح من غير نت
  prefetchViews(['cases', 'clients', 'tasks', 'agenda', 'fees', 'search', 'money', 'accounting', 'reports',
    'lawyers', 'calc', 'settings', 'subscription', 'team']);
  // موديولات بتتحمّل جوه الشاشات وقت الحاجة — نحمّلها كمان عشان تبقى متاحة من غير نت
  setTimeout(() => {
    import('./views/invoice-detail.js').catch(() => {});
    import('./ai-privacy.js').catch(() => {});
  }, 6000);
  initSubscription();
  // الفصحى المبسطة للمكاتب السعودية (طبقة عرض — المصري زي ما هو)
  startMSA();
  // وضع الشركة: كلمات الإدارة القانونية (المكاتب: مفيش أي تغيير)
  startOrgTerms();
  document.addEventListener('mowakkil:access-changed', () => startOrgTerms());
  // التواريخ بالهجري في كل الشاشات (حسب إعداد المكتب — السعودية هجري افتراضياً)
  startDateDom();
  apiJson('/api/settings').then(setOfficeMoneyPrefs).catch(() => {}); // عملة المكتب ونسبة الضريبة ودولته
  // لو دولة المكتب طلعت غير اللي كانت محفوظة على الجهاز: القايمة والشاشة الحالية تتبني تاني بالمسميات الصح
  document.addEventListener('mowakkil:country-changed', () => {
    startMSA(); // بتقفل نفسها لو المكتب مصري
    startDateDom();
    document.dispatchEvent(new CustomEvent('mowakkil:access-changed'));
    const v = getCurrentView();
    if (v) showView(v);
  });
  // تغيير طريقة عرض التاريخ من الإعدادات: الشاشة الحالية تتبني تاني بالتاريخ الجديد
  document.addEventListener('mowakkil:date-mode-changed', () => {
    startDateDom();
    const v = getCurrentView();
    if (v) showView(v);
  });
  // الرسوم البيانية بتاخد ألوانها وقت الرسم → الشاشات اللي فيها رسوم تترسم تاني بألوان الوضع الجديد
  document.addEventListener('mowakkil:theme-changed', () => {
    const v = getCurrentView();
    if (v && /^(dashboard|fees|money|reports|accounting)/.test(v)) showView(v);
  });
  startNotifications();
  initBottomNav();

  document.getElementById('notif-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    openNotifications();
  });
  // فتح التطبيق من إشعار على الجهاز (service-worker.js بيفتح /?open=<link>)
  const openParam = new URLSearchParams(location.search).get('open');
  if (openParam) {
    history.replaceState(null, '', location.pathname + location.hash);
    setTimeout(() => import('./notifications.js').then(m => m.openFromPush(openParam)).catch(() => {}), 800);
  }
} else if (location.hash === '#login' || location.pathname === '/login') {
  showLoginGate();
} else {
  showLanding();
}