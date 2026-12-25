// web/js/contract-import-ui.js
// شاشة استيراد العقود من إكسل/CSV: اختيار الملف ← ربط الأعمدة ← معاينة ومشاكل كل صف ← الحفظ على دفعات ← تراجع.
import { apiJson } from './api.js';
import { esc, toast } from './ui.js';
import { can } from './access.js';
import { typeLabel, statusOf } from './contracts.js';
import {
  CONTRACT_IMPORT_FIELDS, CONTRACT_IMPORT_MAX_ROWS, CONTRACT_IMPORT_CHUNK, detectContractColumns, rowsToContracts,
} from './contract-import.js';

const MAX_FILE_MB = 5;

export function openContractImport(onDone) {
  document.getElementById('ct-import')?.remove();
  const overlay = document.createElement('div');
  overlay.id = 'ct-import';
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="cti-h" style="max-width:820px;max-height:90vh;overflow:auto">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
      <h3 id="cti-h" style="margin:0">📥 استيراد العقود من إكسل</h3><button class="icon-btn" data-close aria-label="قفل">✕</button>
    </div>
    <div class="meta" style="line-height:1.8">ارفع ملف إكسل أو CSV فيه العقود (عنوان العقد إجباري، والباقي اختياري: النوع، الجهة، الطرف التاني، القيمة، البداية، النهاية، التجديد، مدة الإخطار، الحالة).
      هتشوف معاينة ومشاكل كل صف قبل ما حاجة تتحفظ، وتقدر تتراجع عن الاستيراد كله بعدها.</div>
    <div style="margin:10px 0"><input type="file" id="cti-file" accept=".xlsx,.xls,.csv" aria-label="ملف العقود"></div>
    <div id="cti-out"></div>
    <div id="cti-batches" style="margin-top:14px"></div>
  </div>`;
  document.body.appendChild(overlay);
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('click', e => { if (e.target === overlay || e.target.closest('[data-close]')) close(); });
  const out = overlay.querySelector('#cti-out');
  loadBatches(overlay.querySelector('#cti-batches'), onDone);

  overlay.querySelector('#cti-file').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    if (f.size > MAX_FILE_MB * 1024 * 1024) { out.innerHTML = `<div class="warn">⚠️ الملف أكبر من ${MAX_FILE_MB} ميجا — قسّمه على كذا ملف</div>`; return; }
    out.innerHTML = '<div class="meta">⏳ بقرا الملف…</div>';
    let sheets;
    try {
      const { ensureXlsx } = await import('./exporter.js');
      const XLSX = await ensureXlsx();
      // CSV: بنقراه نص خام — عشان «1/2/2026» يفضل يوم/شهر (مصري) وما يتقريش بالطريقة الأمريكية
      const wb = /\.csv$/i.test(f.name)
        ? XLSX.read(await f.text(), { type: 'string', raw: true })
        : XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
      sheets = wb.SheetNames.map(name => ({ name, aoa: XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' }) }))
        .filter(s => s.aoa.some(r => r.some(v => v !== '')));
    } catch (err) { out.innerHTML = `<div class="warn">⚠️ ${esc(err.message || 'الملف ده مش مقروء')}</div>`; return; }
    if (!sheets.length) { out.innerHTML = '<div class="warn">⚠️ الملف فاضي</div>'; return; }
    mapStep(out, sheets, 0, { close, onDone });
  });
}

function mapStep(out, sheets, si, ctx) {
  const aoa = sheets[si].aoa;
  const hi = Math.max(0, aoa.slice(0, 10).findIndex(r => r.filter(v => String(v).trim()).length >= 2));
  const headers = (aoa[hi] || []).map((h, i) => String(h).trim() || `عمود ${i + 1}`);
  const data = aoa.slice(hi + 1).filter(r => r.some(v => v !== '' && v != null));
  if (data.length > CONTRACT_IMPORT_MAX_ROWS) {
    out.innerHTML = `<div class="warn">⚠️ الملف فيه ${data.length} صف — أقصى حاجة ${CONTRACT_IMPORT_MAX_ROWS} في المرة. قسّمه على كذا ملف.</div>`;
    return;
  }
  const map = detectContractColumns(headers);
  const sel = key => `<select data-f="${key}" aria-label="${esc(CONTRACT_IMPORT_FIELDS.find(f => f.key === key).label)}"><option value="">— مش موجود —</option>${headers.map((h, i) => `<option value="${i}" ${map[key] === i ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select>`;
  out.innerHTML = `
    ${sheets.length > 1 ? `<div style="margin-bottom:8px"><label>الشيت</label><select id="cti-sheet">${sheets.map((s, i) => `<option value="${i}" ${i === si ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>` : ''}
    <div class="meta" style="margin-bottom:6px">لقيت ${data.length} صف. راجع ربط الأعمدة (اللي اتعرف لوحده متعلّم):</div>
    <div class="cti-map">
      ${CONTRACT_IMPORT_FIELDS.map(f => `<label class="cti-f ${map[f.key] !== undefined ? 'on' : ''}"><span>${esc(f.label)}</span>${sel(f.key)}</label>`).join('')}
    </div>
    <div id="cti-prev" style="margin-top:12px"></div>`;
  out.querySelector('#cti-sheet')?.addEventListener('change', e => mapStep(out, sheets, Number(e.target.value), ctx));
  const cur = () => {
    const m = {};
    out.querySelectorAll('select[data-f]').forEach(s => { if (s.value !== '') m[s.dataset.f] = Number(s.value); });
    return m;
  };
  const prev = () => previewStep(out.querySelector('#cti-prev'), data, cur(), hi + 2, ctx);
  out.querySelectorAll('select[data-f]').forEach(s => s.addEventListener('change', () => {
    s.closest('.cti-f')?.classList.toggle('on', s.value !== '');
    prev();
  }));
  prev();
}

function previewStep(box, data, map, rowOffset, ctx) {
  if (map.title === undefined) { box.innerHTML = '<div class="warn">⚠️ اختار العمود اللي فيه عنوان العقد</div>'; return; }
  const { records, problems } = rowsToContracts(data, map, { rowOffset });
  const bad = problems.filter(p => p.errors.length);
  const warn = problems.filter(p => !p.errors.length && p.warnings.length);
  const sample = records.slice(0, 15);
  const entities = [...new Set(records.map(r => r.client_name).filter(Boolean))];
  box.innerHTML = `
    <div class="ct-chips" style="margin:0 0 8px">
      <span class="ghost ct-chip" style="color:#067647;font-weight:700">✅ جاهز ${records.length}</span>
      ${bad.length ? `<span class="ghost ct-chip" style="color:#B42318;font-weight:700">⛔ مش هيتسجل ${bad.length}</span>` : ''}
      ${warn.length ? `<span class="ghost ct-chip" style="color:#B54708;font-weight:700">⚠️ فيه تنبيه ${warn.length}</span>` : ''}
    </div>
    ${sample.length ? `<div class="cti-table-wrap"><table class="cti-table">
      <thead><tr><th>صف</th><th>العقد</th><th>النوع</th><th>الطرف التاني</th><th>النهاية</th><th>الحالة</th></tr></thead>
      <tbody>${sample.map(r => `<tr><td>${r.row}</td><td>${esc(r.title)}${r.client_name ? `<div class="meta" style="margin:0">🏢 ${esc(r.client_name)}</div>` : ''}</td><td>${esc(r.contract_type ? typeLabel(r.contract_type) : '—')}</td><td>${esc(r.counterparty || '—')}</td><td>${esc(r.end_date || '—')}${r.auto_renew ? ' 🔁' : ''}</td><td>${esc(statusOf(r.status).label)}</td></tr>`).join('')}</tbody>
    </table></div>${records.length > sample.length ? `<div class="meta">… و${records.length - sample.length} صف كمان</div>` : ''}` : ''}
    ${problems.length ? `<details style="margin-top:8px" ${bad.length ? 'open' : ''}><summary>مشاكل الصفوف (${problems.length})</summary>
      <div style="display:grid;gap:4px;margin-top:6px;max-height:220px;overflow:auto">${problems.slice(0, 300).map(p => `<div class="meta" style="margin:0;color:${p.errors.length ? '#B42318' : '#B54708'}">صف ${p.row}${p.title ? ` («${esc(p.title.slice(0, 40))}»)` : ''}: ${esc([...p.errors, ...p.warnings].join('، '))}</div>`).join('')}</div>
    </details>` : ''}
    ${entities.length && can('clients.create') ? `<label style="display:flex;gap:8px;align-items:center;margin-top:10px;font-size:14px"><input type="checkbox" id="cti-ent" checked style="width:auto"> لو جهة (${entities.length}) مش متسجلة، ضيفها لوحدها</label>` : ''}
    <div class="meta" style="margin-top:6px">العقد اللي متسجل قبل كده بنفس العنوان والطرف التاني وتاريخ النهاية هيتخطّى.</div>
    <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
      <button class="btn btn-primary" id="cti-go" ${records.length ? '' : 'disabled'}>📥 استيراد ${records.length} عقد</button>
      <button class="ghost" data-close>إلغاء</button>
    </div>
    <div id="cti-res" style="margin-top:10px" aria-live="polite"></div>`;
  box.querySelector('#cti-go')?.addEventListener('click', async ev => {
    const btn = ev.currentTarget;
    if (!navigator.onLine) return toast('الاستيراد محتاج نت', 'bad');
    btn.disabled = true;
    box.querySelectorAll('select, input').forEach(x => { x.disabled = true; });
    const res = box.querySelector('#cti-res');
    const createEntities = !!box.querySelector('#cti-ent')?.checked;
    const batch = 'imp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    let created = 0, entitiesCreated = 0; const skipped = []; const unmatched = new Set();
    try {
      for (let i = 0; i < records.length; i += CONTRACT_IMPORT_CHUNK) {
        res.innerHTML = `<div class="meta">⏳ بحفظ… ${Math.min(i, records.length)} من ${records.length}</div>`;
        const r = await apiJson('/api/contracts/import', {
          method: 'POST', body: JSON.stringify({ batch, create_entities: createEntities, records: records.slice(i, i + CONTRACT_IMPORT_CHUNK) }),
        });
        created += r.created || 0; entitiesCreated += r.entities_created || 0;
        skipped.push(...(r.skipped || [])); (r.unmatched_entities || []).forEach(n => unmatched.add(n));
      }
    } catch (e) {
      res.innerHTML = `<div class="warn">⚠️ ${esc(e.message)}${created ? ` — اتحفظ ${created} عقد قبل المشكلة (تقدر تتراجع عنهم تحت)` : ''}</div>`;
      ctx.onDone?.();
      loadBatches(document.querySelector('#cti-batches'), ctx.onDone);
      return;
    }
    toast(`✅ اتستورد ${created} عقد`, 'ok');
    res.innerHTML = `<div class="card" style="border-inline-start:4px solid #067647;padding:10px 12px">
      <b>✅ اتستورد ${created} عقد</b>${entitiesCreated ? ` · اتضاف ${entitiesCreated} جهة` : ''}${skipped.length ? ` · اتخطّى ${skipped.length}` : ''}
      ${skipped.length ? `<div style="display:grid;gap:2px;margin-top:6px;max-height:160px;overflow:auto">${skipped.slice(0, 200).map(s => `<div class="meta" style="margin:0">صف ${s.row ?? '?'}: ${esc(s.reason)}</div>`).join('')}</div>` : ''}
      ${unmatched.size ? `<div class="meta">جهات مش متسجلة (العقود اتسجلت من غير جهة): ${esc([...unmatched].slice(0, 10).join('، '))}</div>` : ''}
      <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
        <button class="btn btn-primary btn-sm" data-close>تمام</button>
        ${created && can('cases.delete') ? `<button class="ghost btn-sm" data-undo="${batch}" style="color:var(--danger)">↩️ تراجع عن الاستيراد ده</button>` : ''}
      </div></div>`;
    res.querySelector('[data-undo]')?.addEventListener('click', () => undo(batch, ctx.onDone, res));
    ctx.onDone?.();
    loadBatches(document.querySelector('#cti-batches'), ctx.onDone);
  });
}

async function undo(batch, onDone, box) {
  if (!confirm('تشيل كل العقود اللي اتستوردت في المرة دي؟ (حتى لو اتعدّلت بعدها — الجهات اللي اتضافت بتفضل)')) return;
  try {
    const r = await apiJson(`/api/contracts/import/${batch}`, { method: 'DELETE' });
    toast(`↩️ اتشال ${r.removed} عقد`, 'ok');
    if (box) box.innerHTML = `<div class="meta">↩️ اتشال ${r.removed} عقد من الاستيراد ده.</div>`;
    onDone?.();
    loadBatches(document.querySelector('#cti-batches'), onDone);
  } catch (e) { toast('⚠️ ' + e.message, 'bad'); }
}

// وقت السيرفر UTC ('2026-12-25 09:41:00') → وقت الجهاز
const localTs = s => {
  const d = new Date(String(s || '').replace(' ', 'T') + 'Z');
  return Number.isNaN(d.getTime()) ? String(s || '').slice(0, 16) : `${d.toLocaleDateString('en-CA')} ${d.toTimeString().slice(0, 5)}`;
};

async function loadBatches(box, onDone) {
  if (!box) return;
  let list = [];
  try { list = await apiJson('/api/contracts/imports', { skipCache: true, silent: true }); } catch { return; }
  if (!Array.isArray(list) || !list.length) { box.innerHTML = ''; return; }
  const canUndo = can('cases.delete');
  box.innerHTML = `<h4 style="margin:0 0 6px">🕘 آخر عمليات الاستيراد</h4>
    <div style="display:grid;gap:6px">${list.map(b => `<div class="item" style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--border-soft)">
      <span class="meta" style="margin:0">${esc(localTs(b.created_at))} · ${Number(b.n)} عقد</span>
      ${canUndo ? `<button class="ghost btn-sm" data-undo="${esc(b.batch)}" style="color:var(--danger)">↩️ تراجع</button>` : ''}
    </div>`).join('')}</div>`;
  box.querySelectorAll('[data-undo]').forEach(b => b.addEventListener('click', () => undo(b.dataset.undo, onDone, null)));
}
