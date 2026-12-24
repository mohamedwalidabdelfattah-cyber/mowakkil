// web/js/views/tools.js — «كل الأدوات»: الحاسبات كلها في مكان واحد
import { showView } from '../router.js';
import { canView } from '../access.js';
import { isSaudi } from '../country.js';

const TOOLS = [
  { view: 'calc',        icon: '🧮', title: 'حاسبة الرسوم القضائية', desc: 'رسم تقديري للدعوى حسب قيمتها ودرجة التقاضي.' },
  { view: 'limitations', icon: '⏳', title: 'حاسبة التقادم والسقوط', desc: 'آخر ميعاد لرفع الدعوى أو التقادم، مع السند.' },
  { view: 'judgments',   icon: '⚖️', title: 'مواعيد الطعن',           desc: 'آخر ميعاد للاستئناف والنقض من تاريخ الحكم.' },
  { view: 'quicktools', tab: 'tafqeet',  icon: '📝', title: 'التفقيط', desc: 'المبلغ بالحروف بصيغة العقود («فقط … لا غير»)، مع نسخ.' },
  { view: 'quicktools', tab: 'dates',    icon: '📅', title: 'الهجري والميلادي والسن', desc: 'تحويل التاريخ، وحساب السن أو أي مدة بالسنين والشهور والأيام.' },
  { view: 'quicktools', tab: 'interest', icon: '💵', title: 'فوائد التأخير', desc: 'الفوائد القانونية 4% و5% أو المتفق عليها، بحدود م 227 و232 مدني.', egOnly: true },
  { view: 'quicktools', tab: 'dues',     icon: '💼', title: 'مستحقات العامل', desc: 'أجور متأخرة ورصيد إجازات وتعويض، مجموعين وبالحروف.' },
  { href: '/mawareeth',  icon: '📜', title: 'حاسبة المواريث',         desc: 'أنصبة الورثة بالكسور والمبالغ حسب قانون المواريث 77 لسنة 1943، مع طباعة PDF.', egOnly: true },
];

export async function render(host) {
  const list = TOOLS.filter(t => (t.view ? canView(t.view) : true) && !(t.egOnly && isSaudi()));
  host.innerHTML = `
    <div class="card">
      <h3>كل الأدوات</h3>
      <p style="color:var(--ink-soft);margin:4px 0 12px">الحاسبات كلها استرشادية: راجع النص الساري قبل ما تعتمد على النتيجة.</p>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px">
        ${list.map((t, i) => `
          <button type="button" class="item" data-tool="${i}" style="text-align:start;cursor:pointer;display:flex;gap:12px;align-items:flex-start;width:100%;border:1px solid var(--line);border-radius:14px;padding:14px;background:var(--paper)">
            <span style="font-size:26px;line-height:1">${t.icon}</span>
            <span><span class="name" style="display:block;font-weight:800">${t.title}${t.href ? ' ↗' : ''}</span>
            <span style="display:block;color:var(--ink-soft);font-size:13px;margin-top:4px">${t.desc}</span></span>
          </button>`).join('')}
      </div>
    </div>`;
  host.querySelectorAll('[data-tool]').forEach(b => b.addEventListener('click', () => {
    const t = list[Number(b.dataset.tool)];
    if (t.href) window.open(t.href, '_blank', 'noopener');
    else showView(t.view, t.tab ? { tab: t.tab } : undefined);
  }));
}
