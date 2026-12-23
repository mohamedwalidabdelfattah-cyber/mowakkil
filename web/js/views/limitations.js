// web/js/views/limitations.js
// حاسبة التقادم: حق لموكل (أتعاب، شيك، تعويض، أجرة…) → آخر يوم قبل ما يسقط بالتقادم، خطوة بخطوة من مواد القانون المدني والتجارة،
// مع الوقف (م 382) والانقطاع (م 383–385) → مهمة + تنبيه قبله بـ 30 و7 ويوم ويومه.
import { apiJson } from '../api.js';
import { esc, toast, skeleton, empty, localISO } from '../ui.js';
import { getCases, getClients } from '../state.js';
import { LIMITATION_TYPES, limitationType, computeLimitation, limitationLeftLabel, SUSPENSIONS, INTERRUPTIONS, periodLabel } from '../limitation.js';
import { basisLabel } from '../doc-templates-basis.js';
import { openCalendarLinkPanel, addToCalendar } from '../calendar-tools.js';

const STATUS = { open: 'متابَع', acted: 'اتاخد إجراء', closed: 'اتقفل' };
let filter = 'open';

export async function render(host) {
  host.innerHTML = `<div class="card">${skeleton(2, 'card')}</div><div class="card">${skeleton(4, 'list')}</div>`;
  let data, cases, clients;
  try {
    [data, cases, clients] = await Promise.all([
      apiJson('/api/limitations', { skipCache: true }),
      getCases().length ? Promise.resolve(getCases()) : apiJson('/api/cases').catch(() => []),
      getClients().length ? Promise.resolve(getClients()) : apiJson('/api/clients').catch(() => []),
    ]);
  } catch (e) {
    host.innerHTML = `<div class="card">${empty(esc(e.message || 'حصل خطأ'), '⚠️')}</div>`;
    return;
  }
  const today = data.today || localISO();
  const all = data.limitations || [];
  const shown = all.filter(l => filter === 'all' || l.status === filter);
  const soon = all.filter(l => l.status === 'open' && l.deadline && dLeft(today, l.deadline) >= 0 && dLeft(today, l.deadline) <= 30).length;

  host.innerHTML = `
    <div class="app-top">
      <div>
        <h2>حاسبة التقادم</h2>
        <div class="meta" style="margin:2px 0 0">${all.filter(l => l.status === 'open').length} حق متابَع${soon ? ` · <b style="color:#B42318">${soon} خلال 30 يوم</b>` : ''}</div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button class="ghost" id="l-cal" style="padding:6px 12px">📅 اربط تقويمك</button>
        <button class="btn btn-primary" id="l-new">➕ احسب تقادم حق</button>
      </div>
    </div>
    <div class="card" id="l-side" style="display:none"></div>
    <div class="card" id="l-form-card" style="display:none"></div>
    <div class="card">
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">
        ${[['open', 'المتابَعة'], ['acted', 'اتاخد فيها إجراء'], ['closed', 'المقفولة'], ['all', 'الكل']].map(([k, l]) =>
          `<button class="${filter === k ? 'primary' : 'ghost'}" data-filter="${k}" style="padding:6px 12px">${l}</button>`).join('')}
      </div>
      <div style="display:grid;gap:10px">
        ${shown.length ? shown.map(l => card(l, today)).join('') : empty(filter === 'open' ? 'مفيش حقوق متابَعة — «➕ احسب تقادم حق» لأتعاب، شيك، أجرة، تعويض…' : 'مفيش حاجة هنا', '⌛')}
      </div>
    </div>`;

  host.querySelectorAll('[data-filter]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.filter; render(host); }));
  host.querySelector('#l-new').addEventListener('click', () => openForm(host, cases, clients));
  host.querySelector('#l-cal').addEventListener('click', () => openCalendarLinkPanel(host.querySelector('#l-side')));
  host.querySelectorAll('[data-l-ics]').forEach(b => b.addEventListener('click', () => {
    const l = all.find(x => String(x.id) === b.dataset.lIcs);
    addToCalendar({ uid: `limitation-${l.id}@mowakkil`, date: l.deadline, title: `⌛ آخر يوم قبل التقادم — ${l.title}`,
      description: 'محسوب من حاسبة التقادم في مُوكِّل — راجع المدة بنفسك.', alarms: [30, 7, 1] });
  }));
  host.querySelectorAll('[data-l-status]').forEach(b => b.addEventListener('click', async () => {
    const [id, status] = b.dataset.lStatus.split(':');
    try {
      await apiJson(`/api/limitations/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      toast(status === 'open' ? 'رجع متابَع' : '✅ اتسجل', 'ok');
      render(host);
    } catch (e) { toast(e.message, 'bad'); }
  }));
  host.querySelectorAll('[data-l-edit]').forEach(b => b.addEventListener('click', () =>
    openForm(host, cases, clients, all.find(l => String(l.id) === b.dataset.lEdit))));
  host.querySelectorAll('[data-l-del]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('تمسح المتابعة دي؟ المهمة المربوطة بيها هتتقفل.')) return;
    try { await apiJson(`/api/limitations/${b.dataset.lDel}`, { method: 'DELETE' }); toast('اتمسح', 'ok'); render(host); }
    catch (e) { toast(e.message, 'bad'); }
  }));
}

const dLeft = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);

function card(l, today) {
  const t = limitationType(l.lim_type);
  const left = l.deadline ? dLeft(today, l.deadline) : null;
  const open = l.status === 'open';
  const color = !open ? 'var(--ink-soft)' : l.state === 'pending' ? '#475467' : left < 0 || left <= 7 ? '#B42318' : left <= 30 ? '#B54708' : '#067647';
  return `
    <div style="border:1px solid var(--border-soft);border-inline-start:4px solid ${color};border-radius:12px;padding:12px 14px">
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:baseline">
        <div style="font-weight:700">${esc(l.title)}</div>
        <div style="font-weight:700;color:${color}">${open ? esc(limitationLeftLabel(l.state, left)) : esc(STATUS[l.status] || l.status)}</div>
      </div>
      <div style="font-size:13px;color:var(--ink-soft);margin-top:4px;line-height:1.8">
        ${esc(t?.label || l.lim_type)} · ${esc(periodLabel(l.months))}${t?.basis ? ` (${esc(basisLabel(...t.basis))})` : ''}<br>
        ${l.client_name ? `👤 ${esc(l.client_name)} · ` : ''}${l.case_number ? `⚖️ قضية ${esc(l.case_number)} · ` : ''}البداية ${esc(l.start_date)}
        ${(l.interruptions || []).length ? ` · ${l.interruptions.length} انقطاع` : ''}${(l.suspensions || []).length ? ` · ${l.suspensions.length} وقف` : ''}<br>
        ${l.deadline ? `📅 <b style="color:var(--ink)">آخر يوم: ${esc(l.deadline)}</b>` : '⏸️ التقادم واقف لحد ما الدعوى تخلص — عدّل وضيف تاريخ انتهائها'}
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">
        ${open ? `<button class="ghost" data-l-status="${l.id}:acted" style="padding:6px 12px">✅ اتاخد إجراء</button>
                 <button class="ghost" data-l-status="${l.id}:closed" style="padding:6px 12px">اقفلها</button>`
               : `<button class="ghost" data-l-status="${l.id}:open" style="padding:6px 12px">↩️ رجّعها متابَعة</button>`}
        ${open && l.deadline ? `<button class="ghost" data-l-ics="${l.id}" style="padding:6px 12px">📅 أضف للتقويم</button>` : ''}
        <button class="ghost" data-l-edit="${l.id}" style="padding:6px 12px">✏️ تعديل / انقطاع / وقف</button>
        <button class="ghost" data-l-del="${l.id}" style="padding:6px 12px">🗑️</button>
      </div>
    </div>`;
}

// ------------------------------------------------------------ الفورم + الحساب الحي
function openForm(host, cases, clients, l = null) {
  const box = host.querySelector('#l-form-card');
  box.style.display = '';
  const opt = (v, t, sel) => `<option value="${esc(v)}" ${sel ? 'selected' : ''}>${esc(t)}</option>`;
  const susp = (l?.suspensions || []).map(p => ({ ...p }));
  const ints = (l?.interruptions || []).map(e => ({ ...e }));
  box.innerHTML = `
    <h3 style="margin-top:0">${l ? '✏️ تعديل متابعة التقادم' : '➕ احسب تقادم حق'}</h3>
    <div role="note" style="background:#FFF7E6;border:1px solid #F3C77A;color:#7A4B00;border-radius:10px;padding:8px 12px;font-size:12.5px;margin:0 0 12px">
      ⚠️ <b>حاسبة استرشادية تحتاج مراجعة المحامي</b> — المدة محسوبة من نصوص المواد اللي قدامك، لكن تكييف الحق وتاريخ بدايته وأسباب الوقف والانقطاع بتتقدّر على وقائع كل حالة.</div>
    <label>الحق باختصار</label>
    <input id="l-title" value="${esc(l?.title || '')}" placeholder="مثلاً: أتعاب قضية 123 لسنة 2025 / شيك رقم … / تعويض حادثة …">
    <div class="row">
      <div><label>مربوط بقضية (اختياري)</label><select id="l-case" ${l ? 'disabled' : ''}><option value="">— من غير —</option>
        ${(cases || []).map(c => opt(c.id, [c.case_number, c.client_name].filter(Boolean).join(' — ') || 'قضية #' + c.id, l && l.case_id === c.id)).join('')}</select></div>
      <div><label>أو بموكل (اختياري)</label><select id="l-client" ${l ? 'disabled' : ''}><option value="">— من غير —</option>
        ${(clients || []).map(c => opt(c.id, c.name, l && l.client_id === c.id)).join('')}</select></div>
    </div>
    <label>نوع الحق</label>
    <select id="l-type">${LIMITATION_TYPES.map(t => opt(t.id, `${t.label}${t.months ? ` — ${periodLabel(t.months)}` : ''}`, (l?.lim_type || 'general') === t.id)).join('')}</select>
    <div class="row" style="margin-top:8px">
      <div><label id="l-start-label">بداية المدة</label><input id="l-start" type="date" value="${esc(l?.start_date || '')}"></div>
      <div id="l-long-wrap"><label id="l-long-label">بداية المدة الطويلة (15 سنة)</label><input id="l-long" type="date" value="${esc(l?.long_date || '')}"></div>
      <div id="l-months-wrap"><label>المدة بالشهور (من النص اللي بتطبقه)</label><input id="l-months" type="number" min="1" max="600" value="${esc(l?.lim_type === 'manual' ? l.months : '')}"></div>
    </div>
    <label id="l-deed-wrap" style="display:flex;gap:8px;align-items:center;margin:8px 0"><input type="checkbox" id="l-deed" ${l?.deed ? 'checked' : ''} style="width:auto"> الحق اتحرر بيه سند (إيصال أمانة، إقرار مكتوب…) → 15 سنة (م 379/2 مدني)</label>

    <h4 style="margin:14px 0 6px">⛔ الانقطاع (م 383–385 مدني) — أي إجراء قطع المدة</h4>
    <div id="l-ints" style="display:grid;gap:6px"></div>
    <button class="ghost" id="l-add-int" style="padding:6px 12px;margin-top:6px">➕ سبب انقطاع</button>

    <h4 style="margin:14px 0 6px">⏸️ الوقف (م 382 مدني) — فترات المدة ما كانتش ماشية فيها</h4>
    <div id="l-susp" style="display:grid;gap:6px"></div>
    <button class="ghost" id="l-add-susp" style="padding:6px 12px;margin-top:6px">➕ فترة وقف</button>

    <label style="margin-top:12px">ملاحظات</label>
    <textarea id="l-notes" rows="2">${esc(l?.notes || '')}</textarea>
    <div id="l-calc" style="margin:12px 0"></div>
    <div id="l-art-box"></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="primary" id="l-save">${l ? '💾 حفظ التعديل' : '💾 احفظ وتابع (مهمة + تنبيهات)'}</button>
      <button class="ghost" id="l-cancel">إلغاء</button>
    </div>`;
  const $ = s => box.querySelector(s);

  const drawInts = () => {
    $('#l-ints').innerHTML = ints.map((e, i) => `
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:end;border:1px dashed var(--border-soft);border-radius:10px;padding:8px">
        <div style="flex:2 1 220px"><label>السبب</label><select data-int="${i}" data-f="kind">${Object.entries(INTERRUPTIONS).map(([k, v]) => opt(k, v.label, e.kind === k)).join('')}</select></div>
        <div style="flex:1 1 140px"><label>${e.kind === 'claim' ? 'تاريخ رفع الدعوى' : 'التاريخ'}</label><input type="date" data-int="${i}" data-f="date" value="${esc(e.date || '')}"></div>
        ${e.kind === 'claim' ? `<div style="flex:1 1 140px"><label>انتهت في (فاضي = لسه شغالة)</label><input type="date" data-int="${i}" data-f="end" value="${esc(e.end || '')}"></div>` : ''}
        <button class="ghost" data-int-del="${i}" style="padding:6px 10px">✕</button>
      </div>`).join('') || '<div style="font-size:12.5px;color:var(--ink-soft)">مفيش — لو رفعت دعوى أو وجّهت إنذار أو المدين أقر بالدين، ضيفه هنا.</div>';
    $('#l-ints').querySelectorAll('[data-int]').forEach(el => el.addEventListener('change', () => {
      ints[el.dataset.int][el.dataset.f] = el.value || null;
      if (el.dataset.f === 'kind') drawInts();
      calc();
    }));
    $('#l-ints').querySelectorAll('[data-int-del]').forEach(b => b.addEventListener('click', () => { ints.splice(+b.dataset.intDel, 1); drawInts(); calc(); }));
  };
  const drawSusp = () => {
    $('#l-susp').innerHTML = susp.map((p, i) => `
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:end;border:1px dashed var(--border-soft);border-radius:10px;padding:8px">
        <div style="flex:2 1 220px"><label>السبب</label><select data-sp="${i}" data-f="kind">${Object.entries(SUSPENSIONS).map(([k, v]) => opt(k, v.label, p.kind === k)).join('')}</select></div>
        <div style="flex:1 1 140px"><label>من</label><input type="date" data-sp="${i}" data-f="from" value="${esc(p.from || '')}"></div>
        <div style="flex:1 1 140px"><label>إلى</label><input type="date" data-sp="${i}" data-f="to" value="${esc(p.to || '')}"></div>
        <button class="ghost" data-sp-del="${i}" style="padding:6px 10px">✕</button>
      </div>`).join('') || '<div style="font-size:12.5px;color:var(--ink-soft)">مفيش.</div>';
    $('#l-susp').querySelectorAll('[data-sp]').forEach(el => el.addEventListener('change', () => { susp[el.dataset.sp][el.dataset.f] = el.value || null; calc(); }));
    $('#l-susp').querySelectorAll('[data-sp-del]').forEach(b => b.addEventListener('click', () => { susp.splice(+b.dataset.spDel, 1); drawSusp(); calc(); }));
  };
  $('#l-add-int').addEventListener('click', () => { ints.push({ kind: 'claim', date: '', end: null }); drawInts(); });
  $('#l-add-susp').addEventListener('click', () => { susp.push({ kind: 'obstacle', from: '', to: '' }); drawSusp(); });

  // الصفوف اللي لسه ناقصة تاريخ ما بتدخلش الحساب (عشان الحساب ما يقفش وانت بتكتب)
  const read = () => ({
    title: $('#l-title').value.trim(), case_id: Number($('#l-case').value) || null, client_id: Number($('#l-client').value) || null,
    lim_type: $('#l-type').value, start_date: $('#l-start').value, long_date: $('#l-long').value || null,
    months: Number($('#l-months').value) || null, deed: $('#l-deed').checked,
    interruptions: ints.filter(e => e.date), suspensions: susp.filter(p => p.from && p.to), notes: $('#l-notes').value.trim() || null,
  });
  const calc = () => {
    const b = read();
    const t = limitationType(b.lim_type);
    $('#l-start-label').textContent = `بداية المدة: ${t?.start || ''}`;
    $('#l-long-wrap').style.display = t?.long ? '' : 'none';
    if (t?.long) $('#l-long-label').textContent = `بداية حد الـ 15 سنة: ${t.long.label}`;
    $('#l-months-wrap').style.display = t?.id === 'manual' ? '' : 'none';
    $('#l-deed-wrap').style.display = t?.deed ? 'flex' : 'none';
    const r = computeLimitation({ type: b.lim_type, months: b.months, startDate: b.start_date, longDate: t?.long ? b.long_date : null,
      deed: b.deed, suspensions: b.suspensions, interruptions: b.interruptions, today: localISO() });
    $('#l-calc').innerHTML = !r.ok ? `<div style="color:var(--ink-soft);font-size:13px">${esc(r.error)}</div>` : `
      <div style="border:1px solid var(--border-soft);border-radius:12px;padding:12px 14px;background:var(--surface-2,#F8FAFC)">
        <div style="font-size:17px;font-weight:800">${r.deadline ? `📅 آخر يوم قبل التقادم: ${esc(r.deadline)}` : '⏸️ التقادم واقف — الدعوى لسه شغالة'}
          <span style="font-size:13px;font-weight:600;color:${r.left != null && r.left < 0 ? '#B42318' : 'var(--ink-soft)'}">· ${esc(limitationLeftLabel(r.state, r.left))}</span></div>
        <ol style="margin:8px 0 6px;padding-inline-start:20px;font-size:13px;line-height:1.9">${r.steps.filter(s => s !== '—').map(s => `<li>${esc(s)}</li>`).join('')}</ol>
        ${t?.basis ? `<button class="ghost" data-art="${t.basis[0]}:${t.basis[1]}" style="padding:4px 10px;font-size:12.5px">📖 نص ${esc(basisLabel(...t.basis))}</button>` : ''}
        <button class="ghost" data-art="civil:382" style="padding:4px 10px;font-size:12.5px">📖 الوقف م 382</button>
        <button class="ghost" data-art="civil:385" style="padding:4px 10px;font-size:12.5px">📖 الانقطاع م 385</button>
        <ul style="margin:8px 0 0;padding-inline-start:18px;font-size:12.5px;color:#7A4B00;line-height:1.8">${r.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>
      </div>`;
    $('#l-calc').querySelectorAll('[data-art]').forEach(b => b.addEventListener('click', async () => {
      const [law, art] = b.dataset.art.split(':');
      const { showArticle } = await import('../doc-templates.js');
      showArticle($('#l-art-box'), law, Number(art));
    }));
  };
  box.querySelectorAll('#l-title,#l-start,#l-long,#l-months').forEach(el => el.addEventListener('input', calc));
  box.querySelectorAll('#l-type,#l-deed,#l-case,#l-client').forEach(el => el.addEventListener('change', calc));
  drawInts(); drawSusp(); calc();
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('#l-cancel').addEventListener('click', () => { box.style.display = 'none'; box.innerHTML = ''; });
  $('#l-save').addEventListener('click', async () => {
    const b = read();
    if (!b.title) return toast('اكتب الحق باختصار', 'bad');
    if (ints.some(e => !e.date) || susp.some(p => !p.from || !p.to)) return toast('فيه صف انقطاع أو وقف ناقص تاريخ — كمّله أو امسحه', 'bad');
    const btn = $('#l-save'); btn.disabled = true;
    try {
      const r = l
        ? await apiJson(`/api/limitations/${l.id}`, { method: 'PATCH', body: JSON.stringify(b) })
        : await apiJson('/api/limitations', { method: 'POST', body: JSON.stringify(b) });
      toast(r.deadline ? `✅ اتسجل — آخر يوم ${r.deadline}` : '✅ اتسجل — التقادم واقف لحد ما الدعوى تخلص', 'ok');
      render(host);
    } catch (e) { toast(e.message, 'bad'); btn.disabled = false; }
  });
}
