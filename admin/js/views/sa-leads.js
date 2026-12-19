// admin/js/views/sa-leads.js
// 📥 العملاء المحتملين: استيراد من Excel/CSV بخطوات (اختيار الملف ← ربط الأعمدة ← تقرير قبل الاستيراد ← توزيع على الفريق)
// ومتابعتهم: مكالمات، واتساب، نتايج، ملاحظات، ومواعيد متابعة.

import { saApiJson } from '../api.js';
import { esc, toast, fmtDate } from '../ui.js';
import { toExcel } from '../exporter.js';

const XLSX_URL = 'https://cdn.sheetjs.com/xlsx-0.20.2/package/dist/xlsx.full.min.js';
async function ensureXlsx() {
  if (window.XLSX) return window.XLSX;
  await new Promise((res, rej) => { const s = document.createElement('script'); s.src = XLSX_URL; s.onload = res; s.onerror = () => rej(new Error('تعذّر تحميل مكتبة Excel، تأكد من الإنترنت')); document.head.appendChild(s); });
  return window.XLSX;
}

const FIELDS = [
  ['name', 'الاسم', /اسم|name|عميل|client/i],
  ['phone', 'الموبايل', /موبايل|جوال|تليفون|هاتف|رقم|واتس|phone|mobile|tel|whats/i],
  ['email', 'الإيميل', /ايميل|إيميل|بريد|mail/i],
  ['company', 'المكتب / الشركة', /مكتب|شركة|company|office|firm/i],
  ['city', 'المدينة', /مدينة|محافظة|city|region|منطقة/i],
  ['country', 'الدولة', /دولة|country/i],
  ['source', 'المصدر', /مصدر|source/i],
  ['note', 'ملاحظات', /ملاحظ|note|comment|تعليق/i],
];
const ST_ICON = { new: '🆕', contacted: '📞', interested: '🔥', callback: '⏰', not_interested: '🚫', wrong_number: '❌', won: '✅' };
// صيغة دولية جاهزة للاتصال والواتساب: +20… / +966…
const e164 = (phone, country) => {
  const t = String(phone || '').trim(); if (!t) return '';
  const d = t.replace(/\D/g, '');
  if (t.startsWith('+')) return '+' + d;
  if (country === 'SA' || /^966/.test(d)) return '+' + (d.startsWith('966') ? d : '966' + d.replace(/^0/, ''));
  if (/^20\d{10}$/.test(d)) return '+' + d;
  return '+20' + d.replace(/^0/, '');
};
const waLink = (phone, text = '', country) => {
  const n = e164(phone, country).replace('+', '');
  return n ? `https://wa.me/${n}${text ? '?text=' + encodeURIComponent(text) : ''}` : '';
};

// ---------- فهم أعمدة الملف تلقائياً: من العناوين ومن شكل البيانات (حتى من غير عناوين) ----------
const AR2EN = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };
const lat = (v) => String(v ?? '').replace(/[٠-٩۰-۹]/g, c => AR2EN[c]);
const isPhoneish = (v) => { const t = lat(v).trim(); if (!t) return false; if (/^\d(\.\d+)?e\+?\d+$/i.test(t)) return true; if (/[A-Za-z؀-ۿ@]/.test(t.replace(/^\+/, ''))) return false; const d = t.replace(/\D/g, ''); return d.length >= 9 && d.length <= 15; };
const isEmailish = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v ?? '').trim());
const isNameish = (v) => { const t = String(v ?? '').trim(); return /^[؀-ۿa-zA-Z][؀-ۿa-zA-Z .'-]{2,59}$/.test(t) && /\s/.test(t); };
const isCompanyish = (v) => /مكتب|شركة|للمحاماة|محاماة|مؤسسة|office|law|firm|company/i.test(String(v ?? ''));
const ratio = (vals, fn) => { const f = vals.filter(v => String(v ?? '').trim()); return f.length ? f.filter(fn).length / f.length : 0; };
const HDR_COMPANY = /مكتب|شركة|company|office|firm/i;

function detectColumns(rowsIn) {
  // صف العناوين الحقيقي ممكن يكون تحت عنوان الملف/صفوف فاضية: نختار أكتر صف فيه كلمات عناوين معروفة
  let hdrAt = 0, bestScore = 0;
  rowsIn.slice(0, 10).forEach((r, i) => {
    const score = r.filter(c => FIELDS.some(([, , re]) => re.test(String(c ?? '').trim())) && !isPhoneish(c) && !isEmailish(c)).length;
    if (score > bestScore) { bestScore = score; hdrAt = i; }
  });
  const rows = bestScore >= 2 ? rowsIn.slice(hdrAt) : rowsIn;
  const width = Math.max(...rows.map(r => r.length));
  const norm = rows.map(r => Array.from({ length: width }, (_, i) => String(r[i] ?? '').trim()));
  // لو أول صف فيه رقم/إيميل فهو بيانات مش عناوين
  const first = norm[0];
  const headerless = first.some(c => isPhoneish(c) || isEmailish(c));
  const headers = headerless ? first.map((_, i) => 'عمود ' + (i + 1)) : first;
  const data = headerless ? norm : norm.slice(1);
  const sample = data.slice(0, 40);
  const col = (i) => sample.map(r => r[i]);
  const map = {}, used = new Set();
  const take = (k, i) => { if (i >= 0 && !used.has(i)) { map[k] = String(i); used.add(i); return true; } return false; };
  const byHeader = (k, re, not) => headers.findIndex((h, i) => !headerless && !used.has(i) && re.test(h) && !(not && not.test(h)));
  const best = (fn, min) => { let bi = -1, br = min; headers.forEach((_, i) => { if (used.has(i)) return; const r = ratio(col(i), fn); if (r > br) { br = r; bi = i; } }); return bi; };
  // الموبايل والإيميل: عنوان واضح ويطابق المحتوى، وإلا من المحتوى
  const hp = byHeader('phone', /موبايل|جوال|تليفون|هاتف|رقم|واتس|phone|mobile|tel|whats|cell/i);
  take('phone', hp >= 0 && ratio(col(hp), isPhoneish) >= 0.4 ? hp : best(isPhoneish, 0.6));
  const he = byHeader('email', /ايميل|إيميل|بريد|mail/i);
  take('email', he >= 0 && ratio(col(he), isEmailish) >= 0.3 ? he : best(isEmailish, 0.6));
  take('company', byHeader('company', HDR_COMPANY));
  take('name', byHeader('name', /اسم|name|عميل|client|الأستاذ|الاستاذ/i, HDR_COMPANY));
  if (map.name == null) take('name', best(isNameish, 0.5));
  if (map.company == null) { const ci = best(isCompanyish, 0.4); if (ci >= 0) take('company', ci); }
  take('city', byHeader('city', /مدينة|محافظة|city|region|منطقة|منطقه/i));
  take('country', byHeader('country', /دولة|country|بلد/i));
  take('source', byHeader('source', /مصدر|source/i));
  take('note', byHeader('note', /ملاحظ|note|comment|تعليق/i));
  const isSerial = (i) => /^(م|ت|#|no\.?|id|مسلسل|serial|sr\.?|n)$/i.test(headers[i]) || (data.length > 2 && data.every((r, j) => Number(lat(r[i])) === j + 1));
  const extras = headers.map((_, i) => i).filter(i => !used.has(i) && !isSerial(i) && ratio(data.map(r => r[i]), v => !!String(v).trim()) > 0 && data.filter(r => String(r[i] ?? '').trim()).length / data.length >= 0.2);
  return { headers, data, map, headerless, extras, confident: map.phone != null || map.email != null, skippedRows: rowsIn.length - rows.length };
}

// ---------- اختيار الموظفين وأعداد التوزيع (بالتساوي أو أعداد مختلفة) ----------
const newAlloc = () => ({ mode: 'equal', picked: new Set(), counts: {} });
function allocHtml(agents, st, total) {
  return `<div class="adm-chips">${agents.map(a => `<button type="button" class="adm-chip ${st.picked.has(a.id) ? 'on' : ''}" data-ag="${a.id}">${esc(a.full_name)}</button>`).join('') || '<span class="meta">مفيش موظفين</span>'}</div>
    ${st.picked.size ? `<div class="adm-seg" style="margin:8px 0"><button type="button" class="adm-chip ${st.mode === 'equal' ? 'on' : ''}" data-mode="equal">بالتساوي</button><button type="button" class="adm-chip ${st.mode === 'custom' ? 'on' : ''}" data-mode="custom">أعداد مختلفة</button></div>` : ''}
    ${st.mode === 'custom' && st.picked.size ? `<div class="adm-alloc">${agents.filter(a => st.picked.has(a.id)).map(a => `<label><span>${esc(a.full_name)}</span><input type="number" min="0" max="${total}" class="input" data-cnt="${a.id}" value="${st.counts[a.id] ?? ''}" placeholder="0"></label>`).join('')}</div>` : ''}
    <p class="meta" data-sum style="margin:6px 0 0"></p>`;
}
function allocSum(st, total) {
  if (!st.picked.size) return { text: 'من غير توزيع: بيفضلوا مش متوزّعين وتوزعهم بعدين.', bad: false, ok: true };
  if (st.mode === 'equal') return { text: `كل موظف هياخد ~${Math.ceil(total / st.picked.size)} عميل`, bad: false, ok: true };
  const sum = [...st.picked].reduce((t, id) => t + (Number(st.counts[id]) || 0), 0);
  if (sum > total) return { text: `⚠️ المجموع ${sum} أكبر من ${total}`, bad: true, ok: false };
  if (!sum) return { text: 'اكتب عدد لكل موظف', bad: true, ok: false };
  return { text: `موزّع ${sum} من ${total}${total - sum ? ` · الباقي ${total - sum} هيفضل من غير توزيع` : ''}`, bad: false, ok: true };
}
function bindAlloc(root, agents, st, total, redraw) {
  const paint = () => { const r = allocSum(st, total), el = root.querySelector('[data-sum]'); if (el) { el.textContent = r.text; el.style.color = r.bad ? '#F04438' : ''; } };
  root.querySelectorAll('[data-ag]').forEach(c => c.addEventListener('click', () => { const id = Number(c.dataset.ag); st.picked.has(id) ? st.picked.delete(id) : st.picked.add(id); redraw(); }));
  root.querySelectorAll('[data-mode]').forEach(c => c.addEventListener('click', () => { st.mode = c.dataset.mode; redraw(); }));
  root.querySelectorAll('[data-cnt]').forEach(i => i.addEventListener('input', () => { st.counts[i.dataset.cnt] = Math.max(0, Math.floor(Number(i.value) || 0)); paint(); }));
  paint();
}
function allocBody(st, total) {
  if (!st.picked.size) return {};
  if (st.mode === 'custom') return { allocations: [...st.picked].map(id => ({ agent_id: id, count: Number(st.counts[id]) || 0 })).filter(a => a.count > 0) };
  return { agent_ids: [...st.picked] };
}

export async function mountLeads(host, me) {
  const S = { rows: [], total: 0, by_status: {}, statuses: {}, outcomes: {}, channels: {}, can_manage: false, today: '', f: { q: '', status: '', assigned: '', batch: '', due: '' }, sel: new Set(), agents: [], batches: [], offset: 0 };
  host.innerHTML = `
    <div class="section-header" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
      <h3 style="margin:0">📥 العملاء المحتملين</h3>
      <span style="margin-inline-start:auto;display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-ghost btn-sm" data-tpl type="button">⬇️ تحميل نموذج فاضي</button>
        <button class="btn btn-primary btn-sm" data-import type="button" hidden>📤 رفع ملف عملاء (Excel / CSV)</button>
      </span>
    </div>
    <div class="adm-lead-kpis" data-kpis></div>
    <div class="adm-quick" style="margin:10px 0">
      <input class="input" data-f="q" placeholder="بحث بالاسم أو الرقم أو الإيميل…" style="max-width:240px">
      <select class="select" data-f="status" style="max-width:150px"></select>
      <select class="select" data-f="assigned" style="max-width:170px"></select>
      <select class="select" data-f="batch" style="max-width:190px" hidden></select>
      <button class="adm-chip" data-due type="button">🔔 متابعتهم النهارده</button>
    </div>
    <div class="adm-bulk" data-bulk hidden></div>
    <div data-list><div class="skeleton"></div></div>
    <div data-more style="text-align:center;margin-top:10px"></div>
    <div data-batches></div>`;
  const $ = (s) => host.querySelector(s);

  // ---------- تحميل ----------
  async function load(append = false) {
    if (!append) { S.offset = 0; $('[data-list]').innerHTML = '<div class="skeleton"></div>'; }
    const p = new URLSearchParams({ limit: 50, offset: S.offset });
    for (const [k, v] of Object.entries(S.f)) if (v) p.set(k, v);
    try {
      const d = await saApiJson('/api/superadmin/leads?' + p);
      S.statuses = d.statuses; S.outcomes = d.outcomes; S.channels = d.channels; S.can_manage = d.can_manage; S.today = d.today; S.by_status = d.by_status; S.total = d.total;
      S.rows = append ? [...S.rows, ...d.rows] : d.rows;
      draw();
    } catch (e) { $('[data-list]').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }
  async function loadMeta() {
    if (S.can_manage || me.role === 'owner' || (me.permissions || []).some(x => x === 'work.assign' || x === 'team.monitor')) {
      try { S.agents = (await saApiJson('/api/superadmin/team/agents')) || []; } catch {}
      try { S.batches = (await saApiJson('/api/superadmin/leads/batches')) || []; } catch {}
    }
    drawFilters(); drawBatches();
  }

  function drawFilters() {
    const st = $('[data-f="status"]'), as = $('[data-f="assigned"]'), bt = $('[data-f="batch"]');
    st.innerHTML = '<option value="">كل الحالات</option>' + Object.entries(S.statuses).map(([k, l]) => `<option value="${k}" ${S.f.status === k ? 'selected' : ''}>${ST_ICON[k] || ''} ${esc(l)}</option>`).join('');
    as.innerHTML = '<option value="">كل العملاء</option><option value="me">🙋 بتوعي</option>' + (S.can_manage ? '<option value="none">📭 مش متوزّعين</option>' + S.agents.map(a => `<option value="${a.id}">${esc(a.full_name)}</option>`).join('') : '');
    as.value = S.f.assigned;
    bt.hidden = !S.can_manage || !S.batches.length;
    bt.innerHTML = '<option value="">كل الدفعات</option>' + S.batches.map(b => `<option value="${b.id}">${esc(b.filename || 'دفعة')} · ${b.remaining}</option>`).join('');
    bt.value = S.f.batch;
    $('[data-import]').hidden = !(me.role === 'owner' || (me.permissions || []).includes('work.assign'));
  }
  function drawBatches() {
    const box = $('[data-batches]');
    if (!S.can_manage || !S.batches.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<details class="adm-details"><summary>🗂️ دفعات الاستيراد (${S.batches.length})</summary>
      ${S.batches.map(b => `<div class="adm-att-row"><b>${esc(b.filename || 'دفعة')} <small class="meta">${esc(fmtDate(b.created_at))} · ${esc(b.by_name)}</small></b>
        <span>${b.remaining}/${b.total} · مش متوزّع ${b.unassigned} · اشترك ${b.won}
          ${(me.role === 'owner' || (me.permissions || []).includes('work.assign')) ? `<button class="btn btn-ghost btn-sm" data-undo="${b.id}" type="button" title="يشيل اللي ما حدّش اتواصل معاه">↩️ تراجع</button> <button class="btn btn-ghost btn-sm" data-delb="${b.id}" type="button" title="يحذف الدفعة كلها" style="color:#F04438">🗑️ احذف الدفعة</button>` : ''}</span></div>`).join('')}</details>`;
    bindBatchDelete();
    box.querySelectorAll('[data-undo]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm('هيتشال كل عميل في الدفعة دي لسه ما حدّش اتواصل معاه. اللي اتواصلنا معاه بيفضل. تكمّل؟')) return;
      try { const r = await saApiJson(`/api/superadmin/leads/batches/${b.dataset.undo}/undo`, { method: 'POST' }); toast(`↩️ اتشال ${r.removed} وفضل ${r.kept}`, 'ok'); await loadMeta(); load(); }
      catch (e) { toast(e.message, 'bad'); }
    }));
  }

  function bindBatchDelete() {
    $('[data-batches]').querySelectorAll('[data-delb]').forEach(b => b.addEventListener('click', async () => {
      const bt = S.batches.find(x => x.id === Number(b.dataset.delb));
      if (!confirm(`هيتم حذف دفعة «${bt?.filename || ''}» بالكامل (${bt?.remaining || 0} عميل) حتى اللي اتواصلنا معاه، مع سجل التواصل. ما فيش رجوع. تكمّل؟`)) return;
      try { const r = await saApiJson(`/api/superadmin/leads/batches/${b.dataset.delb}/delete`, { method: 'POST' }); toast(`🗑️ اتحذف ${r.removed} عميل`, 'ok'); S.f.batch = ''; await loadMeta(); load(); }
      catch (e) { toast(e.message, 'bad'); }
    }));
  }

  function draw() {
    $('[data-kpis]').innerHTML = Object.entries(S.statuses).map(([k, l]) => `<button type="button" class="adm-lead-kpi ${S.f.status === k ? 'on' : ''}" data-kpi="${k}"><span>${ST_ICON[k] || ''} ${esc(l)}</span><b>${S.by_status[k] || 0}</b></button>`).join('');
    $('[data-kpis]').querySelectorAll('[data-kpi]').forEach(b => b.addEventListener('click', () => { S.f.status = S.f.status === b.dataset.kpi ? '' : b.dataset.kpi; drawFilters(); load(); }));
    $('[data-due]').classList.toggle('on', S.f.due === 'today');
    const list = $('[data-list]');
    list.innerHTML = S.rows.length ? S.rows.map(r => {
      const late = r.next_followup_at && r.next_followup_at <= S.today && !['won', 'not_interested', 'wrong_number'].includes(r.status);
      return `<div class="item adm-lead ${late ? 'is-late' : ''}" data-id="${r.id}">
        <div class="top">
          ${S.can_manage ? `<input type="checkbox" data-sel="${r.id}" ${S.sel.has(r.id) ? 'checked' : ''}>` : ''}
          <span class="name">${esc(r.name || r.company || r.phone || r.email || '—')}</span>
          <span class="badge">${ST_ICON[r.status] || ''} ${esc(S.statuses[r.status] || r.status)}</span>
        </div>
        <div class="meta">${r.company && r.name ? '🏢 ' + esc(r.company) + ' · ' : ''}${r.phone ? `<span dir="ltr" class="mono">${esc(r.phone)}</span>` : ''}${r.email ? ' · ' + esc(r.email) : ''}${r.city ? ' · 📍 ' + esc(r.city) : ''}${r.country === 'SA' ? ' · 🇸🇦' : ''}</div>
        <div class="meta">👤 ${esc(r.agent_name || 'مش متوزّع')}${r.next_followup_at ? ` · 📅 متابعة ${esc(fmtDate(r.next_followup_at))}` : ''}${r.contacts_count ? ` · ${r.contacts_count} تواصل` : ''}${r.last_outcome ? ' · آخر نتيجة: ' + esc(S.outcomes[r.last_outcome] || r.last_outcome) : ''}</div>
        ${r.note ? `<div class="meta" style="color:var(--text)">📝 ${esc(r.note)}</div>` : ''}
        <div class="adm-actions">
          ${r.phone ? `<a class="btn btn-ghost btn-sm" href="tel:${esc(e164(r.phone, r.country))}">📞 اتصل</a><a class="btn btn-sm" href="${esc(waLink(r.phone, '', r.country))}" target="_blank" rel="noopener" style="background:#25D366;border-color:#25D366;color:#fff;text-decoration:none">💬 واتساب</a>` : ''}
          <button class="btn btn-primary btn-sm" data-log="${r.id}" type="button">📝 سجّل نتيجة</button>
          <button class="btn btn-ghost btn-sm" type="button" data-client="lead:${r.id}">📇 ملف العميل</button>
          <button class="btn btn-ghost btn-sm" data-hist="${r.id}" type="button">🕘 السجل</button>
          ${S.can_manage ? `<button class="btn btn-ghost btn-sm" data-rm="${r.id}" type="button" title="حذف">🗑️</button>` : ''}
        </div></div>`;
    }).join('') : '<div class="empty">مفيش عملاء محتملين هنا. استورد ملف Excel عشان تبدأ.</div>';
    $('[data-more]').innerHTML = S.rows.length < S.total ? `<button class="btn btn-ghost" data-load-more type="button">تحميل المزيد (${S.rows.length} من ${S.total})</button>` : (S.total ? `<span class="meta">${S.total} عميل</span>` : '');
    $('[data-load-more]')?.addEventListener('click', () => { S.offset = S.rows.length; load(true); });
    list.querySelectorAll('[data-sel]').forEach(c => c.addEventListener('change', () => { c.checked ? S.sel.add(Number(c.dataset.sel)) : S.sel.delete(Number(c.dataset.sel)); drawBulk(); }));
    list.querySelectorAll('[data-log]').forEach(b => b.addEventListener('click', () => openLog(S.rows.find(r => r.id === Number(b.dataset.log)))));
    list.querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm('حذف العميل ده نهائياً مع سجل تواصله؟')) return;
      try { await saApiJson('/api/superadmin/leads/delete', { method: 'POST', body: JSON.stringify({ lead_ids: [Number(b.dataset.rm)] }) }); toast('🗑️ اتحذف', 'ok'); S.sel.delete(Number(b.dataset.rm)); await loadMeta(); load(); }
      catch (e) { toast(e.message, 'bad'); }
    }));
    list.querySelectorAll('[data-hist]').forEach(b => b.addEventListener('click', () => openHistory(S.rows.find(r => r.id === Number(b.dataset.hist)))));
    drawBulk();
  }

  // ---------- توزيع بالجملة ----------
  const bulkAl = newAlloc();
  function drawBulk() {
    const box = $('[data-bulk]');
    if (!S.can_manage || !S.sel.size) { box.hidden = true; return; }
    box.hidden = false;
    const total = S.sel.size;
    box.innerHTML = `<div style="width:100%"><strong>${total} متحدد</strong>
      <div class="adm-bulk-al">${allocHtml(S.agents, bulkAl, total)}</div></div>
      <input type="date" class="input" data-due-d value="${S.today}" style="max-width:160px">
      <button class="btn btn-primary btn-sm" data-go type="button">📤 وزّع</button>
      <button class="btn btn-ghost btn-sm" data-un type="button">↩️ شيل التوزيع</button>
      <button class="btn btn-sm" data-del type="button" style="background:#F04438;border-color:#F04438;color:#fff">🗑️ احذف</button>
      <button class="btn btn-ghost btn-sm" data-clr type="button">إلغاء</button>`;
    bindAlloc(box, S.agents, bulkAl, total, drawBulk);
    box.querySelector('[data-clr]').onclick = () => { S.sel.clear(); draw(); };
    const run = async (path, body, msg) => {
      try { const r = await saApiJson(path, { method: 'POST', body: JSON.stringify(body) }); toast(msg(r), 'ok'); S.sel.clear(); await loadMeta(); load(); }
      catch (e) { toast(e.message, 'bad'); }
    };
    box.querySelector('[data-go]').onclick = () => {
      if (!bulkAl.picked.size) return toast('اختار موظف واحد على الأقل', 'bad');
      if (!allocSum(bulkAl, total).ok) return toast('راجع الأعداد', 'bad');
      run('/api/superadmin/leads/assign', { lead_ids: [...S.sel], ...allocBody(bulkAl, total), due_at: box.querySelector('[data-due-d]').value }, r => `✅ اتوزّع ${r.assigned} عميل`);
    };
    box.querySelector('[data-un]').onclick = () => { if (confirm('العملاء المحددين هيرجعوا من غير مسؤول. تكمّل؟')) run('/api/superadmin/leads/assign', { lead_ids: [...S.sel], unassign: true }, r => `↩️ اتشال التوزيع عن ${r.unassigned}`); };
    box.querySelector('[data-del]').onclick = () => { if (confirm(`هيتم حذف ${total} عميل نهائياً مع سجل تواصلهم، ومش هتقدر ترجّعهم. تكمّل؟`)) run('/api/superadmin/leads/delete', { lead_ids: [...S.sel] }, r => `🗑️ اتحذف ${r.removed} عميل`); };
  }

  // ---------- تسجيل نتيجة / سجل ----------
  function modal(html, w = 460) {
    document.getElementById('lead-modal')?.remove();
    const md = document.createElement('div'); md.id = 'lead-modal'; md.className = 'modal-overlay show';
    md.innerHTML = `<div class="modal-card" style="max-width:${w}px">${html}</div>`;
    document.body.appendChild(md);
    md.addEventListener('click', (e) => { if (e.target === md || e.target.closest('[data-x]')) md.remove(); });
    return md;
  }
  function openLog(r) {
    const md = modal(`
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 style="margin:0">📝 ${esc(r.name || r.phone || 'عميل')}</h3><button class="icon-btn" data-x>✕</button></div>
      <label class="label">القناة</label>
      <select class="select" data-ch>${Object.entries(S.channels).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select>
      <label class="label" style="margin-top:8px">النتيجة</label>
      <div class="adm-chips" data-outs>${Object.entries(S.outcomes).map(([k, l]) => `<button type="button" class="adm-chip" data-o="${k}">${esc(l)}</button>`).join('')}</div>
      <label class="label" style="margin-top:8px">ملاحظة</label>
      <textarea class="input" data-note rows="3" maxlength="500" placeholder="اللي اتقال في المكالمة…"></textarea>
      <label class="label" style="margin-top:8px">متابعة جاية (اختياري)</label>
      <input type="date" class="input" data-next>
      <button class="btn btn-primary btn-block" data-save type="button" style="margin-top:12px">💾 حفظ</button>`);
    let outcome = '';
    md.querySelectorAll('[data-o]').forEach(b => b.addEventListener('click', () => { outcome = b.dataset.o; md.querySelectorAll('[data-o]').forEach(x => x.classList.toggle('on', x === b)); }));
    md.querySelector('[data-save]').addEventListener('click', async (e) => {
      if (!outcome) return toast('اختار النتيجة', 'bad');
      e.currentTarget.disabled = true;
      try {
        await saApiJson(`/api/superadmin/leads/${r.id}/activity`, { method: 'POST', body: JSON.stringify({ outcome, channel: md.querySelector('[data-ch]').value, note: md.querySelector('[data-note]').value.trim(), next_followup_at: md.querySelector('[data-next]').value || null }) });
        md.remove(); toast('✅ اتسجّلت', 'ok'); load();
      } catch (err) { toast(err.message, 'bad'); e.currentTarget.disabled = false; }
    });
  }
  async function openHistory(r) {
    const md = modal(`<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 style="margin:0">🕘 ${esc(r.name || r.phone || 'عميل')}</h3><button class="icon-btn" data-x>✕</button></div><div data-h><div class="skeleton"></div></div>`);
    try {
      const d = await saApiJson(`/api/superadmin/leads/${r.id}/activities`);
      md.querySelector('[data-h]').innerHTML = d.activities.length ? d.activities.map(a => `<div class="adm-att-row"><b>${esc(d.outcomes[a.outcome] || a.outcome)} · ${esc(d.channels[a.channel] || '')}<div class="meta">${esc(a.agent_name)}${a.note ? ' — ' + esc(a.note) : ''}</div></b><span>${esc(fmtDate(a.created_at))}</span></div>`).join('') : '<div class="empty">لسه مفيش تواصل مسجّل</div>';
    } catch (e) { md.querySelector('[data-h]').textContent = e.message; }
  }

  // ---------- الاستيراد ----------
  async function downloadTemplate() {
    try {
      await toExcel({ title: 'نموذج استيراد العملاء', blocks: [{ type: 'table',
        columns: [['الاسم', 'name'], ['الموبايل', 'phone'], ['الإيميل', 'email'], ['المكتب / الشركة', 'company'], ['المدينة', 'city'], ['الدولة', 'country'], ['ملاحظات', 'note']].map(([label, k]) => ({ label, value: o => o[k] })),
        rows: [{ name: 'أحمد محمد', phone: '01012345678', email: 'ahmed@example.com', company: 'مكتب النور للمحاماة', city: 'القاهرة', country: 'مصر', note: 'مثال: امسحه واكتب عملاءك' }] }] }, 'mowakkil-leads-template');
    } catch (e) { toast(e.message, 'bad'); }
  }

  function openImport() {
    const W = { step: 1, file: null, headers: [], data: [], map: {}, al: newAlloc(), result: null, extras: new Set(), headerless: false };
    const md = modal('', 640);
    const card = md.querySelector('.modal-card');
    const draw = () => {
      if (W.step === 1) {
        card.innerHTML = `<div class="adm-wiz-h"><h3>📥 استيراد عملاء من Excel</h3><button class="icon-btn" data-x>✕</button></div>
          <p class="meta">ارفع ملف Excel أو CSV. الصف الأول لازم يكون عناوين الأعمدة. أقصى 2000 صف في المرة. بنقفل التكرار تلقائياً، وبنستبعد اللي هو عميل عندنا فعلاً.</p>
          <input type="file" data-file accept=".xlsx,.xls,.csv" hidden>
          <div class="adm-drop" data-drop>
            <div style="font-size:34px">📂</div>
            <button class="btn btn-primary" data-pick type="button">📂 اختر ملف Excel من جهازك</button>
            <span class="meta">أو اسحب الملف وسيبه هنا</span>
          </div>
          <p class="meta" style="margin-top:12px">لسه معندكش ملف؟ <button class="btn btn-ghost btn-sm" data-tpl2 type="button">⬇️ حمّل نموذج فاضي تملاه</button> (ده بينزّل ملف بس، مش بيرفع حاجة).</p>`;
        const inp = card.querySelector('[data-file]'), drop = card.querySelector('[data-drop]');
        card.querySelector('[data-x]').onclick = () => md.remove();
        card.querySelector('[data-tpl2]').onclick = downloadTemplate;
        card.querySelector('[data-pick]').addEventListener('click', () => inp.click());
        drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
        drop.addEventListener('dragleave', () => drop.classList.remove('over'));
        drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]); });
        inp.addEventListener('change', () => inp.files[0] && readFile(inp.files[0]));
      } else if (W.step === 2) {
        const opts = (sel) => '<option value="">— ما فيش —</option>' + W.headers.map((h, i) => `<option value="${i}" ${String(sel) === String(i) ? 'selected' : ''}>${esc(h || 'عمود ' + (i + 1))}</option>`).join('');
        card.innerHTML = `<div class="adm-wiz-h"><h3>🔗 ربط الأعمدة</h3><button class="icon-btn" data-x>✕</button></div>
          <p class="meta">${esc(W.file.name)} · ${W.data.length} صف. الأعمدة اتعرّفت تلقائياً. غيّر أي خانة، أو اختار «ما فيش» عشان تشيلها.${W.headerless ? ' <b>(الملف من غير عناوين، فعرفناها من شكل البيانات)</b>' : ''}</p>
          <div class="adm-map">${FIELDS.map(([k, l]) => `<label>${l}${k === 'phone' ? ' (أو الإيميل)' : ''}<select class="select" data-m="${k}">${opts(W.map[k])}</select></label>`).join('')}</div>
          ${extraCols().length ? `<div style="margin:6px 0 10px"><b style="font-size:13px">➕ أعمدة إضافية تتضاف للملاحظات:</b><div class="adm-chips" style="margin-top:6px">${extraCols().map(i => `<button type="button" class="adm-chip ${W.extras.has(i) ? 'on' : ''}" data-ex="${i}">${esc(W.headers[i] || 'عمود ' + (i + 1))}</button>`).join('')}</div></div>` : ''}
          <div class="adm-prev"><table class="adm-table"><thead><tr>${FIELDS.filter(([k]) => W.map[k] !== '' && W.map[k] != null).map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead>
            <tbody>${W.data.slice(0, 4).map(r => `<tr>${FIELDS.filter(([k]) => W.map[k] !== '' && W.map[k] != null).map(([k]) => `<td>${esc(r[W.map[k]] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
          <div class="adm-wiz-f"><button class="btn btn-ghost" data-back type="button">رجوع</button><button class="btn btn-primary" data-next type="button">التالي: فحص الملف ➜</button></div>`;
        card.querySelector('[data-x]').onclick = () => md.remove();
        card.querySelectorAll('[data-m]').forEach(s => s.addEventListener('change', () => { W.map[s.dataset.m] = s.value; W.extras.delete(Number(s.value)); draw(); }));
        card.querySelectorAll('[data-ex]').forEach(b => b.addEventListener('click', () => { const i = Number(b.dataset.ex); W.extras.has(i) ? W.extras.delete(i) : W.extras.add(i); draw(); }));
        card.querySelector('[data-back]').onclick = () => { W.step = 1; draw(); };
        card.querySelector('[data-next]').onclick = check;
      } else if (W.step === 3) {
        const r = W.result;
        card.innerHTML = `<div class="adm-wiz-h"><h3>🔍 تقرير الفحص</h3><button class="icon-btn" data-x>✕</button></div>
          <div class="adm-kpis" style="margin-bottom:10px">
            <div class="adm-kpi"><span>✅ هيتستورد</span><b class="adm-good">${r.ok}</b></div>
            <div class="adm-kpi"><span>🔁 مكرر (موجود قبل كده)</span><b>${r.duplicate_lead + r.duplicate_file}</b></div>
            <div class="adm-kpi"><span>🏢 عميل عندنا فعلاً</span><b>${r.already_customer}</b></div>
            <div class="adm-kpi"><span>⚠️ مش صالح</span><b class="${r.invalid ? 'adm-bad' : ''}">${r.invalid}</b></div>
          </div>
          <div class="meta" style="margin:0 0 8px">🧠 الأعمدة اللي اتعرّفت: ${FIELDS.filter(([k]) => W.map[k] != null && W.map[k] !== '').map(([k, l]) => `${l} ← «${esc(W.headers[W.map[k]] || 'عمود ' + (Number(W.map[k]) + 1))}»`).join(' · ')}${W.extras.size ? ` · + ${W.extras.size} عمود في الملاحظات` : ''} <button class="btn btn-ghost btn-sm" data-edit type="button">✏️ عدّل الأعمدة</button></div>
          ${r.fixed_count ? `<details class="adm-details" open><summary>🔧 اتصلّح ${r.fixed_count} رقم تلقائياً (ناقص صفر / كود دولة…)</summary>${r.fixed.map(f => `<div class="adm-att-row"><b dir="ltr" class="mono">${esc(f.from)}</b><span dir="ltr">← ${esc(f.to)}</span></div>`).join('')}</details>` : ''}
          ${!r.ok ? `<div class="adm-warnbox">⚠️ مفيش صفوف تنفع تتستورد. ${r.already_customer ? `<b>${r.already_customer}</b> منهم عملاء عندنا فعلاً. ` : ''}${r.duplicate_lead ? `<b>${r.duplicate_lead}</b> موجودين قبل كده في العملاء المحتملين. ` : ''}${r.duplicate_file ? `<b>${r.duplicate_file}</b> مكررين جوه الملف. ` : ''}${r.invalid ? `<b>${r.invalid}</b> رقمهم أو إيميلهم مش صالح. ` : ''}لو الأعمدة اتفهمت غلط اضغط «عدّل الأعمدة».</div>` : ''}
          ${r.sample.length ? `<details class="adm-details" ${!r.ok ? 'open' : ''}><summary>أمثلة من المستبعد</summary>${r.sample.map(s => `<div class="adm-att-row"><b>${esc(s.name || s.phone || s.email || '—')}</b><span>${esc({ invalid: s.reason || 'مش صالح', duplicate_file: 'مكرر في الملف', duplicate_lead: 'موجود قبل كده', already_customer: 'عميل عندنا' }[s.state] || s.state)}</span></div>`).join('')}</details>` : ''}
          <label class="label" style="margin-top:12px">وزّعهم على</label>
          <div data-alloc>${allocHtml(S.agents, W.al, r.ok)}</div>
          <label class="label" style="margin-top:8px">أول متابعة</label><input type="date" class="input" data-due value="${S.today}" style="max-width:180px">
          <div class="adm-wiz-f"><button class="btn btn-ghost" data-back type="button">رجوع</button><button class="btn btn-primary" data-go type="button" ${r.ok ? '' : 'disabled'}>📥 استورد ${r.ok} عميل</button></div>`;
        card.querySelector('[data-x]').onclick = () => md.remove();
        bindAlloc(card.querySelector('[data-alloc]'), S.agents, W.al, r.ok, draw);
        card.querySelector('[data-back]').onclick = card.querySelector('[data-edit]').onclick = () => { W.step = 2; draw(); };
        card.querySelector('[data-go]').onclick = doImport;
      } else {
        const r = W.result;
        card.innerHTML = `<div class="adm-wiz-h"><h3>🎉 تم الاستيراد</h3><button class="icon-btn" data-x>✕</button></div>
          <p style="font-size:15px">اتضاف <b>${r.imported}</b> عميل محتمل${Object.keys(r.per || {}).length ? ' واتوزّعوا:' : '.'}</p>
          ${Object.entries(r.per || {}).map(([id, n]) => `<div class="adm-att-row"><b>${esc(S.agents.find(a => a.id === Number(id))?.full_name || '#' + id)}</b><span>${n} عميل</span></div>`).join('')}
          <div class="adm-wiz-f"><button class="btn btn-primary" data-done type="button">تمام</button></div>`;
        card.querySelector('[data-x]').onclick = card.querySelector('[data-done]').onclick = () => { md.remove(); S.f.batch = ''; loadMeta().then(() => load()); };
      }
    };
    const extraCols = () => W.headers.map((_, i) => i).filter(i => !Object.values(W.map).includes(String(i)));
    const readFile = async (file) => {
      if (file.size > 8 * 1024 * 1024) return toast('الملف كبير (أقصى 8 ميجا)', 'bad');
      try {
        const X = await ensureXlsx();
        const buf = await file.arrayBuffer();
        // CSV: نفك الترميز UTF-8 بنفسنا (من غير كده العربي بيبوظ لو الملف من غير BOM)
        const wb = /\.csv$/i.test(file.name) ? X.read(new TextDecoder('utf-8').decode(buf).replace(/^\uFEFF/, ''), { type: 'string' }) : X.read(buf, { type: 'array' });
        const sheets = wb.SheetNames.map(n => X.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: false, defval: '' }).filter(r => r.some(c => String(c).trim())));
        const rows = sheets.sort((a, b) => b.length - a.length)[0] || [];   // أكبر ورقة
        if (rows.length < 2) return toast('الملف فاضي أو من غير صفوف بيانات', 'bad');
        const d = detectColumns(rows);
        W.headers = d.headers; W.data = d.data; W.map = d.map; W.headerless = d.headerless; W.file = file; W.extras = new Set(d.extras);
        if (W.data.length > 2000) return toast(`الملف فيه ${W.data.length} صف، أقصى حاجة 2000. قسّمه.`, 'bad');
        // لو عرفنا الموبايل/الإيميل: نروح على تقرير الفحص على طول (وتقدر تعدّل الأعمدة من هناك)
        if (d.confident) await check(); else { W.step = 2; draw(); toast('ما قدرناش نحدد عمود الموبايل. اختاره يدوياً.', 'bad'); }
      } catch (e) { toast(e.message || 'تعذّرت قراءة الملف', 'bad'); }
    };
    const payload = () => W.data.map(r => {
      const o = {}; FIELDS.forEach(([k]) => { const i = W.map[k]; if (i !== '' && i != null) o[k] = r[i]; });
      // الأعمدة الإضافية بتتضاف للملاحظات بصيغة «العنوان: القيمة»
      const extra = [...W.extras].map(i => r[i] ? `${W.headers[i] || 'عمود ' + (i + 1)}: ${r[i]}` : '').filter(Boolean);
      if (extra.length) o.note = [o.note, ...extra].filter(Boolean).join(' | ');
      return o;
    });
    const check = async () => {
      const noPhone = W.map.phone == null || W.map.phone === '', noMail = W.map.email == null || W.map.email === '';
      if (noPhone && noMail) return toast('اربط عمود الموبايل أو الإيميل الأول', 'bad');
      const b = card.querySelector('[data-next]') || { disabled: false, textContent: '' }; b.disabled = true; b.textContent = '⏳ بيفحص…';
      if (W.step === 1) card.querySelector('[data-drop]')?.insertAdjacentHTML('beforeend', '<span class="meta">⏳ بيحلّل الملف…</span>');
      try { W.result = await saApiJson('/api/superadmin/leads/import', { method: 'POST', body: JSON.stringify({ rows: payload(), preview: true }) }); W.step = 3; draw(); }
      catch (e) { toast(e.message, 'bad'); b.disabled = false; b.textContent = 'التالي: فحص الملف ➜'; if (W.step === 1) { W.step = 2; draw(); } }
    };
    const doImport = async (e) => {
      if (!allocSum(W.al, W.result.ok).ok) return toast('راجع أعداد التوزيع', 'bad');
      const b = e.currentTarget; b.disabled = true; b.textContent = '⏳ بيستورد…';
      try {
        W.result = await saApiJson('/api/superadmin/leads/import', { method: 'POST', body: JSON.stringify({ rows: payload(), filename: W.file.name, ...allocBody(W.al, W.result.ok), due_at: card.querySelector('[data-due]').value }) });
        W.step = 4; draw();
      } catch (err) { toast(err.message, 'bad'); b.disabled = false; b.textContent = 'حاول تاني'; }
    };
    draw();
  }

  // ---------- أحداث ----------
  let t;
  $('[data-f="q"]').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { S.f.q = e.target.value.trim(); load(); }, 300); });
  for (const k of ['status', 'assigned', 'batch']) $(`[data-f="${k}"]`).addEventListener('change', (e) => { S.f[k] = e.target.value; load(); });
  $('[data-due]').addEventListener('click', () => { S.f.due = S.f.due === 'today' ? '' : 'today'; load(); });
  $('[data-tpl]').addEventListener('click', downloadTemplate);
  $('[data-import]').addEventListener('click', openImport);
  await load();
  await loadMeta();
  if (S.can_manage) drawFilters();
}
