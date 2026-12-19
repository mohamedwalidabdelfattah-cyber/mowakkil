// admin/js/help.js — زرار «شرح» العائم للموظفين: جولة على الصفحة الحالية + دليل الشغل المكتوب.
import { startTour, tourFor, isTourRunning } from './tour.js';
import { esc } from './ui.js';
import { OUTCOMES } from './dial.js';

const SEEN = (v) => `mowakkil_adm_tour_${v}`;
const seen = (v) => { try { return localStorage.getItem(SEEN(v)) === '1'; } catch { return true; } };
const markSeen = (v) => { try { localStorage.setItem(SEEN(v), '1'); } catch {} };
const view = () => document.querySelector('.sa-pane:not([hidden])')?.dataset.pane || '';
const allowed = (k) => !!document.querySelector(`[data-sa-tab="${k}"]`);

// أقسام الدليل: [القسم المطلوب في القايمة (أو '' للكل), العنوان, النقاط]
const GUIDE = [
  ['', '🗓️ يومك خطوة بخطوة', ['افتح «شغلي» وابدأ بالمتأخر، وبعده متابعات النهارده، وبعده اللي لسه ما حدّش كلّمه.',
    'قبل المكالمة افتح «ملف العميل» واقرا آخر ملاحظة.', 'دوس «اتصل» أو «واتساب» من اللوحة عشان فورم النتيجة يفتح لوحده.',
    'سجّل النتيجة وملاحظة قصيرة، وحدد ميعاد المتابعة الجاية.', 'آخر اليوم راجع «المهام وأرقامي النهارده».']],
  ['', '📝 تختار أنهي نتيجة؟', [`النتايج: ${Object.values(OUTCOMES).join('، ')}.`,
    '«ما ردّش» و«مشغول»: حدد ميعاد تحاول فيه تاني.', '«يكلّمني تاني»: اكتب اليوم والساعة اللي طلبها.',
    '«مهتم»: اكتب محتاج إيه وحدد متابعة قريبة.', '«مش مهتم»: اكتب السبب.', '«رقم غلط»: سجّلها عشان محدش يضيّع وقته عليه.']],
  ['clients', '👥 كل العملاء', ['المكاتب والمحتملين في مكان واحد.', 'فلاتر: التواصل، المتابعة، الاهتمام، المرحلة، ومحتاج تدخّل — وتقدر تجمعهم.',
    '«محتمل» لسه ما سجّلش، «تجربة» في الفترة المجانية، «مشترك» دافع، «خلص/موقوف» محتاج ترجّعه.']],
  ['clients', '📇 ملف العميل', ['بيتفتح من اسم العميل أو زرار «ملف العميل».', 'فيه بياناته واشتراكه واستخدامه للنظام والمهام وسجل التواصل (مين وإمتى وقال إيه).']],
  ['work', '📞 شغلي', ['«متابعاتي وعملائي»: كل المتوزّع عليك.', 'فوق هتلاقي هدفك النهارده، لو المدير حدد هدف.', '«المهام»: المطلوب منك بميعاده، وتقدر تأجله لبكرة.']],
  ['work', '📲 الاتصال المتواصل', ['رتّب وفلتر القايمة الأول، وبعدين دوس «ابدأ الاتصال المتواصل».', 'بيفتح ملف العميل ومعاه سكريبت المكالمة.', 'سجّل النتيجة يفتح اللي بعده لوحده. «تخطّي» يعدّي العميل، و✕ يقفل.', 'العملاء اللي ملهمش رقم مش بيدخلوا.']],
  ['team', '🟢 الفريق النهارده', ['في صفحة «الفريق»: تواصل كل موظف، اللي ردوا، المهتمين، أول وآخر تواصل، والمهام المتأخرة.', 'الهدف اليومي وسكريبت المكالمة بيعدّلهم المالك من نفس المكان.']],
  ['clients', '📤 التوزيع من «كل العملاء»', ['لمن عنده صلاحية توزيع الشغل: علّم على العملاء (مكاتب ومحتملين)، واختار الموظفين، ودوس «وزّع».', '«شيل التوزيع» بيلغي كمان مهام المكاتب المفتوحة.']],
  ['audit', '✏️ الرسايل التلقائية للعملاء', ['من «الإشعارات» ← «نصوص الرسايل التلقائية».', 'بتوصل قبل نهاية التجربة أو الاشتراك ويوم النهاية، جوه التطبيق وإشعار على الجهاز (مش واتساب).', 'تقدر تكتب {المكتب} و{التاريخ}، و«رجّع النص الأصلي» يلغي تعديلك.']],
  ['crm', '🎯 العملاء والمكالمات', ['المكاتب المسجلة بفلاتر سريعة، والتوزيع على الفريق لمن عنده الصلاحية.']],
  ['leads', '📥 عملاء محتملين', ['أرقام من ملفات Excel. سجّل نتيجة كل مكالمة عشان الحالة تتحدث.']],
  ['followup', '📣 متابعة التجربة', ['رسايل جاهزة حسب حالة المكتب. بعد رسالة بنستنى يومين قبل اللي بعدها.', 'لو العميل مش عايز رسايل دوس «وقّف المتابعة».']],
  ['chat', '💬 شات الفريق', ['اسأل زمايلك أو مديرك لو وقفت في عميل.']],
];

function openGuide() {
  document.getElementById('adm-guide')?.remove();
  const m = document.createElement('div');
  m.id = 'adm-guide';
  m.className = 'modal-overlay show';
  const now = view();
  m.innerHTML = `<div class="modal-card adm-cl-card" role="dialog" aria-label="دليل الشغل">
    <button class="icon-btn adm-cl-x" data-x aria-label="قفل">✕</button>
    <div class="adm-cl-head"><h3>📖 دليل شغل الموظف</h3></div>
    ${GUIDE.filter(([k]) => !k || allowed(k)).map(([k, title, items], i) => `<details class="adm-guide"${k === now || (!i && !allowed(now)) ? ' open' : ''}>
      <summary>${title}</summary><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>`).join('')}
  </div>`;
  document.body.appendChild(m);
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const close = () => { m.remove(); document.removeEventListener('keydown', onKey); };
  document.addEventListener('keydown', onKey);
  m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-x]')) close(); });
}

export function installHelp() {
  const btn = document.createElement('button');
  btn.id = 'help-btn';
  btn.className = 'help-fab';
  btn.type = 'button';
  btn.hidden = true;
  btn.setAttribute('aria-haspopup', 'menu');
  btn.innerHTML = `<span class="help-fab-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10 8.5v7l6-3.5z" fill="currentColor"/></svg></span><span class="help-fab-label">شرح</span>`;
  document.body.appendChild(btn);
  const closeMenu = () => document.querySelector('.help-menu')?.remove();

  btn.addEventListener('click', () => {
    if (document.querySelector('.help-menu')) return closeMenu();
    const v = view();
    const menu = document.createElement('div');
    menu.className = 'help-menu';
    menu.innerHTML = `<div class="help-menu-title">محتاج مساعدة؟</div>
      ${tourFor(v) ? '<button type="button" data-h="tour"><span>▶️</span><div><b>جولة في الصفحة دي</b><small>أسهم بتشاور على كل زرار وتشرحه</small></div></button>' : ''}
      <button type="button" data-h="guide"><span>📖</span><div><b>دليل الشغل المفصّل</b><small>يومك إزاي، والنتايج، وكل قسم</small></div></button>
      ${allowed('chat') ? '<button type="button" data-h="chat"><span>💬</span><div><b>اسأل الفريق</b><small>افتح شات الفريق</small></div></button>' : ''}`;
    const r = btn.getBoundingClientRect();
    menu.style.bottom = (window.innerHeight - r.top + 10) + 'px';
    menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 288)) + 'px';
    menu.addEventListener('click', (e) => {
      const b = e.target.closest('[data-h]');
      if (!b) return;
      closeMenu();
      if (b.dataset.h === 'tour') { markSeen(v); startTour(v); }
      else if (b.dataset.h === 'guide') openGuide();
      else location.hash = '#/chat';
    });
    document.body.appendChild(menu);
    // أول مرة في الصفحة: النبضة بتقف بعد ما يفتح القايمة
    btn.classList.remove('help-fab-intro');
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.help-menu, #help-btn')) closeMenu(); });
  window.addEventListener('hashchange', closeMenu);

  // بيظهر جوه اللوحة بس، ويختفي وقت الجولة أو أي نافذة، وفي الشات عشان ميغطيش زرار الإرسال
  let last = '';
  const sync = () => {
    const v = view();
    btn.hidden = document.getElementById('adm-app')?.hidden !== false || v === 'chat' || isTourRunning()
      || !!document.querySelector('.modal-overlay.show, .adm-side.open');
    if (v !== last) { last = v; btn.classList.toggle('help-fab-intro', !!tourFor(v) && !seen(v)); }
  };
  setInterval(() => { if (!document.hidden) sync(); }, 700);
  document.addEventListener('mowakkil:tour-ended', sync);
}
