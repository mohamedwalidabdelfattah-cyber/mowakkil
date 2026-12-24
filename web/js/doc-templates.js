// web/js/doc-templates.js
// مكتبة القوالب الجاهزة جوه تاب «توليد مستندات»:
//   قايمة (بحث + تصنيفات) ← قالب ← خانات بتتملي يدوي أو من القضية/الموكل ← معاينة حية ← نسخ / Word / حفظ في القضية.
// من غير ذكاء اصطناعي: فوري، مش بيصرف من الحصة، ونفس الشكل كل مرة.
import { apiJson } from './api.js';
import { esc, toast, localISO } from './ui.js';
import { mountExportMenu } from './exporter.js';
import { isSaudi } from './country.js';
import { CATEGORIES_EG, TEMPLATES_EG } from './doc-templates-eg.js';
import { CATEGORIES_SA, TEMPLATES_SA } from './doc-templates-sa.js';
import { CATEGORIES_EG_MORE, TEMPLATES_EG_MORE } from './doc-templates-eg-more.js';
import { LAW_NAMES, basisLabel, basisNote } from './doc-templates-basis.js';
import { DOTS, normAr, matchWords, fillTemplate, lawyerFromOffice, honorificParties, genderize } from './doc-templates-fill.js';
export { normAr, fillTemplate };

// بيانات المكتب للتعبئة والترويسة: من إعدادات المكتب (اسم/عنوان/تليفون)، وإلا اسم المكتب من حسابه.
// ملحوظة: localStorage «mowakkil_office» فيه رقم المكتب بس، مش بياناته.
let officeInfo = null;
async function loadOffice() {
  if (officeInfo) return officeInfo;
  let s = {}, o = {};
  try { s = await apiJson('/api/settings') || {}; } catch { /* موظف من غير صلاحية أو أوفلاين */ }
  try { o = await apiJson('/api/office') || {}; } catch { /* */ }
  officeInfo = {
    name: s.office_name_ar || o.name_ar || o.name || '',
    address: s.address || '', phone: s.phone || '', email: s.email || '',
  };
  return officeInfo;
}
const officeName = () => officeInfo?.name || '';
export function templatesFor() {
  if (isSaudi()) return { categories: CATEGORIES_SA, templates: TEMPLATES_SA };
  return { categories: [...CATEGORIES_EG, ...CATEGORIES_EG_MORE], templates: [...TEMPLATES_EG, ...TEMPLATES_EG_MORE] };
}

// قيمة مصدر التعبئة التلقائية من القضية/الموكل المختارين
function sourceValue(src, { kase, client }) {
  switch (src) {
    case 'client.name': return client?.name;
    case 'client.national_id': return client?.national_id;
    case 'client.address': return client?.address;
    case 'client.phone': return client?.phone;
    case 'case.number': return kase?.case_number;
    case 'case.court': return kase?.court;
    case 'case.opponent': return kase?.opponent_name;
    case 'case.subject': return kase?.subject;
    case 'case.degree': return kase?.degree;
    case 'case.claim': return kase?.claim_amount;
    case 'case.type': return kase?.case_type;
    case 'case.next_session': return String(kase?.next_session || '').slice(0, 10);
    case 'office.name': return lawyerFromOffice(officeName());
    case 'office.address': return officeInfo?.address;
    case 'office.phone': return officeInfo?.phone;
    case 'today': return localISO();
    default: return '';
  }
}

// start: { id, caseId, values } — يفتح صيغة معيّنة على طول متملية (من شاشة الأحكام: «اعمل صحيفة الطعن»)
export function mountTemplates(host, { onSave, start } = {}) {
  const { categories, templates } = templatesFor();
  if (!templates.length) {
    host.innerHTML = `<div class="card"><div class="empty" style="line-height:1.9">
      📚 قوالب الأنظمة السعودية (لائحة دعوى، مذكرة جوابية، لائحة اعتراضية، عقود…) جاية قريب.<br>
      لحد ما تنزل، استخدم «✨ توليد بالذكاء الاصطناعي» — بيكتب المستند على الصيغة السعودية.</div></div>`;
    return;
  }
  let cat = 'all', q = '';
  let cases = null, clients = null;

  const list = () => {
    const catLabel = id => categories.find(c => c.id === id)?.label || '';
    const words = normAr(q).split(/\s+/).filter(Boolean);
    const shown = templates.filter(t => (cat === 'all' || t.cat === cat) &&
      (!words.length || matchWords(normAr(t.title + ' ' + t.desc + ' ' + catLabel(t.cat) + ' ' + (t.tags || '')), words)));
    host.innerHTML = `
      <div class="card">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px">
          <input id="tpl-q" placeholder="🔍 دوّر على صيغة… (إيجار، إنذار، خلع، شيك، استئناف)" value="${esc(q)}" style="flex:1;min-width:200px">
          <span style="font-size:13px;color:var(--ink-soft)">📚 ${templates.length.toLocaleString('ar-EG')} صيغة${q || cat !== 'all' ? ` · ${shown.length.toLocaleString('ar-EG')} نتيجة` : ''}</span>
        </div>
        <div class="tpl-cats" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px">
          ${[{ id: 'all', label: 'الكل', icon: '📚' }, ...categories].map(c => `
            <button class="${c.id === cat ? 'primary' : 'ghost'}" data-cat="${c.id}" style="padding:6px 12px;font-size:13px">${c.icon} ${esc(c.label)}
              <span style="opacity:.7">(${c.id === 'all' ? templates.length : templates.filter(t => t.cat === c.id).length})</span></button>`).join('')}
        </div>
        <div class="tpl-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px">
          ${shown.map(t => `
            <button class="tpl-card" data-tpl="${t.id}" style="text-align:right;padding:14px;border:1px solid var(--border-soft);border-radius:12px;background:var(--surface,#fff);cursor:pointer;font:inherit;color:inherit">
              <div style="font-size:13px;opacity:.75;margin-bottom:4px">${categories.find(c => c.id === t.cat)?.icon || '📄'} ${esc(categories.find(c => c.id === t.cat)?.label || '')}</div>
              <div style="font-weight:700;margin-bottom:6px">${esc(t.title)}</div>
              <div style="font-size:12.5px;color:var(--ink-soft);line-height:1.6">${esc(t.desc)}</div>
            </button>`).join('') || '<div class="empty">مفيش قالب بالاسم ده — جرّب «✨ توليد بالذكاء الاصطناعي»</div>'}
        </div>
        <p style="font-size:12px;color:var(--ink-soft);margin:12px 0 0">💡 مش لاقي اللي محتاجه؟ «✨ توليد بالذكاء الاصطناعي» بيكتب أي مستند خاص من الوقائع.</p>
      </div>`;
    const qi = host.querySelector('#tpl-q');
    qi.addEventListener('input', () => { q = qi.value.trim(); const pos = qi.selectionStart; list(); const n = host.querySelector('#tpl-q'); n.focus(); n.setSelectionRange(pos, pos); });
    host.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', () => { cat = b.dataset.cat; list(); }));
    host.querySelectorAll('[data-tpl]').forEach(b => b.addEventListener('click', () => open(templates.find(t => t.id === b.dataset.tpl), start?.caseId ? { caseId: start.caseId } : null)));
  };

  const loadPickers = async () => {
    if (!cases) { try { cases = await apiJson('/api/cases'); } catch { cases = []; } }
    if (!clients) { try { clients = await apiJson('/api/clients'); } catch { clients = []; } }
  };

  const open = async (tpl, preset = null) => {
    const values = {};
    const auto = new Set(); // الخانات اللي اتملت تلقائي (بتتحدث لو القضية/الموكل اتغيروا)
    let kase = null, client = null;
    host.innerHTML = `
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">
          <button class="ghost" data-back style="padding:6px 12px">→ كل القوالب</button>
        </div>
        <h3 style="margin:0 0 4px">${esc(tpl.title)}</h3>
        <p style="font-size:12.5px;color:var(--ink-soft);margin:0 0 8px">${esc(tpl.desc)}</p>
        <div class="tpl-draft" role="note" style="background:#FFF7E6;border:1px solid #F3C77A;color:#7A4B00;border-radius:10px;padding:8px 12px;font-size:12.5px;margin:0 0 10px">
          ⚠️ <b>مسودة تحتاج مراجعة المحامي</b> — صيغة استرشادية، راجع البيانات والمواد والمواعيد على حالتك قبل التوقيع أو التقديم.</div>
        ${tpl.basis?.length ? `<div class="tpl-basis" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:0 0 10px;font-size:12.5px">
          <span style="color:var(--ink-soft)">📖 السند القانوني:</span>
          ${tpl.basis.map(([law, art], i) => `<button class="ghost" data-basis="${i}" style="padding:4px 10px;font-size:12.5px"${basisNote(law, art) ? ' title="غير مؤكد — اقرا الملاحظة"' : ''}>${esc(basisLabel(law, art))}${basisNote(law, art) ? ' ⚠️' : ''}</button>`).join('')}
        </div>${tpl.basis.filter(([l, a]) => basisNote(l, a)).map(([l, a]) => `<div class="warn" style="font-size:12.5px;margin:0 0 10px">⚠️ ${esc(basisNote(l, a))}</div>`).join('')}<div id="tpl-basis-box"></div>` : ''}
        <div class="row" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin-bottom:10px">
          <div><label>⚡ املا من قضية</label><select id="tpl-case"><option value="">— من غير —</option></select></div>
          <div><label>⚡ أو من موكل</label><select id="tpl-client"><option value="">— من غير —</option></select></div>
        </div>
        <!-- على الشاشة الكبيرة: الخانات بتتمرر جوه صندوقها والمعاينة فاضلة قدامك. على الموبايل: تحت بعض -->
        <style>
          @media (min-width: 760px) {
            .tpl-editor #tpl-fields { max-height: calc(100vh - 230px); overflow: auto; padding-inline-end: 6px; }
            .tpl-editor #tpl-preview { max-height: calc(100vh - 290px) !important; }
          }
        </style>
        <div class="tpl-editor" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:14px;align-items:start">
          <div id="tpl-fields" style="display:grid;gap:8px;align-content:start"></div>
          <div>
            <div id="tpl-preview" class="doc-output" style="white-space:pre-wrap;background:#fff;color:#111;border:1px solid var(--border-soft);border-radius:10px;padding:18px;min-height:300px;max-height:70vh;overflow:auto;font-size:13.5px;line-height:1.9"></div>
            <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">
              <button class="ghost" id="tpl-copy">📋 نسخ</button>
              <div id="tpl-export"></div>
              <button class="ghost" id="tpl-review" title="الذكاء الاصطناعي بيقرا الصيغة بعد ما تملاها ويقولك الناقص — مش بيغيّر فيها حاجة">🤖 راجع الصيغة بالذكاء</button>
              ${onSave ? '<button class="primary" id="tpl-save">💾 حفظ في القضية</button>' : ''}
            </div>
            <div id="tpl-review-box"></div>
          </div>
        </div>
        <p style="font-size:12px;color:var(--ink-soft);margin:10px 0 0">📝 راجع المستند وعدّل البنود حسب حالتك قبل التوقيع. الخانة الفاضية بتطلع نقط (${DOTS}) عشان تتكتب بخط اليد.</p>
      </div>`;
    host.querySelector('[data-back]').addEventListener('click', list);

    const fieldsBox = host.querySelector('#tpl-fields');
    // السيد/السيدة لكل طرف (الافتراضي من اسم الخانة: «المدعية» = السيدة)
    const hon = honorificParties(tpl);
    const female = Object.fromEntries(hon.map(h => [h.p, h.female]));
    let cur = genderize(tpl, female);
    const honHTML = hon.length ? `<div style="display:flex;gap:8px;flex-wrap:wrap">${hon.map(h => `
      <label style="display:flex;gap:6px;align-items:center;font-size:12.5px;margin:0">${esc(h.label)}:
        <select data-hon="${h.p}" style="width:auto;padding:4px 8px"><option value="m"${h.female ? '' : ' selected'}>السيد/</option><option value="f"${h.female ? ' selected' : ''}>السيدة/</option></select></label>`).join('')}</div>` : '';
    fieldsBox.innerHTML = honHTML + tpl.fields.map(f => `
      <div><label for="tf-${f.k}">${esc(f.label)}${f.src ? ' <span title="بتتملي تلقائي من القضية/الموكل" style="opacity:.6">⚡</span>' : ''}</label>
      ${f.type === 'textarea'
        ? `<textarea id="tf-${f.k}" data-k="${f.k}" rows="3" placeholder="${esc(f.placeholder || '')}"></textarea>`
        : `<input id="tf-${f.k}" data-k="${f.k}" type="${f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'}" ${f.type === 'number' ? 'inputmode="decimal"' : ''} placeholder="${esc(f.placeholder || '')}">`}
      </div>`).join('');

    const preview = host.querySelector('#tpl-preview');
    const render = () => { preview.textContent = fillTemplate(cur, values); };
    fieldsBox.querySelectorAll('[data-hon]').forEach(sel => sel.addEventListener('change', () => {
      female[sel.dataset.hon] = sel.value === 'f'; cur = genderize(tpl, female); render();
    }));
    fieldsBox.querySelectorAll('[data-k]').forEach(el => el.addEventListener('input', () => {
      values[el.dataset.k] = el.value; auto.delete(el.dataset.k); render();
    }));

    const applyAuto = () => {
      for (const f of tpl.fields) {
        if (!f.src) continue;
        const el = fieldsBox.querySelector(`[data-k="${f.k}"]`);
        // منكتبش فوق حاجة المستخدم كتبها بإيده
        if (el.value && !auto.has(f.k)) continue;
        const v = sourceValue(f.src, { kase, client });
        el.value = v == null ? '' : String(v);
        values[f.k] = el.value;
        if (el.value) auto.add(f.k); else auto.delete(f.k);
      }
      render();
    };
    applyAuto(); // التاريخ
    host.querySelectorAll('[data-basis]').forEach(b => b.addEventListener('click', () => {
      const [law, art] = tpl.basis[Number(b.dataset.basis)];
      showArticle(host.querySelector('#tpl-basis-box'), law, art);
    }));
    host.querySelector('#tpl-review').addEventListener('click', () => reviewWithAi(host, tpl, fillTemplate(cur, values)));

    await Promise.all([loadPickers(), loadOffice()]);
    if (!host.querySelector('#tpl-case')) return; // المستخدم رجع للقايمة
    applyAuto(); // اسم المكتب وعنوانه بعد ما اتحملوا
    const caseSel = host.querySelector('#tpl-case'), clientSel = host.querySelector('#tpl-client');
    if (!caseSel) return; // المستخدم رجع للقايمة
    caseSel.innerHTML += (cases || []).map(c => `<option value="${c.id}">${esc([c.case_number, c.client_name, c.court].filter(Boolean).join(' — ') || 'قضية #' + c.id)}</option>`).join('');
    clientSel.innerHTML += (clients || []).map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
    caseSel.addEventListener('change', () => {
      kase = (cases || []).find(c => String(c.id) === caseSel.value) || null;
      if (kase?.client_id) { client = (clients || []).find(c => c.id === kase.client_id) || client; clientSel.value = client ? String(client.id) : ''; }
      applyAuto();
    });
    clientSel.addEventListener('change', () => { client = (clients || []).find(c => String(c.id) === clientSel.value) || null; applyAuto(); });
    if (preset?.caseId && (cases || []).some(c => String(c.id) === String(preset.caseId))) {
      caseSel.value = String(preset.caseId);
      caseSel.dispatchEvent(new Event('change'));
    }
    for (const [k, v] of Object.entries(preset?.values || {})) {
      const el = fieldsBox.querySelector(`[data-k="${k}"]`);
      if (!el || v == null || v === '') continue;
      el.value = String(v); values[k] = el.value; auto.delete(k);
    }
    if (preset) render();

    host.querySelector('#tpl-copy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(fillTemplate(cur, values)); toast('📋 اتنسخ', 'ok'); } catch { toast('انسخ يدوي', 'bad'); }
    });
    mountExportMenu(host.querySelector('#tpl-export'), () => ({
      title: tpl.title, meta: [], blocks: [{ type: 'text', text: fillTemplate(cur, values) }],
      letterhead: { name: officeInfo?.name ? (/^مكتب\s/.test(officeInfo.name) ? officeInfo.name : `مكتب ${officeInfo.name}`) : '', lines: [officeInfo?.address, [officeInfo?.phone, officeInfo?.email].filter(Boolean).join(' · ')] },
    }), { formats: ['word', 'pdf'], label: '⬇️ Word / طباعة', filename: tpl.title });
    host.querySelector('#tpl-save')?.addEventListener('click', () =>
      onSave({ title: tpl.title, body: fillTemplate(cur, values), source: 'template', template_id: tpl.id, case_id: kase?.id || null }));
  };

  const first = start?.id && templates.find(t => t.id === start.id);
  if (first) open(first, start); else list();
}

// ============================================================
// السند القانوني: نص المادة من المكتبة القانونية بتاعة البرنامج (مش من ذاكرة حد)
// ============================================================
let lawsCache = null;
async function findLaw(lawKey) {
  if (!lawsCache) { const r = await apiJson('/api/library/laws'); lawsCache = r?.laws || []; }
  const exact = LAW_NAMES[lawKey]?.exact ? normAr(LAW_NAMES[lawKey].exact) : null;
  if (exact) {
    // اسم القانون قريب من قوانين تانية (زي الإجراءات الجنائية القديم والجديد) → المطابقة بالظبط الأول
    // مفيش رجوع للمطابقة الجزئية: «قانون العمل» كانت هتجيب قانون العمل الملغي 12/2003 بالغلط
    return lawsCache.find(l => normAr(l.law_name) === exact && l.status !== 'repealed') || null;
  }
  const want = (LAW_NAMES[lawKey]?.match || [lawKey]).map(normAr);
  const hits = lawsCache.filter(l => want.some(w => normAr(l.law_name).includes(w)) && l.status !== 'repealed');
  return hits.sort((a, b) => (b.articles || 0) - (a.articles || 0))[0] || null;
}

// متصدّرة عشان حاسبة التقادم والأحكام بيعرضوا نص المادة من المكتبة بنفس الطريقة
export async function showArticle(box, lawKey, art) {
  if (!box) return;
  box.innerHTML = '<div class="empty" style="padding:10px">⏳ بجيب نص المادة…</div>';
  try {
    const law = await findLaw(lawKey);
    if (!law) throw new Error('القانون ده مش موجود في المكتبة القانونية لسه');
    const r = await apiJson(`/api/library/laws/${law.id}/search?q=${encodeURIComponent(String(art))}`);
    const a = (r?.articles || []).find(x => String(x.article_number).replace(/\D/g, '') === String(art)) || (r?.articles || [])[0];
    if (!a) throw new Error(`المادة ${art} مش لاقيها في «${law.law_name}» — راجعها في النص الرسمي`);
    box.innerHTML = `<div class="card" style="margin:0 0 10px;padding:12px;border:1px solid var(--border-soft)">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;margin-bottom:6px">
        <b>${esc(a.article_number)} — ${esc(a.law_name)}</b>
        <button class="ghost" data-close style="padding:2px 10px">✕</button></div>
      ${a.status === 'repealed' ? '<div class="warn" style="margin-bottom:6px">⚠️ المادة دي متعلَّم عليها إنها ملغاة أو معدّلة — راجع النص الساري.</div>' : ''}
      <div style="white-space:pre-wrap;line-height:1.9;font-size:13.5px">${esc(a.article_text)}</div></div>`;
  } catch (e) {
    box.innerHTML = `<div class="warn" style="margin:0 0 10px">${esc(e.message || 'مقدرتش أجيب المادة')} <button class="ghost" data-close style="padding:2px 10px">✕</button></div>`;
  }
  box.querySelector('[data-close]')?.addEventListener('click', () => { box.innerHTML = ''; });
}

// ============================================================
// «راجع الصيغة بالذكاء»: ملاحظات بس، الصيغة نفسها مابتتغيرش
// ============================================================
async function reviewWithAi(host, tpl, text) {
  const box = host.querySelector('#tpl-review-box');
  const btn = host.querySelector('#tpl-review');
  if (!box || !btn) return;
  btn.disabled = true;
  box.innerHTML = '<div class="empty" style="padding:10px">🤖 بيراجع الصيغة… (بياخد من 10 لـ30 ثانية)</div>';
  try {
    const r = await apiJson('/api/generate-doc/refine', { method: 'POST', body: JSON.stringify({ text, action: 'review', instruction: tpl.title }) });
    box.innerHTML = `<div class="card" style="margin-top:10px;padding:12px;border:1px solid var(--border-soft)">
      <b>🤖 ملاحظات المراجعة</b>
      <div style="white-space:pre-wrap;line-height:1.9;font-size:13.5px;margin-top:6px">${esc(r?.review || r?.document || '')}</div>
      <p style="font-size:12px;color:var(--ink-soft);margin:8px 0 0">ملاحظات آلية للاسترشاد — المحامي هو اللي يقرر.</p></div>`;
  } catch (e) {
    box.innerHTML = `<div class="warn" style="margin-top:10px">${esc(e.message || 'المراجعة مش متاحة دلوقتي')}</div>`;
  } finally { btn.disabled = false; }
}
