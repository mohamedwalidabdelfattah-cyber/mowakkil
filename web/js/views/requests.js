// web/js/views/requests.js
// طلبات الإدارات للشؤون القانونية (حسابات الشركات) — شاشة الفريق القانوني:
// الفرز والتكليف والمراحل ومدة الرد، والردود (داخلية أو للطالب)، والملفات، والتحويل لعقد أو قضية، وتقرير الإدارة.
import { apiJson } from '../api.js';
import { esc, toast, skeleton, empty } from '../ui.js';
import { getClients } from '../state.js';
import { can } from '../access.js';
import {
  REQUEST_TYPES, PRIORITIES, typeOf, priorityOf, statusOf, REQUEST_TRANSITIONS, isOverdue, daysBetween,
} from '../legal-requests.js';
import { thread, uploadFile, downloadFile, fmtTs } from '../request-ui.js';

const FILTERS = [
  { id: 'open', label: 'المفتوحة' },
  { id: 'mine', label: '👤 المكلّف بيها أنا' },
  { id: 'new', label: '🆕 جديدة' },
  { id: 'overdue', label: '⏰ متأخرة' },
  { id: 'needs_info', label: '❓ مستنية الطالب' },
  { id: 'unassigned', label: 'من غير مسؤول' },
  { id: 'closed', label: 'المقفولة' },
  { id: '', label: 'الكل' },
];
const TONE = { ok: '#067647', warn: '#B54708', bad: '#B42318', info: '#175CD3', gray: 'var(--text-3, #667085)' };
const opt = (v, t, sel) => `<option value="${esc(v)}" ${sel ? 'selected' : ''}>${esc(t)}</option>`;
const dueText = (r, today) => {
  if (!r.due_date) return '';
  const d = daysBetween(today, r.due_date);
  if (isOverdue(r, today)) return `<span style="color:${TONE.bad};font-weight:700">⏰ متأخر ${-d} يوم</span>`;
  if (!['new', 'in_review', 'needs_info'].includes(r.status)) return `📅 كان ${esc(r.due_date)}`;
  return d === 0 ? `<span style="color:${TONE.warn};font-weight:700">📅 الرد النهارده</span>` : `📅 الرد خلال ${d} يوم`;
};

let state = { filter: 'open', q: '', type: '', page: 1 };
let team = null;
const loadTeam = async () => (team ||= await apiJson('/api/team/directory').catch(() => []));

export async function render(host, opts = {}) {
  if (opts.filter !== undefined) state = { ...state, filter: opts.filter, page: 1 };
  host.innerHTML = `<div class="card">${skeleton(4, 'list')}</div>`;
  team = null;
  await paint(host);
  if (opts.open) openDetail(Number(opts.open), () => paint(host));
}

async function paint(host) {
  const qs = new URLSearchParams();
  qs.set('filter', state.filter);
  if (state.q) qs.set('q', state.q);
  if (state.type) qs.set('type', state.type);
  let sum, pages = [];
  try {
    const calls = [apiJson('/api/legal-requests/summary', { skipCache: true })];
    for (let p = 1; p <= state.page; p++) { qs.set('page', p); calls.push(apiJson('/api/legal-requests?' + qs.toString(), { skipCache: true })); }
    [sum, ...pages] = await Promise.all(calls);
  } catch (e) {
    host.innerHTML = `<div class="card">${empty(esc(e.message || 'حصل خطأ'), '⚠️')}</div>`;
    return;
  }
  const items = pages.flatMap(p => p.items || []);
  const more = !!pages[pages.length - 1]?.more;
  const chip = (f, n, label, tone) => (n ? `<button class="ghost ct-chip" data-f="${f}" style="color:${TONE[tone]};font-weight:700">${label} <b>${n}</b></button>` : '');
  host.innerHTML = `
    <div class="app-top">
      <div><h2>📨 طلبات الإدارات</h2><div class="meta" style="margin:2px 0 0">${sum.open} طلب مفتوح${sum.overdue ? ` · <span style="color:${TONE.bad}">${sum.overdue} متأخر</span>` : ''}</div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="ghost" id="rq-report">📊 التقرير</button>
        ${can('cases.create') ? '<button class="btn btn-primary" id="rq-new">➕ طلب جديد</button>' : ''}
      </div>
    </div>
    <div class="ct-chips">
      ${chip('new', sum.new, '🆕 جديدة', 'info')}${chip('overdue', sum.overdue, '⏰ متأخرة', 'bad')}${chip('mine', sum.mine, '👤 عليّا', 'warn')}
      ${chip('needs_info', sum.needs_info, '❓ مستنية الطالب', 'gray')}${chip('unassigned', sum.unassigned, 'من غير مسؤول', 'warn')}
    </div>
    <div class="card">
      <div class="filter-tabs" role="tablist" style="margin-bottom:10px;flex-wrap:wrap">
        ${FILTERS.map(f => `<button data-filter="${f.id}" class="${f.id === state.filter ? 'active' : ''}">${f.label}</button>`).join('')}
      </div>
      <div class="row" style="margin-bottom:6px">
        <div><input id="rq-q" placeholder="🔎 دور بالعنوان أو الرقم أو الإدارة أو الطالب" value="${esc(state.q)}" aria-label="بحث"></div>
        <div><select id="rq-type" aria-label="النوع"><option value="">كل الأنواع</option>${REQUEST_TYPES.map(t => opt(t.id, t.label, t.id === state.type)).join('')}</select></div>
      </div>
      <div style="display:grid;gap:10px">
        ${items.length ? items.map(r => row(r, sum.today)).join('') : empty(state.filter === 'open' && !state.q && !state.type
          ? 'مفيش طلبات مفتوحة — ضيف موظفين الإدارات من «الفريق» بدور «موظف من الإدارات» عشان يبعتوا طلباتهم هنا'
          : 'مفيش طلبات بالشروط دي', '📨')}
      </div>
      ${more ? '<button class="ghost" id="rq-more" style="margin-top:10px;width:100%">عرض المزيد</button>' : ''}
    </div>`;

  host.querySelectorAll('[data-filter]').forEach(b => b.addEventListener('click', () => { state = { ...state, filter: b.dataset.filter, page: 1 }; paint(host); }));
  host.querySelectorAll('.ct-chip[data-f]').forEach(b => b.addEventListener('click', () => { state = { ...state, filter: b.dataset.f, page: 1 }; paint(host); }));
  let t;
  host.querySelector('#rq-q')?.addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { state = { ...state, q: e.target.value.trim(), page: 1 }; paint(host).then(() => { const i = host.querySelector('#rq-q'); i?.focus(); i?.setSelectionRange(i.value.length, i.value.length); }); }, 400); });
  host.querySelector('#rq-type')?.addEventListener('change', e => { state = { ...state, type: e.target.value, page: 1 }; paint(host); });
  host.querySelector('#rq-more')?.addEventListener('click', () => { state = { ...state, page: state.page + 1 }; paint(host); });
  host.querySelector('#rq-new')?.addEventListener('click', () => openForm(() => paint(host)));
  host.querySelector('#rq-report')?.addEventListener('click', () => openReport());
  host.querySelectorAll('[data-rq]').forEach(el => {
    const go = () => openDetail(Number(el.dataset.rq), () => paint(host));
    el.addEventListener('click', go);
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });
}

function row(r, today) {
  const s = statusOf(r.status), p = priorityOf(r.priority), ty = typeOf(r.request_type);
  return `<div class="item" data-rq="${r.id}" role="button" tabindex="0" style="cursor:pointer">
    <div class="top">
      <span class="name">${r.confidential ? '<span class="badge-confidential">🔒 سري</span> ' : ''}<span class="meta" style="margin:0">#${esc(r.ref_no || r.id)}</span> ${esc(r.title)}</span>
      <span class="badge rq-badge t-${s.tone}">${s.icon} ${s.label}</span>
    </div>
    <div class="meta">${ty.icon} ${esc(ty.label)}${r.department ? ' · 🏢 ' + esc(r.department) : ''}${r.requester_name ? ' · 🙋 ' + esc(r.requester_name) : ''}</div>
    <div class="meta">${dueText(r, today)}${r.priority !== 'normal' ? ` · <span style="color:${TONE[p.tone]};font-weight:700">${esc(p.label)}</span>` : ''} · ${r.assignee_name ? '👤 ' + esc(r.assignee_name) : '<span style="color:' + TONE.warn + '">من غير مسؤول</span>'}</div>
  </div>`;
}

// ---------------- طلب جديد (من الفريق نيابة عن حد) ----------------
async function openForm(onSaved) {
  const [clients, people] = await Promise.all([
    getClients().length ? getClients() : apiJson('/api/clients').catch(() => []),
    loadTeam(),
  ]);
  const overlay = modal('rq-form', '➕ طلب جديد', `
    <label>عنوان الطلب *</label><input id="f-title" maxlength="300" placeholder="مثال: مراجعة عقد توريد أسمنت مع شركة النور">
    <div class="row">
      <div><label>النوع</label><select id="f-type">${REQUEST_TYPES.map(t => opt(t.id, `${t.icon} ${t.label}`, t.id === 'contract_review')).join('')}</select></div>
      <div><label>الأولوية</label><select id="f-priority">${PRIORITIES.map(p => opt(p.id, `${p.label} (الرد خلال ${p.days} يوم)`, p.id === 'normal')).join('')}</select></div>
    </div>
    <div class="row">
      <div><label>الإدارة الطالبة</label><input id="f-dept" maxlength="80" placeholder="المشتريات"></div>
      <div><label>مقدّم الطلب</label><input id="f-req" maxlength="120" placeholder="اسم الموظف"></div>
    </div>
    <div class="row">
      <div><label>الجهة (اختياري)</label><select id="f-client"><option value="">—</option>${(clients || []).map(c => opt(c.id, c.name)).join('')}</select></div>
      <div><label>المسؤول</label><select id="f-assign"><option value="">— بعدين —</option>${(people || []).map(u => opt(u.id, u.full_name)).join('')}</select></div>
    </div>
    <div class="row">
      <div><label>ميعاد الرد (اختياري — وإلا حسب الأولوية)</label><input id="f-due" type="date"></div>
      <div style="display:flex;align-items:end"><label style="display:flex;gap:8px;align-items:center;margin:0 0 10px"><input type="checkbox" id="f-conf" style="width:auto"> 🔒 سري (للمسؤول والمالك بس)</label></div>
    </div>
    <label>التفاصيل</label><textarea id="f-desc" rows="4" maxlength="6000" placeholder="المطلوب بالظبط، والمواعيد المهمة، وأي معلومة تفيد"></textarea>
    <div style="display:flex;gap:8px;margin-top:10px"><button class="btn btn-primary" id="f-save">حفظ الطلب</button><button class="ghost" data-close>إلغاء</button></div>`);
  overlay.querySelector('#f-save').addEventListener('click', async ev => {
    const v = id => overlay.querySelector(id).value.trim();
    if (!v('#f-title')) return toast('اكتب عنوان الطلب', 'bad');
    ev.currentTarget.disabled = true;
    try {
      const r = await apiJson('/api/legal-requests', { method: 'POST', body: JSON.stringify({
        title: v('#f-title'), request_type: v('#f-type'), priority: v('#f-priority'), department: v('#f-dept') || null,
        requester_name: v('#f-req') || null, client_id: v('#f-client') || null, assigned_to: v('#f-assign') || null,
        due_date: v('#f-due') || null, confidential: overlay.querySelector('#f-conf').checked ? 1 : 0, description: v('#f-desc') || null,
      }) });
      toast(`✅ اتسجل الطلب رقم ${r.ref_no}`, 'ok');
      overlay.remove(); onSaved?.();
    } catch (e) { toast('⚠️ ' + e.message, 'bad'); ev.currentTarget.disabled = false; }
  });
}

function modal(id, title, html, wide = false) {
  document.getElementById(id)?.remove();
  const overlay = document.createElement('div');
  overlay.id = id;
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="${id}-h" style="max-width:${wide ? 860 : 720}px;max-height:90vh;overflow:auto">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
      <h3 id="${id}-h" style="margin:0">${title}</h3><button class="icon-btn" data-close aria-label="قفل">✕</button>
    </div><div class="rq-body">${html}</div></div>`;
  document.body.appendChild(overlay);
  const onKey = e => { if (e.key === 'Escape') { overlay.remove(); document.removeEventListener('keydown', onKey); } };
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('click', e => { if (e.target === overlay || e.target.closest('[data-close]')) { overlay.remove(); document.removeEventListener('keydown', onKey); } });
  return overlay;
}

// ---------------- ملف الطلب ----------------
export async function openDetail(id, onChange) {
  const overlay = modal('rq-detail', '📨 ملف الطلب', skeleton(5));
  const body = overlay.querySelector('.rq-body');
  const reload = async () => {
    let d;
    try { [d] = await Promise.all([apiJson(`/api/legal-requests/${id}`, { skipCache: true }), loadTeam()]); }
    catch (e) { body.innerHTML = empty(esc(e.message), '⚠️'); return; }
    const r = d.request, s = statusOf(r.status), p = priorityOf(r.priority), ty = typeOf(r.request_type), today = d.today;
    const edit = d.can_edit;
    const kv = (l, v) => (v ? `<div style="display:flex;justify-content:space-between;gap:12px;font-size:13.5px;margin-top:6px"><span>${l}</span><strong style="text-align:end">${v}</strong></div>` : '');
    const moves = edit ? (REQUEST_TRANSITIONS[r.status] || []) : [];
    const contractish = ['contract_review', 'contract_draft'].includes(r.request_type);
    body.innerHTML = `
      <div class="meta" style="margin:0">#${esc(r.ref_no || r.id)} · ${ty.icon} ${esc(ty.label)}</div>
      <div style="font-size:19px;font-weight:800;margin-top:2px">${r.confidential ? '<span class="badge-confidential" style="vertical-align:middle">🔒 سري</span> ' : ''}${esc(r.title)}</div>
      <div class="meta" style="margin:4px 0 10px"><span style="color:${TONE[s.tone]};font-weight:700">${s.icon} ${s.label}</span> · <span style="color:${TONE[p.tone]}">${esc(p.label)}</span> · ${dueText(r, today) || 'من غير ميعاد'}</div>
      <div class="card" style="background:var(--gray-50)">
        ${kv('الإدارة', esc(r.department || ''))}${kv('مقدّم الطلب', esc(r.requester_user_name || r.requester_name || ''))}
        ${kv('اتقدّم', esc(fmtTs(r.created_at)))}
        ${kv('الجهة', esc(r.client_name || ''))}
        ${kv('العقد', r.contract_title ? `<button class="ghost btn-sm" data-open-contract="${r.contract_id}">📑 ${esc(r.contract_title)}</button>` : '')}
        ${kv('القضية', r.case_id ? `<button class="ghost btn-sm" data-open-case="${r.case_id}">📁 ${esc(r.case_number || 'قضية #' + r.case_id)}</button>` : '')}
        ${r.description ? `<div style="font-size:13.5px;margin-top:8px;line-height:1.8;white-space:pre-wrap">${esc(r.description)}</div>` : ''}
        ${r.resolution ? `<div class="card" style="margin-top:8px;border-inline-start:4px solid ${TONE[s.tone]};padding:8px 10px"><b>النتيجة:</b> <span style="white-space:pre-wrap">${esc(r.resolution)}</span></div>` : ''}
      </div>
      ${edit ? `<div class="row" style="margin-top:10px">
        <div><label>المسؤول</label><select id="d-assign"><option value="">— من غير مسؤول —</option>${(team || []).map(u => opt(u.id, u.full_name, Number(u.id) === Number(r.assigned_to))).join('')}</select></div>
        <div><label>ميعاد الرد</label><input id="d-due" type="date" value="${esc(r.due_date || '')}"></div>
        <div><label>الأولوية</label><select id="d-priority">${PRIORITIES.map(x => opt(x.id, x.label, x.id === r.priority)).join('')}</select></div>
      </div>` : kv('المسؤول', esc(r.assignee_name || '—'))}
      ${moves.length || edit ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0">
        ${moves.map(t => `<button class="${t.to === 'rejected' ? 'ghost' : 'primary'}" data-move="${t.to}" ${t.to === 'rejected' ? 'style="color:var(--danger)"' : ''}>${t.label}</button>`).join('')}
        ${edit && !r.contract_id && can('cases.create') ? `<button class="ghost" data-make="contract">📑 ${contractish ? 'سجّل العقد من الطلب' : 'عقد من الطلب'}</button>` : ''}
        ${edit && !r.case_id && can('cases.create') ? '<button class="ghost" data-make="case">📁 قضية من الطلب</button>' : ''}
        ${d.can_delete ? '<button class="ghost" data-del style="color:var(--danger)">🗑 حذف</button>' : ''}
      </div>` : ''}
      <h4 style="margin:14px 0 6px">📎 الملفات (${d.files.length})</h4>
      ${d.files.map(f => `<div class="item" style="padding:8px 0;border-bottom:1px solid var(--border-soft);display:flex;justify-content:space-between;gap:8px;align-items:center">
        <button class="ghost btn-sm" data-dl="${f.id}" data-name="${esc(f.file_name)}">⬇️ ${esc(f.file_name)}</button><span class="meta" style="margin:0">${esc(fmtTs(f.created_at).slice(0, 10))}${f.by_name ? ' · ' + esc(f.by_name) : ''}</span></div>`).join('') || '<div class="meta">مفيش ملفات.</div>'}
      ${edit ? '<input type="file" id="d-file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.xlsx,.xls" style="margin-top:6px" aria-label="إضافة ملف">' : ''}
      <h4 style="margin:14px 0 6px">💬 المتابعة</h4>
      <div class="rq-thread">${thread(d.events)}</div>
      ${edit ? `<div class="card" style="margin-top:8px">
        <textarea id="d-note" rows="3" maxlength="4000" placeholder="اكتب رد أو ملاحظة"></textarea>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:6px">
          <label style="display:flex;gap:6px;align-items:center;margin:0;font-size:13.5px"><input type="checkbox" id="d-public" style="width:auto" ${r.requested_by ? '' : 'disabled'}> يظهر للطالب${r.requested_by ? '' : ' (الطالب مالوش حساب)'}</label>
          <button class="btn btn-primary btn-sm" id="d-send">إرسال</button>
        </div>
      </div>` : ''}`;

    const changed = () => { reload(); onChange?.(); };
    const patch = async b => {
      try { await apiJson(`/api/legal-requests/${id}`, { method: 'PATCH', body: JSON.stringify(b) }); toast('✅ اتحفظ', 'ok'); changed(); }
      catch (e) { toast('⚠️ ' + e.message, 'bad'); }
    };
    body.querySelector('#d-assign')?.addEventListener('change', e => patch({ assigned_to: e.target.value || null }));
    body.querySelector('#d-due')?.addEventListener('change', e => patch({ due_date: e.target.value || null }));
    body.querySelector('#d-priority')?.addEventListener('change', e => patch({ priority: e.target.value }));
    body.querySelectorAll('[data-move]').forEach(b => b.addEventListener('click', async () => {
      const to = b.dataset.move;
      let note = null;
      if (to === 'needs_info') { note = prompt('إيه المعلومات أو المستندات المطلوبة من الطالب؟', ''); if (!note?.trim()) return; }
      else if (to === 'done' || to === 'rejected') { note = prompt(to === 'done' ? 'النتيجة / الرد النهائي (بيظهر للطالب):' : 'سبب الرفض (بيظهر للطالب):', ''); if (note === null) return; }
      b.disabled = true;
      try { await apiJson(`/api/legal-requests/${id}/status`, { method: 'POST', body: JSON.stringify({ to, note: note?.trim() || null }) }); toast('✅ اتحدّث', 'ok'); changed(); }
      catch (e) { toast('⚠️ ' + e.message, 'bad'); b.disabled = false; }
    }));
    body.querySelector('[data-make="contract"]')?.addEventListener('click', async () => {
      try {
        const k = await apiJson('/api/contracts', { method: 'POST', body: JSON.stringify({ title: r.title, client_id: r.client_id || null, status: 'draft', notes: [`من طلب ${r.department || ''} رقم ${r.ref_no}`, r.description].filter(Boolean).join('\n').slice(0, 4000) }) });
        await apiJson(`/api/legal-requests/${id}`, { method: 'PATCH', body: JSON.stringify({ contract_id: k.id }) });
        toast('📑 اتسجل العقد كمسودة واترابط بالطلب', 'ok'); changed();
      } catch (e) { toast('⚠️ ' + e.message, 'bad'); }
    });
    body.querySelector('[data-make="case"]')?.addEventListener('click', async () => {
      if (!confirm('تفتح قضية جديدة باسم الطلب وتربطها بيه؟')) return;
      try {
        const c = await apiJson('/api/cases', { method: 'POST', body: JSON.stringify({ subject: r.title, client_id: r.client_id || null, confidential: r.confidential ? 1 : 0 }) });
        const cid = c.id ?? c.case?.id;
        await apiJson(`/api/legal-requests/${id}`, { method: 'PATCH', body: JSON.stringify({ case_id: cid }) });
        toast('📁 اتفتحت القضية واترابطت بالطلب — كمّل بياناتها من ملف القضية', 'ok'); changed();
      } catch (e) { toast('⚠️ ' + e.message, 'bad'); }
    });
    body.querySelector('[data-open-contract]')?.addEventListener('click', async e => {
      overlay.remove();
      const { showView } = await import('../router.js');
      showView('contracts', { open: e.currentTarget.dataset.openContract });
    });
    body.querySelector('[data-open-case]')?.addEventListener('click', async e => {
      const cid = Number(e.currentTarget.dataset.openCase);
      overlay.remove();
      const { showCaseDetail } = await import('./cases.js');
      showCaseDetail(cid, 'overview');
    });
    body.querySelector('[data-del]')?.addEventListener('click', async () => {
      if (!confirm('حذف الطلب ده؟')) return;
      try { await apiJson(`/api/legal-requests/${id}`, { method: 'DELETE' }); toast('🗑 اتحذف', 'ok'); overlay.remove(); onChange?.(); }
      catch (e) { toast('⚠️ ' + e.message, 'bad'); }
    });
    body.querySelectorAll('[data-dl]').forEach(b => b.addEventListener('click', () => downloadFile(id, b.dataset.dl, b.dataset.name)));
    body.querySelector('#d-file')?.addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      try { await uploadFile(id, f); toast('📎 اتضاف الملف', 'ok'); changed(); } catch (err) { toast('⚠️ ' + err.message, 'bad'); }
    });
    body.querySelector('#d-send')?.addEventListener('click', async ev => {
      const note = body.querySelector('#d-note').value.trim();
      if (!note) return toast('اكتب الرد', 'bad');
      ev.currentTarget.disabled = true;
      try {
        await apiJson(`/api/legal-requests/${id}/comments`, { method: 'POST', body: JSON.stringify({ note, internal: !body.querySelector('#d-public').checked }) });
        changed();
      } catch (e) { toast('⚠️ ' + e.message, 'bad'); ev.currentTarget.disabled = false; }
    });
  };
  await reload();
}

// ---------------- تقرير الإدارة ----------------
async function openReport() {
  const today = new Date().toLocaleDateString('en-CA');
  const from0 = new Date(Date.now() - 90 * 864e5).toLocaleDateString('en-CA');
  const overlay = modal('rq-report-m', '📊 تقرير طلبات الإدارات', `
    <div class="row"><div><label>من</label><input type="date" id="r-from" value="${from0}"></div><div><label>لحد</label><input type="date" id="r-to" value="${today}"></div></div>
    <div id="r-out" style="margin-top:10px">${skeleton(4)}</div>`, true);
  const out = overlay.querySelector('#r-out');
  const load = async () => {
    let d;
    try { d = await apiJson(`/api/legal-requests/report?from=${overlay.querySelector('#r-from').value}&to=${overlay.querySelector('#r-to').value}`, { skipCache: true }); }
    catch (e) { out.innerHTML = empty(esc(e.message), '⚠️'); return; }
    const t = d.total;
    const card = (n, l, c = '') => `<div class="card" style="text-align:center;padding:10px"><div style="font-size:22px;font-weight:800;${c}">${n ?? '—'}</div><div class="meta" style="margin:0">${l}</div></div>`;
    const cols = [
      { key: 'name', label: '' }, { key: 'total', label: 'الطلبات', type: 'number' }, { key: 'open', label: 'مفتوح', type: 'number' },
      { key: 'overdue', label: 'متأخر', type: 'number' }, { key: 'done', label: 'تم', type: 'number' }, { key: 'rejected', label: 'اترفض', type: 'number' },
      { key: 'avg_close_days', label: 'متوسط أيام الإنجاز', type: 'number' }, { key: 'on_time_pct', label: '% في الميعاد', type: 'number' },
    ];
    const deptRows = d.by_department.map(x => ({ ...x, name: x.department }));
    const typeRows = d.by_type.map(x => ({ ...x, name: typeOf(x.type).label }));
    const table = (title, rows, first) => `<h4 style="margin:14px 0 6px">${title}</h4>${rows.length ? `<div class="cti-table-wrap"><table class="cti-table">
      <thead><tr>${cols.map((c, i) => `<th>${i ? c.label : first}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(x => `<tr>${cols.map(c => `<td>${esc(x[c.key] ?? '—')}${c.key === 'on_time_pct' && x[c.key] != null ? '%' : ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<div class="meta">مفيش طلبات في الفترة دي.</div>'}`;
    out.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px">
        ${card(t.total, 'طلب في الفترة')}${card(t.open, 'مفتوح')}${card(t.overdue, 'متأخر', t.overdue ? `color:${TONE.bad}` : '')}
        ${card(t.avg_first_response_days, 'متوسط أيام أول رد')}${card(t.avg_close_days, 'متوسط أيام الإنجاز')}${card(t.on_time_pct != null ? t.on_time_pct + '%' : null, 'اتقفل في الميعاد')}
      </div>
      ${table('حسب الإدارة', deptRows, 'الإدارة')}
      ${table('حسب نوع الطلب', typeRows, 'النوع')}
      <div id="r-export" style="margin-top:12px"></div>`;
    if (can('export.use')) {
      const { mountExportMenu } = await import('../exporter.js');
      mountExportMenu(out.querySelector('#r-export'), () => ({
        title: `تقرير طلبات الإدارات ${d.from} — ${d.to}`,
        blocks: [
          { type: 'kv', heading: 'الملخص', pairs: [['عدد الطلبات', t.total, 'number'], ['مفتوح', t.open, 'number'], ['متأخر', t.overdue, 'number'], ['متوسط أيام أول رد', t.avg_first_response_days ?? '', 'number'], ['متوسط أيام الإنجاز', t.avg_close_days ?? '', 'number'], ['% اتقفل في الميعاد', t.on_time_pct ?? '', 'number']] },
          { type: 'table', heading: 'حسب الإدارة', columns: cols.map((c, i) => (i ? c : { ...c, label: 'الإدارة' })), rows: deptRows },
          { type: 'table', heading: 'حسب النوع', columns: cols.map((c, i) => (i ? c : { ...c, label: 'النوع' })), rows: typeRows },
        ],
      }), { filename: 'تقرير-طلبات-الإدارات' });
    }
  };
  overlay.querySelectorAll('#r-from,#r-to').forEach(i => i.addEventListener('change', load));
  load();
}
