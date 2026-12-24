// web/js/views/papers.js
// التوكيلات (بتاريخ انتهاء + تنبيه قبلها) · ملفات التنفيذ بمراحلها · أوراق المحضرين لحد ما الإعلان يتم.
// شاشة جديدة بالكامل — مش بتغيّر حاجة في القضايا أو الموكلين.
import { apiJson } from '../api.js';
import { esc, toast, skeleton, empty, localISO } from '../ui.js';
import { getCases, getClients } from '../state.js';
import { can } from '../access.js';
import {
  POA_TYPES, POA_RIGHTS, parseRights, EXEC_STAGES, PAPER_TYPES, PAPER_STATUS, labelOf, poaStatus, POA_STATUS_LABEL, paperNeedsFollowup, PAPER_FOLLOWUP_DAYS,
} from '../papers.js';

let tab = 'poa';
const TABS = [
  { id: 'poa', label: '📜 التوكيلات', api: '/api/poas', perm: 'clients' },
  { id: 'exec', label: '💼 ملفات التنفيذ', api: '/api/executions', perm: 'cases' },
  { id: 'paper', label: '📨 أوراق المحضرين', api: '/api/service-papers', perm: 'cases' },
];
const opt = (v, t, sel) => `<option value="${esc(v)}" ${sel ? 'selected' : ''}>${esc(t)}</option>`;
const COLORS = { valid: '#067647', soon: '#B54708', expired: '#B42318', revoked: 'var(--ink-soft)' };

// من الرئيسية: showView('papers', { tab: 'poa', focus: 'uncovered' }) — يفتح التبويب وينزل لقضايا من غير توكيل
let focusNext = '';
export async function render(host, opts = {}) {
  if (opts.tab && TABS.some(t => t.id === opts.tab)) tab = opts.tab;
  if (opts.focus) focusNext = opts.focus;
  const tabs = TABS.filter(t => can(`${t.perm}.view`));
  if (!tabs.length) { host.innerHTML = `<div class="card">${empty('مالكش صلاحية على الشاشة دي', '🔒')}</div>`; return; }
  if (!tabs.some(t => t.id === tab)) tab = tabs[0].id;
  const T = TABS.find(t => t.id === tab);
  host.innerHTML = `<div class="card">${skeleton(4, 'list')}</div>`;
  let data, cases, clients, bare;
  try {
    [data, cases, clients, bare] = await Promise.all([
      apiJson(T.api, { skipCache: true }),
      T.perm === 'cases' ? (getCases().length ? Promise.resolve(getCases()) : apiJson('/api/cases').catch(() => [])) : [],
      T.perm === 'clients' ? (getClients().length ? Promise.resolve(getClients()) : apiJson('/api/clients').catch(() => [])) : [],
      tab === 'poa' && can('cases.view') ? apiJson('/api/poas/uncovered', { skipCache: true }).then(r => r.items || []).catch(() => []) : [],
    ]);
  } catch (e) {
    host.innerHTML = `<div class="card">${empty(esc(e.message || 'حصل خطأ'), '⚠️')}</div>`;
    return;
  }
  const today = data.today || localISO();
  const items = data.items || [];
  const canAdd = can(`${T.perm}.create`);
  const summary = tab === 'poa'
    ? (() => { const n = items.filter(p => ['soon', 'expired'].includes(poaStatus(p, today).id)).length; return `${items.length} توكيل${n ? ` · <b style="color:#B42318">${n} منتهي أو بيخلص خلال 30 يوم</b>` : ''}`; })()
    : tab === 'paper'
      ? (() => { const n = items.filter(p => paperNeedsFollowup(p, today)).length; return `${items.filter(p => p.status !== 'served').length} ورقة لسه ما اتعلنتش${n ? ` · <b style="color:#B42318">${n} محتاجة متابعة</b>` : ''}`; })()
      : `${items.filter(x => x.stage !== 'done').length} ملف شغال`;

  host.innerHTML = `
    <div class="app-top">
      <div><h2>التوكيلات والتنفيذ</h2><div class="meta" style="margin:2px 0 0">${summary}</div></div>
      ${canAdd ? `<button class="btn btn-primary" id="p-new">➕ ${tab === 'poa' ? 'توكيل جديد' : tab === 'exec' ? 'ملف تنفيذ' : 'ورقة للمحضرين'}</button>` : ''}
    </div>
    <div class="filter-tabs" role="tablist" style="margin-bottom:12px">
      ${tabs.map(t => `<button data-tab="${t.id}" class="${t.id === tab ? 'active' : ''}">${t.label}</button>`).join('')}
    </div>
    ${bare?.length ? `<div class="card" id="poa-uncovered" style="border-inline-start:4px solid #B42318">
      <h3 style="margin:0 0 6px;font-size:15px">⚠️ قضايا من غير توكيل ساري (${bare.length})</h3>
      <div class="meta" style="margin:0 0 8px">الموكل ليه توكيلات متسجلة، بس كلها منتهية أو ملغية أو «خاصة» ومش مربوطة بالقضية.</div>
      <div style="display:grid;gap:6px">${bare.map(k => `<button class="ghost" data-open-case="${k.id}" style="text-align:start;padding:8px 12px">⚖️ ${esc(k.case_number || 'قضية #' + k.id)} · 👤 ${esc(k.client_name || '')}${k.court ? ` · ${esc(k.court)}` : ''}</button>`).join('')}</div>
    </div>` : ''}
    <div class="card" id="p-form" style="display:none"></div>
    <div class="card"><div style="display:grid;gap:10px">
      ${items.length ? items.map(x => card(x, today)).join('') : empty(EMPTY[tab], '📂')}
    </div></div>`;

  host.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab; render(host); }));
  if (focusNext) {
    const el = focusNext === 'uncovered' ? host.querySelector('#poa-uncovered') : null;
    focusNext = '';
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  host.querySelector('#p-new')?.addEventListener('click', () => openForm(host, T, { cases, clients }));
  host.querySelectorAll('[data-p-edit]').forEach(b => b.addEventListener('click', () =>
    openForm(host, T, { cases, clients }, items.find(x => String(x.id) === b.dataset.pEdit))));
  host.querySelectorAll('[data-p-set]').forEach(b => b.addEventListener('click', async () => {
    const [id, field, value] = b.dataset.pSet.split(':');
    const body = { [field]: value === 'today' ? today : value };
    if (field === 'status' && value === 'returned') {
      const why = prompt('رجعت ليه؟ (مثلاً: العنوان غلط، الشخص مش موجود…)');
      if (why === null) return;
      body.return_reason = why;
    }
    try { await apiJson(`${T.api}/${id}`, { method: 'PATCH', body: JSON.stringify(body) }); toast('✅ اتسجل', 'ok'); render(host); }
    catch (e) { toast(e.message, 'bad'); }
  }));
  host.querySelectorAll('[data-open-case]').forEach(b => b.addEventListener('click', async () => {
    const { showCaseDetail } = await import('./cases.js');
    showCaseDetail(Number(b.dataset.openCase));
  }));
  host.querySelectorAll('[data-p-renew]').forEach(b => b.addEventListener('click', async () => {
    const exp = prompt('تاريخ انتهاء التوكيل الجديد (YYYY-MM-DD) — سيبه فاضي لو مالوش مدة:', '');
    if (exp === null) return;
    try {
      const r = await apiJson(`/api/poas/${b.dataset.pRenew}/renew`, { method: 'POST', body: JSON.stringify({ expiry_date: exp.trim() || null, issue_date: today }) });
      toast('🔄 اتجدد — نسخة جديدة بنفس البيانات والقضايا المربوطة', 'ok');
      await render(host);
      const nx = (await apiJson(T.api, { skipCache: true })).items.find(p => p.id === r.id);
      if (nx) openForm(host, T, { cases, clients }, nx);
    } catch (e) { toast(e.message, 'bad'); }
  }));
  host.querySelectorAll('[data-p-del]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('تمسحها؟')) return;
    try { await apiJson(`${T.api}/${b.dataset.pDel}`, { method: 'DELETE' }); toast('اتمسح', 'ok'); render(host); }
    catch (e) { toast(e.message, 'bad'); }
  }));
}

const EMPTY = {
  poa: 'مفيش توكيلات متسجلة — سجّل رقم التوكيل ومكتب التوثيق وتاريخ انتهائه، وهننبهك قبلها بـ 30 و7 ويوم.',
  exec: 'مفيش ملفات تنفيذ — افتح ملف لقضية حكمها اتنفذ وتابع مراحله.',
  paper: 'مفيش أوراق عند المحضرين — سجّل الإعلان أول ما يتسلم وتابعه لحد ما يتم.',
};

function card(x, today) {
  const T = TABS.find(t => t.id === tab);
  const edit = can(`${T.perm}.edit`), del = can(`${T.perm}.delete`);
  let color, badge, lines, acts = '';
  if (tab === 'poa') {
    const st = poaStatus(x, today);
    color = COLORS[st.id];
    badge = st.id === 'soon' ? `بيخلص بعد ${st.left} يوم` : st.id === 'expired' ? `انتهى من ${-st.left} يوم` : POA_STATUS_LABEL[st.id];
    lines = `👤 ${esc(x.client_name || '')} · توكيل ${esc(labelOf(POA_TYPES, x.poa_type))}${x.poa_number ? ` رقم <b>${esc(x.poa_number)}</b>` : ''}<br>
      ${x.notary_office ? `🏛️ ${esc(x.notary_office)} · ` : ''}${x.issue_date ? `اتعمل ${esc(x.issue_date)} · ` : ''}${x.expiry_date ? `📅 <b style="color:var(--ink)">بينتهي ${esc(x.expiry_date)}</b>` : 'مالوش تاريخ انتهاء'}
      ${Number(x.case_count) ? `<br>🔗 مربوط بـ ${Number(x.case_count)} قضية` : x.poa_type !== 'special' && ['valid', 'soon'].includes(st.id) ? '<br>بيغطي كل قضايا الموكل' : ''}${parseRights(x.rights)?.length ? `<br>✔️ ${parseRights(x.rights).map(r => esc(labelOf(POA_RIGHTS, r))).join('، ')}` : ''}`;
    if (edit && st.id !== 'revoked') acts = `<button class="ghost" data-p-set="${x.id}:revoked_at:today" style="padding:6px 12px">🚫 اتلغى</button>`;
    if (can('clients.create') && ['soon', 'expired'].includes(st.id)) acts += `<button class="ghost" data-p-renew="${x.id}" style="padding:6px 12px">🔄 تجديد</button>`;
  } else if (tab === 'exec') {
    const i = EXEC_STAGES.findIndex(s => s.id === x.stage);
    color = x.stage === 'done' ? 'var(--ink-soft)' : '#175CD3';
    badge = labelOf(EXEC_STAGES, x.stage);
    lines = `⚖️ قضية ${esc(x.case_number || '#' + x.case_id)}${x.client_name ? ` · 👤 ${esc(x.client_name)}` : ''}<br>
      ${x.exec_number ? `ملف رقم <b>${esc(x.exec_number)}</b> · ` : ''}${x.exec_office ? `🏛️ ${esc(x.exec_office)} · ` : ''}${x.amount ? `💵 ${esc(Number(x.amount).toLocaleString('ar-EG'))} · ` : ''}${x.next_date ? `📅 الإجراء الجاي ${esc(x.next_date)}` : ''}
      <div style="display:flex;gap:4px;margin-top:6px;flex-wrap:wrap">${EXEC_STAGES.map((s, k) => `<span class="badge" style="font-size:11px;opacity:${k <= i ? 1 : .45}">${k < i ? '✓ ' : ''}${esc(s.label)}</span>`).join('')}</div>`;
    const next = EXEC_STAGES[i + 1];
    if (edit && next) acts = `<button class="ghost" data-p-set="${x.id}:stage:${next.id}" style="padding:6px 12px">⬅️ ${esc(next.label)}</button>`;
  } else {
    const late = paperNeedsFollowup(x, today);
    color = x.status === 'served' ? '#067647' : late ? '#B42318' : '#B54708';
    badge = x.status === 'served' ? `اتعلنت ${esc(x.served_date || '')}` : x.status === 'returned' ? 'رجعت من غير إعلان' : late ? `بقالها أكتر من ${PAPER_FOLLOWUP_DAYS} يوم — تابعها` : labelOf(PAPER_STATUS, x.status);
    lines = `⚖️ قضية ${esc(x.case_number || '#' + x.case_id)}${x.client_name ? ` · 👤 ${esc(x.client_name)}` : ''}<br>
      ${esc(labelOf(PAPER_TYPES, x.paper_type))}${x.recipient ? ` لـ <b>${esc(x.recipient)}</b>` : ''}${x.bailiff_office ? ` · 🏛️ ${esc(x.bailiff_office)}` : ''} · اتسلمت ${esc(x.sent_date || '')}
      ${x.return_reason ? `<br>↩️ السبب: ${esc(x.return_reason)}` : ''}`;
    if (edit && x.status !== 'served') acts = `<button class="ghost" data-p-set="${x.id}:status:served" style="padding:6px 12px">✅ اتعلنت</button>
      ${x.status === 'sent' ? `<button class="ghost" data-p-set="${x.id}:status:returned" style="padding:6px 12px">↩️ رجعت</button>` : `<button class="ghost" data-p-set="${x.id}:status:sent" style="padding:6px 12px">📨 اتسلمت تاني</button>`}`;
  }
  return `
    <div style="border:1px solid var(--border-soft);border-inline-start:4px solid ${color};border-radius:12px;padding:12px 14px">
      <div style="display:flex;justify-content:flex-end;font-weight:700;color:${color}">${badge}</div>
      <div style="font-size:13px;color:var(--ink-soft);margin-top:4px;line-height:1.8">${lines}${x.notes ? `<br>📝 ${esc(x.notes)}` : ''}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">
        ${acts}
        ${edit ? `<button class="ghost" data-p-edit="${x.id}" style="padding:6px 12px">✏️ تعديل</button>` : ''}
        ${del ? `<button class="ghost" data-p-del="${x.id}" style="padding:6px 12px">🗑️</button>` : ''}
      </div>
    </div>`;
}

function openForm(host, T, { cases, clients }, x = null) {
  const box = host.querySelector('#p-form');
  box.style.display = '';
  const v = k => esc(x?.[k] ?? '');
  const owner = T.perm === 'clients'
    ? `<label>الموكل</label><select id="f-owner" ${x ? 'disabled' : ''}><option value="">— اختار —</option>${(clients || []).map(c => opt(c.id, c.name, x && x.client_id === c.id)).join('')}</select>`
    : `<label>القضية</label><select id="f-owner" ${x ? 'disabled' : ''}><option value="">— اختار —</option>${(cases || []).map(c => opt(c.id, [c.case_number, c.client_name].filter(Boolean).join(' — ') || 'قضية #' + c.id, x && x.case_id === c.id)).join('')}</select>`;
  const inp = (id, label, type = 'text', ph = '') => `<div><label>${label}</label><input id="f-${id}" type="${type}" value="${v(id)}" placeholder="${esc(ph)}"></div>`;
  const sel = (id, label, list, def) => `<div><label>${label}</label><select id="f-${id}">${list.map(s => opt(s.id, s.label, (x?.[id] || def) === s.id)).join('')}</select></div>`;
  const fields = tab === 'poa'
    ? `<div class="row">${inp('poa_number', 'رقم التوكيل', 'text', 'مثلاً: 1234 حرف أ لسنة 2025')}${inp('notary_office', 'مكتب التوثيق', 'text', 'مثلاً: توثيق مصر الجديدة')}</div>
       <div class="row">${sel('poa_type', 'نوعه', POA_TYPES, 'cases')}${inp('issue_date', 'اتعمل في', 'date')}${inp('expiry_date', 'بينتهي في (لو له مدة)', 'date')}</div>
       <label>الحقوق اللي فيه (اختياري — للتذكير، وراجع نص التوكيل نفسه)</label>
       <div style="display:flex;gap:6px 14px;flex-wrap:wrap;font-size:13px">${POA_RIGHTS.map(r => `<label style="display:flex;gap:4px;align-items:center;margin:0;font-weight:400"><input type="checkbox" data-right="${r.id}" ${(parseRights(x?.rights) || []).includes(r.id) ? 'checked' : ''} style="width:auto">${esc(r.label)}</label>`).join('')}</div>`
    : tab === 'exec'
      ? `<div class="row">${inp('exec_number', 'رقم ملف التنفيذ')}${inp('exec_office', 'قلم / إدارة التنفيذ')}</div>
         <div class="row">${sel('stage', 'المرحلة', EXEC_STAGES, 'opened')}${inp('amount', 'المبلغ المطلوب تنفيذه', 'number')}${inp('opened_date', 'اتفتح في', 'date')}${inp('next_date', 'الإجراء الجاي', 'date')}</div>`
      : `<div class="row">${sel('paper_type', 'نوع الورقة', PAPER_TYPES, 'petition')}${inp('recipient', 'المعلَن إليه')}${inp('bailiff_office', 'قلم المحضرين')}</div>
         <div class="row">${sel('status', 'الحالة', PAPER_STATUS, 'sent')}${inp('sent_date', 'اتسلمت للمحضرين في', 'date')}${inp('served_date', 'اتعلنت في', 'date')}</div>
         ${inp('return_reason', 'لو رجعت: السبب')}`;
  box.innerHTML = `
    <h3 style="margin-top:0">${x ? '✏️ تعديل' : '➕ ' + T.label.replace(/^\S+\s/, '')}</h3>
    ${owner}${fields}
    <label>ملاحظات</label><textarea id="f-notes" rows="2">${v('notes')}</textarea>
    <div style="display:flex;gap:8px;margin-top:10px"><button class="btn btn-primary" id="f-save">💾 حفظ</button><button class="ghost" id="f-cancel">إلغاء</button></div>`;
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  box.querySelector('#f-cancel').addEventListener('click', () => { box.style.display = 'none'; });
  box.querySelector('#f-save').addEventListener('click', async ev => {
    const btn = ev.currentTarget;
    const body = {};
    box.querySelectorAll('[id^="f-"]').forEach(el => {
      const k = el.id.slice(2);
      if (['owner', 'save', 'cancel'].includes(k)) return;
      body[k] = el.value.trim() === '' ? null : el.value.trim();
    });
    if (!x) {
      const o = box.querySelector('#f-owner').value;
      body[T.perm === 'clients' ? 'client_id' : 'case_id'] = o ? Number(o) : null;
    }
    // الخانات اللي ليها قيمة افتراضية في الجدول ما نبعتهاش فاضية
    for (const k of ['poa_type', 'stage', 'paper_type', 'status']) if (body[k] === null) delete body[k];
    if (tab === 'poa') { const rs = [...box.querySelectorAll('[data-right]:checked')].map(c => c.dataset.right); if (rs.length || x?.rights) body.rights = rs.join(',') || null; }
    btn.disabled = true;
    try {
      await apiJson(x ? `${T.api}/${x.id}` : T.api, { method: x ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      toast('✅ اتحفظ', 'ok');
      render(host);
    } catch (e) { toast(e.message, 'bad'); btn.disabled = false; }
  });
}
