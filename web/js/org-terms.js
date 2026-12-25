// web/js/org-terms.js
// وضع الشركة: طبقة عرض بتغيّر كلمات المكاتب لكلمات الإدارة القانونية في الشركة
// (الموكل ← الجهة، المكتب ← الشركة، مالك المكتب ← مدير الإدارة القانونية) — زي طبقة الفصحى (msa.js).
// المكاتب والمحامين: مفيش أي تغيير خالص (الطبقة مبتشتغلش). مبتلمسش خانات الكتابة ولا الشات ولا نتايج الذكاء الاصطناعي.
import { isCompany } from './org.js';

const B = '(?<![\\p{L}\\p{M}\\p{N}])';
const E = '(?![\\p{L}\\p{M}\\p{N}])';
const W = (w) => new RegExp(B + '(و|ف)?' + w + E, 'gu');

// الأطول/الأخص الأول
const PAIRS = [
  ['مالك المكتب', 'مدير الإدارة القانونية'], ['صاحب المكتب', 'مدير الإدارة القانونية'],
  ['مكتب المحاماة', 'الإدارة القانونية'], ['مكتبك', 'شركتك'], ['مكتبه', 'شركته'],
  ['بوابة الموكل', 'بوابة الجهة'],
  // المؤنث (الجهة) — العبارات الأكتر تكرار
  ['موكل جديد', 'جهة جديدة'], ['الموكل الجديد', 'الجهة الجديدة'], ['موكل مكرر', 'جهة مكررة'],
  ['الموكل مش موجود', 'الجهة مش موجودة'], ['موكل معيّن', 'جهة معيّنة'], ['أول موكل', 'أول جهة'], ['كل موكل', 'كل جهة'],
  ['الموكل ده', 'الجهة دي'], ['الموكل ليه', 'الجهة ليها'], ['موكل عليه', 'جهة عليها'], ['الموكل موجود', 'الجهة موجودة'],
  ['المكتب ده', 'الشركة دي'],
  ['صفة الموكل', 'صفة الجهة'], ['اسم الموكل', 'اسم الجهة'], ['بيانات الموكل', 'بيانات الجهة'],
  ['الموكلين', 'الجهات'], ['الموكلون', 'الجهات'], ['للموكلين', 'للجهات'], ['بالموكلين', 'بالجهات'],
  ['موكلين', 'جهات'], ['موكلون', 'جهات'], ['موكليك', 'جهاتك'], ['موكلينك', 'جهاتك'], ['موكلك', 'الجهة'],
  ['الموكل', 'الجهة'], ['للموكل', 'للجهة'], ['بالموكل', 'بالجهة'], ['لموكل', 'لجهة'], ['كموكل', 'كجهة'], ['موكل', 'جهة'],
  ['المكتب', 'الشركة'], ['للمكتب', 'للشركة'], ['بالمكتب', 'بالشركة'],
];
const RULES = PAIRS.map(([a, b]) => [W(a), (m, pre) => (pre || '') + b]);
const TRIGGER = /موكل|مكتب/u;

const cache = new Map();
export function toCompanyTerms(text) {
  if (!text || !TRIGGER.test(text)) return text;
  const hit = cache.get(text);
  if (hit !== undefined) return hit;
  let t = text;
  for (const [re, to] of RULES) { re.lastIndex = 0; t = t.replace(re, to); }
  if (cache.size > 4000) cache.clear();
  cache.set(text, t);
  return t;
}

const SKIP = 'script,style,textarea,input,[contenteditable],[data-no-org],[data-no-msa],.chat-messages,.chat-message,.fu-preview,#fu-text,.ai-result,.analysis-result,code,pre,datalist,.signup-brand-name,.brand';
const ATTRS = ['placeholder', 'title', 'aria-label'];
let observer = null;
let active = false;

function fixText(node) {
  const v = node.nodeValue;
  const t = toCompanyTerms(v);
  if (t === v) return;
  const p = node.parentElement;
  if (!p || p.closest(SKIP)) return;
  if (p.tagName === 'OPTION' && !p.hasAttribute('value')) return; // النص نفسه هو القيمة اللي بتتحفظ
  node.nodeValue = t;
}
function fixEl(el) {
  if (el.nodeType !== 1) return;
  let skip = null;
  for (const a of ATTRS) {
    const v = el.getAttribute?.(a);
    if (!v) continue;
    const t = toCompanyTerms(v);
    if (t === v) continue;
    if (skip === null) skip = !!el.closest(SKIP) && !(el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
    if (skip) return;
    el.setAttribute(a, t); // الـ placeholder بتاع الخانات بيتغيّر عادي — القيمة نفسها لأ
  }
}
function walk(root) {
  if (!root) return;
  if (root.nodeType === 3) return fixText(root);
  if (root.nodeType !== 1) return;
  fixEl(root);
  if (root.closest?.(SKIP)) return;
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n = tw.nextNode();
  while (n) {
    if (n.nodeType === 3) fixText(n); else fixEl(n);
    n = tw.nextNode();
  }
}

let prevConfirm = null, prevAlert = null;

/** ملف التصدير (exporter.js): العناوين وأسماء الأعمدة بس — مش البيانات */
function docTerms(doc) {
  if (!doc || typeof doc !== 'object') return doc;
  const T = (s) => (typeof s === 'string' ? toCompanyTerms(s) : s);
  return {
    ...doc,
    title: T(doc.title), subtitle: T(doc.subtitle),
    meta: Array.isArray(doc.meta) ? doc.meta.map(m => (Array.isArray(m) ? [T(m[0]), ...m.slice(1)] : m)) : doc.meta,
    blocks: Array.isArray(doc.blocks) ? doc.blocks.map(b => ({
      ...b,
      heading: T(b.heading),
      columns: Array.isArray(b.columns) ? b.columns.map(c => ({ ...c, label: T(c.label) })) : b.columns,
      pairs: Array.isArray(b.pairs) ? b.pairs.map(p => (Array.isArray(p) ? [T(p[0]), ...p.slice(1)] : p)) : b.pairs,
    })) : doc.blocks,
  };
}

export function startOrgTerms() {
  if (!isCompany()) return stopOrgTerms();
  if (active) return;
  active = true;
  globalThis.mowakkilDocTerms = docTerms;
  // بنلف على الموجود (لو طبقة الفصحى شغالة للسعودية الاتنين يشتغلوا مع بعض)
  prevConfirm = window.confirm; prevAlert = window.alert;
  window.confirm = (m) => prevConfirm.call(window, toCompanyTerms(String(m ?? '')));
  window.alert = (m) => prevAlert.call(window, toCompanyTerms(String(m ?? '')));
  walk(document.body);
  observer = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'characterData') fixText(m.target);
      else if (m.type === 'attributes') fixEl(m.target);
      else m.addedNodes.forEach(walk);
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}

export function stopOrgTerms() {
  if (!active) return;
  active = false;
  delete globalThis.mowakkilDocTerms;
  observer?.disconnect(); observer = null;
  if (prevConfirm) window.confirm = prevConfirm;
  if (prevAlert) window.alert = prevAlert;
}
