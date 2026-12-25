// web/js/feature-tips.js
// شريط «هل تعلم؟»: فوق كل صفحة، بيعرض المميزات المستخبية في الصفحة دي (نصيحة كل كام ثانية بحركة زي شريط الأخبار).
// - بيظهر لوحده للمكاتب اللي في الفترة التجريبية بس (status = trial).
// - أي حد يقدر يفتحه من زرار «شرح» ← «مميزات الصفحة دي» حتى لو قفله أو مش في التجربة.
// - الإخفاء والترتيب بيتحفظوا على الجهاز (localStorage) — مفيش أي طلب للسيرفر ولا كتابة في D1.
// - كل جملة هنا لازم تكون حاجة البرنامج بيعملها فعلاً. النص بالمصري، وطبقة الفصحى (msa.js) بتحوّله للمكاتب السعودية.

import { getSubscriptionCache } from './api.js';
import { canView } from './access.js';
import { isSaudi } from './country.js';
import { showView } from './router.js';
import { isFirstRun } from './first-run.js';
import { isCompany } from './org.js';

// كل نصيحة: ico، text (ممكن فيها <b>)، و sa (نص فصحى بديل اختياري)، و eg: true (للمكاتب المصرية بس)
// cta: { label, view?, click?, spot? } — view: يفتح صفحة، click: يدوس زرار في الصفحة، spot: ينوّر على عنصر في الصفحة
const RADAR = { ico: '📡', eg: true,
  text: 'مكتبتك القانونية بتتحدّث لوحدها: <b>رادار التشريعات</b> بيرصد كل يوم القوانين والتعديلات والقرارات الجديدة، وبنضيفها للمكتبة بعد مراجعتها.',
  cta: { label: 'افتح المكتبة', view: 'library' } };
const PORTAL = { ico: '📱', firm: true,
  text: 'ابعت لموكلك <b>دعوة لبوابة الموكل</b>: يتابع قضاياه وجلساته وأتعابه وكشف حسابه من موبايله، ويثبّتها عنده كتطبيق — من غير ما يتصل بيك كل شوية.',
  cta: { label: 'ادعُ موكل', view: 'clients' } };
const PRIVACY = { ico: '🔒',
  text: 'بيانات موكلينك في أمان: من <b>وضع الخصوصية</b> تخلّي الأسماء والأرقام تتخفي قبل أي تحليل ذكي، أو تقفل تحليل بياناتهم خالص.',
  cta: { label: 'اضبط الخصوصية', view: 'settings', click: '[data-tab="privacy"]' } };

const TIPS = {
  dashboard: [
    { ico: '💬', text: 'عندك جلسات بكرة؟ <b>دوسة واحدة</b> من هنا تبعت لكل موكل رسالة واتساب تفكّره بميعاد جلسته.',
      cta: { label: 'وريني فين', spot: '#wa-tomorrow-btn' } },
    { ico: '🔔', text: 'النظام بيفكّرك لوحده <b>كل يوم الصبح</b>: الجلسات قبل ميعادها بالمدة اللي تختارها، المهام المستحقة، والأتعاب المتأخرة.',
      cta: { label: 'اضبط التذكيرات', view: 'settings', click: '[data-tab="notifications"]' } },
    { ico: '⚖️', text: 'جرّب <b>المساعد القانوني الذكي</b>: بيجاوبك من نصوص المواد القانونية نفسها، ويكتبلك صحيفة دعوى أو مذكرة أو عقد في دقايق.',
      cta: { label: 'اسأل المساعد', view: 'search' } },
    PORTAL,
    RADAR,
  ],
  cases: [
    { ico: '🤖', text: 'جوه ملف أي قضية فيه <b>التحليل الذكي</b>: بيقرا مستنداتها — حتى الـPDF الممسوح وصور الموبايل — ويطلّعلك الدفوع ونقاط القوة والضعف والمواد القانونية.' },
    { ico: '💬', text: 'من ملف القضية ابعت للموكل <b>ميعاد جلسته</b> أو <b>المتبقي من أتعابه</b> برسالة واتساب جاهزة — من غير ما تدوّر على رقمه.' },
    { ico: '👥', text: 'حدّد <b>فريق القضية</b>: المحامي اللي صلاحيته «المكلّف بيها بس» مش هيشوف غير القضايا اللي هو فيها.' },
    { ico: '📎', text: 'ارفع الصحف والأحكام والتوكيلات جوه ملف القضية، واختار: <b>على السحابة</b> تفتحها من أي جهاز، أو <b>على جهاز المكتب</b> بس.' },
    { ico: '💸', text: 'سجّل مصاريف القضية وحدّد إنها <b>على الموكل</b>: تتضاف لكشف حسابه لوحدها، وتدخل في حساب ربحية القضية.' },
    { ico: '🗄️', text: 'القضية خلصت؟ اعملها <b>أرشفة</b> بدل الحذف: تختفي من الزحمة وتفضل موجودة وقت ما تحتاجها.' },
  ],
  clients: [
    { ...PORTAL, cta: { label: 'وريني الزرار', spot: '[data-invite-client]' } },
    { ico: '📄', firm: true, text: '<b>كشف حساب</b> لكل موكل: الأتعاب واللي اتدفع والمتبقي، والرصيد بعد كل حركة — اطبعه PDF أو ابعته واتساب برسالة جاهزة.' },
    { ico: '🔐', firm: true, text: 'اعرف مين من موكلينك <b>فعّل حسابه على البوابة</b> ومين لسه — وتقدر تعيد الدعوة أو تلغيها في أي وقت.' },
    { ico: '💬', text: 'رسالة <b>واتساب جاهزة</b> لأي موكل بدوسة — من غير ما تحفظ رقمه على موبايلك.' },
  ],
  agenda: [
    { ico: '⏳', text: 'سجّل مواعيد الطعون كـ<b>«موعد نهائي»</b>: ليها لون لوحدها، والنظام بيفكّرك قبلها بـ3 أيام وبيوم ويومها.' },
    { ico: '🖱️', text: 'دوس على أي <b>يوم فاضي</b> تضيف عليه موعد، و<b>اسحب</b> الجلسة ليوم تاني لو اتأجلت.' },
    { ico: '📶', text: 'النت قطع في المحكمة؟ كمّل عادي: اللي بتضيفه <b>بيتحفظ على الجهاز</b> ويتبعت أول ما النت يرجع.' },
    { ico: '📋', text: 'على الموبايل الأجندة بتفتح <b>قائمة بالـ30 يوم الجايين</b> — كل شغلك في نظرة واحدة.' },
  ],
  tasks: [
    { ico: '👨‍⚖️', text: 'وزّع المهام على المحامين بميعاد، والنظام بيفكّر بـ<b>المهام المستحقة</b> كل يوم الصبح.' },
    { ico: '📎', text: '<b>ارفق المستندات</b> جوه المهمة نفسها، عشان المحامي يلاقي كل اللي محتاجه في مكان واحد.' },
    { ico: '🤖', text: 'حلّلت عقد أو حكم بالذكاء الاصطناعي؟ <b>المواعيد اللي بتطلع منه تتحول لمهام</b> بدوسة.',
      cta: { label: 'التحليل الذكي', view: 'search', click: '[data-tab="analyze"]' } },
  ],
  fees: [
    { ico: '💬', text: 'موكل متأخر في الدفع؟ ابعتله <b>تذكير بالمبلغ المتبقي</b> على الواتساب برسالة جاهزة.' },
    { ico: '🔔', text: 'الأتعاب اللي <b>اتأخرت أسبوع</b> بتطلعلك في الإشعارات لوحدها — مفيش فلوس هتتنسي.' },
    { ico: '📄', text: 'من أي موكل افتح <b>كشف حسابه</b>: كل اللي عليه وكل اللي دفعه، جاهز للطباعة أو الواتساب.',
      cta: { label: 'الموكلين', view: 'clients' } },
  ],
  money: [
    { ico: '💼', text: '<b>فلوس المكتب</b> بالبساطة: اتحصّل كام، اتصرف كام، واللي فضل معاك في الصندوق والبنك.' },
    { ico: '🧮', text: 'عندك محاسب؟ فعّل <b>وضع المحاسب</b> يظهرله دفتر اليومية ودليل الحسابات وقائمة الدخل والمركز المالي.',
      cta: { label: 'وريني فين', spot: '.ms-acc' } },
    { ico: '📊', text: 'اعرف <b>كل قضية كسّبتك كام</b> وكل محامي جاب كام — بعد خصم المصاريف.',
      cta: { label: 'الربحية', view: 'money-profit' } },
    { ico: '🔁', text: 'مصاريف ثابتة زي الإيجار؟ خلّيها <b>تتكرر كل شهر</b>، واصرف مرتبات الفريق كله مرة واحدة.' },
  ],
  reports: [
    { ico: '📑', text: '<b>التقرير الشهري</b>: الأتعاب المستحقة والمتحصّلة والمصاريف والصافي لأي شهر تختاره.' },
    { ico: '📥', text: 'نزّل أي تقرير <b>Excel</b> أو اطبعه — جاهز للمحاسب أو للشركاء.' },
  ],
  search: [
    { ico: '⚖️', text: 'المساعد بيدوّر في <b>آلاف المواد القانونية</b> المحفوظة في المكتبة ويجاوبك منها — مش كلام عام.' },
    { ico: '📁', text: 'اختار <b>قضية</b> والمساعد يشوف وقائعها وجلساتها ومستنداتها — واسأله: «إيه أقوى دفوعنا؟» أو «حضّرلي للجلسة الجاية».' },
    { ico: '🧾', text: 'ارفع حكم واختار <b>تحليل حكم</b>: يطلّعلك المنطوق، ولصالح مين، وطريق الطعن وميعاده، وأسبابه.',
      cta: { label: 'التحليل الذكي', click: '[data-tab="analyze"]' } },
    { ico: '🔀', text: '<b>قارن نسختين من عقد</b>: يوريك كل تعديل، وهل هو لصالحك ولا ضدك.',
      cta: { label: 'التحليل الذكي', click: '[data-tab="analyze"]' } },
    { ico: '📝', text: '<b>قوالب جاهزة</b> للعقود والإنذارات وصحف الدعاوى والمذكرات — وتتملي من بيانات القضية لوحدها.',
      cta: { label: 'المستندات', click: '[data-tab="generate"]' } },
    PRIVACY,
  ],
  library: [
    { ico: '📚', text: 'المكتبة فيها <b>آلاف المواد القانونية</b> مادة مادة — وهي نفسها اللي المساعد الذكي بيدوّر فيها ويجاوبك منها.' },
    { ico: '⚖️', eg: true, text: '<b>عشرات الآلاف من مبادئ محكمة النقض</b> ومعاها مجلدات المكتب الفني الرسمية — دوّر بالكلمة أو برقم الطعن وسنته.',
      cta: { label: 'مبادئ النقض', click: '[data-sec="naqd"]' } },
    { ico: '🏛️', eg: true, text: 'آلاف مبادئ <b>المحكمة الإدارية العليا</b> وفتاوى <b>الجمعية العمومية لمجلس الدولة</b> — في تاب لوحده.',
      cta: { label: 'افتح التاب', click: '[data-sec="adm"]' } },
    { ...RADAR, cta: null },
    { ico: '🏷️', text: 'كل قانون عليه حالته: <b>ساري</b>، <b>معدّل جزئياً</b>، أو <b>ملغي</b> — عشان متستشهدش بنص اتلغى.' },
    { ico: '⭐', text: 'احفظ أي مادة أو مبدأ في <b>المفضلة</b> — ترجعله في ثانية وقت كتابة المذكرة.',
      cta: { label: 'المفضلة', click: '[data-sec="favs"]' } },
  ],
  calc: [
    { ico: '🧮', text: 'احسب <b>الرسوم القضائية التقديرية</b> قبل ما ترفع الدعوى، وبلّغ الموكل بالتكلفة من الأول.' },
  ],
  team: [
    { ico: '👥', text: 'ضيف زمايلك (<b>محامين، سكرتارية، محاسب</b>) على نفس المكتب — كل واحد بحسابه ويشوف اللي يخصه بس.' },
    { ico: '🛡️', text: 'صلاحية <b>«المكلّف بيها بس»</b>: المحامي يشوف القضايا اللي هو في فريقها بس — وده بيحمي بيانات موكلينك.' },
  ],
  lawyers: [
    { ico: '💰', text: 'سجّل <b>مرتبات المحامين</b>: بتستخدم في صرف المرتبات وفي حساب ربحية كل محامي.' },
    { ico: '💡', text: 'المحامين هنا بيانات بس؛ عشان المحامي <b>يدخل النظام بحسابه</b> ضيفه من «الفريق والصلاحيات».',
      cta: { label: 'الفريق', view: 'team' } },
  ],
  settings: [
    { ico: '🖼️', text: 'حط <b>لوجو مكتبك</b> وبياناته: بيظهروا على الفواتير والمطبوعات.' },
    { ico: '💬', text: 'عدّل <b>نص رسايل الواتساب الجاهزة</b> (تذكير الجلسة والأتعاب…) بأسلوب مكتبك.',
      cta: { label: 'الرسايل', click: '[data-tab="whatsapp"]' } },
    { ...PRIVACY, cta: { label: 'الخصوصية', click: '[data-tab="privacy"]' } },
  ],
};

// مميزات عامة بتتضاف في آخر أي صفحة
const GEMS = [
  { ico: '🔍', desk: true, text: 'دوّر على أي قضية أو موكل من أي صفحة: دوس <b>Ctrl+K</b>.' },
  { ico: '📲', text: '<b>ثبّت مُوكِّل</b> على موبايلك أو الكمبيوتر كتطبيق، وفعّل إشعارات الجهاز عشان التذكيرات توصلك على طول.',
    cta: { label: 'الإشعارات', view: 'settings', click: '[data-tab="notifications"]' } },
  { ico: '▶️', text: 'في أي صفحة، زرار <b>«شرح»</b> تحت بيوريك جولة بالأسهم على كل زرار، وفيديو قصير.' },
];

// ---------- التخزين على الجهاز ----------
const KEY = 'mowakkil_tips';
function prefs() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } }
function save(p) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch {} }


const SPEED = 55;        // بكسل في الثانية — سرعة مريحة للقراية
let state = null;        // { view, tips }
let forced = new Set();  // صفحات اتفتح لها الشريط يدوي في الجلسة دي
let current = null;

const recording = () => /[?&]tour=autoplay/.test(location.search);
const isTrial = () => getSubscriptionCache()?.status === 'trial';
const isDesktop = () => matchMedia('(min-width: 900px) and (hover: hover)').matches;

function tipsFor(view) {
  const sa = isSaudi();
  const list = [...(TIPS[view] || []), ...(TIPS[view] ? GEMS : [])];
  // t.firm: للمكاتب بس (بوابة الموكل) — مبتظهرش للشركات
  return list.filter(t => !(sa && t.eg) && !(t.firm && isCompany()) && !(t.desk && !isDesktop()) && (!t.cta?.view || canView(t.cta.view.replace(/-.*$/, ''))));
}
export const hasTips = view => !!TIPS[String(view || '').replace(/-.*$/, '')];

function shouldShow(view) {
  if (recording() || !TIPS[view]) return false;
  if (forced.has(view)) return true;
  if (isFirstRun()) return false; // مكتب جديد: خطوات البداية الأول
  const p = prefs();
  return isTrial() && !p.off && !(p.hide || {})[view];
}

function unmount() {
  state = null;
  document.getElementById('ftips-slot')?.remove();
  document.querySelector('.ftips-menu')?.remove();
}

function findVisible(sel) {
  return [...document.querySelectorAll(sel)].find(e => e.getClientRects().length && e.offsetParent !== null) || null;
}

async function runCta(cta) {
  if (!cta) return;
  if (cta.view && current !== cta.view.replace(/-.*$/, '')) {
    await showView(cta.view);
    await new Promise(r => setTimeout(r, 500));
  }
  const sel = cta.click || cta.spot;
  if (!sel) return;
  // الصفحة ممكن لسه بتحمّل بياناتها → نستنى العنصر شوية
  let el = null;
  for (let k = 0; k < 15 && !el; k++) { el = findVisible(sel); if (!el) await new Promise(r => setTimeout(r, 200)); }
  if (!el) return;
  if (cta.click) { el.click(); return; }
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.remove('ftips-pulse'); void el.offsetWidth; el.classList.add('ftips-pulse');
  setTimeout(() => el.classList.remove('ftips-pulse'), 3200);
}

function itemHtml(t, i) {
  const c = t.cta;
  // زرار في نفس الصفحة: بيظهر بس لو موجود فعلاً (بيتراجع تاني لما الصفحة تخلص تحميل)
  const btn = c ? `<button type="button" class="ftips-go" data-i="${i}"${c.view ? '' : ` data-need="${(c.click || c.spot).replace(/"/g, '&quot;')}" hidden`}>${c.label} ←</button>` : '';
  return `<span class="ftips-item"><span class="ftips-ico" aria-hidden="true">${t.ico}</span><span class="ftips-txt">${(isSaudi() && t.sa) || t.text}</span>${btn}</span><span class="ftips-sep" aria-hidden="true">◆</span>`;
}

// سرعة ثابتة مهما كان طول الكلام: المدة = عرض نسخة واحدة ÷ السرعة
function tune(box) {
  const track = box.querySelector('.ftips-track');
  const one = track.querySelector('.ftips-run');
  if (!one) return;
  box.querySelectorAll('.ftips-go[data-need]').forEach(b => { b.hidden = !findVisible(b.dataset.need); });
  const w = one.getBoundingClientRect().width;
  if (w) track.style.animationDuration = Math.max(20, w / SPEED) + 's';
}

function openCloseMenu(btn) {
  if (document.querySelector('.ftips-menu')) { document.querySelector('.ftips-menu').remove(); return; }
  const view = state?.view;
  const m = document.createElement('div');
  m.className = 'ftips-menu';
  m.innerHTML = `
    <button data-m="page">إخفاء من الصفحة دي</button>
    <button data-m="all">إيقاف شريط المميزات</button>
    <small>ترجّعه في أي وقت من زرار «شرح» تحت</small>`;
  const r = btn.getBoundingClientRect();
  m.style.top = (r.bottom + 6) + 'px';
  m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 228)) + 'px';
  m.addEventListener('click', e => {
    const b = e.target.closest('[data-m]');
    if (!b) return;
    const p = prefs();
    if (b.dataset.m === 'all') p.off = true;
    else { p.hide = p.hide || {}; p.hide[view] = 1; }
    save(p);
    forced.delete(view);
    unmount();
  });
  document.body.appendChild(m);
  setTimeout(() => document.addEventListener('click', function off(e) {
    if (!e.target.closest('.ftips-menu, .ftips-x')) { m.remove(); document.removeEventListener('click', off); }
  }), 0);
}

function mount(view) {
  unmount();
  const tips = tipsFor(view);
  if (!tips.length) return;
  // الشريط بعرض الشاشة تحت الشريط العلوي على طول، وبيفضل ثابت وانت بتنزل
  const top = document.querySelector('#app-body > .topbar');
  if (!top) return;
  ensureCss();
  state = { view, tips };
  const run = tips.map(itemHtml).join('');
  const box = document.createElement('section');
  box.id = 'ftips';
  box.className = 'ftips';
  box.setAttribute('aria-label', 'مميزات الصفحة');
  box.innerHTML = `
    <div class="ftips-badge"><span class="ftips-spark" aria-hidden="true">✦</span><span>هل تعلم؟</span></div>
    <div class="ftips-view">
      <div class="ftips-track"><div class="ftips-run">${run}</div><div class="ftips-run" aria-hidden="true">${run}</div></div>
    </div>
    <div class="ftips-ctrl">
      <button type="button" class="ftips-pp" aria-label="إيقاف الحركة" title="إيقاف الحركة">❚❚</button>
      <button type="button" class="ftips-x" aria-label="إخفاء الشريط" title="إخفاء">✕</button>
    </div>`;
  // الـ body عامل overflow فـ position: sticky مش بيشتغل → خانة بنفس الارتفاع، ولما توصل لأعلى الشاشة الشريط بيلزق (fixed)
  const slot = document.createElement('div');
  slot.id = 'ftips-slot';
  slot.appendChild(box);
  top.after(slot);
  pin();
  box.querySelectorAll('.ftips-run[aria-hidden] button').forEach(b => b.tabIndex = -1);
  box.addEventListener('click', e => {
    const go = e.target.closest('.ftips-go');
    if (go) return runCta(state?.tips[Number(go.dataset.i)]?.cta);
    const pp = e.target.closest('.ftips-pp');
    if (pp) {
      const on = box.classList.toggle('stopped');
      pp.textContent = on ? '▶' : '❚❚';
      pp.setAttribute('aria-label', on ? 'تشغيل الحركة' : 'إيقاف الحركة');
      pp.title = pp.getAttribute('aria-label');
      return;
    }
    if (e.target.closest('.ftips-x')) return openCloseMenu(e.target.closest('.ftips-x'));
  });
  // على الموبايل: الضغط مطوّل على الشريط بيوقفه لحد ما تشيل صباعك
  box.addEventListener('touchstart', () => box.classList.add('held'), { passive: true });
  box.addEventListener('touchend', () => setTimeout(() => box.classList.remove('held'), 1200));
  requestAnimationFrame(() => tune(box));
  setTimeout(() => state?.view === view && tune(box), 1500); // بعد ما بيانات الصفحة توصل
}

function pin() {
  const slot = document.getElementById('ftips-slot');
  const box = slot?.firstElementChild;
  if (!box) return;
  slot.style.height = box.offsetHeight + 'px';
  const r = slot.getBoundingClientRect();
  const stuck = r.top < 0;
  box.classList.toggle('pinned', stuck);
  box.style.left = stuck ? r.left + 'px' : '';
  box.style.width = stuck ? r.width + 'px' : '';
}
let pinQueued = false;
const onScroll = () => { if (pinQueued) return; pinQueued = true; requestAnimationFrame(() => { pinQueued = false; pin(); }); };

function evaluate() {
  const view = String(current || '').replace(/-.*$/, '');
  if (shouldShow(view)) { if (state?.view !== view || !document.getElementById('ftips')) mount(view); }
  else unmount();
}

// من زرار «شرح»: افتح الشريط للصفحة دي حتى لو مقفول
export function showTipsNow(view) {
  const v = String(view || current || '').replace(/-.*$/, '');
  if (!TIPS[v]) return;
  forced.add(v);
  mount(v);
}

export function initFeatureTips() {
  document.addEventListener('mowakkil:view-changed', e => {
    current = e.detail?.name;
    evaluate();
  });
  // الاشتراك بيوصل بعد أول شاشة → نعيد التقييم
  document.addEventListener('mowakkil:access-changed', () => { if (current) evaluate(); });
  document.addEventListener('mowakkil:first-run', () => { if (current) evaluate(); });
  window.addEventListener('resize', () => {
    const box = document.getElementById('ftips');
    if (box) { box.classList.remove('pinned'); pin(); tune(box); }
  });
  window.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('scroll', onScroll, { passive: true, capture: true });
}

// ---------- الشكل ----------
function ensureCss() {
  if (document.getElementById('ftips-css')) return;
  const s = document.createElement('style');
  s.id = 'ftips-css';
  s.textContent = `
.ftips{position:relative;z-index:90;display:flex;align-items:stretch;height:42px;
  background:var(--surface);border-bottom:1px solid color-mix(in srgb,var(--gold-500,#CB8419) 40%,var(--border));
  box-shadow:0 2px 8px rgba(0,0,0,.06);animation:ftips-in .4s ease both}
.ftips.pinned{position:fixed;top:0;animation:none}
.ftips-badge{flex:none;display:flex;align-items:center;gap:6px;padding:0 14px;background:var(--gold-500,#CB8419);color:#1a1405;
  font-weight:800;font-size:13.5px;white-space:nowrap;position:relative;z-index:2}
.ftips-badge::after{content:"";position:absolute;inset-inline-end:-12px;top:0;bottom:0;width:12px;background:inherit;clip-path:polygon(0 0,100% 50%,0 100%)}
[dir="rtl"] .ftips-badge::after,html[dir="rtl"] .ftips-badge::after{clip-path:polygon(100% 0,0 50%,100% 100%)}
.ftips-spark{display:inline-block;animation:ftips-spin 3.2s linear infinite}
.ftips-view{flex:1;min-width:0;overflow:hidden;position:relative;display:flex;align-items:center;
  -webkit-mask-image:linear-gradient(90deg,transparent,#000 40px,#000 calc(100% - 40px),transparent);mask-image:linear-gradient(90deg,transparent,#000 40px,#000 calc(100% - 40px),transparent)}
.ftips-track{display:flex;width:max-content;animation:ftips-marquee 60s linear infinite;will-change:transform}
.ftips-run{display:flex;align-items:center;flex:none}
.ftips:hover .ftips-track,.ftips:focus-within .ftips-track,.ftips.stopped .ftips-track,.ftips.held .ftips-track{animation-play-state:paused}
.ftips-item{display:inline-flex;align-items:center;gap:8px;white-space:nowrap;font-size:14px;color:var(--ink);padding:0 6px}
.ftips-item b{color:var(--gold-600,#A86D15)}
html[data-theme="dark"] .ftips-item b{color:var(--gold-400,#E2931C)}
.ftips-ico{font-size:17px;line-height:1}
.ftips-go{font:inherit;font-size:12.5px;font-weight:700;cursor:pointer;color:var(--gold-600,#A86D15);background:transparent;
  border:1px solid color-mix(in srgb,var(--gold-500,#CB8419) 55%,transparent);border-radius:999px;padding:2px 10px;margin-inline-start:4px}
.ftips-go:hover{background:var(--gold-500,#CB8419);color:#1a1405}
.ftips-go[hidden]{display:none}
.ftips-sep{color:var(--gold-500,#CB8419);font-size:9px;padding:0 18px;opacity:.8}
.ftips-ctrl{flex:none;display:flex;align-items:center;gap:2px;padding:0 6px;border-inline-start:1px solid var(--border-soft)}
.ftips-ctrl button{font:inherit;font-size:12px;cursor:pointer;border:0;background:transparent;color:var(--ink-soft);border-radius:8px;width:32px;height:32px}
.ftips-ctrl button:hover{background:color-mix(in srgb,var(--ink) 8%,transparent);color:var(--ink)}
.ftips-menu{position:fixed;z-index:1200;width:220px;padding:6px;border-radius:12px;background:var(--surface);border:1px solid var(--border);box-shadow:0 10px 30px rgba(0,0,0,.14);display:flex;flex-direction:column;gap:2px}
.ftips-menu button{font:inherit;text-align:start;padding:9px 10px;border:0;background:transparent;border-radius:8px;cursor:pointer;color:var(--ink)}
.ftips-menu button:hover{background:color-mix(in srgb,var(--ink) 7%,transparent)}
.ftips-menu small{padding:4px 10px 6px;color:var(--ink-soft);font-size:11.5px;line-height:1.6}
.ftips-pulse{position:relative;z-index:2;animation:ftips-pulse 1s ease 3!important;border-radius:10px}
@keyframes ftips-in{from{opacity:0}to{opacity:1}}
@keyframes ftips-spin{to{transform:rotate(360deg)}}
/* زي شريط الأخبار العربي: الكلام داخل من الشمال وماشي ناحية اليمين */
@keyframes ftips-marquee{from{transform:translateX(0)}to{transform:translateX(50%)}}
@keyframes ftips-pulse{0%,100%{box-shadow:0 0 0 0 rgba(203,132,25,0)}50%{box-shadow:0 0 0 6px rgba(203,132,25,.45)}}
@media (max-width:720px){
  .ftips{height:38px}
  .ftips-badge{padding:0 10px;font-size:12px}
  .ftips-badge .ftips-spark{display:none}
  .ftips-item{font-size:13px}
  .ftips-ctrl{padding:0 2px}
  .ftips-ctrl button{width:28px}
}
@media (prefers-reduced-motion:reduce){ .ftips-track,.ftips-spark{animation-play-state:paused} }`;
  document.head.appendChild(s);
}
