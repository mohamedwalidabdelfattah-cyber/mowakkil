// web/js/contract-import.js
// استيراد العقود من إكسل/CSV (حسابات الشركات): التعرف على الأعمدة لوحده + تنضيف القيم + مشاكل كل صف.
// منطق صافي من غير DOM — الواجهة بتستعمله للمعاينة، والسيرفر بيعيد التحقق تاني.
import { normHeader, parseDateCell, latinDigits } from './import-map.js';
import { CONTRACT_TYPES } from './contracts.js';

export const CONTRACT_IMPORT_MAX_ROWS = 2000;   // في الملف الواحد
export const CONTRACT_IMPORT_CHUNK = 200;       // في الطلب الواحد للسيرفر

export const CONTRACT_IMPORT_FIELDS = [
  { key: 'title', label: 'عنوان العقد *', words: ['عنوان العقد', 'العقد', 'اسم العقد', 'العنوان', 'موضوع العقد', 'title', 'contract', 'contract name', 'البيان'] },
  { key: 'contract_type', label: 'النوع', words: ['نوع العقد', 'النوع', 'نوع', 'type', 'contract type', 'التصنيف'] },
  { key: 'client_name', label: 'الجهة', words: ['الجهه', 'الشركه', 'الشركه التابعه', 'الاداره', 'الجهه المتعاقده', 'entity', 'company', 'subsidiary'] },
  { key: 'counterparty', label: 'الطرف التاني', words: ['الطرف الثاني', 'الطرف التاني', 'الطرف الاخر', 'المتعاقد', 'المورد', 'العميل', 'المقاول', 'counterparty', 'party', 'vendor', 'supplier'] },
  { key: 'value', label: 'القيمة', words: ['القيمه', 'قيمه العقد', 'المبلغ', 'value', 'amount', 'contract value'] },
  { key: 'currency', label: 'العملة', words: ['العمله', 'عمله', 'currency'] },
  { key: 'start_date', label: 'تاريخ البداية', words: ['تاريخ البدايه', 'البدايه', 'من', 'تاريخ البدء', 'تاريخ السريان', 'start', 'start date', 'from', 'تاريخ التوقيع'] },
  { key: 'end_date', label: 'تاريخ النهاية', words: ['تاريخ النهايه', 'النهايه', 'الي', 'لحد', 'تاريخ الانتهاء', 'الانتهاء', 'end', 'end date', 'to', 'expiry', 'expiry date'] },
  { key: 'auto_renew', label: 'تجديد تلقائي', words: ['تجديد تلقائي', 'التجديد التلقائي', 'التجديد', 'يتجدد تلقائيا', 'auto renew', 'renewal', 'auto renewal'] },
  { key: 'renewal_months', label: 'مدة التجديد (شهور)', words: ['مده التجديد', 'مده التجديد بالشهور', 'renewal months', 'renewal term'] },
  { key: 'notice_days', label: 'مدة الإخطار (أيام)', words: ['مده الاخطار', 'الاخطار', 'مهله الاخطار', 'ايام الاخطار', 'notice', 'notice days', 'notice period'] },
  { key: 'status', label: 'الحالة', words: ['الحاله', 'حاله العقد', 'status'] },
  { key: 'notes', label: 'ملاحظات', words: ['ملاحظات', 'ملاحظه', 'notes', 'comments', 'تفاصيل'] },
];

const W = CONTRACT_IMPORT_FIELDS.map(f => ({ key: f.key, words: f.words.map(normHeader) }));
function score(h, words) {
  let best = 0;
  for (const w of words) {
    if (!w) continue;
    if (h === w) return 3;
    if (w.length >= 3 && ` ${h} `.includes(` ${w} `)) best = Math.max(best, w.includes(' ') ? 2.5 : 2);
  }
  return best;
}

/** عناوين الأعمدة → { field: index } (كل عمود لخانة واحدة، والأعلى درجة يكسب) */
export function detectContractColumns(headers) {
  const hs = headers.map(normHeader);
  const cand = [];
  hs.forEach((h, i) => W.forEach(f => { const s = score(h, f.words); if (s) cand.push({ i, key: f.key, s }); }));
  cand.sort((a, b) => b.s - a.s || a.i - b.i);
  const map = {}; const used = new Set();
  for (const c of cand) {
    if (map[c.key] !== undefined || used.has(c.i)) continue;
    map[c.key] = c.i; used.add(c.i);
  }
  return map;
}

const TYPE_WORDS = [
  ['lease', ['ايجار', 'اجاره', 'lease', 'rent']], ['supply', ['توريد', 'supply']], ['sale', ['بيع', 'شراء', 'sale', 'purchase']],
  ['construction', ['مقاولات', 'مقاوله', 'انشاءات', 'construction']], ['services', ['خدمات', 'service', 'services', 'مقاوله من الباطن']],
  ['employment', ['عمل', 'توظيف', 'employment']], ['agency', ['وكاله', 'توزيع', 'agency', 'distribution']],
  ['partnership', ['شراكه', 'مساهمين', 'partnership', 'shareholders']], ['nda', ['سريه', 'nda', 'عدم افصاح']],
  ['loan', ['قرض', 'تمويل', 'loan', 'finance']], ['real_estate', ['تطوير', 'تسويق عقاري', 'عقاري', 'real estate']],
];
export function parseContractType(v) {
  const s = normHeader(v);
  if (!s) return null;
  const byLabel = CONTRACT_TYPES.find(t => normHeader(t.label) === s || t.id === s);
  if (byLabel) return byLabel.id;
  for (const [id, words] of TYPE_WORDS) if (words.some(w => ` ${s} `.includes(` ${normHeader(w)} `) || s === normHeader(w))) return id;
  return 'other';
}

const STATUS_WORDS = [
  ['active', ['ساري', 'سارى', 'شغال', 'نافذ', 'active', 'in force']], ['draft', ['مسوده', 'draft']],
  ['review', ['مراجعه', 'تحت المراجعه', 'review']], ['signed', ['اتوقع', 'موقع', 'signed']],
  ['expired', ['منتهي', 'انتهي', 'expired']], ['terminated', ['مفسوخ', 'اتفسخ', 'ملغي', 'terminated', 'cancelled']],
];
export function parseContractStatus(v) {
  const s = normHeader(v);
  if (!s) return null;
  for (const [id, words] of STATUS_WORDS) if (words.some(w => s === normHeader(w) || s.startsWith(normHeader(w)))) return id;
  return undefined;
}

export function parseYesNo(v) {
  if (v === true || v === 1) return 1;
  const s = normHeader(v);
  if (!s) return 0;
  if (['نعم', 'ايوه', 'ايوا', 'اه', 'yes', 'y', 'true', '1', 'تلقائي', 'يتجدد', 'بيتجدد', '✓', '✔'].includes(s)) return 1;
  return 0;
}

export function parseAmount(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : undefined;
  const s = latinDigits(v).replace(/[٬,\s]/g, '').replace(/٫/g, '.').replace(/[^\d.]/g, '');
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined;
}

const intIn = (v, max) => {
  if (v == null || v === '') return null;
  const n = Number(latinDigits(v).replace(/[^\d]/g, ''));
  return Number.isInteger(n) && n > 0 && n <= max ? n : undefined;
};
const str = (v, n) => { const s = latinDigits(v ?? '').toString().replace(/\s+/g, ' ').trim(); return s ? s.slice(0, n) : ''; };

/** مفتاح التكرار: نفس العنوان والطرف التاني وتاريخ النهاية */
export const dupKey = r => [normHeader(r.title), normHeader(r.counterparty || ''), r.end_date || ''].join('|');

/**
 * صفوف الشيت → سجلات + مشاكل كل صف (errors = الصف مش هيتسجل، warnings = هيتسجل بس فيه حاجة اتشالت)
 */
export function rowsToContracts(rows, map, { rowOffset = 2 } = {}) {
  const get = (r, k) => (map[k] === undefined || map[k] === null || map[k] === '' ? '' : r[map[k]]);
  const records = []; const problems = []; const seen = new Set();
  rows.forEach((r, idx) => {
    const row = idx + rowOffset;
    if (!Array.isArray(r) || r.every(v => v === '' || v == null)) return;
    const errors = []; const warnings = [];
    const rec = { row, title: str(get(r, 'title'), 300) };
    if (!rec.title) errors.push('مفيش عنوان');
    const t = get(r, 'contract_type'); if (t !== '') rec.contract_type = parseContractType(t);
    const cl = str(get(r, 'client_name'), 200); if (cl) rec.client_name = cl;
    const cp = str(get(r, 'counterparty'), 300); if (cp) rec.counterparty = cp;
    const val = parseAmount(get(r, 'value'));
    if (val === undefined) warnings.push('القيمة مش رقم — اتشالت'); else if (val !== null) rec.value = val;
    const cur = str(get(r, 'currency'), 10).toUpperCase();
    if (cur) { if (/^[A-Z]{3}$/.test(cur)) rec.currency = cur; else if (/جنيه|ج\.?م/.test(cur)) rec.currency = 'EGP'; else if (/ريال/.test(cur)) rec.currency = 'SAR'; else if (/دولار/.test(cur)) rec.currency = 'USD'; else warnings.push('العملة مش معروفة — اتشالت'); }
    for (const k of ['start_date', 'end_date']) {
      const raw = get(r, k);
      if (raw === '' || raw == null) continue;
      const d = parseDateCell(raw);
      if (d) rec[k] = d; else warnings.push(`${k === 'start_date' ? 'تاريخ البداية' : 'تاريخ النهاية'} مش مفهوم — اتشال`);
    }
    if (rec.start_date && rec.end_date && rec.end_date < rec.start_date) { errors.push('تاريخ النهاية قبل البداية'); }
    rec.auto_renew = parseYesNo(get(r, 'auto_renew'));
    const rm = intIn(get(r, 'renewal_months'), 120); if (rm === undefined) warnings.push('مدة التجديد مش مظبوطة — اتشالت'); else if (rm) rec.renewal_months = rm;
    const nd = intIn(get(r, 'notice_days'), 730); if (nd === undefined) warnings.push('مدة الإخطار مش مظبوطة — اتشالت'); else if (nd) rec.notice_days = nd;
    if (rec.notice_days && !rec.auto_renew) rec.auto_renew = 1; // مدة إخطار = العقد بيتجدد لوحده
    const st = parseContractStatus(get(r, 'status'));
    if (st === undefined) warnings.push('الحالة مش معروفة — هيتسجل «ساري»');
    rec.status = st || (rec.end_date || rec.start_date ? 'active' : 'draft');
    if (['approved'].includes(rec.status)) rec.status = 'active';
    const notes = str(get(r, 'notes'), 4000); if (notes) rec.notes = notes;
    if (!errors.length) {
      const k = dupKey(rec);
      if (seen.has(k)) errors.push('مكرر في نفس الملف'); else seen.add(k);
    }
    if (errors.length || warnings.length) problems.push({ row, errors, warnings, title: rec.title });
    if (!errors.length) records.push(rec);
  });
  return { records, problems };
}
