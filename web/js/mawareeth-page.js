// web/js/mawareeth-page.js — الصفحة العامة لحاسبة المواريث (من غير تسجيل ولا API)
import { HEIRS, computeInheritance, fracText, DISCLAIMER, LAW_NAME } from './inheritance.js';

const $ = (s) => document.querySelector(s);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

const GROUPS = [
  ['الزوجية', ['husband', 'wives']],
  ['الأصول', ['father', 'mother', 'grandfather', 'gmMother', 'gmFather']],
  ['الفروع', ['sons', 'daughters', 'sonsSons', 'sonsDaughters']],
  ['الإخوة', ['fullBrothers', 'fullSisters', 'patBrothers', 'patSisters', 'uterine']],
  ['عصبات أبعد', ['fullNephews', 'patNephews', 'fullUncles', 'patUncles', 'fullCousins', 'patCousins']],
];
const BY = Object.fromEntries(HEIRS.map(h => [h.key, h]));
const state = Object.fromEntries(HEIRS.map(h => [h.key, 0]));

function heirControl(k) {
  const h = BY[k];
  if (h.max === 1) {
    return `<label class="mw-heir mw-check"><input type="checkbox" data-k="${k}"> <span>${h.label}</span></label>`;
  }
  return `<div class="mw-heir"><span>${h.label}</span>
    <div class="mw-step"><button type="button" data-dec="${k}" aria-label="أقل">−</button>
    <input type="number" inputmode="numeric" min="0" max="${h.max}" value="0" data-k="${k}" aria-label="${h.label}">
    <button type="button" data-inc="${k}" aria-label="أكتر">+</button></div></div>`;
}

function buildForm() {
  $('#mw-heirs').innerHTML = GROUPS.map(([title, keys]) =>
    `<fieldset class="mw-group"><legend>${title}</legend>${keys.map(heirControl).join('')}</fieldset>`).join('');
}

function syncSex() {
  const sex = document.querySelector('input[name="sex"]:checked')?.value || '';
  const hus = document.querySelector('[data-k="husband"]').closest('.mw-heir');
  const wiv = document.querySelector('[data-k="wives"]').closest('.mw-heir');
  hus.hidden = sex === 'm';
  wiv.hidden = sex === 'f';
  if (sex === 'm') { state.husband = 0; document.querySelector('[data-k="husband"]').checked = false; }
  if (sex === 'f') { state.wives = 0; document.querySelector('[data-k="wives"]').value = 0; }
}

function setVal(k, v) {
  const h = BY[k];
  v = Math.max(0, Math.min(h.max, Math.floor(Number(v) || 0)));
  state[k] = v;
  const el = document.querySelector(`input[data-k="${k}"]`);
  if (el.type === 'checkbox') el.checked = v > 0; else el.value = v;
}

function render() {
  const sex = document.querySelector('input[name="sex"]:checked')?.value || '';
  const estate = Number($('#mw-estate').value) || 0;
  const box = $('#mw-result');
  const any = Object.values(state).some(v => v > 0);
  if (!any) { box.innerHTML = '<p class="mw-empty">اختار الورثة الموجودين، والنتيجة هتظهر هنا على طول.</p>'; $('#mw-print').hidden = true; return; }
  const r = computeInheritance(state, { estate, deceasedSex: sex });
  if (!r.ok) { box.innerHTML = `<div class="mw-err">${r.errors.map(esc).join('<br>')}</div>`; $('#mw-print').hidden = true; return; }

  const flags = [];
  if (r.awl) flags.push(`<b>عَوْل:</b> الفروض زادت عن التركة، فالأنصبة اتقسمت بنسبتها (م 15). أصل المسألة عال لـ ${r.base}.`);
  if (r.radd) flags.push('<b>رد:</b> الفروض ما استغرقتش التركة ومفيش عاصب، فالباقي اترد على أصحاب الفروض بنسبة فروضهم (م 30).');
  if (r.umariyya) flags.push('<b>العُمَرية:</b> الأم أخدت ثلث الباقي بعد فرض الزوج/الزوجة (م 14).');
  if (r.mushtaraka) flags.push('<b>المشتركة:</b> الإخوة الأشقاء شاركوا أولاد الأم في الثلث بالتساوي (م 10).');

  const rows = r.rows.map(x => `
    <tr class="${x.blocked ? 'mw-blocked' : ''}">
      <td><b>${esc(x.label)}</b>${x.count > 1 ? ` <span class="mw-n">(${x.count})</span>` : ''}</td>
      <td class="mw-num">${x.blocked ? '—' : esc(fracText(x.share))}</td>
      <td class="mw-num">${x.blocked ? '—' : `${x.sihaam} من ${r.corrected}`}</td>
      <td class="mw-num">${x.blocked ? '—' : `${x.percent}%`}</td>
      ${estate ? `<td class="mw-num">${x.blocked ? '—' : money(x.amount)}${!x.blocked && x.count > 1 ? `<div class="mw-each">للفرد: ${money(x.amountEach)}</div>` : ''}</td>` : ''}
      <td>${esc(x.how)}<div class="mw-basis">${esc(x.basis)}</div></td>
    </tr>`).join('');

  box.innerHTML = `
    <div class="mw-summary">أصل المسألة بعد التصحيح: <b>${r.corrected}</b> سهم${estate ? ` · صافي التركة: <b>${money(estate)}</b> جنيه` : ''}</div>
    ${flags.length ? `<div class="mw-flags">${flags.map(f => `<p>${f}</p>`).join('')}</div>` : ''}
    <div class="mw-table-wrap"><table class="mw-table${estate ? ' has-money' : ''}">
      <thead><tr><th>الوارث</th><th>النصيب</th><th>الأسهم</th><th>النسبة</th>${estate ? '<th>المبلغ (جنيه)</th>' : ''}<th>السبب والسند</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    ${r.warnings.length ? `<div class="mw-warn">${r.warnings.map(w => `<p>⚠️ ${esc(w)}</p>`).join('')}</div>` : ''}
    <p class="mw-law">السند: ${esc(LAW_NAME)}، والمواد المذكورة جنب كل وارث.</p>`;
  $('#mw-print').hidden = false;
}

function init() {
  buildForm();
  $('#mw-disclaimer').textContent = DISCLAIMER;
  document.addEventListener('click', (e) => {
    const inc = e.target.closest('[data-inc]'), dec = e.target.closest('[data-dec]');
    if (inc) { setVal(inc.dataset.inc, state[inc.dataset.inc] + 1); render(); }
    if (dec) { setVal(dec.dataset.dec, state[dec.dataset.dec] - 1); render(); }
  });
  document.addEventListener('input', (e) => {
    const k = e.target.dataset?.k;
    if (k) { setVal(k, e.target.type === 'checkbox' ? (e.target.checked ? 1 : 0) : e.target.value); render(); }
    if (e.target.id === 'mw-estate') render();
  });
  document.querySelectorAll('input[name="sex"]').forEach(r => r.addEventListener('change', () => { syncSex(); render(); }));
  $('#mw-reset').addEventListener('click', () => { for (const k of Object.keys(state)) setVal(k, 0); $('#mw-estate').value = ''; render(); });
  $('#mw-print').addEventListener('click', () => {
    $('#mw-print-date').textContent = new Date().toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' });
    window.print();
  });
  document.querySelectorAll('.sf-year').forEach(el => { el.textContent = String(new Date().getFullYear()); });
  syncSex();
  render();
}
init();
