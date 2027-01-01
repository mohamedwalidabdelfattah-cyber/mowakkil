// web/js/router.js
import { getRole } from './api.js';
import { canView } from './access.js';

const views = new Map();
let currentView = null;

// module: كائن فيه render، أو دالة بترجع import() (تحميل عند الحاجة)
export function registerView(name, module) {
  views.set(name, module);
}

async function resolveView(name) {
  let m = views.get(name);
  if (typeof m === 'function') {
    m = await m();
    views.set(name, m);
  }
  return m;
}

// تحميل مسبق في الخلفية لشاشات معينة (بعد الدخول، في وقت فراغ المتصفح)
// شاشة واحدة كل مرة وفي وقت فراغ المتصفح بس — قبل كده كانت كلها بتتحمّل مع بعض (حوالي 1.7 م.ب)
// فالقايمة والأزرار كانت بتتقل في أول ثواني بعد الفتح. كلها لسه بتتحمّل (للشغل من غير نت) بس على مهل.
// extra: موديولات تانية (مش شاشات) بتتحمّل في الآخر بنفس الطريقة.
export function prefetchViews(names, extra = []) {
  const queue = [
    ...names.filter(n => typeof views.get(n) === 'function').map(n => () => resolveView(n)),
    ...extra,
  ];
  const idle = cb => ('requestIdleCallback' in window ? requestIdleCallback(cb, { timeout: 8000 }) : setTimeout(cb, 400));
  const next = () => {
    const job = queue.shift();
    if (!job) return;
    if (document.hidden) { queue.unshift(job); document.addEventListener('visibilitychange', next, { once: true }); return; }
    idle(() => { Promise.resolve().then(job).catch(() => {}).finally(() => setTimeout(next, 300)); });
  };
  setTimeout(next, 2500);
}

export function getCurrentView() { return currentView; }

// كل تنقّل ليه رقم: لو المستخدم راح لشاشة تانية قبل ما الأولى تخلّص تحميل،
// الأولى متكتبش فوق الجديدة (ده كان بيعلّق الرسوم ويخلّي الصفحة تتلخبط لحد الريفريش)
let navSeq = 0;

export async function showView(name, opts = {}) {
  const seq = ++navSeq;
  let realName = name;
  const aliases = {
    'cases-open':           'cases',
    'cases-arch':           'cases',
    'clients-debts':        'clients',
    'fees-pending':         'fees',
    'fees-late':            'fees',
    'money':                'money',
    'money-expenses':       'money',
    'money-income':         'money',
    'money-reports':        'money',
    'money-invoices':       'money',
    'money-profit':         'money',
    'accounting-journal':   'accounting',
    'accounting-accounts':  'accounting',
    'accounting-pl':        'accounting',
    'accounting-bs':        'accounting',
    'accounting-cf':        'accounting',
    'accounting-expenses':  'accounting',
    'subscription':         'subscription',
    'my-subscription':      'subscription',
  };
  realName = aliases[name] || name.replace(/-open$|-arch$|-debts$|-pending$|-late$/, '');

  if (!views.has(realName)) {
    const host = document.getElementById('view-host');
    host.innerHTML = `<div class="card"><div class="empty">القسم ده لسه ما اتعملش (${name})</div></div>`;
    return;
  }

  const host = document.getElementById('view-host');
  // الصلاحيات: الشاشة دي مش متاحة للدور ده
  if (!canView(realName)) {
    host.innerHTML = `<div class="card"><div class="empty">🔒 القسم ده مش متاح لدورك في المكتب — لو محتاجه كلّم مالك المكتب.</div></div>`;
    return;
  }
  host.innerHTML = '<div class="card">' + skeleton(4) + '</div>';

  let module;
  try {
    module = await resolveView(realName);
  } catch (e) {
    host.innerHTML = `<div class="card"><div class="empty">تعذر تحميل الصفحة — تأكد من الاتصال وجرّب تاني</div></div>`;
    return;
  }
  if (seq !== navSeq) return; // المستخدم راح لشاشة تانية أثناء التحميل
  if (module.adminOnly && getRole() !== 'admin') return;

  currentView = name;
  window.__mowakkilView = name; // ui.js: شاشة التجديد ما تغطيش صفحة الاشتراك
  rememberInHistory(name, opts);

  document.dispatchEvent(new CustomEvent('mowakkil:view-changed', {
    detail: { name: realName, subView: name },
  }));

  // كل شاشة بتترسم في صفحة جديدة جوه الحاوية — لو اتنقلنا، الرسمة القديمة بتكتب في صفحة اتشالت (من غير ما تأثر على الجديدة)
  const page = document.createElement('div');
  page.className = 'view-page';
  host.replaceChildren(page);
  toTop(host);
  try {
    await module.render(page, { ...opts, subView: name });
  } catch (e) {
    if (page.isConnected) page.innerHTML = `<div class="card"><div class="empty">خطأ: ${e.message}</div></div>`;
  }
}

// كل شاشة جديدة تفتح من أولها، مش من مكان السكرول بتاع الشاشة اللي قبلها
// (الصفحة نفسها + أي حاوية فوق الشاشة بتعمل سكرول لوحدها)
try { history.scrollRestoration = 'manual'; } catch {}
function toTop(host) {
  window.scrollTo(0, 0);
  for (let el = host; el && el !== document.documentElement; el = el.parentElement) if (el.scrollTop) el.scrollTop = 0;
}

// زرار الرجوع (الموبايل والمتصفح): كل تنقّل بيتسجل في تاريخ المتصفح من غير ما نغيّر العنوان،
// فالرجوع بيفتح الشاشة اللي قبلها بدل ما يطلّع المستخدم برا البرنامج
function rememberInHistory(name, opts) {
  if (opts.fromHistory) return;
  try {
    const st = history.state;
    if (st && st.mowakkilView === name) return;
    if (st && st.mowakkilView) history.pushState({ mowakkilView: name }, '');
    else history.replaceState({ ...(st || {}), mowakkilView: name }, ''); // أول شاشة بعد الدخول
  } catch {}
}
window.addEventListener('popstate', (e) => {
  const v = e.state && e.state.mowakkilView;
  if (!v || document.getElementById('app-body')?.hidden) return;
  document.querySelector('.modal-backdrop')?.remove(); // لو فيه نافذة مفتوحة تتقفل
  showView(v, { fromHistory: true });
});

function skeleton(n) {
  return Array.from({ length: n }).map(() => '<div class="skeleton"></div>').join('');
}