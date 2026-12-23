// web/js/intake-ui.js
// «البداية في دقيقة»: صوّر صحيفة الدعوى أو الرول ← مسودة تراجعها وتحفظها، استيراد من إكسل، وقضية تجريبية تتمسح بزرار.
// الحفظ من هنا بيستخدم نفس APIs الشاشات العادية (نفس الصلاحيات والتنبيهات)، والاستيراد بـ /api/intake/import.
import { apiJson, clearCache } from './api.js';
import { toast, esc, showLimitModal } from './ui.js';
import { IMPORT_FIELDS, detectColumns, rowsToRecords } from './import-map.js';

const CHUNK = 200;

function overlay(title) {
  document.getElementById('intake-modal')?.remove();
  const m = document.createElement('div');
  m.id = 'intake-modal';
  m.className = 'modal-overlay show';
  m.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" style="max-width:760px;width:96vw;max-height:92vh;overflow:auto;text-align:start;padding:18px">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
      <h3 style="margin:0">${esc(title)}</h3><button class="ghost" data-x style="padding:4px 12px">✕ قفل</button>
    </div><div data-body style="margin-top:10px"></div></div>`;
  document.body.appendChild(m);
  const close = () => m.remove();
  m.querySelector('[data-x]').onclick = close;
  m.addEventListener('click', e => { if (e.target === m) close(); });
  return { body: m.querySelector('[data-body]'), close };
}

const done = async (onDone, view = 'cases') => {
  clearCache?.();
  if (onDone) return onDone();
  const { showView } = await import('./router.js');
  showView(view);
};

// ============================================================
// 📷 صوّر الصحيفة أو الرول
// ============================================================
export function openPhotoIntake({ onDone } = {}) {
  const { body, close } = overlay('📷 صوّر صحيفة الدعوى أو الرول');
  body.innerHTML = `
    <p style="font-size:13.5px;line-height:1.8;color:var(--ink-soft);margin:0 0 10px">
      صوّر الصحيفة (كل صفحاتها لو أكتر من صفحة) أو رول الجلسات. البرنامج هيقرا الرقم والسنة والمحكمة والدائرة والخصوم والجلسة،
      و<b>إنت بتراجع كل حاجة قبل الحفظ</b> — مفيش حاجة بتتحفظ لوحدها.</p>
    <label class="primary" style="display:inline-flex;gap:6px;align-items:center;padding:10px 16px;border-radius:10px;cursor:pointer">
      📷 صوّر أو اختار صور / PDF
      <input type="file" id="in-files" accept="image/*,application/pdf" capture="environment" multiple style="display:none">
    </label>
    <div class="meta" style="margin-top:6px">لحد 6 صور. صوّر في نور كويس ومن غير ميل.</div>
    <div id="in-out" style="margin-top:12px"></div>`;
  const out = body.querySelector('#in-out');
  body.querySelector('#in-files').addEventListener('change', async e => {
    const files = [...e.target.files].slice(0, 6);
    if (!files.length) return;
    const fd = new FormData(); files.forEach(f => fd.append('files', f));
    out.innerHTML = `<div class="meta">⏳ بقرا ${files.length > 1 ? files.length + ' صور' : 'الصورة'}… (ممكن ياخد نص دقيقة)</div>`;
    let d;
    try { d = await apiJson('/api/analyze/intake', { method: 'POST', body: fd }); }
    catch (err) { out.innerHTML = `<div class="warn">⚠️ ${esc(err.message)}</div>`; return; }
    if (d.kind === 'roll' || (d.sessions?.length > 1 && !d.case?.court)) return rollReview(out, d, { close, onDone });
    petitionReview(out, d, { close, onDone });
  });
}

const field = (id, label, val = '', type = 'text', extra = '') =>
  `<div><label>${label}</label><input id="${id}" type="${type}" value="${esc(val ?? '')}" ${extra}></div>`;

function warnBox(d) {
  const w = [...(d.warnings || [])];
  if (d.files?.some(f => f.method && /lite/i.test(f.method))) w.push('القراءة اتعملت بالنموذج الخفيف — راجع الأسماء والأرقام على الأصل.');
  return `<div class="warn" style="font-size:13px;margin-bottom:10px">✍️ <b>مسودة — راجعها على الأصل.</b> الذكاء الاصطناعي ممكن يغلط في رقم أو اسم.${w.map(x => `<br>• ${esc(x)}`).join('')}</div>`;
}

function petitionReview(out, d, { close, onDone }) {
  const c = d.case || {};
  const parties = [...(c.plaintiffs || []).map(n => ['p', n]), ...(c.defendants || []).map(n => ['d', n])];
  out.innerHTML = `${warnBox(d)}
    <div class="row" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px">
      ${field('pv-num', 'رقم القضية', c.case_number, 'text', 'placeholder="1234 لسنة 2026"')}
      ${field('pv-court', 'المحكمة والدائرة', [c.court, c.circuit && !String(c.court).includes('دائر') ? 'الدائرة ' + c.circuit : ''].filter(Boolean).join(' — '))}
      ${field('pv-degree', 'الدرجة', c.degree)}
      ${field('pv-type', 'نوع القضية', c.case_type)}
      ${field('pv-date', 'الجلسة الجاية', c.session_date, 'date')}
      ${field('pv-time', 'الساعة', c.session_time, 'time')}
    </div>
    <div style="margin-top:8px"><label>الموضوع</label><textarea id="pv-subject" rows="2">${esc(c.subject || '')}</textarea></div>
    <div style="margin-top:8px"><label>الموكل (اختار من الأطراف أو اكتب اسم)</label>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">${parties.map(([side, n], i) => `<button class="ghost" data-party="${i}" style="padding:4px 10px;font-size:12.5px">${side === 'p' ? 'مدعي' : 'مدعى عليه'}: ${esc(n)}</button>`).join('') || '<span class="meta">الأطراف مش ظاهرة</span>'}</div>
      <div class="row" style="grid-template-columns:2fr 1fr 1fr;gap:8px">
        ${field('pv-client', 'اسم الموكل', c.plaintiffs?.[0] || '')}
        <div><label>صفته</label><select id="pv-role"><option value="مدعي">مدعي</option><option value="مدعى عليه">مدعى عليه</option></select></div>
        ${field('pv-phone', 'موبايله (اختياري)', c.client_phone)}
      </div>
      ${field('pv-opp', 'الخصم', (c.defendants || []).join('، '))}
    </div>
    <details style="margin-top:8px"><summary class="meta" style="cursor:pointer">النص اللي اتقري من الصورة</summary><pre style="white-space:pre-wrap;font-size:12px;max-height:200px;overflow:auto">${esc(d.text || '')}</pre></details>
    <div style="display:flex;gap:8px;margin-top:12px"><button class="primary" id="pv-save">💾 احفظ القضية</button><button class="ghost" id="pv-cancel">إلغاء</button></div>`;
  const $ = s => out.querySelector(s);
  out.querySelectorAll('[data-party]').forEach(b => b.onclick = () => {
    const [side, n] = parties[+b.dataset.party];
    $('#pv-client').value = n;
    $('#pv-role').value = side === 'p' ? 'مدعي' : 'مدعى عليه';
    $('#pv-opp').value = (side === 'p' ? c.defendants : c.plaintiffs || []).join('، ');
  });
  $('#pv-cancel').onclick = close;
  $('#pv-save').onclick = async () => {
    const btn = $('#pv-save'); btn.disabled = true;
    try {
      const num = $('#pv-num').value.trim(); const court = $('#pv-court').value.trim();
      if (!num && !court) throw new Error('اكتب رقم القضية أو المحكمة');
      let client_id = null;
      const name = $('#pv-client').value.trim();
      if (name) {
        const phone = $('#pv-phone').value.trim();
        const all = await apiJson('/api/clients', { skipCache: true }).catch(() => []);
        const list = Array.isArray(all) ? all : all.items || all.clients || [];
        const hit = list.find(x => x.name?.trim() === name || (phone && String(x.phone || '').replace(/\D/g, '').endsWith(phone.replace(/\D/g, '').slice(-9))));
        client_id = hit ? hit.id : (await apiJson('/api/clients', { method: 'POST', body: JSON.stringify({ name, phone: phone || null, allow_duplicate: true }) })).id;
      }
      const kase = await apiJson('/api/cases', { method: 'POST', body: JSON.stringify({
        client_id, case_number: num, court, degree: $('#pv-degree').value.trim(), case_type: $('#pv-type').value.trim(),
        subject: $('#pv-subject').value.trim(), opponent_name: $('#pv-opp').value.trim(), client_role: $('#pv-role').value,
        claim_amount: c.claim_amount || null,
      }) });
      const date = $('#pv-date').value;
      if (date) await apiJson('/api/sessions', { method: 'POST', body: JSON.stringify({ case_id: kase.id, session_date: date, session_time: $('#pv-time').value || null }) });
      toast('✅ القضية اتحفظت' + (date ? ' والجلسة نزلت في الأجندة' : ''));
      close(); done(onDone);
    } catch (e) {
      if (e.code === 'LIMIT_REACHED') showLimitModal(e.data); else toast(e.message, 'bad');
      btn.disabled = false;
    }
  };
}

async function rollReview(out, d, { close, onDone }) {
  const all = await apiJson('/api/cases', { skipCache: true }).catch(() => []);
  const cases = Array.isArray(all) ? all : all.items || all.cases || [];
  const n = s => String(s || '').replace(/[٠-٩]/g, x => '٠١٢٣٤٥٦٧٨٩'.indexOf(x)).replace(/\s+/g, ' ').trim();
  const match = num => cases.find(c => num && n(c.case_number) === n(num));
  const rows = d.sessions.map(s => ({ ...s, hit: match(s.case_number) }));
  out.innerHTML = `${warnBox(d)}
    <div class="row" style="grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px">
      ${field('rl-date', 'تاريخ الرول (للسطور اللي من غير تاريخ)', rows.find(r => r.session_date)?.session_date || '', 'date')}
      <div class="meta" style="align-self:end">✔️ القضايا اللي عندك بتتعلّم لوحدها. اللي مش عندك تقدر تضيفها كقضية جديدة.</div>
    </div>
    <div style="display:grid;gap:6px">${rows.map((r, i) => `
      <label style="display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:center;border:1px solid var(--border-soft);border-radius:10px;padding:8px">
        <input type="checkbox" data-r="${i}" style="width:auto" ${r.hit ? 'checked' : ''}>
        <span><b>${esc(r.case_number || '—')}</b> ${r.court || r.circuit ? '· ' + esc([r.court, r.circuit && 'د ' + r.circuit].filter(Boolean).join(' ')) : ''}
          <span class="meta">${esc(r.parties || '')}${r.decision ? ' — ' + esc(r.decision) : ''}</span></span>
        <span class="meta">${r.session_date || 'تاريخ الرول'}${r.session_time ? ' ' + r.session_time : ''} · ${r.hit ? '✔️ عندك' : '➕ قضية جديدة'}</span>
      </label>`).join('') || '<div class="meta">مقدرتش أطلّع سطور من الرول — جرّب صورة أوضح.</div>'}</div>
    <div style="display:flex;gap:8px;margin-top:12px"><button class="primary" id="rl-save">💾 سجّل الجلسات المختارة</button><button class="ghost" id="rl-cancel">إلغاء</button></div>`;
  out.querySelector('#rl-cancel').onclick = close;
  out.querySelector('#rl-save').onclick = async () => {
    const btn = out.querySelector('#rl-save');
    const pick = [...out.querySelectorAll('[data-r]:checked')].map(x => rows[+x.dataset.r]);
    const fallback = out.querySelector('#rl-date').value;
    if (!pick.length) return toast('اختار سطر واحد على الأقل', 'bad');
    if (pick.some(r => !r.session_date) && !fallback) return toast('اكتب تاريخ الرول', 'bad');
    btn.disabled = true;
    let ok = 0; const errs = [];
    for (const r of pick) {
      try {
        const caseId = r.hit ? r.hit.id : (await apiJson('/api/cases', { method: 'POST', body: JSON.stringify({ case_number: r.case_number, court: [r.court, r.circuit && 'الدائرة ' + r.circuit].filter(Boolean).join(' — '), subject: r.parties || null }) })).id;
        await apiJson('/api/sessions', { method: 'POST', body: JSON.stringify({ case_id: caseId, session_date: r.session_date || fallback, session_time: r.session_time || null, notes: r.decision || null }) });
        ok++;
      } catch (e) {
        if (e.code === 'LIMIT_REACHED') { showLimitModal(e.data); break; }
        errs.push(`${r.case_number || '—'}: ${e.message}`);
      }
    }
    toast(`✅ اتسجّل ${ok} جلسة${errs.length ? ` — ${errs.length} ما اتسجلوش` : ''}`, errs.length ? 'bad' : '');
    if (errs.length) { btn.disabled = false; out.insertAdjacentHTML('beforeend', `<div class="warn" style="margin-top:8px">${errs.map(esc).join('<br>')}</div>`); return; }
    close(); done(onDone, 'agenda');
  };
}

// ============================================================
// 📥 استيراد من إكسل
// ============================================================
export function openExcelImport({ onDone } = {}) {
  const { body, close } = overlay('📥 استيراد القضايا والموكلين والجلسات من إكسل');
  body.innerHTML = `
    <p style="font-size:13.5px;line-height:1.8;color:var(--ink-soft);margin:0 0 10px">
      ارفع شيت إكسل أو CSV فيه قضاياك (صف لكل قضية أو جلسة). البرنامج بيتعرف على الأعمدة لوحده، وإنت تراجعها.
      الموكل والقضية الموجودين قبل كده <b>مش بيتكرروا</b>، والجلسة نفس اليوم لنفس القضية مش بتتكرر.</p>
    <input type="file" id="ix-file" accept=".xlsx,.xls,.csv">
    <div id="ix-out" style="margin-top:12px"></div>`;
  const out = body.querySelector('#ix-out');
  body.querySelector('#ix-file').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    out.innerHTML = '<div class="meta">⏳ بقرا الملف…</div>';
    let sheets;
    try {
      const { ensureXlsx } = await import('./exporter.js');
      const XLSX = await ensureXlsx();
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
      sheets = wb.SheetNames.map(name => ({ name, aoa: XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' }) }))
        .filter(s => s.aoa.some(r => r.some(v => v !== '')));
    } catch (err) { out.innerHTML = `<div class="warn">⚠️ ${esc(err.message || 'الملف ده مش مقروء')}</div>`; return; }
    if (!sheets.length) { out.innerHTML = '<div class="warn">⚠️ الملف فاضي</div>'; return; }
    mapStep(out, sheets, 0, { close, onDone });
  });
}

function mapStep(out, sheets, si, ctx) {
  const aoa = sheets[si].aoa;
  // صف العناوين: أول صف فيه عمودين أو أكتر مكتوبين (في أول 10 صفوف)
  const hi = Math.max(0, aoa.slice(0, 10).findIndex(r => r.filter(v => String(v).trim()).length >= 2));
  const headers = aoa[hi].map((h, i) => String(h).trim() || `عمود ${i + 1}`);
  const data = aoa.slice(hi + 1);
  const map = detectColumns(headers, data.slice(0, 20));
  const sel = key => `<select data-f="${key}"><option value="">— مش موجود —</option>${headers.map((h, i) => `<option value="${i}" ${map[key] === i ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select>`;
  out.innerHTML = `
    ${sheets.length > 1 ? `<div style="margin-bottom:8px"><label>الشيت</label><select id="ix-sheet">${sheets.map((s, i) => `<option value="${i}" ${i === si ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>` : ''}
    <div class="meta" style="margin-bottom:6px">لقيت ${data.length} صف. راجع ربط الأعمدة (اللي اتعرف لوحده متعلّم):</div>
    <div class="row" style="grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:6px">
      ${IMPORT_FIELDS.map(f => `<div><label>${f.label}${map[f.key] !== undefined ? ' ✔️' : ''}</label>${sel(f.key)}</div>`).join('')}
    </div>
    <div id="ix-prev" style="margin-top:10px"></div>
    <div style="display:flex;gap:8px;margin-top:12px"><button class="ghost" id="ix-check">🔎 راجع قبل الاستيراد</button><button class="primary" id="ix-go" disabled>📥 استورد</button></div>`;
  out.querySelector('#ix-sheet')?.addEventListener('change', e => mapStep(out, sheets, +e.target.value, ctx));
  const prev = out.querySelector('#ix-prev'); const go = out.querySelector('#ix-go');
  let ready = null;
  const current = () => {
    const m = {}; out.querySelectorAll('[data-f]').forEach(s => { if (s.value !== '') m[s.dataset.f] = +s.value; });
    return rowsToRecords(data, m, { rowOffset: hi + 2 });
  };
  out.querySelectorAll('[data-f]').forEach(s => s.addEventListener('change', () => { go.disabled = true; ready = null; }));
  out.querySelector('#ix-check').onclick = async () => {
    const { records, problems } = current();
    if (!records.length) { prev.innerHTML = '<div class="warn">مفيش صفوف فيها اسم موكل أو رقم قضية أو محكمة — راجع ربط الأعمدة.</div>'; return; }
    prev.innerHTML = '<div class="meta">⏳ بحسب…</div>';
    const tot = { clients_new: 0, clients_existing: 0, cases_new: 0, cases_existing: 0, sessions_new: 0, sessions_skipped: 0 };
    try {
      // المراجعة على أول دفعة بس لو الملف كبير (العدد النهائي بيتحسب وقت الاستيراد)
      const r = await apiJson('/api/intake/import', { method: 'POST', body: JSON.stringify({ records: records.slice(0, CHUNK), dry_run: true }) });
      Object.keys(tot).forEach(k => { tot[k] += r.stat[k] || 0; });
    } catch (e) { prev.innerHTML = `<div class="warn">⚠️ ${esc(e.message)}</div>`; return; }
    const sample = records.slice(0, 4);
    prev.innerHTML = `
      <div class="card" style="padding:10px">
        <b>${records.length} صف جاهز${records.length > CHUNK ? ` (المراجعة على أول ${CHUNK})` : ''}:</b>
        ${tot.clients_new} موكل جديد · ${tot.clients_existing} موجود — ${tot.cases_new} قضية جديدة · ${tot.cases_existing} موجودة — ${tot.sessions_new} جلسة جديدة${tot.sessions_skipped ? ` · ${tot.sessions_skipped} مكررة هتتساب` : ''}
        <div style="overflow:auto;margin-top:8px"><table style="font-size:12px;width:100%"><tr><th>صف</th><th>الموكل</th><th>القضية</th><th>المحكمة</th><th>الجلسة</th></tr>
          ${sample.map(r => `<tr><td>${r.row}</td><td>${esc(r.client_name)}</td><td>${esc(r.case_number)}</td><td>${esc(r.court)}</td><td>${r.session_date || ''} ${r.session_time || ''}</td></tr>`).join('')}</table></div>
        ${problems.length ? `<details style="margin-top:6px"><summary class="meta" style="cursor:pointer">⚠️ ${problems.length} ملاحظة</summary>${problems.slice(0, 50).map(p => `<div class="meta">صف ${p.row}: ${esc(p.msg)}</div>`).join('')}</details>` : ''}
      </div>`;
    ready = records; go.disabled = false;
  };
  go.onclick = async () => {
    if (!ready) return;
    go.disabled = true;
    const tot = { clients_new: 0, cases_new: 0, sessions_new: 0 };
    try {
      for (let i = 0; i < ready.length; i += CHUNK) {
        go.textContent = `⏳ ${Math.min(i + CHUNK, ready.length)} / ${ready.length}`;
        const r = await apiJson('/api/intake/import', { method: 'POST', body: JSON.stringify({ records: ready.slice(i, i + CHUNK) }) });
        Object.keys(tot).forEach(k => { tot[k] += r.stat[k] || 0; });
      }
    } catch (e) {
      if (e.code === 'LIMIT_REACHED') showLimitModal(e.data);
      toast(`⚠️ وقف عند دفعة: ${e.message} — اللي قبلها اتسجّل`, 'bad');
      go.textContent = '📥 استورد'; return;
    }
    toast(`✅ اتضاف ${tot.clients_new} موكل و${tot.cases_new} قضية و${tot.sessions_new} جلسة`);
    ctx.close(); done(ctx.onDone);
  };
}

// ============================================================
// 🧪 القضية التجريبية
// ============================================================
export async function demoStatus() {
  try { return await apiJson('/api/intake/demo', { skipCache: true, silent: true }); } catch { return { active: false }; }
}
export async function startDemo() {
  const d = await apiJson('/api/intake/demo', { method: 'POST' });
  clearCache?.();
  toast('🧪 ضفنا قضية تجريبية فيها موكل وجلستين — جرّب عليها براحتك وامسحها بزرار');
  return d;
}
export async function removeDemo() {
  if (!confirm('هتتمسح القضية التجريبية وموكلها وكل جلساتها. متأكد؟')) return false;
  await apiJson('/api/intake/demo', { method: 'DELETE' });
  clearCache?.();
  toast('🧹 اتمسحت التجربة');
  return true;
}

