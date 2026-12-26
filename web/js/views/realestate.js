// web/js/views/realestate.js
// حزمة العقارات (شركات العقارات): المشروعات ← الوحدات والمشترين ← الأقساط والشيكات ← قضايا الشيكات المرتدة ← التقرير.
import { apiJson } from '../api.js';
import { esc, toast, skeleton, empty, fmtMoney } from '../ui.js';
import { can } from '../access.js';
import {
  UNIT_TYPES, UNIT_STATUSES, PAY_KINDS, unitTypeOf, unitStatusOf, payKindOf, payStatusOf,
  buildSchedule, UNIT_IMPORT_FIELDS, detectUnitColumns, rowsToUnits,
} from '../real-estate.js';

const TABS = [
  { id: 'projects', label: '🏢 المشروعات' },
  { id: 'units', label: '🏠 الوحدات' },
  { id: 'payments', label: '🧾 الشيكات والأقساط' },
  { id: 'report', label: '📊 التقرير' },
];
const PAY_FILTERS = [
  { id: 'today', label: 'مستحق النهارده' }, { id: 'week', label: 'خلال أسبوع' }, { id: 'month', label: 'خلال شهر' },
  { id: 'overdue', label: '⏰ متأخر' }, { id: 'bounced_open', label: '⛔ مرتد من غير قضية' }, { id: 'bounced', label: 'كل المرتد' },
  { id: 'paid', label: '✓ اتحصّل' }, { id: 'upcoming', label: 'الجاي كله' },
];
const opt = (v, t, sel) => `<option value="${esc(v)}" ${sel ? 'selected' : ''}>${esc(t)}</option>`;
const money = v => (v == null || v === '' ? '—' : fmtMoney(v));
const badge = s => `<span class="badge rq-badge t-${s.tone}">${esc(s.label)}</span>`;
let st = { tab: 'projects', project: '', ustatus: '', ufilter: '', uq: '', upage: 1, pfilter: 'today', pq: '', ppage: 1 };
let projects = [];
let hostEl = null;

export async function render(host, opts = {}) {
  hostEl = host;
  if (opts.tab) st.tab = opts.tab;
  if (opts.filter) { st.tab = 'payments'; st.pfilter = opts.filter; st.ppage = 1; }
  host.innerHTML = `<div class="card">${skeleton(4, 'list')}</div>`;
  await paint();
  if (opts.unit) openUnit(Number(opts.unit));
}

async function paint() {
  const host = hostEl;
  let sum;
  try {
    [sum, { items: projects }] = await Promise.all([
      apiJson('/api/re/summary', { skipCache: true }),
      apiJson('/api/re/projects', { skipCache: true }),
    ]);
  } catch (e) { host.innerHTML = `<div class="card">${empty(esc(e.message), '⚠️')}</div>`; return; }
  const chip = (f, n, label, tone) => (n ? `<button class="ghost ct-chip" data-pf="${f}" style="color:${tone};font-weight:700">${label} <b>${n}</b></button>` : '');
  host.innerHTML = `
    <div class="app-top">
      <div><h2>🏢 المشروعات والوحدات</h2><div class="meta" style="margin:2px 0 0">${sum.projects} مشروع · ${sum.units} وحدة</div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${can('cases.create') ? '<button class="btn btn-primary" id="re-new-project">➕ مشروع</button>' : ''}
      </div>
    </div>
    <div class="ct-chips">
      ${chip('today', sum.due_today, `📅 مستحق النهارده (${money(sum.due_today_amount)})`, '#175CD3')}
      ${chip('overdue', sum.overdue, `⏰ متأخر (${money(sum.overdue_amount)})`, '#B54708')}
      ${chip('bounced_open', sum.bounced_open, `⛔ مرتد من غير قضية (${money(sum.bounced_open_amount)})`, '#B42318')}
    </div>
    <div class="filter-tabs" role="tablist" style="margin-bottom:10px;flex-wrap:wrap">
      ${TABS.map(t => `<button role="tab" aria-selected="${t.id === st.tab}" data-tab="${t.id}" class="${t.id === st.tab ? 'active' : ''}">${t.label}</button>`).join('')}
    </div>
    <div id="re-body"></div>`;
  host.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { st.tab = b.dataset.tab; paint(); }));
  host.querySelectorAll('[data-pf]').forEach(b => b.addEventListener('click', () => { st.tab = 'payments'; st.pfilter = b.dataset.pf; st.ppage = 1; paint(); }));
  host.querySelector('#re-new-project')?.addEventListener('click', () => projectForm());
  const body = host.querySelector('#re-body');
  if (st.tab === 'projects') projectsTab(body, sum);
  else if (st.tab === 'units') unitsTab(body);
  else if (st.tab === 'payments') paymentsTab(body);
  else reportTab(body);
}

const projectOptions = (sel, all = 'كل المشروعات') => `${all ? `<option value="">${all}</option>` : ''}${projects.map(p => opt(p.id, p.name, String(p.id) === String(sel))).join('')}`;

// ======================= المشروعات =======================
function projectsTab(body) {
  if (!projects.length) {
    body.innerHTML = `<div class="card">${empty('سجّل أول مشروع، وبعدين ضيف وحداته (واحدة واحدة أو من ملف Excel) وجدول أقساط كل مشتري — وهننبهك بالشيكات المستحقة والمرتدة، ونفتح قضايا الشيكات المرتدة بضغطة.', '🏢')}
      ${can('cases.create') ? '<button class="btn btn-primary" id="re-first" style="margin-top:8px">➕ سجّل أول مشروع</button>' : ''}</div>`;
    body.querySelector('#re-first')?.addEventListener('click', () => projectForm());
    return;
  }
  body.innerHTML = `<div class="re-grid">${projects.map(p => `
    <div class="card re-proj" data-proj="${p.id}" role="button" tabindex="0">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:start">
        <div><b style="font-size:16px">${esc(p.name)}</b>${p.status === 'closed' ? ' <span class="badge">مقفول</span>' : ''}
          <div class="meta" style="margin:2px 0 0">${[p.location, p.client_name].filter(Boolean).map(esc).join(' · ') || '&nbsp;'}</div></div>
        ${can('cases.edit') ? `<button class="icon-btn" data-edit-proj="${p.id}" aria-label="تعديل المشروع" title="تعديل">✏️</button>` : ''}
      </div>
      <div class="re-proj-stats">
        <div><b>${p.units}</b><span>وحدة</span></div><div><b>${p.sold}</b><span>مباعة</span></div>
        <div style="${p.overdue ? 'color:#B54708' : ''}"><b>${p.overdue}</b><span>قسط متأخر</span></div>
        <div style="${p.bounced_open ? 'color:#B42318' : ''}"><b>${p.bounced_open}</b><span>مرتد بدون قضية</span></div>
      </div>
    </div>`).join('')}</div>`;
  body.querySelectorAll('[data-proj]').forEach(el => {
    const go = e => { if (e.target.closest('[data-edit-proj]')) return; st.project = el.dataset.proj; st.tab = 'units'; st.upage = 1; paint(); };
    el.addEventListener('click', go);
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(e); } });
  });
  body.querySelectorAll('[data-edit-proj]').forEach(b => b.addEventListener('click', () => projectForm(projects.find(p => String(p.id) === b.dataset.editProj))));
}

async function projectForm(p = null) {
  const clients = await apiJson('/api/clients').catch(() => []);
  const ov = modal('re-pf', p ? '✏️ تعديل المشروع' : '➕ مشروع جديد', `
    <label>اسم المشروع *</label><input id="p-name" maxlength="160" value="${esc(p?.name || '')}" placeholder="مثال: كمبوند النخيل">
    <div class="row">
      <div><label>المكان</label><input id="p-loc" maxlength="200" value="${esc(p?.location || '')}" placeholder="التجمع الخامس"></div>
      <div><label>الشركة المالكة / البائعة</label><select id="p-client"><option value="">—</option>${(clients || []).map(c => opt(c.id, c.name, Number(c.id) === Number(p?.client_id))).join('')}</select></div>
    </div>
    <div class="row">
      <div><label>رقم الترخيص / القرار</label><input id="p-lic" maxlength="80" value="${esc(p?.license_no || '')}"></div>
      <div><label>الحالة</label><select id="p-status">${opt('active', 'شغال', p?.status !== 'closed')}${opt('closed', 'مقفول', p?.status === 'closed')}</select></div>
    </div>
    <div class="meta" style="font-size:12.5px">💡 «الشركة المالكة» بتبقى الموكل في قضايا الشيكات اللي بتتفتح من المشروع.</div>
    <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap"><button class="btn btn-primary" id="p-save">حفظ</button><button class="ghost" data-close>إلغاء</button>
      ${p && can('cases.delete') ? '<button class="ghost" id="p-del" style="color:var(--danger);margin-inline-start:auto">🗑 حذف المشروع</button>' : ''}</div>`);
  ov.querySelector('#p-save').addEventListener('click', async ev => {
    const v = id => ov.querySelector(id).value.trim();
    if (!v('#p-name')) return toast('اكتب اسم المشروع', 'bad');
    ev.currentTarget.disabled = true;
    const body = { name: v('#p-name'), location: v('#p-loc') || null, client_id: v('#p-client') || null, license_no: v('#p-lic') || null, status: v('#p-status') };
    try {
      await apiJson(p ? `/api/re/projects/${p.id}` : '/api/re/projects', { method: p ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      toast('✅ اتحفظ', 'ok'); ov.remove(); paint();
    } catch (e) { toast('⚠️ ' + e.message, 'bad'); ev.currentTarget.disabled = false; }
  });
  ov.querySelector('#p-del')?.addEventListener('click', async () => {
    if (!confirm(`حذف «${p.name}» بكل وحداته وأقساطه؟`)) return;
    try { await apiJson(`/api/re/projects/${p.id}`, { method: 'DELETE' }); toast('🗑 اتحذف', 'ok'); ov.remove(); st.project = ''; paint(); }
    catch (e) { toast('⚠️ ' + e.message, 'bad'); }
  });
}

// ======================= الوحدات =======================
async function unitsTab(body) {
  body.innerHTML = `<div class="card">
    <div class="row" style="margin-bottom:6px">
      <div><select id="u-proj" aria-label="المشروع">${projectOptions(st.project)}</select></div>
      <div><select id="u-status" aria-label="الحالة"><option value="">كل الحالات</option>${Object.entries(UNIT_STATUSES).map(([k, s]) => opt(k, s.label, k === st.ustatus)).join('')}</select></div>
      <div><select id="u-filter" aria-label="فلتر"><option value="">كل الوحدات</option>${opt('overdue', '⏰ عليها أقساط متأخرة', st.ufilter === 'overdue')}${opt('bounced', '⛔ عليها شيكات مرتدة', st.ufilter === 'bounced')}</select></div>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <input id="u-q" placeholder="🔎 رقم الوحدة أو المشتري أو الموبايل أو الرقم القومي" value="${esc(st.uq)}" style="flex:1;min-width:220px" aria-label="بحث">
      ${can('cases.create') && projects.length ? '<button class="btn btn-primary" id="u-add">➕ وحدة</button><button class="ghost" id="u-import">📥 استيراد Excel</button>' : ''}
    </div>
    <div id="u-list" style="margin-top:10px">${skeleton(4, 'list')}</div></div>`;
  const reload = () => unitsTab(body);
  body.querySelector('#u-proj').addEventListener('change', e => { st.project = e.target.value; st.upage = 1; reload(); });
  body.querySelector('#u-status').addEventListener('change', e => { st.ustatus = e.target.value; st.upage = 1; reload(); });
  body.querySelector('#u-filter').addEventListener('change', e => { st.ufilter = e.target.value; st.upage = 1; reload(); });
  let t; body.querySelector('#u-q').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { st.uq = e.target.value.trim(); st.upage = 1; loadUnits(body); }, 400); });
  body.querySelector('#u-add')?.addEventListener('click', () => unitForm(null, reload));
  body.querySelector('#u-import')?.addEventListener('click', () => importDialog(reload));
  loadUnits(body);
}
async function loadUnits(body) {
  const box = body.querySelector('#u-list');
  const qs = new URLSearchParams();
  if (st.project) qs.set('project_id', st.project);
  if (st.ustatus) qs.set('status', st.ustatus);
  if (st.ufilter) qs.set('filter', st.ufilter);
  if (st.uq) qs.set('q', st.uq);
  let items = [], more = false;
  try {
    for (let p = 1; p <= st.upage; p++) { qs.set('page', p); const d = await apiJson('/api/re/units?' + qs, { skipCache: true }); items = items.concat(d.items); more = d.more; }
  } catch (e) { box.innerHTML = empty(esc(e.message), '⚠️'); return; }
  if (!box.isConnected) return;
  box.innerHTML = items.length ? `<div class="cti-table-wrap"><table class="cti-table re-table">
    <thead><tr><th>الوحدة</th><th>المشروع</th><th>المشتري</th><th>السعر</th><th>الحالة</th><th>متابعة</th></tr></thead>
    <tbody>${items.map(u => `<tr data-unit="${u.id}" tabindex="0" style="cursor:pointer">
      <td><b>${esc(u.code)}</b>${u.building ? ` <span class="meta" style="margin:0">مبنى ${esc(u.building)}</span>` : ''}<div class="meta" style="margin:0">${esc(unitTypeOf(u.unit_type).label)}${u.area ? ` · ${esc(u.area)} م²` : ''}</div></td>
      <td>${esc(u.project_name)}</td>
      <td>${esc(u.buyer_name || '—')}${u.buyer_phone ? `<div class="meta" style="margin:0" dir="ltr">${esc(u.buyer_phone)}</div>` : ''}</td>
      <td>${money(u.price)}</td>
      <td>${badge(unitStatusOf(u.status))}</td>
      <td>${u.bounced ? `<span style="color:#B42318;font-weight:700">⛔ ${u.bounced} مرتد</span> ` : ''}${u.overdue ? `<span style="color:#B54708;font-weight:700">⏰ ${u.overdue} متأخر</span>` : ''}${!u.bounced && !u.overdue ? (u.outstanding ? `<span class="meta" style="margin:0">باقي ${money(u.outstanding)}</span>` : '—') : ''}</td>
    </tr>`).join('')}</tbody></table></div>
    ${more ? '<button class="ghost" id="u-more" style="margin-top:10px;width:100%">عرض المزيد</button>' : ''}`
    : empty(st.uq || st.ustatus || st.ufilter ? 'مفيش وحدات بالشروط دي' : 'مفيش وحدات لسه — ضيف وحدة أو استورد ملف Excel', '🏠');
  box.querySelectorAll('[data-unit]').forEach(tr => {
    const go = () => openUnit(Number(tr.dataset.unit));
    tr.addEventListener('click', go);
    tr.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  });
  box.querySelector('#u-more')?.addEventListener('click', () => { st.upage++; loadUnits(body); });
}

function unitFields(u = {}) {
  return `
    <div class="row">
      <div><label>المشروع *</label><select id="f-proj">${projectOptions(u.project_id || st.project, '')}</select></div>
      <div><label>رقم الوحدة *</label><input id="f-code" maxlength="40" value="${esc(u.code || '')}" placeholder="101"></div>
      <div><label>المبنى / العمارة</label><input id="f-building" maxlength="40" value="${esc(u.building || '')}"></div>
    </div>
    <div class="row">
      <div><label>الدور</label><input id="f-floor" maxlength="20" value="${esc(u.floor || '')}"></div>
      <div><label>النوع</label><select id="f-type">${UNIT_TYPES.map(t => opt(t.id, t.label, t.id === (u.unit_type || 'apartment'))).join('')}</select></div>
      <div><label>المساحة (م²)</label><input id="f-area" inputmode="decimal" value="${esc(u.area ?? '')}"></div>
    </div>
    <div class="row">
      <div><label>السعر</label><input id="f-price" inputmode="decimal" value="${esc(u.price ?? '')}"></div>
      <div><label>الحالة</label><select id="f-status"><option value="">تلقائي (مباعة لو فيه مشتري)</option>${Object.entries(UNIT_STATUSES).map(([k, s]) => opt(k, s.label, k === u.status)).join('')}</select></div>
      <div><label>تاريخ التعاقد</label><input id="f-cdate" type="date" value="${esc(u.contract_date || '')}"></div>
    </div>
    <h4 style="margin:12px 0 4px">👤 المشتري</h4>
    <div class="row">
      <div><label>الاسم</label><input id="f-bname" maxlength="160" value="${esc(u.buyer_name || '')}"></div>
      <div><label>الرقم القومي / الهوية</label><input id="f-bid" maxlength="30" inputmode="numeric" value="${esc(u.buyer_national_id || '')}"></div>
      <div><label>الموبايل</label><input id="f-bphone" maxlength="30" inputmode="tel" value="${esc(u.buyer_phone || '')}"></div>
    </div>
    <div class="row">
      <div><label>العنوان</label><input id="f-baddr" maxlength="300" value="${esc(u.buyer_address || '')}"></div>
      <div><label>ميعاد التسليم</label><input id="f-ddate" type="date" value="${esc(u.delivery_date || '')}"></div>
    </div>
    <label>ملاحظات</label><textarea id="f-notes" rows="2" maxlength="3000">${esc(u.notes || '')}</textarea>`;
}
function readUnitFields(ov) {
  const v = id => ov.querySelector(id).value.trim();
  const n = id => (v(id) === '' ? null : Number(v(id).replace(/[,،\s]/g, '')));
  return {
    project_id: v('#f-proj'), code: v('#f-code'), building: v('#f-building') || null, floor: v('#f-floor') || null, unit_type: v('#f-type'),
    area: n('#f-area'), price: n('#f-price'), ...(v('#f-status') ? { status: v('#f-status') } : {}), contract_date: v('#f-cdate') || null,
    buyer_name: v('#f-bname') || null, buyer_national_id: v('#f-bid') || null, buyer_phone: v('#f-bphone') || null, buyer_address: v('#f-baddr') || null,
    delivery_date: v('#f-ddate') || null, notes: v('#f-notes') || null,
  };
}
function unitForm(u, onSaved) {
  const ov = modal('re-uf', u ? `✏️ تعديل الوحدة ${esc(u.code)}` : '➕ وحدة جديدة', `${unitFields(u || {})}
    <div style="display:flex;gap:8px;margin-top:12px"><button class="btn btn-primary" id="f-save">حفظ</button><button class="ghost" data-close>إلغاء</button></div>`);
  ov.querySelector('#f-save').addEventListener('click', async ev => {
    const b = readUnitFields(ov);
    if (!b.code) return toast('اكتب رقم الوحدة', 'bad');
    if ([b.area, b.price].some(x => x !== null && Number.isNaN(x))) return toast('المساحة والسعر أرقام بس', 'bad');
    ev.currentTarget.disabled = true;
    try {
      const r = await apiJson(u ? `/api/re/units/${u.id}` : '/api/re/units', { method: u ? 'PATCH' : 'POST', body: JSON.stringify(b) });
      toast('✅ اتحفظ', 'ok'); ov.remove(); onSaved?.(u ? u.id : r.id);
    } catch (e) { toast('⚠️ ' + e.message, 'bad'); ev.currentTarget.disabled = false; }
  });
}

// ======================= ملف الوحدة =======================
async function openUnit(id) {
  const ov = modal('re-unit', '🏠 ملف الوحدة', skeleton(6), true);
  const body = ov.querySelector('.rq-body');
  const reload = async () => {
    let d;
    try { d = await apiJson(`/api/re/units/${id}`, { skipCache: true }); } catch (e) { body.innerHTML = empty(esc(e.message), '⚠️'); return; }
    const u = d.unit, today = d.today;
    const pays = d.payments;
    const tot = k => pays.filter(x => x.status === k).reduce((s, x) => s + Number(x.amount), 0);
    const kv = (l, v) => (v ? `<div class="re-kv"><span>${l}</span><b>${v}</b></div>` : '');
    body.innerHTML = `
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:start;flex-wrap:wrap">
        <div><div class="meta" style="margin:0">${esc(d.project.name)}${u.building ? ' · مبنى ' + esc(u.building) : ''}${u.floor ? ' · الدور ' + esc(u.floor) : ''}</div>
          <div style="font-size:19px;font-weight:800">وحدة ${esc(u.code)} ${badge(unitStatusOf(u.status))}</div></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          ${d.can_edit ? '<button class="ghost btn-sm" id="un-edit">✏️ تعديل</button>' : ''}
          <button class="ghost btn-sm" id="un-tpl">📝 صيغة متعبّية</button>
          ${d.can_delete ? '<button class="ghost btn-sm" id="un-del" style="color:var(--danger)">🗑</button>' : ''}
        </div>
      </div>
      <div class="re-cols">
        <div class="card" style="background:var(--gray-50)">
          ${kv('النوع', esc(unitTypeOf(u.unit_type).label))}${kv('المساحة', u.area ? esc(u.area) + ' م²' : '')}${kv('السعر', u.price ? money(u.price) : '')}
          ${kv('تاريخ التعاقد', esc(u.contract_date || ''))}${kv('ميعاد التسليم', esc(u.delivery_date || ''))}${kv('العقد', u.contract_title ? esc(u.contract_title) : '')}
          ${u.notes ? `<div class="meta" style="white-space:pre-wrap;margin-top:6px">${esc(u.notes)}</div>` : ''}
        </div>
        <div class="card" style="background:var(--gray-50)">
          <b>👤 المشتري</b>
          ${u.buyer_name ? `${kv('الاسم', esc(u.buyer_name))}${kv('الرقم القومي', esc(u.buyer_national_id || ''))}${kv('الموبايل', u.buyer_phone ? `<a href="tel:${esc(u.buyer_phone)}" dir="ltr">${esc(u.buyer_phone)}</a>` : '')}${kv('العنوان', esc(u.buyer_address || ''))}` : '<div class="meta">مفيش مشتري لسه.</div>'}
        </div>
      </div>
      <div class="re-proj-stats" style="margin:10px 0">
        <div style="color:#067647"><b>${money(tot('paid'))}</b><span>اتحصّل</span></div>
        <div><b>${money(tot('pending'))}</b><span>باقي</span></div>
        <div style="color:#B42318"><b>${money(tot('bounced'))}</b><span>مرتد</span></div>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <h4 style="margin:6px 0">🧾 الأقساط والشيكات (${pays.length})</h4>
        ${d.can_edit ? '<div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn btn-primary btn-sm" id="un-sched">🗓 جدول أقساط</button><button class="ghost btn-sm" id="un-addpay">➕ دفعة</button></div>' : ''}
      </div>
      ${pays.length ? `<div class="cti-table-wrap"><table class="cti-table re-table">
        <thead><tr><th>الاستحقاق</th><th>النوع</th><th>المبلغ</th><th>الشيك</th><th>الحالة</th><th></th></tr></thead>
        <tbody>${pays.map(x => payRow(x, today, d.can_edit, d.can_delete)).join('')}</tbody></table></div>`
        : `<div class="meta">مفيش دفعات. ${d.can_edit ? 'دوس «جدول أقساط» يعملك المقدم والشيكات كلها مرة واحدة.' : ''}</div>`}
      ${pays.some(x => x.status === 'bounced' && !x.case_id) && can('cases.create') ? '<button class="btn btn-primary" id="un-cases" style="margin-top:10px">⚖️ افتح قضية بالشيكات المرتدة</button>' : ''}`;

    body.querySelector('#un-edit')?.addEventListener('click', () => unitForm(u, () => { reload(); refreshBehind(); }));
    body.querySelector('#un-del')?.addEventListener('click', async () => {
      if (!confirm(`حذف الوحدة ${u.code} وكل أقساطها؟`)) return;
      try { await apiJson(`/api/re/units/${u.id}`, { method: 'DELETE' }); toast('🗑 اتحذفت', 'ok'); ov.remove(); refreshBehind(); } catch (e) { toast('⚠️ ' + e.message, 'bad'); }
    });
    body.querySelector('#un-sched')?.addEventListener('click', () => scheduleForm(u, () => { reload(); refreshBehind(); }));
    body.querySelector('#un-addpay')?.addEventListener('click', () => payForm(u, null, () => { reload(); refreshBehind(); }));
    body.querySelector('#un-tpl').addEventListener('click', () => templatePicker(d));
    body.querySelector('#un-cases')?.addEventListener('click', () => makeCases(pays.filter(x => x.status === 'bounced' && !x.case_id).map(x => x.id), () => { reload(); refreshBehind(); }));
    bindPayActions(body, pays, d, reload);
  };
  await reload();
}
function payRow(x, today, edit, del) {
  const s = payStatusOf(x.status);
  const late = x.status === 'pending' && x.due_date < today;
  return `<tr data-pay="${x.id}">
    <td>${esc(x.due_date)}${late ? '<div style="color:#B54708;font-size:12px;font-weight:700">⏰ متأخر</div>' : ''}</td>
    <td>${esc(payKindOf(x.kind).label)}</td>
    <td><b>${money(x.amount)}</b></td>
    <td>${x.cheque_no ? esc(x.cheque_no) : '—'}${x.bank ? `<div class="meta" style="margin:0">${esc(x.bank)}</div>` : ''}</td>
    <td>${badge(s)}${x.status === 'bounced' && x.bounce_reason ? `<div class="meta" style="margin:0">${esc(x.bounce_reason)}</div>` : ''}${x.case_id ? `<div><button class="ghost btn-sm" data-case="${x.case_id}">⚖️ ${esc(x.case_number || 'قضية #' + x.case_id)}</button></div>` : ''}</td>
    <td><div class="re-acts">${edit && !x.case_id ? `
      ${x.status !== 'paid' ? `<button class="icon-btn" data-act="paid" title="اتحصّل" aria-label="اتحصّل">✓</button>` : ''}
      ${x.status !== 'bounced' && x.kind === 'cheque' ? `<button class="icon-btn" data-act="bounced" title="ارتد" aria-label="ارتد" style="color:#B42318">⛔</button>` : ''}
      ${x.status !== 'pending' ? `<button class="icon-btn" data-act="pending" title="رجّعه مستحق" aria-label="رجّعه مستحق">↩</button>` : ''}
      <button class="icon-btn" data-act="edit" title="تعديل" aria-label="تعديل">✏️</button>` : ''}
      ${x.status === 'bounced' ? `<button class="icon-btn" data-act="notice" title="إنذار بسداد الشيك" aria-label="إنذار بسداد الشيك">📝</button>` : ''}
      ${del && !x.case_id ? `<button class="icon-btn" data-act="del" title="حذف" aria-label="حذف">🗑</button>` : ''}</div></td>
  </tr>`;
}
function bindPayActions(root, pays, d, reload) {
  root.querySelectorAll('tr[data-pay]').forEach(tr => {
    const x = pays.find(p => String(p.id) === tr.dataset.pay);
    tr.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', async e => {
      e.stopPropagation();
      const act = b.dataset.act;
      if (act === 'edit') return payForm(null, x, () => { reload(); refreshBehind(); });
      if (act === 'notice') return openTemplate('eg-notice-cheque', chequeValues(d, x));
      if (act === 'del') {
        if (!confirm('حذف الدفعة دي؟')) return;
        try { await apiJson(`/api/re/payments/${x.id}`, { method: 'DELETE' }); reload(); refreshBehind(); } catch (err) { toast('⚠️ ' + err.message, 'bad'); }
        return;
      }
      let reason;
      if (act === 'bounced') { reason = prompt('سبب الارتداد (اختياري):', 'لا يوجد رصيد'); if (reason === null) return; }
      try {
        await apiJson(`/api/re/payments/${x.id}`, { method: 'PATCH', body: JSON.stringify({ status: act, ...(reason ? { bounce_reason: reason } : {}) }) });
        toast(act === 'paid' ? '✓ اتحصّل' : act === 'bounced' ? '⛔ اتسجل مرتد' : '↩ رجع مستحق', 'ok'); reload(); refreshBehind();
      } catch (err) { toast('⚠️ ' + err.message, 'bad'); }
    }));
    tr.querySelector('[data-case]')?.addEventListener('click', async e => {
      e.stopPropagation();
      document.getElementById('re-unit')?.remove();
      const { showCaseDetail } = await import('./cases.js');
      showCaseDetail(Number(e.currentTarget.dataset.case), 'overview');
    });
  });
}
const refreshBehind = () => { if (hostEl?.isConnected) paint(); };

function payForm(u, x, onSaved) {
  const ov = modal('re-payf', x ? '✏️ تعديل الدفعة' : '➕ دفعة جديدة', `
    <div class="row">
      <div><label>النوع</label><select id="y-kind">${PAY_KINDS.map(k => opt(k.id, k.label, k.id === (x?.kind || 'cheque'))).join('')}</select></div>
      <div><label>المبلغ *</label><input id="y-amount" inputmode="decimal" value="${esc(x?.amount ?? '')}"></div>
      <div><label>تاريخ الاستحقاق *</label><input id="y-due" type="date" value="${esc(x?.due_date || '')}"></div>
    </div>
    <div class="row">
      <div><label>رقم الشيك</label><input id="y-no" maxlength="40" value="${esc(x?.cheque_no || '')}"></div>
      <div><label>البنك</label><input id="y-bank" maxlength="80" value="${esc(x?.bank || '')}"></div>
    </div>
    <label>ملاحظات</label><input id="y-notes" maxlength="1000" value="${esc(x?.notes || '')}">
    <div style="display:flex;gap:8px;margin-top:12px"><button class="btn btn-primary" id="y-save">حفظ</button><button class="ghost" data-close>إلغاء</button></div>`);
  ov.querySelector('#y-save').addEventListener('click', async ev => {
    const v = id => ov.querySelector(id).value.trim();
    const amount = Number(v('#y-amount').replace(/[,،\s]/g, ''));
    if (!(amount > 0)) return toast('اكتب المبلغ', 'bad');
    if (!v('#y-due')) return toast('اختار تاريخ الاستحقاق', 'bad');
    ev.currentTarget.disabled = true;
    const b = { kind: v('#y-kind'), amount, due_date: v('#y-due'), cheque_no: v('#y-no') || null, bank: v('#y-bank') || null, notes: v('#y-notes') || null };
    try {
      await apiJson(x ? `/api/re/payments/${x.id}` : `/api/re/units/${u.id}/payments`, { method: x ? 'PATCH' : 'POST', body: JSON.stringify(b) });
      toast('✅ اتحفظ', 'ok'); ov.remove(); onSaved?.();
    } catch (e) { toast('⚠️ ' + e.message, 'bad'); ev.currentTarget.disabled = false; }
  });
}

function scheduleForm(u, onSaved) {
  const ov = modal('re-sch', `🗓 جدول أقساط — وحدة ${esc(u.code)}`, `
    <div class="row">
      <div><label>إجمالي الثمن *</label><input id="s-total" inputmode="decimal" value="${esc(u.price ?? '')}"></div>
      <div><label>المقدم</label><input id="s-down" inputmode="decimal" placeholder="0"></div>
      <div><label>تاريخ المقدم</label><input id="s-downdate" type="date" value="${esc(u.contract_date || '')}"></div>
    </div>
    <div class="row">
      <div><label>عدد الأقساط *</label><input id="s-count" inputmode="numeric" placeholder="مثال: 28"></div>
      <div><label>كل</label><select id="s-every">${[[1, 'شهر'], [3, '3 شهور (ربع سنوي)'], [6, '6 شهور'], [12, 'سنة'], [2, 'شهرين'], [4, '4 شهور']].map(([k, l]) => opt(k, l, k === 3)).join('')}</select></div>
      <div><label>أول قسط *</label><input id="s-start" type="date"></div>
    </div>
    <div class="row">
      <div><label>طريقة الدفع</label><select id="s-kind">${opt('cheque', 'شيكات', true)}${opt('installment', 'تحويل / نقدي')}</select></div>
      <div><label>رقم أول شيك (بيزيد لوحده)</label><input id="s-chq" maxlength="40" placeholder="000101"></div>
      <div><label>البنك</label><input id="s-bank" maxlength="80"></div>
    </div>
    <div id="s-preview" class="meta" style="margin-top:8px"></div>
    <div style="display:flex;gap:8px;margin-top:12px"><button class="btn btn-primary" id="s-save" disabled>حفظ الجدول</button><button class="ghost" data-close>إلغاء</button></div>`, true);
  const calc = () => {
    const v = id => ov.querySelector(id).value.trim();
    const num = id => Number(v(id).replace(/[,،\s]/g, '') || 0);
    return buildSchedule({ total: num('#s-total'), down: num('#s-down'), downDate: v('#s-downdate') || null, count: num('#s-count'), everyMonths: num('#s-every'), start: v('#s-start'), kind: v('#s-kind'), firstChequeNo: v('#s-chq'), bank: v('#s-bank') });
  };
  const prev = ov.querySelector('#s-preview'), save = ov.querySelector('#s-save');
  const update = () => {
    const s = calc();
    save.disabled = !!s.error;
    if (s.error) { prev.textContent = s.error; return; }
    const show = s.items.length > 8 ? [...s.items.slice(0, 4), null, ...s.items.slice(-3)] : s.items;
    prev.innerHTML = `<b>${s.items.length} دفعة · المجموع ${money(s.sum)}</b>
      <div class="cti-table-wrap" style="margin-top:6px"><table class="cti-table"><tbody>${show.map(x => (x ? `<tr><td>${esc(x.due_date)}</td><td>${esc(payKindOf(x.kind).label)}</td><td>${money(x.amount)}</td><td>${esc(x.cheque_no || '')}</td></tr>` : '<tr><td colspan="4" style="text-align:center">…</td></tr>')).join('')}</tbody></table></div>`;
  };
  ov.querySelectorAll('input,select').forEach(i => i.addEventListener('input', update));
  update();
  save.addEventListener('click', async () => {
    const s = calc(); if (s.error) return toast(s.error, 'bad');
    save.disabled = true;
    try {
      const r = await apiJson(`/api/re/units/${u.id}/payments`, { method: 'POST', body: JSON.stringify({ items: s.items }) });
      toast(`✅ اتسجلت ${r.created} دفعة`, 'ok'); ov.remove(); onSaved?.();
    } catch (e) { toast('⚠️ ' + e.message, 'bad'); save.disabled = false; }
  });
}

// ======================= الشيكات والأقساط =======================
async function paymentsTab(body) {
  body.innerHTML = `<div class="card">
    <div class="filter-tabs" style="margin-bottom:8px;flex-wrap:wrap">${PAY_FILTERS.map(f => `<button data-f="${f.id}" class="${f.id === st.pfilter ? 'active' : ''}">${f.label}</button>`).join('')}</div>
    <div class="row" style="margin-bottom:6px">
      <div><select id="y-proj" aria-label="المشروع">${projectOptions(st.project)}</select></div>
      <div><input id="y-q" placeholder="🔎 رقم الشيك أو المشتري أو الوحدة" value="${esc(st.pq)}" aria-label="بحث"></div>
    </div>
    <div id="y-bulk" class="re-bulk" hidden></div>
    <div id="y-list">${skeleton(4, 'list')}</div></div>`;
  body.querySelectorAll('[data-f]').forEach(b => b.addEventListener('click', () => { st.pfilter = b.dataset.f; st.ppage = 1; paymentsTab(body); }));
  body.querySelector('#y-proj').addEventListener('change', e => { st.project = e.target.value; st.ppage = 1; paymentsTab(body); });
  let t; body.querySelector('#y-q').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { st.pq = e.target.value.trim(); st.ppage = 1; loadPayments(body); }, 400); });
  loadPayments(body);
}
async function loadPayments(body) {
  const box = body.querySelector('#y-list'), bulk = body.querySelector('#y-bulk');
  const qs = new URLSearchParams({ filter: st.pfilter });
  if (st.project) qs.set('project_id', st.project);
  if (st.pq) qs.set('q', st.pq);
  let items = [], more = false, today;
  try {
    for (let p = 1; p <= st.ppage; p++) { qs.set('page', p); const d = await apiJson('/api/re/payments?' + qs, { skipCache: true }); items = items.concat(d.items); more = d.more; today = d.today; }
  } catch (e) { box.innerHTML = empty(esc(e.message), '⚠️'); return; }
  if (!box.isConnected) return;
  const edit = can('cases.edit');
  const total = items.reduce((s, x) => s + Number(x.amount), 0);
  box.innerHTML = items.length ? `<div class="meta" style="margin:0 0 6px">${items.length}${more ? '+' : ''} دفعة · الإجمالي ${money(total)}</div>
    <div class="cti-table-wrap"><table class="cti-table re-table">
    <thead><tr>${edit ? '<th><input type="checkbox" id="y-all" aria-label="اختار الكل" style="width:auto"></th>' : ''}<th>الاستحقاق</th><th>المبلغ</th><th>الحالة</th><th>الوحدة / المشتري</th><th>الشيك</th></tr></thead>
    <tbody>${items.map(x => {
      const late = x.status === 'pending' && x.due_date < today;
      return `<tr data-unit="${x.unit_id}" style="cursor:pointer">
      ${edit ? `<td><input type="checkbox" data-sel="${x.id}" ${x.case_id ? 'disabled' : ''} aria-label="اختيار" style="width:auto"></td>` : ''}
      <td>${esc(x.due_date)}${late ? '<div style="color:#B54708;font-size:12px;font-weight:700">⏰ متأخر</div>' : ''}</td>
      <td><b>${money(x.amount)}</b><div class="meta" style="margin:0">${esc(payKindOf(x.kind).label)}</div></td>
      <td>${badge(payStatusOf(x.status))}${x.case_id ? `<div class="meta" style="margin:0">⚖️ ${esc(x.case_number || 'قضية #' + x.case_id)}</div>` : ''}</td>
      <td><b>${esc(x.code)}</b>${x.building ? ' · ' + esc(x.building) : ''} <span class="meta" style="margin:0">${esc(x.project_name)}</span><div>${esc(x.buyer_name || '—')}</div></td>
      <td>${esc(x.cheque_no || '—')}${x.bank ? `<div class="meta" style="margin:0">${esc(x.bank)}</div>` : ''}</td></tr>`;
    }).join('')}</tbody></table></div>
    ${more ? '<button class="ghost" id="y-more" style="margin-top:10px;width:100%">عرض المزيد</button>' : ''}
    <div id="y-export" style="margin-top:10px"></div>`
    : empty('مفيش دفعات هنا', '🧾');
  box.querySelectorAll('tr[data-unit]').forEach(tr => tr.addEventListener('click', e => { if (e.target.closest('input')) return; openUnit(Number(tr.dataset.unit)); }));
  box.querySelector('#y-more')?.addEventListener('click', () => { st.ppage++; loadPayments(body); });
  const sel = () => [...box.querySelectorAll('[data-sel]:checked')].map(c => Number(c.dataset.sel));
  const paintBulk = () => {
    const ids = sel();
    bulk.hidden = !ids.length;
    if (!ids.length) return;
    const chosen = items.filter(x => ids.includes(x.id));
    const bounced = chosen.filter(x => x.status === 'bounced' && !x.case_id).length;
    bulk.innerHTML = `<b>${ids.length} مختار (${money(chosen.reduce((s, x) => s + Number(x.amount), 0))})</b>
      <button class="btn btn-sm" data-bulk="paid">✓ اتحصّل</button>
      <button class="ghost btn-sm" data-bulk="bounced" style="color:#B42318">⛔ ارتد</button>
      ${bounced && can('cases.create') ? `<button class="btn btn-primary btn-sm" data-bulk="cases">⚖️ افتح قضايا (${bounced} شيك مرتد)</button>` : ''}`;
    bulk.querySelectorAll('[data-bulk]').forEach(b => b.addEventListener('click', async () => {
      const act = b.dataset.bulk;
      if (act === 'cases') return makeCases(ids, () => paint());
      let reason = null;
      if (act === 'bounced') { reason = prompt('سبب الارتداد (اختياري):', 'لا يوجد رصيد'); if (reason === null) return; }
      try {
        const r = await apiJson('/api/re/payments/status', { method: 'POST', body: JSON.stringify({ ids, status: act, bounce_reason: reason || undefined }) });
        toast(`✅ اتحدّث ${r.updated}`, 'ok'); paint();
      } catch (e) { toast('⚠️ ' + e.message, 'bad'); }
    }));
  };
  box.querySelectorAll('[data-sel]').forEach(c => c.addEventListener('change', paintBulk));
  box.querySelector('#y-all')?.addEventListener('change', e => { box.querySelectorAll('[data-sel]:not(:disabled)').forEach(c => { c.checked = e.target.checked; }); paintBulk(); });
  if (items.length && can('export.use')) {
    const { mountExportMenu } = await import('../exporter.js');
    const label = PAY_FILTERS.find(f => f.id === st.pfilter)?.label || '';
    mountExportMenu(box.querySelector('#y-export'), () => ({
      title: `الشيكات والأقساط — ${label}`,
      blocks: [{ type: 'table', columns: [
        { key: 'due_date', label: 'الاستحقاق', type: 'date' }, { key: 'project_name', label: 'المشروع' }, { key: 'code', label: 'الوحدة' },
        { key: 'buyer_name', label: 'المشتري' }, { key: 'buyer_phone', label: 'الموبايل' }, { key: 'amount', label: 'المبلغ', type: 'money' },
        { key: 'cheque_no', label: 'رقم الشيك' }, { key: 'bank', label: 'البنك' }, { key: 'status_label', label: 'الحالة' },
      ], rows: items.map(x => ({ ...x, status_label: payStatusOf(x.status).label })), totals: { amount: total } }],
    }), { filename: 'الشيكات-والأقساط' });
  }
}

async function makeCases(ids, onDone) {
  const ov = modal('re-cases', '⚖️ قضايا الشيكات المرتدة', `
    <p style="margin:0 0 8px;line-height:1.8">هيتفتح <b>قضية لكل مشتري</b> فيها كل شيكاته المرتدة اللي اخترتها، والموكل هو الشركة المالكة للمشروع، والخصم هو المشتري، وقيمة المطالبة مجموع الشيكات.</p>
    <div class="row">
      <div><label>المحكمة (اختياري)</label><input id="c-court" maxlength="120" placeholder="محكمة جنح ..."></div>
      <div><label>نوع القضية</label><input id="c-type" maxlength="60" placeholder="شيكات وإيصالات أمانة"></div>
    </div>
    <div class="meta" style="font-size:12.5px">⚠️ راجع كل قضية بعد ما تتفتح (رقمها والمحكمة وأول جلسة). والصيغ («إنذار بسداد قيمة شيك» و«بلاغ شيك بدون رصيد») جاهزة من ملف الوحدة.</div>
    <div style="display:flex;gap:8px;margin-top:12px"><button class="btn btn-primary" id="c-go">افتح القضايا</button><button class="ghost" data-close>إلغاء</button></div>`);
  ov.querySelector('#c-go').addEventListener('click', async ev => {
    ev.currentTarget.disabled = true;
    try {
      const r = await apiJson('/api/re/cases', { method: 'POST', body: JSON.stringify({ payment_ids: ids, court: ov.querySelector('#c-court').value.trim() || null, case_type: ov.querySelector('#c-type').value.trim() || null }) });
      toast(`⚖️ اتفتحت ${r.created.length} قضية (${r.cheques} شيك)${r.skipped ? ` — ${r.skipped} اتساب (مش مرتد أو ليه قضية)` : ''}`, 'ok');
      ov.remove(); document.getElementById('re-unit')?.remove(); onDone?.();
    } catch (e) { toast('⚠️ ' + e.message, 'bad'); ev.currentTarget.disabled = false; }
  });
}

// ======================= الصيغ المتعبّية =======================
function partyValues(d) {
  const u = d.unit;
  return {
    p1_name: d.project.client_name || '', p2_name: u.buyer_name || '', p2_id: u.buyer_national_id || '', p2_address: u.buyer_address || '',
    unit: `الوحدة رقم ${u.code}${u.building ? ' بالمبنى ' + u.building : ''}${u.floor ? ' بالدور ' + u.floor : ''}${u.area ? ' بمساحة ' + u.area + ' م²' : ''} بمشروع ${d.project.name}${d.project.location ? ' — ' + d.project.location : ''}`,
  };
}
const chequeValues = (d, x) => ({ ...partyValues(d), cheque_no: x.cheque_no || '', bank: x.bank || '', amount: String(x.amount), cheque_date: x.due_date });
function templatePicker(d) {
  const firstBounced = d.payments.find(x => x.status === 'bounced');
  const u = d.unit;
  const list = [
    ['eg-re-reservation', 'استمارة حجز وحدة (عربون)', { ...partyValues(d), price: u.price ? String(u.price) : '' }],
    ['eg-re-sale-installments', 'عقد بيع ابتدائي بالتقسيط', { ...partyValues(d), price: u.price ? String(u.price) : '' }],
    ['eg-re-handover', 'محضر تسليم واستلام وحدة', partyValues(d)],
    ['eg-notice-deliver-unit', 'إنذار بتسليم وحدة مبيعة', partyValues(d)],
    ...(firstBounced ? [
      ['eg-notice-cheque', `إنذار بسداد قيمة شيك (${firstBounced.cheque_no || firstBounced.due_date})`, chequeValues(d, firstBounced)],
      ['eg-cmp-cheque', `بلاغ شيك بدون رصيد (${firstBounced.cheque_no || firstBounced.due_date})`, chequeValues(d, firstBounced)],
    ] : []),
    ['eg-claim-rescind-sale', 'صحيفة فسخ عقد بيع لعدم سداد الثمن', partyValues(d)],
  ];
  const ov = modal('re-tplp', '📝 صيغة متعبّية من بيانات الوحدة', `
    <div class="meta" style="margin:0 0 8px">بيانات المشروع والمشتري والشيك بتتملي لوحدها، والباقي بتكمّله قبل الحفظ أو الطباعة.</div>
    <div style="display:grid;gap:8px">${list.map(([id, label], i) => `<button class="ghost" data-i="${i}" style="text-align:start">📄 ${esc(label)}</button>`).join('')}</div>`);
  ov.querySelectorAll('[data-i]').forEach(b => b.addEventListener('click', () => { const [id, , values] = list[Number(b.dataset.i)]; ov.remove(); openTemplate(id, values); }));
}
async function openTemplate(id, values) {
  const ov = modal('re-tpl', '📝 الصيغة', skeleton(5), true);
  const box = ov.querySelector('.rq-body');
  const [{ mountTemplates }, { saveDocDialog }] = await Promise.all([import('../doc-templates.js'), import('../doc-studio.js')]);
  box.innerHTML = '';
  mountTemplates(box, { onSave: saveDocDialog, start: { id, values } });
}

// ======================= استيراد Excel =======================
function importDialog(onDone) {
  const ov = modal('re-imp', '📥 استيراد وحدات من Excel', `
    <div class="row">
      <div><label>المشروع *</label><select id="i-proj">${projectOptions(st.project, '')}</select></div>
      <div><label>الملف (xlsx / xls / csv)</label><input type="file" id="i-file" accept=".xlsx,.xls,.csv"></div>
    </div>
    <div class="meta" style="font-size:12.5px">الأعمدة اللي بنفهمها: ${UNIT_IMPORT_FIELDS.map(f => f.label).join('، ')}. الوحدة الموجودة قبل كده في المشروع بتتساب. الأقساط بتتعمل بعدين من ملف كل وحدة.</div>
    <div id="i-out" style="margin-top:10px"></div>`, true);
  let units = [];
  ov.querySelector('#i-file').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    const out = ov.querySelector('#i-out');
    out.innerHTML = skeleton(3);
    try {
      const { ensureXlsx } = await import('../exporter.js');
      const XLSX = await ensureXlsx();
      const wb = /\.csv$/i.test(f.name) ? XLSX.read(await f.text(), { type: 'string', raw: true }) : XLSX.read(await f.arrayBuffer(), { type: 'array' });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
      if (rows.length < 2) throw new Error('الملف فاضي');
      if (rows.length > 2001) throw new Error('أقصى حاجة 2000 وحدة في الملف');
      const map = detectUnitColumns(rows[0].map(String));
      if (map.code === undefined) throw new Error('مش لاقي عمود «رقم الوحدة» في أول صف');
      const r = rowsToUnits(rows.slice(1), map);
      units = r.units;
      const hard = r.problems.filter(p => !p.soft);
      out.innerHTML = `<b>${units.length} وحدة جاهزة</b>${hard.length ? ` · <span style="color:#B42318">${hard.length} صف فيه مشكلة واتساب</span>` : ''}
        <div class="meta" style="margin:4px 0">الأعمدة اللي اتعرفت: ${UNIT_IMPORT_FIELDS.filter(x => map[x.k] !== undefined).map(x => x.label).join('، ')}</div>
        ${r.problems.length ? `<ul class="meta" style="max-height:120px;overflow:auto;margin:4px 0">${r.problems.slice(0, 50).map(p => `<li>صف ${p.row}: ${esc(p.msg)}</li>`).join('')}</ul>` : ''}
        <div class="cti-table-wrap"><table class="cti-table"><thead><tr><th>الوحدة</th><th>المبنى</th><th>السعر</th><th>المشتري</th><th>الحالة</th></tr></thead>
        <tbody>${units.slice(0, 8).map(u => `<tr><td>${esc(u.code)}</td><td>${esc(u.building || '')}</td><td>${money(u.price)}</td><td>${esc(u.buyer_name || '')}</td><td>${esc(unitStatusOf(u.status).label)}</td></tr>`).join('')}</tbody></table></div>
        ${units.length ? `<button class="btn btn-primary" id="i-go" style="margin-top:10px">استيراد ${units.length} وحدة</button>` : ''}`;
      out.querySelector('#i-go')?.addEventListener('click', go);
    } catch (err) { out.innerHTML = `<div class="status bad">${esc(err.message)}</div>`; }
  });
  async function go(ev) {
    const pid = ov.querySelector('#i-proj').value;
    if (!pid) return toast('اختار المشروع', 'bad');
    ev.currentTarget.disabled = true;
    const batch = `reimp_${crypto.randomUUID().slice(0, 12)}`;
    let created = 0, skipped = 0, errors = 0;
    const out = ov.querySelector('#i-out');
    try {
      for (let i = 0; i < units.length; i += 200) {
        out.querySelector('#i-go').textContent = `⏳ ${Math.min(i + 200, units.length)} / ${units.length}`;
        const r = await apiJson('/api/re/units/import', { method: 'POST', body: JSON.stringify({ project_id: pid, batch, units: units.slice(i, i + 200) }) });
        created += r.created; skipped += r.skipped.length; errors += r.errors.length;
      }
      out.innerHTML = `<div class="card" style="border-inline-start:4px solid #067647">✅ اتضاف ${created} وحدة${skipped ? ` · ${skipped} كانت موجودة واتسابت` : ''}${errors ? ` · ${errors} فيها مشكلة` : ''}
        ${created && can('cases.delete') ? '<div style="margin-top:8px"><button class="ghost btn-sm" id="i-undo">↩ تراجع عن الاستيراد ده</button></div>' : ''}</div>`;
      out.querySelector('#i-undo')?.addEventListener('click', async () => {
        if (!confirm('تمسح الوحدات اللي اتضافت دلوقتي؟ (اللي اتسجل عليها أقساط بتفضل)')) return;
        try { const r = await apiJson(`/api/re/units/import/${batch}`, { method: 'DELETE' }); toast(`↩ اتشال ${r.removed} وحدة`, 'ok'); ov.remove(); onDone?.(); } catch (e) { toast('⚠️ ' + e.message, 'bad'); }
      });
      st.project = pid; onDone?.();
    } catch (e) { toast('⚠️ ' + e.message + (created ? ` — اتضاف ${created} قبل المشكلة` : ''), 'bad'); }
  }
}

// ======================= التقرير =======================
async function reportTab(body) {
  body.innerHTML = `<div class="card"><div class="row"><div><select id="r-proj" aria-label="المشروع">${projectOptions(st.project)}</select></div></div><div id="r-out" style="margin-top:10px">${skeleton(4)}</div></div>`;
  body.querySelector('#r-proj').addEventListener('change', e => { st.project = e.target.value; reportTab(body); });
  let d;
  try { d = await apiJson('/api/re/report' + (st.project ? `?project_id=${st.project}` : ''), { skipCache: true }); }
  catch (e) { body.querySelector('#r-out').innerHTML = empty(esc(e.message), '⚠️'); return; }
  const out = body.querySelector('#r-out');
  if (!out) return;
  if (!d.projects.length) { out.innerHTML = empty('مفيش مشروعات', '📊'); return; }
  const sum = k => d.projects.reduce((s, p) => s + Number(p[k] || 0), 0);
  const card = (v, l, c = '') => `<div class="card" style="text-align:center;padding:10px"><div style="font-size:18px;font-weight:800;${c}">${v}</div><div class="meta" style="margin:0">${l}</div></div>`;
  const cols = [
    { key: 'name', label: 'المشروع' }, { key: 'units_total', label: 'الوحدات', type: 'number' }, { key: 'sold_n', label: 'مباعة/اتسلمت', type: 'number' },
    { key: 'sold_value', label: 'قيمة المبيعات', type: 'money' }, { key: 'collected', label: 'اتحصّل', type: 'money' }, { key: 'outstanding', label: 'باقي', type: 'money' },
    { key: 'overdue_amount', label: 'متأخر', type: 'money' }, { key: 'bounced_amount', label: 'مرتد', type: 'money' }, { key: 'bounced_txt', label: 'شيكات مرتدة (عليها قضايا)' },
    { key: 'pct', label: '% التحصيل' },
  ];
  const rows = d.projects.map(p => ({ ...p, sold_n: p.units.sold + p.units.delivered, bounced_txt: `${p.bounced} (${p.bounced_cased})`, pct: p.collection_pct == null ? '—' : p.collection_pct + '%' }));
  const cell = (r, c) => (c.type === 'money' ? money(r[c.key]) : esc(r[c.key] ?? '—'));
  out.innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px">
      ${card(money(sum('collected')), 'اتحصّل', 'color:#067647')}${card(money(sum('outstanding')), 'باقي')}
      ${card(money(sum('overdue_amount')), 'متأخر', 'color:#B54708')}${card(money(sum('bounced_amount')), 'مرتد', 'color:#B42318')}
    </div>
    <h4 style="margin:14px 0 6px">أعمار المتأخرات</h4>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">${card(money(d.aging.d30), 'لحد 30 يوم')}${card(money(d.aging.d90), '31 – 90 يوم')}${card(money(d.aging.d90plus), 'أكتر من 90 يوم', 'color:#B42318')}</div>
    <h4 style="margin:14px 0 6px">حسب المشروع</h4>
    <div class="cti-table-wrap"><table class="cti-table"><thead><tr>${cols.map(c => `<th>${c.label}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr>${cols.map(c => `<td>${cell(r, c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <div id="r-export" style="margin-top:12px"></div>`;
  if (can('export.use')) {
    const { mountExportMenu } = await import('../exporter.js');
    mountExportMenu(out.querySelector('#r-export'), () => ({
      title: `تقرير المشروعات العقارية — ${d.today}`,
      blocks: [
        { type: 'kv', heading: 'أعمار المتأخرات', pairs: [['لحد 30 يوم', d.aging.d30, 'money'], ['31 – 90 يوم', d.aging.d90, 'money'], ['أكتر من 90 يوم', d.aging.d90plus, 'money']] },
        { type: 'table', heading: 'حسب المشروع', columns: cols, rows },
      ],
    }), { filename: 'تقرير-المشروعات' });
  }
}

function modal(id, title, html, wide = false) {
  document.getElementById(id)?.remove();
  const overlay = document.createElement('div');
  overlay.id = id;
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="${id}-h" style="max-width:${wide ? 900 : 720}px;max-height:90vh;overflow:auto">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
      <h3 id="${id}-h" style="margin:0">${title}</h3><button class="icon-btn" data-close aria-label="قفل">✕</button>
    </div><div class="rq-body">${html}</div></div>`;
  document.body.appendChild(overlay);
  const onKey = e => { if (e.key === 'Escape' && document.querySelector('.modal-overlay.show:last-of-type') === overlay) { overlay.remove(); document.removeEventListener('keydown', onKey); } };
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('click', e => { if (e.target === overlay || e.target.closest('[data-close]')?.closest('.modal-overlay') === overlay) { overlay.remove(); document.removeEventListener('keydown', onKey); } });
  return overlay;
}
