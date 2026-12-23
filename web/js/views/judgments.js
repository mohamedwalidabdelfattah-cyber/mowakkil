// web/js/views/judgments.js
// الأحكام ومواعيد الطعن: سجّل الحكم → آخر ميعاد بيتحسب (م 15 و16 و18 مرافعات + مادة نوع الطعن) وبيظهر خطوة بخطوة →
// مهمة في المهام + تنبيه قبلها بـ 7 و3 ويوم ويومها → «📝 اعمل صحيفة الطعن» بتفتح الصيغة متملية.
import { apiJson } from '../api.js';
import { esc, toast, skeleton, empty, localISO } from '../ui.js';
import { getCases } from '../state.js';
import { APPEAL_TYPES, appealType, computeDeadline, leftLabel, parseHolidays } from '../appeal-deadlines.js';
import { basisLabel } from '../doc-templates-basis.js';
import { loadOfficeCalendar, openHolidaysPanel, openCalendarLinkPanel, addToCalendar } from '../calendar-tools.js';

// نوع الطعن → صيغة مكتبة الصيغ
const TEMPLATE_FOR = {
  appeal: 'eg-appeal-civil', 'appeal-urgent': 'eg-appeal-urgent', cassation: 'eg-cassation-civil',
  reconsideration: 'eg-reconsideration', 'payment-order': 'eg-objection-order',
};
const STATUS = { open: 'مفتوح', filed: 'اتقدم الطعن', waived: 'مش هنطعن' };
const OUTCOME = { for: 'لصالح الموكل', against: 'ضد الموكل', partial: 'جزئي' };

let filter = 'open';

export async function render(host) {
  host.innerHTML = `<div class="card">${skeleton(2, 'card')}</div><div class="card">${skeleton(4, 'list')}</div>`;
  let data, cases, cal;
  try {
    [data, cases, cal] = await Promise.all([
      apiJson('/api/judgments', { skipCache: true }),
      getCases().length ? Promise.resolve(getCases()) : apiJson('/api/cases').catch(() => []),
      loadOfficeCalendar(),
    ]);
  } catch (e) {
    host.innerHTML = `<div class="card">${empty(esc(e.message || 'حصل خطأ'), '⚠️')}</div>`;
    return;
  }
  const today = data.today || localISO();
  const all = data.judgments || [];
  const shown = all.filter(j => filter === 'all' || j.status === filter);
  const urgent = all.filter(j => j.status === 'open' && dLeft(today, j.deadline) >= 0 && dLeft(today, j.deadline) <= 7).length;

  host.innerHTML = `
    <div class="app-top">
      <div>
        <h2>الأحكام ومواعيد الطعن</h2>
        <div class="meta" style="margin:2px 0 0">${all.filter(j => j.status === 'open').length} ميعاد مفتوح${urgent ? ` · <b style="color:#B42318">${urgent} خلال أسبوع</b>` : ''}</div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button class="ghost" id="j-hol" style="padding:6px 12px">🗓️ العطلات</button>
        <button class="ghost" id="j-cal" style="padding:6px 12px">📅 اربط تقويمك</button>
        <button class="btn btn-primary" id="j-new">➕ سجّل حكم</button>
      </div>
    </div>
    <div class="card" id="j-side" style="display:none"></div>
    <div class="card" id="j-form-card" style="display:none"></div>
    <div class="card">
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">
        ${[['open', 'المفتوحة'], ['filed', 'اتقدم فيها طعن'], ['waived', 'مش هنطعن'], ['all', 'الكل']].map(([k, l]) =>
          `<button class="${filter === k ? 'primary' : 'ghost'}" data-filter="${k}" style="padding:6px 12px">${l}</button>`).join('')}
      </div>
      <div id="j-list" style="display:grid;gap:10px">
        ${shown.length ? shown.map(j => card(j, today)).join('') : empty(filter === 'open' ? 'مفيش مواعيد طعن مفتوحة — سجّل أول حكم من «➕ سجّل حكم»' : 'مفيش أحكام هنا', '⚖️')}
      </div>
    </div>
    <div id="j-tpl-card" class="card" style="display:none"></div>`;

  host.querySelectorAll('[data-filter]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.filter; render(host); }));
  host.querySelector('#j-new').addEventListener('click', () => openForm(host, cases, null, cal));
  host.querySelector('#j-hol').addEventListener('click', () => openHolidaysPanel(host.querySelector('#j-side'), async () => { cal = await loadOfficeCalendar(); }));
  host.querySelector('#j-cal').addEventListener('click', () => openCalendarLinkPanel(host.querySelector('#j-side')));
  host.querySelectorAll('[data-j-ics]').forEach(b => b.addEventListener('click', () => {
    const j = all.find(x => String(x.id) === b.dataset.jIcs);
    addToCalendar({ uid: `judgment-${j.id}@mowakkil`, date: j.deadline, title: `⏳ آخر ميعاد ${appealType(j.appeal_type)?.short || 'الطعن'} — قضية ${j.case_number || ''}`,
      description: 'محسوب من حاسبة مواعيد الطعن في مُوكِّل — راجع الميعاد بنفسك.', alarms: [7, 3, 1] });
  }));
  host.querySelectorAll('[data-j-status]').forEach(b => b.addEventListener('click', async () => {
    const [id, status] = b.dataset.jStatus.split(':');
    try {
      await apiJson(`/api/judgments/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      toast(status === 'open' ? 'رجع مفتوح' : '✅ اتسجل', 'ok');
      render(host);
    } catch (e) { toast(e.message, 'bad'); }
  }));
  host.querySelectorAll('[data-j-edit]').forEach(b => b.addEventListener('click', () =>
    openForm(host, cases, all.find(j => String(j.id) === b.dataset.jEdit), cal)));
  host.querySelectorAll('[data-j-del]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('تمسح الحكم ده؟ المهمة المربوطة بيه هتتقفل.')) return;
    try { await apiJson(`/api/judgments/${b.dataset.jDel}`, { method: 'DELETE' }); toast('اتمسح', 'ok'); render(host); }
    catch (e) { toast(e.message, 'bad'); }
  }));
  host.querySelectorAll('[data-j-draft]').forEach(b => b.addEventListener('click', () =>
    openDraft(host, all.find(j => String(j.id) === b.dataset.jDraft))));
}

const dLeft = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);

function card(j, today) {
  const t = appealType(j.appeal_type);
  const left = dLeft(today, j.deadline);
  const open = j.status === 'open';
  const color = !open ? 'var(--ink-soft)' : left < 0 ? '#B42318' : left <= 3 ? '#B42318' : left <= 7 ? '#B54708' : '#067647';
  return `
    <div style="border:1px solid var(--border-soft);border-inline-start:4px solid ${color};border-radius:12px;padding:12px 14px">
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:baseline">
        <div style="font-weight:700">${esc(t?.label || j.appeal_type)} — قضية ${esc(j.case_number || '#' + j.case_id)}</div>
        <div style="font-weight:700;color:${color}">${open ? esc(leftLabel(left)) : esc(STATUS[j.status] || j.status)}</div>
      </div>
      <div style="font-size:13px;color:var(--ink-soft);margin-top:4px;line-height:1.8">
        ${j.client_name ? `👤 ${esc(j.client_name)} · ` : ''}حكم ${esc(j.judgment_date)}${j.start_basis === 'service' && j.served_date ? ` · إعلان ${esc(j.served_date)}` : ''}
        ${j.outcome ? ` · ${esc(OUTCOME[j.outcome] || '')}` : ''}<br>
        📅 <b style="color:var(--ink)">آخر يوم: ${esc(j.deadline)}</b> (${j.days} يوم${t?.basis ? ` · ${esc(basisLabel(...t.basis))}` : ''})
        ${j.summary ? `<br>📝 ${esc(j.summary.slice(0, 160))}${j.summary.length > 160 ? '…' : ''}` : ''}
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">
        ${TEMPLATE_FOR[j.appeal_type] ? `<button class="primary" data-j-draft="${j.id}" style="padding:6px 12px">📝 اعمل صحيفة ${t?.id === 'payment-order' ? 'التظلم' : 'الطعن'}</button>` : ''}
        ${open ? `<button class="ghost" data-j-status="${j.id}:filed" style="padding:6px 12px">✅ اتقدم الطعن</button>
                 <button class="ghost" data-j-status="${j.id}:waived" style="padding:6px 12px">مش هنطعن</button>`
               : `<button class="ghost" data-j-status="${j.id}:open" style="padding:6px 12px">↩️ رجّعه مفتوح</button>`}
        ${open ? `<button class="ghost" data-j-ics="${j.id}" style="padding:6px 12px">📅 أضف للتقويم</button>` : ''}
        <button class="ghost" data-j-edit="${j.id}" style="padding:6px 12px">✏️ تعديل</button>
        <button class="ghost" data-j-del="${j.id}" style="padding:6px 12px">🗑️</button>
      </div>
    </div>`;
}

// ------------------------------------------------------------ الفورم + الحساب الحي
function openForm(host, cases, j = null, cal = null) {
  const box = host.querySelector('#j-form-card');
  box.style.display = '';
  const opt = (v, l, sel) => `<option value="${esc(v)}" ${sel ? 'selected' : ''}>${esc(l)}</option>`;
  box.innerHTML = `
    <h3 style="margin-top:0">${j ? '✏️ تعديل الحكم' : '➕ سجّل حكم واحسب ميعاد الطعن'}</h3>
    <div role="note" style="background:#FFF7E6;border:1px solid #F3C77A;color:#7A4B00;border-radius:10px;padding:8px 12px;font-size:12.5px;margin:0 0 12px">
      ⚠️ <b>حاسبة استرشادية تحتاج مراجعة المحامي</b> — الميعاد محسوب من نصوص المواد اللي قدامك، لكن ظروف القضية (الإعلان، الانقطاع، العطلات بقرارات) ممكن تغيّره.</div>
    <div class="row">
      <div><label>القضية</label><select id="j-case" ${j ? 'disabled' : ''}><option value="">— اختار —</option>
        ${(cases || []).map(c => opt(c.id, [c.case_number, c.client_name, c.court].filter(Boolean).join(' — ') || 'قضية #' + c.id, j && j.case_id === c.id)).join('')}</select></div>
      <div><label>نوع الطعن</label><select id="j-type">${APPEAL_TYPES.map(t => opt(t.id, t.label + (t.days ? ` (${t.days} يوم)` : ''), (j?.appeal_type || 'appeal') === t.id)).join('')}</select></div>
    </div>
    <div class="row">
      <div><label>تاريخ صدور الحكم</label><input id="j-date" type="date" value="${esc(j?.judgment_date || '')}"></div>
      <div><label>الميعاد بيبدأ من</label><select id="j-basis">
        ${opt('judgment', 'تاريخ صدور الحكم', (j?.start_basis || 'judgment') === 'judgment')}${opt('service', 'تاريخ إعلان الحكم (م 213)', j?.start_basis === 'service')}</select></div>
      <div id="j-served-wrap"><label>تاريخ إعلان الحكم</label><input id="j-served" type="date" value="${esc(j?.served_date || '')}"></div>
    </div>
    <div id="j-days-wrap"><div class="row"><div><label>عدد أيام الميعاد (من النص اللي بتطبقه)</label><input id="j-days" type="number" min="1" max="400" value="${esc(j?.appeal_type === 'manual' ? j.days : '')}"></div></div></div>
    <details style="margin:6px 0 10px" ${j?.distance_km || j?.distance_zone || j?.holidays ? 'open' : ''}>
      <summary style="cursor:pointer;font-size:13.5px">ميعاد مسافة وعطلات إضافية (اختياري)</summary>
      <div class="row" style="margin-top:8px">
        <div><label>المسافة بالكيلومتر (م 16)</label><input id="j-km" type="number" min="0" value="${esc(j?.distance_km || '')}" placeholder="مثلاً 120"></div>
        <div><label>أو</label><select id="j-zone">${opt('', '— داخل مصر —', !j?.distance_zone)}${opt('border', 'مناطق الحدود (15 يوم)', j?.distance_zone === 'border')}${opt('abroad', 'موطنه في الخارج (60 يوم — م 17)', j?.distance_zone === 'abroad')}</select></div>
      </div>
      <label>عطلات رسمية إضافية (أعياد هجرية، شم النسيم، عطلة بقرار) — تواريخ مفصولة بفاصلة</label>
      <input id="j-hol" value="${esc((j?.holidays || '').replace(/,/g, '، '))}" placeholder="2027-03-10، 2027-03-11">
    </details>
    <div class="row">
      <div><label>نتيجة الحكم</label><select id="j-outcome">${opt('', '—', !j?.outcome)}${Object.entries(OUTCOME).map(([k, l]) => opt(k, l, j?.outcome === k)).join('')}</select></div>
      <div><label>المحكمة اللي أصدرت الحكم</label><input id="j-court" value="${esc(j?.court || '')}"></div>
    </div>
    <label>منطوق الحكم باختصار (بيتنقل لصحيفة الطعن)</label>
    <textarea id="j-summary" rows="2">${esc(j?.summary || '')}</textarea>
    <div id="j-calc" style="margin:12px 0"></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="primary" id="j-save">${j ? '💾 حفظ التعديل' : '💾 سجّل الحكم واعمل مهمة الميعاد'}</button>
      <button class="ghost" id="j-cancel">إلغاء</button>
    </div>`;
  const $ = s => box.querySelector(s);
  const read = () => ({
    case_id: Number($('#j-case').value) || null, appeal_type: $('#j-type').value, judgment_date: $('#j-date').value,
    start_basis: $('#j-basis').value, served_date: $('#j-served').value || null, days: Number($('#j-days').value) || null,
    distance_km: Number($('#j-km').value) || 0, distance_zone: $('#j-zone').value, holidays: parseHolidays($('#j-hol').value).join(','),
    outcome: $('#j-outcome').value || null, court: $('#j-court').value.trim() || null, summary: $('#j-summary').value.trim() || null,
  });
  const calc = () => {
    const b = read();
    const t = appealType(b.appeal_type);
    $('#j-days-wrap').style.display = t?.days ? 'none' : ''; // .row عليها display:grid !important فالإخفاء على الغلاف
    // أمر الأداء ميعاده من الإعلان دايماً؛ ولو المستخدم رجع لنوع تاني نرجّع «من صدور الحكم» اللي كانت قبلها
    if (t?.fromService && !$('#j-basis').disabled) { $('#j-basis').dataset.prev = $('#j-basis').value; $('#j-basis').value = 'service'; }
    if (!t?.fromService && $('#j-basis').disabled) $('#j-basis').value = $('#j-basis').dataset.prev || 'judgment';
    $('#j-basis').disabled = !!t?.fromService;
    const fromService = $('#j-basis').value === 'service';
    $('#j-served-wrap').style.display = fromService ? '' : 'none';
    const r = computeDeadline({
      type: b.appeal_type, days: b.days, startDate: fromService ? b.served_date : b.judgment_date, startBasis: fromService ? 'service' : 'judgment',
      distance: { km: b.distance_km, zone: b.distance_zone }, holidays: b.holidays.split(',').filter(Boolean), today: localISO(),
      officeHolidays: cal?.holidays, weekend: cal?.weekend,
    });
    $('#j-calc').innerHTML = !r.ok ? `<div style="color:var(--ink-soft);font-size:13px">${esc(r.error)}</div>` : `
      <div style="border:1px solid var(--border-soft);border-radius:12px;padding:12px 14px;background:var(--surface-2,#F8FAFC)">
        <div style="font-size:17px;font-weight:800">📅 آخر يوم للطعن: ${esc(r.deadline)} <span style="font-size:13px;font-weight:600;color:${r.left < 0 ? '#B42318' : 'var(--ink-soft)'}">· ${esc(leftLabel(r.left))}</span></div>
        <ol style="margin:8px 0 6px;padding-inline-start:20px;font-size:13px;line-height:1.9">${r.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
        ${t?.note ? `<div style="font-size:12.5px;color:var(--ink-soft)">📖 ${t.basis ? `${esc(basisLabel(...t.basis))}: ` : ''}${esc(t.note)}</div>` : ''}
        <ul style="margin:6px 0 0;padding-inline-start:18px;font-size:12.5px;color:#7A4B00;line-height:1.8">${r.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>
      </div>`;
  };
  box.querySelectorAll('input,select,textarea').forEach(el => el.addEventListener('input', calc));
  box.querySelectorAll('select').forEach(el => el.addEventListener('change', calc));
  calc();
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('#j-cancel').addEventListener('click', () => { box.style.display = 'none'; box.innerHTML = ''; });
  $('#j-save').addEventListener('click', async () => {
    const b = read();
    if (!j && !b.case_id) return toast('اختار القضية', 'bad');
    const btn = $('#j-save'); btn.disabled = true;
    try {
      const r = j
        ? await apiJson(`/api/judgments/${j.id}`, { method: 'PATCH', body: JSON.stringify(b) })
        : await apiJson('/api/judgments', { method: 'POST', body: JSON.stringify(b) });
      toast(`✅ اتسجل — آخر يوم ${r.deadline}${j ? '' : '، واتعملت مهمة بالميعاد'}`, 'ok');
      render(host);
    } catch (e) { toast(e.message, 'bad'); btn.disabled = false; }
  });
}

// ------------------------------------------------------------ «اعمل صحيفة الطعن»
async function openDraft(host, j) {
  const box = host.querySelector('#j-tpl-card');
  box.style.display = '';
  box.innerHTML = skeleton(3, 'text');
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const { mountTemplates } = await import('../doc-templates.js');
  const { saveDocDialog } = await import('../doc-studio.js');
  mountTemplates(box, {
    onSave: saveDocDialog,
    start: {
      id: TEMPLATE_FOR[j.appeal_type], caseId: j.case_id,
      values: {
        judgment_date: j.judgment_date, judgment_text: j.summary || '', judgment_court: j.court || '',
        order_date: j.judgment_date, served_date: j.served_date || '',
      },
    },
  });
}
