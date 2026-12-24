// web/js/views/quicktools.js — أدوات المكتب الصغيرة: التفقيط، الهجري والسن، فوائد التأخير، مستحقات العامل.
// كله بيتحسب على الجهاز (من غير طلب للسيرفر ومن غير حفظ).
import { esc, fmtMoney, localISO, toast } from '../ui.js';
import { isSaudi } from '../country.js';
import { tafqeet, toHijri, fromHijri, durationYMD, HIJRI_MONTHS, legalInterest, workerDues, LEGAL_RATES, MAX_AGREED_RATE } from '../small-tools.js';

let tab = 'tafqeet';
const TABS = [
  { id: 'tafqeet', label: '📝 التفقيط' },
  { id: 'dates', label: '📅 الهجري والسن' },
  { id: 'interest', label: '💵 فوائد التأخير', egOnly: true },
  { id: 'dues', label: '💼 مستحقات العامل' },
];
const CUR = () => (isSaudi() ? { main: 'ريال سعودي', sub: 'هللة', subOf: 100 } : { main: 'جنيه مصري', sub: 'قرشاً', subOf: 100 });
const copyBtn = id => `<button class="btn btn-ghost btn-sm" data-copy="${id}" style="margin-top:8px">📋 نسخ</button>`;
const box = (id, html) => `<div id="${id}" style="margin-top:12px;padding:12px 14px;border-radius:12px;background:var(--gray-50);border:1px solid var(--border-soft);line-height:1.9">${html}</div>`;

export async function render(host, opts = {}) {
  if (opts.tab) tab = opts.tab;
  const tabs = TABS.filter(t => !(t.egOnly && isSaudi()));
  if (!tabs.some(t => t.id === tab)) tab = tabs[0].id;
  host.innerHTML = `
    <div class="app-top"><h2>🧮 أدوات المكتب</h2></div>
    <div class="filter-tabs" role="tablist" style="margin-bottom:12px">
      ${tabs.map(t => `<button data-tab="${t.id}" class="${t.id === tab ? 'active' : ''}">${t.label}</button>`).join('')}
    </div>
    <div class="card" id="qt-body"></div>`;
  host.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab; render(host); }));
  const body = host.querySelector('#qt-body');
  ({ tafqeet: renderTafqeet, dates: renderDates, interest: renderInterest, dues: renderDues })[tab](body);
  body.addEventListener('click', async e => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    const t = body.querySelector('#' + b.dataset.copy)?.dataset.text || '';
    try { await navigator.clipboard.writeText(t); toast('📋 اتنسخ', 'ok'); } catch { toast('ما قدرتش أنسخ — حدّد النص وانسخه', 'bad'); }
  });
}

function renderTafqeet(el) {
  el.innerHTML = `
    <h3 style="margin-top:0">📝 المبلغ بالحروف</h3>
    <label>المبلغ</label><input id="t-amt" type="number" step="0.01" inputmode="decimal" placeholder="12500.50">
    <div id="t-out"></div>`;
  const inp = el.querySelector('#t-amt'), out = el.querySelector('#t-out');
  inp.addEventListener('input', () => {
    const v = inp.value.trim();
    if (!v || !(Number(v) >= 0)) { out.innerHTML = ''; return; }
    const t = tafqeet(v, CUR());
    out.innerHTML = box('t-res', `<b>${esc(t)}</b>`) + copyBtn('t-res');
    out.querySelector('#t-res').dataset.text = t;
  });
  inp.focus();
}

function renderDates(el) {
  const today = localISO();
  const h = toHijri(today);
  el.innerHTML = `
    <h3 style="margin-top:0">📅 من ميلادي لهجري</h3>
    <input id="d-g" type="date" value="${today}">
    <div id="d-g-out"></div>
    <h3>📅 من هجري لميلادي</h3>
    <div class="row">
      <div><label>اليوم</label><input id="d-hd" type="number" min="1" max="30" value="${h.d}"></div>
      <div><label>الشهر</label><select id="d-hm">${HIJRI_MONTHS.map((m, i) => `<option value="${i + 1}" ${i + 1 === h.m ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></div>
      <div><label>السنة</label><input id="d-hy" type="number" value="${h.y}"></div>
    </div>
    <div id="d-h-out"></div>
    <h3>⏳ السن أو المدة بين تاريخين</h3>
    <div class="row">
      <div><label>من (تاريخ الميلاد أو بداية المدة)</label><input id="d-a" type="date"></div>
      <div><label>لحد</label><input id="d-b" type="date" value="${today}"></div>
    </div>
    <div id="d-ab-out"></div>
    <p class="meta">الهجري بتقويم أم القرى، وممكن يفرق يوم عن الرؤية.</p>`;
  const $ = s => el.querySelector(s);
  const g = () => {
    const v = $('#d-g').value; if (!v) { $('#d-g-out').innerHTML = ''; return; }
    const x = toHijri(v);
    $('#d-g-out').innerHTML = box('d-g-res', `<b>${x.d} ${esc(HIJRI_MONTHS[x.m - 1])} ${x.y} هـ</b>`);
  };
  const hh = () => {
    const iso = fromHijri($('#d-hy').value, $('#d-hm').value, $('#d-hd').value);
    $('#d-h-out').innerHTML = box('d-h-res', iso ? `<b><bdi>${esc(iso)}</bdi></b> م` : 'التاريخ ده مش موجود في الشهر ده (الشهر الهجري 29 أو 30 يوم)');
  };
  const ab = () => {
    const a = $('#d-a').value, b = $('#d-b').value;
    if (!a || !b) { $('#d-ab-out').innerHTML = ''; return; }
    const r = durationYMD(a, b);
    $('#d-ab-out').innerHTML = box('d-ab-res', `<b>${r.y} سنة و${r.m} شهر و${r.d} يوم</b> <span class="meta">(${r.days.toLocaleString('en-US')} يوم${r.neg ? ' — التاريخ الأول بعد التاني' : ''})</span>`);
  };
  $('#d-g').addEventListener('input', g);
  ['#d-hy', '#d-hm', '#d-hd'].forEach(s => $(s).addEventListener('input', hh));
  ['#d-a', '#d-b'].forEach(s => $(s).addEventListener('input', ab));
  g(); hh();
}

function renderInterest(el) {
  el.innerHTML = `
    <h3 style="margin-top:0">💵 فوائد التأخير (م 226 و227 و232 مدني)</h3>
    <div class="row">
      <div><label>أصل المبلغ</label><input id="i-p" type="number" step="0.01" inputmode="decimal"></div>
      <div><label>نوع المسألة</label><select id="i-k"><option value="civil">مدنية (${LEGAL_RATES.civil}%)</option><option value="commercial">تجارية (${LEGAL_RATES.commercial}%)</option></select></div>
    </div>
    <div class="row">
      <div><label>من (تاريخ المطالبة القضائية أو المتفق عليه)</label><input id="i-f" type="date"></div>
      <div><label>لحد (الوفاء أو النهارده)</label><input id="i-t" type="date" value="${localISO()}"></div>
      <div><label>سعر متفق عليه % (اختياري)</label><input id="i-r" type="number" step="0.01" placeholder="سيبه فاضي للقانوني"></div>
    </div>
    <div id="i-out"></div>
    <div class="warn">⚠️ فوائد بسيطة. الفوائد القانونية بتسري من تاريخ المطالبة القضائية ما لم يتفق على غيره (م 226)، والسعر المتفق عليه حده الأقصى ${MAX_AGREED_RATE}% (م 227)، ومجموع الفوائد ما يزيدش عن رأس المال ومفيش فوائد على الفوائد (م 232) — من غير إخلال بالقواعد والعادات التجارية والقوانين الخاصة. الحساب استرشادي.</div>`;
  const $ = s => el.querySelector(s);
  const run = () => {
    const p = $('#i-p').value, f = $('#i-f').value, t = $('#i-t').value;
    if (!(Number(p) > 0) || !f || !t) { $('#i-out').innerHTML = ''; return; }
    const r = legalInterest({ principal: p, from: f, to: t, kind: $('#i-k').value, agreedRate: $('#i-r').value.trim() === '' ? null : $('#i-r').value });
    $('#i-out').innerHTML = box('i-res', `
      المدة: <b>${r.days.toLocaleString('en-US')} يوم</b> · السعر: <b>${r.rate}%</b> سنوي<br>
      الفوائد: <b>${fmtMoney(r.interest)}</b>${r.capped ? ' <span style="color:#B54708">(اتحددت بقيمة رأس المال — م 232)</span>' : ''}<br>
      الأصل + الفوائد: <b>${fmtMoney(r.total)}</b>
      ${r.note ? `<br><span style="color:#B54708">⚠️ ${esc(r.note)}</span>` : ''}`);
  };
  el.querySelectorAll('input,select').forEach(x => x.addEventListener('input', run));
}

function renderDues(el) {
  const f = (id, label, ph = '') => `<div><label>${label}</label><input id="${id}" type="number" step="0.01" min="0" inputmode="decimal" placeholder="${ph}"></div>`;
  el.innerHTML = `
    <h3 style="margin-top:0">💼 مستحقات العامل</h3>
    <p class="meta" style="margin-top:0">دخّل الأرقام زي ما انت شايفها من العقد والقانون الساري (عدد شهور التعويض ورصيد الإجازات بيختلفوا حسب الحالة)، والحاسبة بتجمّعها وتطلّعها بالحروف.</p>
    <div class="row">${f('w-wage', 'الأجر الشهري الشامل', '6000')}${f('w-unpaid', 'شهور أجر متأخرة', '0')}</div>
    <div class="row">${f('w-leave', 'رصيد إجازات ما اتصرفش (يوم)', '0')}${f('w-comp', 'شهور التعويض', '0')}${f('w-other', 'مبالغ تانية (عمولات، بدلات…)', '0')}</div>
    <div id="w-out"></div>
    <div class="warn">⚠️ الأجر اليومي = الشهري ÷ 30. راجع قانون العمل الساري والعقد ولائحة المنشأة قبل ما تعتمد الأرقام.</div>`;
  const $ = s => el.querySelector(s);
  const run = () => {
    if (!(Number($('#w-wage').value) > 0)) { $('#w-out').innerHTML = ''; return; }
    const r = workerDues({ wage: $('#w-wage').value, unpaidMonths: $('#w-unpaid').value, leaveDays: $('#w-leave').value, compMonths: $('#w-comp').value, other: $('#w-other').value });
    const words = tafqeet(r.total, CUR());
    $('#w-out').innerHTML = box('w-res', `
      الأجر اليومي: <b>${fmtMoney(r.dailyWage)}</b><br>
      ${r.items.filter(i => i.amount).map(i => `${esc(i.label)}: <b>${fmtMoney(i.amount)}</b>`).join('<br>')}
      <div style="border-top:1px solid var(--border-soft);margin-top:6px;padding-top:6px">الإجمالي: <b>${fmtMoney(r.total)}</b><br>${esc(words)}</div>`) + copyBtn('w-res');
    $('#w-res').dataset.text = `${r.items.filter(i => i.amount).map(i => `${i.label}: ${i.amount}`).join('\n')}\nالإجمالي: ${r.total}\n${words}`;
  };
  el.querySelectorAll('input').forEach(x => x.addEventListener('input', run));
}
