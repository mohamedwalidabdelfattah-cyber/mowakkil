// web/js/views/contracts.js
// سجل العقود (حسابات الشركات بس): القايمة بفلاتر، والإضافة والتعديل، والمراحل والاعتماد، والتجديد،
// والنسخ بملفاتها، وتاريخ كل حركة، وتحليل العقد بالذكاء الاصطناعي.
import { apiJson, uploadDocument, downloadDocument } from '../api.js';
import { esc, toast, skeleton, empty, fmtMoney, currencyCode } from '../ui.js';
import { getCases, getClients } from '../state.js';
import { can } from '../access.js';
import {
  CONTRACT_TYPES, statusOf, typeLabel, TRANSITIONS, contractAlert, noticeDate,
} from '../contracts.js';

const FILTERS = [
  { id: 'open', label: 'الشغالة' },
  { id: 'notice', label: '⏰ ميعاد إخطار قريب' },
  { id: 'expiring', label: '📅 بتخلص خلال 90 يوم' },
  { id: 'review', label: '🔍 مستنية مراجعة' },
  { id: 'closed', label: 'المنتهية والمفسوخة' },
  { id: '', label: 'الكل' },
];
const CURRENCIES = ['EGP', 'SAR', 'AED', 'KWD', 'QAR', 'USD', 'EUR'];
const TONE = { ok: '#067647', warn: '#B54708', bad: '#B42318', info: '#175CD3', gray: 'var(--text-3, #667085)' };
const opt = (v, t, sel) => `<option value="${esc(v)}" ${sel ? 'selected' : ''}>${esc(t)}</option>`;
const ACTION_LABEL = { create: 'اتضاف', update: 'اتعدّل', status: 'الحالة اتغيّرت', renew: 'اتجدد', auto_renew: 'اتجدد تلقائي', auto_expire: 'انتهى تلقائي', version: 'نسخة جديدة', approve_step: 'اعتماد مرحلة', import: 'اتستورد' };

let state = { filter: 'open', q: '', type: '', page: 1 };
// تواريخ السيرفر UTC ('2026-12-25 08:46:00') → وقت الجهاز
const fmtTs = s => {
  const d = new Date(String(s || '').replace(' ', 'T') + (String(s).includes('Z') ? '' : 'Z'));
  return Number.isNaN(d.getTime()) ? String(s || '').slice(0, 16) : `${d.toLocaleDateString('en-CA')} ${d.toTimeString().slice(0, 5)}`;
};

export async function render(host, opts = {}) {
  if (opts.filter !== undefined) state = { ...state, filter: opts.filter, page: 1 };
  host.innerHTML = `<div class="card">${skeleton(4, 'list')}</div>`;
  await paint(host);
  if (opts.open) openDetail(Number(opts.open), () => paint(host));
}

async function paint(host) {
  const qs = new URLSearchParams();
  if (state.filter) qs.set('filter', state.filter);
  if (state.q) qs.set('q', state.q);
  if (state.type) qs.set('type', state.type);
  let sum, pages = [];
  try {
    const calls = [apiJson('/api/contracts/summary', { skipCache: true })];
    for (let p = 1; p <= state.page; p++) { qs.set('page', p); calls.push(apiJson('/api/contracts?' + qs.toString(), { skipCache: true })); }
    [sum, ...pages] = await Promise.all(calls);
  } catch (e) {
    host.innerHTML = `<div class="card">${empty(esc(e.message || 'حصل خطأ'), '⚠️')}</div>`;
    return;
  }
  const items = pages.flatMap(p => p.items || []);
  const more = !!pages[pages.length - 1]?.more;
  const today = sum.today;
  const chip = (f, n, label, tone) => `<button class="ghost ct-chip" data-f="${f}" style="${n && tone ? `color:${TONE[tone]};font-weight:700` : ''}">${label} <b>${n}</b></button>`;
  host.innerHTML = `
    <div class="app-top">
      <div><h2>📑 العقود</h2><div class="meta" style="margin:2px 0 0">${sum.open} عقد شغال · ${sum.active} ساري</div></div>
      ${can('cases.create') ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="ghost" id="ct-import-btn">📥 استيراد من إكسل</button>
        <button class="btn btn-primary" id="ct-new">➕ عقد جديد</button></div>` : ''}
    </div>
    <div class="ct-chips">
      ${chip('notice', sum.notice30, '⏰ إخطار خلال 30 يوم', 'bad')}
      ${chip('expiring', sum.expiring90, '📅 بتخلص خلال 90 يوم', 'warn')}
      ${chip('review', sum.review, '🔍 مستنية مراجعة', 'info')}
    </div>
    <div class="card" id="ct-form" style="display:none"></div>
    <div class="card">
      <div class="filter-tabs" role="tablist" style="margin-bottom:10px;flex-wrap:wrap">
        ${FILTERS.map(f => `<button data-filter="${f.id}" class="${f.id === state.filter ? 'active' : ''}">${f.label}</button>`).join('')}
      </div>
      <div class="row" style="margin-bottom:6px">
        <div><input id="ct-q" placeholder="🔎 دور بالعنوان أو الطرف التاني أو الجهة" value="${esc(state.q)}"></div>
        <div><select id="ct-type"><option value="">كل الأنواع</option>${CONTRACT_TYPES.map(t => opt(t.id, t.label, t.id === state.type)).join('')}</select></div>
      </div>
      <div style="display:grid;gap:10px" id="ct-list">
        ${items.length ? items.map(k => row(k, today)).join('') : empty(state.filter || state.q || state.type ? 'مفيش عقود بالشروط دي' : 'لسه مفيش عقود — ضيف أول عقد وحط تاريخ نهايته، والنظام هينبهك قبلها', '📑')}
      </div>
      ${more ? '<button class="ghost" id="ct-more" style="margin-top:10px;width:100%">عرض المزيد</button>' : ''}
    </div>`;

  host.querySelectorAll('[data-filter]').forEach(b => b.addEventListener('click', () => { state = { ...state, filter: b.dataset.filter, page: 1 }; paint(host); }));
  host.querySelectorAll('.ct-chip').forEach(b => b.addEventListener('click', () => { state = { ...state, filter: b.dataset.f, page: 1 }; paint(host); }));
  let t;
  host.querySelector('#ct-q')?.addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { state = { ...state, q: e.target.value.trim(), page: 1 }; paint(host).then(() => { const i = host.querySelector('#ct-q'); i?.focus(); i?.setSelectionRange(i.value.length, i.value.length); }); }, 400); });
  host.querySelector('#ct-type')?.addEventListener('change', e => { state = { ...state, type: e.target.value, page: 1 }; paint(host); });
  host.querySelector('#ct-more')?.addEventListener('click', () => { state = { ...state, page: state.page + 1 }; paint(host); });
  host.querySelector('#ct-new')?.addEventListener('click', () => openForm(host, null));
  host.querySelector('#ct-import-btn')?.addEventListener('click', async () => {
    const { openContractImport } = await import('../contract-import-ui.js');
    openContractImport(() => paint(host));
  });
  host.querySelectorAll('[data-ct]').forEach(el => el.addEventListener('click', () => openDetail(Number(el.dataset.ct), () => paint(host))));
}

function row(k, today) {
  const s = statusOf(k.status);
  const a = contractAlert(k, today);
  return `<div class="item" data-ct="${k.id}" role="button" tabindex="0" style="cursor:pointer">
    <div class="top">
      <span class="name">${k.confidential ? '<span class="badge-confidential">🔒 سري</span> ' : ''}${esc(k.title)}</span>
      <span class="badge" style="color:${TONE[s.tone]}">${s.icon} ${s.label}</span>
    </div>
    <div class="meta">${[typeLabel(k.contract_type), k.client_name && '🏢 ' + k.client_name, k.counterparty && '↔️ ' + k.counterparty].filter(Boolean).map(esc).join(' · ') || '—'}</div>
    <div class="meta">${k.end_date ? `📅 لحد ${esc(k.end_date)}` : 'من غير تاريخ نهاية'}${k.auto_renew ? ' · 🔁 بيتجدد تلقائي' : ''}${k.value ? ` · 💰 ${fmtMoney(k.value)} ${esc(k.currency || '')}` : ''}${k.owner_name ? ` · 👤 ${esc(k.owner_name)}` : ''}</div>
    ${a ? `<div class="meta" style="color:${TONE[a.tone]};font-weight:700">⚠️ ${esc(a.text)}</div>` : ''}
  </div>`;
}

// ---------------- فورم الإضافة / التعديل ----------------
async function openForm(host, k, onSaved) {
  const box = host?.querySelector('#ct-form');
  const inModal = !box;
  const [clients, cases, team] = await Promise.all([
    getClients().length ? getClients() : apiJson('/api/clients').catch(() => []),
    getCases().length ? getCases() : apiJson('/api/cases').catch(() => []),
    apiJson('/api/team/directory').catch(() => []),
  ]);
  const v = k || { currency: currencyCode(), status: 'draft', auto_renew: 0 };
  const html = `
    <h3 style="margin-top:0">${k ? '✏️ تعديل العقد' : '➕ عقد جديد'}</h3>
    <label>عنوان العقد *</label><input id="f-title" value="${esc(v.title || '')}" placeholder="مثال: عقد توريد خامات 2027">
    <div class="row">
      <div><label>النوع</label><select id="f-type"><option value="">—</option>${CONTRACT_TYPES.map(t => opt(t.id, t.label, t.id === v.contract_type)).join('')}</select></div>
      <div><label>الجهة (من سجل الجهات)</label><select id="f-client"><option value="">—</option>${(clients || []).map(c => opt(c.id, c.name, Number(c.id) === Number(v.client_id))).join('')}</select></div>
    </div>
    <label>الطرف التاني</label><input id="f-party" value="${esc(v.counterparty || '')}" placeholder="اسم الشركة أو الشخص">
    <div class="row">
      <div><label>القيمة</label><input id="f-value" type="number" min="0" inputmode="decimal" value="${v.value ?? ''}"></div>
      <div><label>العملة</label><select id="f-cur">${CURRENCIES.map(c => opt(c, c, c === (v.currency || currencyCode()))).join('')}</select></div>
    </div>
    <div class="row">
      <div><label>تاريخ البداية</label><input id="f-start" type="date" value="${esc(v.start_date || '')}"></div>
      <div><label>تاريخ النهاية</label><input id="f-end" type="date" value="${esc(v.end_date || '')}"></div>
    </div>
    <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-top:8px"><input type="checkbox" id="f-auto" ${v.auto_renew ? 'checked' : ''} style="width:18px;height:18px"> 🔁 بيتجدد تلقائي لو محدش بعت إخطار</label>
    <div class="row" id="f-auto-row" ${v.auto_renew ? '' : 'hidden'}>
      <div><label>مدة التجديد (شهور)</label><input id="f-rm" type="number" min="1" max="120" value="${v.renewal_months ?? 12}"></div>
      <div><label>مدة الإخطار قبل النهاية (أيام)</label><input id="f-nd" type="number" min="1" max="730" value="${v.notice_days ?? 60}"></div>
    </div>
    <div class="meta" id="f-notice-hint" style="margin:4px 0 0"></div>
    <div class="row">
      <div><label>المسؤول</label><select id="f-owner"><option value="">—</option>${(team || []).map(u => opt(u.id, u.full_name, Number(u.id) === Number(v.owner_user_id))).join('')}</select></div>
      <div><label>قضية مرتبطة</label><select id="f-case"><option value="">—</option>${(cases || []).map(c => opt(c.id, [c.case_number, c.client_name].filter(Boolean).join(' — ') || 'قضية #' + c.id, Number(c.id) === Number(v.case_id))).join('')}</select></div>
    </div>
    ${k ? '' : `<label>المرحلة</label><select id="f-status">
      ${opt('draft', '📝 مسودة', true)}${opt('review', '🔍 مراجعة قانونية')}${opt('active', '🟢 ساري (عقد قديم بسجّله)')}
    </select>`}
    <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-top:8px"><input type="checkbox" id="f-conf" ${v.confidential ? 'checked' : ''} style="width:18px;height:18px"> 🔒 سري (يظهر للمسؤول واللي ضافه ومدير الإدارة بس)</label>
    <label>ملاحظات</label><textarea id="f-notes" rows="3">${esc(v.notes || '')}</textarea>
    <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
      <button class="primary" id="f-save">حفظ</button><button class="ghost" id="f-cancel">إلغاء</button>
    </div>`;
  let root = box, overlay = null;
  if (inModal) {
    overlay = document.createElement('div');
    overlay.className = 'modal-overlay show';
    overlay.innerHTML = `<div class="modal-card" style="max-width:640px;max-height:88vh;overflow:auto"><div id="ct-form-m">${html}</div></div>`;
    document.body.appendChild(overlay);
    root = overlay.querySelector('#ct-form-m');
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
  } else {
    box.innerHTML = html; box.style.display = '';
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const $ = id => root.querySelector('#' + id);
  const hint = () => {
    const auto = $('f-auto').checked;
    $('f-auto-row').hidden = !auto;
    const nd = noticeDate($('f-end').value, Number($('f-nd').value), auto);
    $('f-notice-hint').innerHTML = nd ? `⏰ آخر ميعاد للإخطار بعدم التجديد: <b>${esc(nd)}</b> — هننبهك قبله بـ 30 و14 و7 أيام` : '';
  };
  ['f-auto', 'f-end', 'f-nd'].forEach(id => $(id).addEventListener('input', hint));
  $('f-auto').addEventListener('change', hint);
  hint();
  const close = () => { if (overlay) overlay.remove(); else { box.style.display = 'none'; box.innerHTML = ''; } };
  $('f-cancel').addEventListener('click', close);
  $('f-save').addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    if (btn.disabled) return;
    const val = id => $(id)?.value.trim() || null;
    const body = {
      title: val('f-title'), contract_type: val('f-type'), client_id: val('f-client'), counterparty: val('f-party'),
      value: val('f-value'), currency: val('f-cur'), start_date: val('f-start'), end_date: val('f-end'),
      auto_renew: $('f-auto').checked ? 1 : 0,
      renewal_months: $('f-auto').checked ? val('f-rm') : null, notice_days: $('f-auto').checked ? val('f-nd') : null,
      owner_user_id: val('f-owner'), case_id: val('f-case'), confidential: $('f-conf').checked ? 1 : 0, notes: val('f-notes'),
    };
    if (!k) body.status = val('f-status') || 'draft';
    if (!body.title) return toast('اكتب عنوان العقد', 'bad');
    if (body.start_date && body.end_date && body.end_date < body.start_date) return toast('تاريخ النهاية قبل البداية', 'bad');
    btn.disabled = true;
    try {
      if (k) await apiJson(`/api/contracts/${k.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      else await apiJson('/api/contracts', { method: 'POST', body: JSON.stringify(body) });
      toast(k ? '✅ اتعدّل' : '✅ العقد اتضاف', 'ok');
      close();
      if (onSaved) onSaved(); else if (host) paint(host);
    } catch (e) { toast('⚠️ ' + e.message, 'bad'); }
    finally { btn.disabled = false; }
  });
}

// ---------------- ملف العقد ----------------
export async function openDetail(id, onChange) {
  document.getElementById('ct-detail')?.remove();
  const overlay = document.createElement('div');
  overlay.id = 'ct-detail';
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `<div class="modal-card" style="max-width:720px;max-height:88vh;overflow:auto">
    <div class="modal-header" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
      <h3 style="margin:0">📑 ملف العقد</h3><button class="icon-btn" data-close aria-label="قفل">✕</button>
    </div><div id="ct-body">${skeleton(5)}</div></div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if (e.target === overlay || e.target.closest('[data-close]')) overlay.remove(); });
  const body = overlay.querySelector('#ct-body');
  const reload = async () => {
    let d;
    try { d = await apiJson(`/api/contracts/${id}`, { skipCache: true }); }
    catch (e) { body.innerHTML = empty(esc(e.message), '⚠️'); return; }
    const k = d.contract, s = statusOf(k.status), a = contractAlert(k, d.today);
    const kv = (l, v) => (v ? `<div style="display:flex;justify-content:space-between;gap:12px;font-size:13.5px;margin-top:6px"><span>${l}</span><strong style="text-align:end">${v}</strong></div>` : '');
    const edit = can('cases.edit');
    const ap = k.status === 'review' ? d.approval : null; // مستويات الاعتماد (لو الشركة مفعّلاها)
    const curStep = ap ? ap.steps[ap.step] : null;
    const moves = (edit ? (TRANSITIONS[k.status] || []).filter(t => !t.approve || d.can_approve) : [])
      .map(t => (t.approve && curStep && ap.total > 1 ? { ...t, label: `✅ اعتماد ${ap.step + 1} من ${ap.total} — ${curStep.label}` } : t));
    const needsApprover = edit && (TRANSITIONS[k.status] || []).some(t => t.approve) && !d.can_approve;
    const steps = ap ? `<div class="ct-steps" aria-label="مستويات الاعتماد">${ap.steps.map((s, i) => `<div class="ct-step ${s.done ? 'done' : i === ap.step ? 'cur' : ''}">
        <b>${s.done ? '✓' : i + 1}</b><span>${esc(s.label)}</span><small>${esc(s.user_name || '')}</small></div>`).join('')}</div>` : '';
    body.innerHTML = `
      <div style="font-size:19px;font-weight:800">${k.confidential ? '<span class="badge-confidential" style="vertical-align:middle">🔒 سري</span> ' : ''}${esc(k.title)}</div>
      <div class="meta" style="margin:4px 0 10px"><span style="color:${TONE[s.tone]};font-weight:700">${s.icon} ${s.label}</span>${k.contract_type ? ' · ' + esc(typeLabel(k.contract_type)) : ''}</div>
      ${a ? `<div class="card" style="border-inline-start:4px solid ${TONE[a.tone]};padding:10px 12px;margin-bottom:10px;font-weight:700"><span style="color:${TONE[a.tone]} !important">⚠️ ${esc(a.text)}</span></div>` : ''}
      <div class="card" style="background:var(--gray-50)">
        ${kv('الجهة', esc(k.client_name || ''))}${kv('الطرف التاني', esc(k.counterparty || ''))}
        ${kv('القيمة', k.value ? `${fmtMoney(k.value)} ${esc(k.currency || '')}` : '')}
        ${kv('من', esc(k.start_date || ''))}${kv('لحد', esc(k.end_date || ''))}
        ${kv('التجديد', k.auto_renew ? `🔁 تلقائي كل ${Number(k.renewal_months || 12)} شهر` : '')}
        ${kv('آخر ميعاد للإخطار بعدم التجديد', k.notice_date ? `⏰ ${esc(k.notice_date)} (${Number(k.notice_days)} يوم قبل النهاية)` : '')}
        ${kv('المسؤول', esc(k.owner_name || ''))}${kv('القضية', esc(k.case_number || ''))}
        ${k.notes ? `<div style="font-size:13.5px;margin-top:8px;line-height:1.7;white-space:pre-wrap">${esc(k.notes)}</div>` : ''}
      </div>
      ${moves.length || edit ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0">
        ${moves.map(t => `<button class="${t.to === 'terminated' ? 'ghost' : 'primary'}" data-move="${t.to}" ${t.to === 'terminated' ? 'style="color:var(--danger)"' : ''}>${t.label}</button>`).join('')}
        ${edit && ['active', 'signed', 'expired'].includes(k.status) && k.end_date ? '<button class="ghost" data-renew>🔁 تجديد</button>' : ''}
        ${edit ? '<button class="ghost" data-edit>✏️ تعديل</button>' : ''}
        ${can('ai.use') ? '<button class="ghost" data-ai>🤖 حلل العقد بالذكاء الاصطناعي</button>' : ''}
        ${can('cases.delete') ? '<button class="ghost" data-del style="color:var(--danger)">🗑 حذف</button>' : ''}
      </div>` : ''}
      ${steps}
      ${needsApprover ? `<div class="meta" style="margin-bottom:8px">${curStep ? `⏳ مستني اعتماد «${esc(curStep.label)}»${curStep.user_name ? ` (${esc(curStep.user_name)})` : ''}.` : '✅ الاعتماد لمدير الإدارة القانونية أو الشريك.'}</div>` : ''}
      <h4 style="margin:14px 0 6px">📎 النسخ (${d.versions.length})</h4>
      ${d.versions.length ? d.versions.map(v => `<div class="item" style="padding:10px 0;border-bottom:1px solid var(--border-soft)">
        <div class="top"><span class="name">نسخة ${v.version_no}${v.label ? ' — ' + esc(v.label) : ''}</span><span class="meta">${esc(fmtTs(v.created_at).slice(0, 10))}${v.by_name ? ' · ' + esc(v.by_name) : ''}</span></div>
        ${v.note ? `<div class="meta" style="white-space:pre-wrap">${esc(v.note)}</div>` : ''}
        ${v.document_id && v.file_name ? `<button class="ghost btn-sm" data-dl="${v.document_id}" data-name="${esc(v.file_name)}" style="margin-top:4px">⬇️ ${esc(v.file_name)}</button>` : ''}
      </div>`).join('') : '<div class="meta">لسه مفيش نسخ — ارفع ملف العقد هنا عشان كل نسخة تفضل محفوظة بتاريخها.</div>'}
      ${edit ? `<div class="card" style="margin-top:8px">
        <div class="row">
          <div><label>اسم النسخة</label><input id="v-label" placeholder="مثال: بعد تعديلات المورّد"></div>
          <div><label>الملف (اختياري)</label><input id="v-file" type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"></div>
        </div>
        <label>ملاحظة</label><input id="v-note" placeholder="إيه اللي اتغيّر">
        <button class="ghost" id="v-add" style="margin-top:8px">➕ حفظ النسخة</button>
      </div>` : ''}
      <h4 style="margin:14px 0 6px">🕘 التاريخ</h4>
      <div style="display:grid;gap:6px">${d.events.map(e => `<div class="meta" style="margin:0">• ${esc(fmtTs(e.created_at))} — ${esc(ACTION_LABEL[e.action] || e.action)}${e.to_status && e.action === 'status' ? `: ${esc(statusOf(e.from_status).label)} ← ${esc(statusOf(e.to_status).label)}` : ''}${e.note ? ` (${esc(e.note)})` : ''}${e.by_name ? ' · ' + esc(e.by_name) : ''}</div>`).join('') || '<div class="meta">—</div>'}</div>`;

    const changed = () => { reload(); onChange?.(); };
    body.querySelectorAll('[data-move]').forEach(b => b.addEventListener('click', async () => {
      const to = b.dataset.move;
      let note = null;
      if (to === 'terminated' || to === 'draft' || to === 'review') {
        note = prompt(to === 'terminated' ? 'سبب الإلغاء / الفسخ (اختياري):' : 'ملاحظة للمراجعة (اختياري):', '');
        if (note === null) return;
      }
      b.disabled = true;
      try { await apiJson(`/api/contracts/${id}/status`, { method: 'POST', body: JSON.stringify({ to, note }) }); toast('✅ اتحدّث', 'ok'); changed(); }
      catch (e) { toast('⚠️ ' + e.message, 'bad'); b.disabled = false; }
    }));
    body.querySelector('[data-renew]')?.addEventListener('click', async () => {
      const m = prompt('تجديد لمدة كام شهر؟', String(k.renewal_months || 12));
      if (m === null) return;
      const months = Number(m);
      if (!Number.isInteger(months) || months < 1 || months > 120) return toast('اكتب عدد شهور من 1 لـ 120', 'bad');
      try { const r = await apiJson(`/api/contracts/${id}/renew`, { method: 'POST', body: JSON.stringify({ months }) }); toast(`✅ اتجدد لحد ${r.end_date}`, 'ok'); changed(); }
      catch (e) { toast('⚠️ ' + e.message, 'bad'); }
    });
    body.querySelector('[data-edit]')?.addEventListener('click', () => openForm(null, k, changed));
    body.querySelector('[data-del]')?.addEventListener('click', async () => {
      if (!confirm('حذف العقد ده؟ (بيتشال من القايمة وبيفضل في سجل الحركات)')) return;
      try { await apiJson(`/api/contracts/${id}`, { method: 'DELETE' }); toast('🗑 اتحذف', 'ok'); overlay.remove(); onChange?.(); }
      catch (e) { toast('⚠️ ' + e.message, 'bad'); }
    });
    body.querySelector('[data-ai]')?.addEventListener('click', async () => {
      try { sessionStorage.setItem('mowakkil_analyze_contract', JSON.stringify({ case_id: k.case_id || null, title: k.title })); } catch {}
      overlay.remove();
      const { showView } = await import('../router.js');
      showView('search');
    });
    body.querySelectorAll('[data-dl]').forEach(b => b.addEventListener('click', () => downloadDocument(b.dataset.dl, b.dataset.name).catch(e => toast('⚠️ ' + e.message, 'bad'))));
    body.querySelector('#v-add')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      const file = body.querySelector('#v-file').files[0];
      const label = body.querySelector('#v-label').value.trim(), note = body.querySelector('#v-note').value.trim();
      if (!file && !label && !note) return toast('اكتب اسم النسخة أو اختار الملف', 'bad');
      if (file && !navigator.onLine) return toast('رفع ملف النسخة محتاج نت', 'bad');
      btn.disabled = true;
      try {
        let document_id = null;
        if (file) {
          const up = await uploadDocument(file, { caseId: k.case_id || null, docType: 'عقد', notes: `نسخة من عقد: ${k.title}` });
          document_id = up?.id || null;
          if (!document_id) throw new Error('الملف ما اترفعش');
        }
        await apiJson(`/api/contracts/${id}/versions`, { method: 'POST', body: JSON.stringify({ label, note, document_id }) });
        toast('✅ النسخة اتحفظت', 'ok'); changed();
      } catch (e) { toast('⚠️ ' + e.message, 'bad'); btn.disabled = false; }
    });
  };
  await reload();
}

