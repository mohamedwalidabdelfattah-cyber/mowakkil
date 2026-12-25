// web/js/views/roll.js
// رول الجلسات: جلسات يوم (الافتراضي بكرة) مجمّعة بالمحكمة والدائرة → طباعة A4 أو واتساب للمحامي اللي هيحضر،
// وبعد الجلسة «سجّل القرار» (تأجيل / حجز للحكم / حكم) والجلسة الجاية بتتعمل لوحدها.
// شاشة جديدة — الجلسات القديمة وملاحظاتها زي ما هي.
import { apiJson } from '../api.js';
import { esc, toast, skeleton, empty } from '../ui.js';
import { can } from '../access.js';
import { DECISION_TYPES, decisionType, groupRoll, rollText } from '../roll.js';

let day = null; // null = بكرة (من السيرفر)
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const DAY_NAMES = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
const dayName = iso => DAY_NAMES[new Date(iso + 'T00:00:00Z').getUTCDay()];

// من الرئيسية: showView('roll', { day, decide }) — يفتح اليوم ده، ولو فيه decide يفتح قرار الجلسة على طول
let decideNext = null;
export async function render(host, opts = {}) {
  if (opts.day && /^\d{4}-\d{2}-\d{2}$/.test(opts.day)) day = opts.day;
  if (opts.decide) decideNext = String(opts.decide);
  host.innerHTML = `<div class="card">${skeleton(4, 'list')}</div>`;
  let data;
  try {
    data = await apiJson(`/api/sessions/roll${day ? '?date=' + day : ''}`, { skipCache: true });
  } catch (e) {
    host.innerHTML = `<div class="card">${empty(esc(e.message || 'حصل خطأ'), '⚠️')}</div>`;
    return;
  }
  const { date, today } = data;
  const groups = groupRoll(data.sessions);
  const past = date <= today;
  const pending = past ? data.sessions.filter(s => !s.decision_type).length : 0;
  const canDecide = can('agenda.create');

  host.innerHTML = `
    <div class="app-top">
      <div>
        <h2>رول الجلسات</h2>
        <div class="meta" style="margin:2px 0 0">${dayName(date)} ${esc(date)} · ${data.sessions.length} جلسة في ${groups.length} محكمة${pending ? ` · <b style="color:#B42318">${pending} محتاجة قرار</b>` : ''}</div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button class="ghost" id="r-print" ${data.sessions.length ? '' : 'disabled'}>🖨️ طباعة A4</button>
        <button class="ghost" id="r-wa" ${data.sessions.length ? '' : 'disabled'}>💬 ابعته واتساب</button>
      </div>
    </div>
    <div class="card" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
      <button class="ghost" data-day="${addDays(date, -1)}">‹ اليوم اللي قبله</button>
      <button class="${date === today ? 'primary' : 'ghost'}" data-day="${today}">النهارده</button>
      <button class="${date === addDays(today, 1) ? 'primary' : 'ghost'}" data-day="${addDays(today, 1)}">بكرة</button>
      <button class="ghost" data-day="${addDays(date, 1)}">اليوم اللي بعده ›</button>
      <input type="date" id="r-date" value="${esc(date)}" style="width:auto;margin:0">
    </div>
    <div id="r-groups">
      ${groups.length ? groups.map(g => `
        <div class="card">
          <h3 style="margin:0 0 10px">🏛️ ${esc(g.court)} <span class="meta">(${g.sessions.length})</span></h3>
          <div style="display:grid;gap:8px">${g.sessions.map(s => row(s, past, canDecide)).join('')}</div>
        </div>`).join('') : `<div class="card">${empty('مفيش جلسات في اليوم ده', '📅')}</div>`}
    </div>
    <div class="card" id="r-decide" style="display:none"></div>`;

  host.querySelectorAll('[data-day]').forEach(b => b.addEventListener('click', () => { day = b.dataset.day; render(host); }));
  host.querySelector('#r-date').addEventListener('change', e => { if (e.target.value) { day = e.target.value; render(host); } });
  host.querySelector('#r-print').addEventListener('click', () => printRoll(date, groups));
  host.querySelector('#r-wa').addEventListener('click', () => shareRoll(date, groups));
  host.querySelectorAll('[data-decide]').forEach(b => b.addEventListener('click', () =>
    openDecision(host, data.sessions.find(s => String(s.id) === b.dataset.decide))));
  host.querySelectorAll('[data-open-case]').forEach(b => b.addEventListener('click', () => { location.hash = `#case-${b.dataset.openCase}`; }));
  if (decideNext) {
    const s = canDecide && past && data.sessions.find(x => String(x.id) === decideNext);
    decideNext = null;
    if (s) openDecision(host, s);
  }
}

function row(s, past, canDecide) {
  const decided = !!s.decision_type;
  const color = decided ? '#067647' : past ? '#B42318' : 'var(--primary)';
  return `
    <div style="border:1px solid var(--border-soft);border-inline-start:4px solid ${color};border-radius:10px;padding:10px 12px">
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <b class="mono">${esc(s.case_number || 'قضية #' + s.case_id)}</b>
        <span style="font-weight:700;color:${color}">${s.session_time ? '⏰ ' + esc(s.session_time) : ''}${decided ? ` · ✅ ${esc(decisionType(s.decision_type)?.label || '')}` : past ? ' · محتاجة قرار' : ''}</span>
      </div>
      <div style="font-size:13px;color:var(--ink-soft);line-height:1.8;margin-top:2px">
        ${s.client_name ? `👤 ${esc(s.client_name)}` : ''}${s.opponent_name ? ` ضد ${esc(s.opponent_name)}` : ''}${s.degree ? ` · ${esc(s.degree)}` : ''}
        ${s.lawyers ? `<br>👨‍⚖️ ${esc(s.lawyers)}` : ''}
        ${s.last_decision ? `<br>📝 آخر قرار: ${esc(s.last_decision)}` : ''}
        ${decided && s.notes ? `<br>✅ ${esc(s.notes)}` : ''}
        ${s.internal_note ? `<br><span title="مبتظهرش للموكل">🔒 ${esc(s.internal_note)}</span>` : ''}
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
        <button class="ghost" data-open-case="${s.case_id}" style="padding:4px 10px">👁 القضية</button>
        ${canDecide ? `<button class="${past && !decided ? 'primary' : 'ghost'}" data-decide="${s.id}" style="padding:4px 10px">📝 ${decided ? 'عدّل القرار' : 'سجّل القرار'}</button>` : ''}
      </div>
    </div>`;
}

function openDecision(host, s) {
  const box = host.querySelector('#r-decide');
  box.style.display = '';
  box.innerHTML = `
    <h3 style="margin-top:0">📝 قرار جلسة ${esc(s.session_date)} — ${esc(s.case_number || 'قضية #' + s.case_id)}</h3>
    <div class="filter-tabs" role="radiogroup" style="flex-wrap:wrap;margin-bottom:10px">
      ${DECISION_TYPES.map((t, i) => `<button data-type="${t.id}" class="${(s.decision_type || 'postponed') === t.id ? 'active' : ''}">${t.label}</button>`).join('')}
    </div>
    <div class="row" id="d-next-wrap">
      <div><label id="d-next-label">اتأجلت لجلسة</label><input type="date" id="d-next"></div>
      <div><label>الساعة (اختياري)</label><input type="time" id="d-time" value="${esc(s.session_time || '')}"></div>
    </div>
    <label>تفاصيل القرار (اختياري)</label>
    <textarea id="d-notes" rows="2" placeholder="مثلاً: للإعلان / لتقديم مستندات / للمرافعة"></textarea>
    <div class="meta" style="margin-top:2px">القرار وتفاصيله بيظهروا للموكل في البوابة.</div>
    <label style="margin-top:8px">🔒 ملاحظة داخلية — للمكتب بس، مبتظهرش للموكل (اختياري)</label>
    <textarea id="d-internal" rows="2">${esc(s.internal_note || '')}</textarea>
    <div class="meta" id="d-hint" style="margin-top:6px"></div>
    <div style="display:flex;gap:8px;margin-top:10px"><button class="btn btn-primary" id="d-save">💾 حفظ القرار</button><button class="ghost" id="d-cancel">إلغاء</button></div>`;
  let type = s.decision_type || 'postponed';
  const sync = () => {
    const t = decisionType(type);
    box.querySelectorAll('[data-type]').forEach(b => b.classList.toggle('active', b.dataset.type === type));
    box.querySelector('#d-next-wrap').style.display = t.needsNext ? '' : 'none';
    if (t.needsNext) box.querySelector('#d-next-label').textContent = t.nextLabel;
    box.querySelector('#d-hint').textContent = t.needsNext
      ? 'الجلسة الجاية هتتضاف للأجندة لوحدها.'
      : type === 'judgment' ? 'بعد الحفظ سجّل الحكم في «الأحكام ومواعيد الطعن» عشان ميعاد الطعن يتحسب.' : '';
  };
  box.querySelectorAll('[data-type]').forEach(b => b.addEventListener('click', () => { type = b.dataset.type; sync(); }));
  sync();
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  box.querySelector('#d-cancel').addEventListener('click', () => { box.style.display = 'none'; });
  box.querySelector('#d-save').addEventListener('click', async ev => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      const r = await apiJson(`/api/sessions/${s.id}/decision`, { method: 'POST', body: JSON.stringify({
        type, notes: box.querySelector('#d-notes').value, internal_note: box.querySelector('#d-internal').value,
        next_date: decisionType(type).needsNext ? box.querySelector('#d-next').value : null,
        next_time: decisionType(type).needsNext ? box.querySelector('#d-time').value || null : null,
      }) });
      toast(r.next_session_id ? '✅ القرار اتسجل والجلسة الجاية اتضافت' : '✅ القرار اتسجل', 'ok');
      (r.warnings || []).forEach(w => toast(w, 'warn'));
      if (type === 'judgment' && confirm('تسجّل الحكم دلوقتي عشان ميعاد الطعن يتحسب؟')) { location.hash = '#judgments'; return; }
      render(host);
    } catch (e) { toast(e.message, 'bad'); btn.disabled = false; }
  });
}

function shareRoll(date, groups) {
  const text = rollText(date, groups);
  if (navigator.share) { navigator.share({ text }).catch(() => {}); return; }
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}

// طباعة: صفحة A4 مستقلة (من غير قوايم البرنامج)
function printRoll(date, groups) {
  const w = window.open('', '_blank');
  if (!w) { toast('المتصفح منع فتح صفحة الطباعة — اسمح بالنوافذ المنبثقة', 'bad'); return; }
  let n = 0;
  w.document.write(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>رول ${esc(date)}</title>
    <style>@page{size:A4;margin:14mm}body{font-family:Tahoma,Arial,sans-serif;font-size:12.5px;color:#111}
    h1{font-size:18px;margin:0 0 4px}h2{font-size:14px;margin:16px 0 6px;border-bottom:2px solid #333;padding-bottom:3px}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #999;padding:5px 6px;text-align:right;vertical-align:top}
    th{background:#eee}tr{page-break-inside:avoid}.dec{height:26px}.m{color:#555;font-size:11px}</style></head><body>
    <h1>رول جلسات ${dayName(date)} ${esc(date)}</h1><div class="m">مطبوع من مُوكِّل</div>
    ${groups.map(g => `<h2>${esc(g.court)}</h2><table><tr><th>#</th><th>القضية</th><th>الساعة</th><th>الموكل / الخصم</th><th>المحامي</th><th>آخر قرار</th><th style="width:22%">القرار</th></tr>
      ${g.sessions.map(s => `<tr><td>${++n}</td><td>${esc(s.case_number || '#' + s.case_id)}${s.degree ? `<div class="m">${esc(s.degree)}</div>` : ''}</td><td>${esc(s.session_time || '')}</td>
        <td>${esc(s.client_name || '')}${s.opponent_name ? `<div class="m">ضد ${esc(s.opponent_name)}</div>` : ''}</td><td>${esc(s.lawyers || '')}</td>
        <td>${esc(s.last_decision || '')}</td><td class="dec"></td></tr>`).join('')}</table>`).join('')}
    <script>window.onload=()=>{window.print()}<\/script></body></html>`);
  w.document.close();
}
