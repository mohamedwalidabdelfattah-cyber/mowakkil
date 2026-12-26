// web/js/real-estate.js
// حزمة العقارات (حسابات الشركات): الثوابت وحساب جدول الأقساط واستيراد الوحدات — مشترك بين السيرفر والواجهة (من غير DOM).

export const UNIT_TYPES = [
  { id: 'apartment', label: 'شقة' }, { id: 'villa', label: 'فيلا' }, { id: 'townhouse', label: 'تاون هاوس' },
  { id: 'duplex', label: 'دوبلكس' }, { id: 'shop', label: 'محل تجاري' }, { id: 'office', label: 'مكتب إداري' },
  { id: 'clinic', label: 'عيادة' }, { id: 'land', label: 'أرض' }, { id: 'other', label: 'تاني' },
];
export const UNIT_STATUSES = {
  available: { label: 'متاحة', tone: 'gray' },
  reserved:  { label: 'محجوزة', tone: 'info' },
  sold:      { label: 'مباعة', tone: 'warn' },
  delivered: { label: 'اتسلمت', tone: 'ok' },
  cancelled: { label: 'اتفسخت / اتلغت', tone: 'bad' },
};
export const PAY_KINDS = [
  { id: 'down', label: 'مقدم' }, { id: 'cheque', label: 'شيك' }, { id: 'installment', label: 'قسط (تحويل/نقدي)' },
  { id: 'maintenance', label: 'وديعة صيانة' }, { id: 'other', label: 'تاني' },
];
export const PAY_STATUSES = {
  pending:   { label: 'مستحق', tone: 'info' },
  paid:      { label: 'اتحصّل', tone: 'ok' },
  bounced:   { label: 'مرتد', tone: 'bad' },
  cancelled: { label: 'ملغي', tone: 'gray' },
};
export const unitTypeOf = id => UNIT_TYPES.find(t => t.id === id) || UNIT_TYPES[UNIT_TYPES.length - 1];
export const unitStatusOf = id => UNIT_STATUSES[id] || UNIT_STATUSES.available;
export const payKindOf = id => PAY_KINDS.find(k => k.id === id) || PAY_KINDS[PAY_KINDS.length - 1];
export const payStatusOf = id => PAY_STATUSES[id] || PAY_STATUSES.pending;
export const MAX_SCHEDULE = 240; // 20 سنة شهري

const isISO = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));
export { isISO };

/** إضافة شهور مع تثبيت اليوم (31 يناير + شهر = 28/29 فبراير) */
export function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

/** رقم الشيك اللي بعده: «000123» ← «000124» (بيحافظ على الأصفار) — لو مش رقم بيرجع فاضي */
export function nextChequeNo(no, step) {
  const m = String(no || '').match(/^(.*?)(\d+)$/);
  if (!m) return step ? null : (no || null);
  const n = String(Number(m[2]) + step).padStart(m[2].length, '0');
  return m[1] + n;
}

const round2 = n => Math.round(n * 100) / 100;

/**
 * جدول الأقساط: { total, down, downDate, count, everyMonths, start, kind, firstChequeNo, bank }
 * الباقي بعد المقدم بيتقسم بالتساوي، وفرق التقريب بيتحط على آخر قسط (المجموع = الإجمالي بالظبط).
 */
export function buildSchedule(o = {}) {
  const total = Number(o.total), down = Number(o.down || 0), count = Math.trunc(Number(o.count || 0));
  const every = Math.trunc(Number(o.everyMonths || 1));
  if (!(total > 0)) return { error: 'اكتب إجمالي المبلغ' };
  if (down < 0 || down > total) return { error: 'المقدم أكبر من الإجمالي' };
  if (!isISO(o.start)) return { error: 'اختار تاريخ أول قسط' };
  if (count < 0 || count > MAX_SCHEDULE) return { error: `عدد الأقساط من 1 لـ ${MAX_SCHEDULE}` };
  if (![1, 2, 3, 4, 6, 12].includes(every)) return { error: 'كل كام شهر؟ (1، 2، 3، 4، 6، 12)' };
  const rest = round2(total - down);
  if (rest > 0 && count < 1) return { error: 'اكتب عدد الأقساط' };
  const kind = ['cheque', 'installment'].includes(o.kind) ? o.kind : 'cheque';
  const items = [];
  if (down > 0) items.push({ kind: 'down', amount: round2(down), due_date: isISO(o.downDate) ? o.downDate : o.start, cheque_no: null, bank: null });
  if (rest > 0) {
    const each = Math.floor((rest / count) * 100) / 100;
    for (let i = 0; i < count; i++) {
      const amount = i === count - 1 ? round2(rest - each * (count - 1)) : each;
      items.push({
        kind, amount, due_date: addMonths(o.start, i * every),
        cheque_no: kind === 'cheque' && o.firstChequeNo ? nextChequeNo(String(o.firstChequeNo).trim(), i) : null,
        bank: kind === 'cheque' && o.bank ? String(o.bank).trim().slice(0, 80) : null,
      });
    }
  }
  return { items, sum: round2(items.reduce((s, x) => s + x.amount, 0)) };
}

// ---------- استيراد الوحدات من Excel ----------
export const UNIT_IMPORT_FIELDS = [
  { k: 'code', label: 'رقم الوحدة', req: true, hints: ['رقم الوحده', 'الوحده', 'كود', 'unit', 'code', 'رقم الشقه', 'الشقه'] },
  { k: 'building', label: 'المبنى / العمارة', hints: ['مبني', 'عماره', 'برج', 'بلوك', 'building', 'block', 'tower'] },
  { k: 'floor', label: 'الدور', hints: ['دور', 'طابق', 'floor'] },
  { k: 'unit_type', label: 'النوع', hints: ['نوع', 'type'] },
  { k: 'area', label: 'المساحة', hints: ['مساحه', 'م2', 'area', 'sqm'] },
  { k: 'price', label: 'السعر', hints: ['سعر', 'ثمن', 'قيمه', 'price', 'total'] },
  { k: 'status', label: 'الحالة', hints: ['حاله', 'status'] },
  { k: 'buyer_name', label: 'اسم المشتري', hints: ['مشتري', 'عميل', 'اسم', 'buyer', 'customer', 'client'] },
  { k: 'buyer_national_id', label: 'الرقم القومي / الهوية', hints: ['قومي', 'هويه', 'بطاقه', 'national', 'id'] },
  { k: 'buyer_phone', label: 'الموبايل', hints: ['موبايل', 'تليفون', 'هاتف', 'جوال', 'phone', 'mobile'] },
  { k: 'buyer_address', label: 'العنوان', hints: ['عنوان', 'address'] },
  { k: 'contract_date', label: 'تاريخ التعاقد', hints: ['تاريخ التعاقد', 'تاريخ العقد', 'تعاقد', 'contract'] },
  { k: 'delivery_date', label: 'ميعاد التسليم', hints: ['تسليم', 'استلام', 'delivery'] },
];
const norm = s => String(s || '').trim().toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[\s_\-./]+/g, ' ');
export function detectUnitColumns(headers) {
  const map = {}, used = new Set();
  for (const f of UNIT_IMPORT_FIELDS) {
    const i = headers.findIndex((h, idx) => !used.has(idx) && f.hints.some(x => norm(h).includes(norm(x))));
    if (i >= 0) { map[f.k] = i; used.add(i); }
  }
  return map;
}
export function parseUnitType(v) {
  const s = norm(v);
  if (!s) return 'apartment';
  const hit = UNIT_TYPES.find(t => s.includes(norm(t.label)) || s === t.id);
  if (hit) return hit.id;
  if (/محل|shop|retail/.test(s)) return 'shop';
  if (/مكتب|اداري|office/.test(s)) return 'office';
  if (/فيلا|villa/.test(s)) return 'villa';
  return 'other';
}
export function parseUnitStatus(v, hasBuyer) {
  const s = norm(v);
  if (/مسلم|استلم|اتسلم|deliver/.test(s)) return 'delivered';
  if (/مباع|بيع|sold/.test(s)) return 'sold';
  if (/محجوز|حجز|reserv/.test(s)) return 'reserved';
  if (/فسخ|ملغ|الغ|cancel/.test(s)) return 'cancelled';
  if (/متاح|فاضي|avail/.test(s)) return 'available';
  return hasBuyer ? 'sold' : 'available';
}
export function parseNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v ?? '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[,،\s]/g, '').replace(/[^\d.]/g, '');
  return s && !Number.isNaN(Number(s)) ? Number(s) : null;
}
export function parseDate(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10); // تاريخ Excel
  const s = String(v).trim().replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return fix(m[1], m[2], m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/); // يوم/شهر/سنة (الشكل العربي)
  if (m) return fix(m[3], m[2], m[1]);
  return null;
  function fix(y, mo, d) { const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`; return isISO(iso) ? iso : null; }
}
/** صفوف الجدول ← وحدات جاهزة + مشاكل (رقم الصف كما في Excel) */
export function rowsToUnits(rows, map, { startRow = 2 } = {}) {
  const units = [], problems = [], seen = new Set();
  rows.forEach((r, i) => {
    const g = k => (map[k] === undefined ? '' : r[map[k]]);
    const code = String(g('code') ?? '').trim();
    const rowNo = startRow + i;
    if (!code && rows[i].every(c => String(c ?? '').trim() === '')) return;
    if (!code) return problems.push({ row: rowNo, msg: 'رقم الوحدة فاضي' });
    const key = `${String(g('building') ?? '').trim()}|${code}`.toLowerCase();
    if (seen.has(key)) return problems.push({ row: rowNo, msg: `الوحدة ${code} متكررة في الملف` });
    seen.add(key);
    const buyer = String(g('buyer_name') ?? '').trim();
    const u = {
      code: code.slice(0, 40), building: str(g('building'), 40), floor: str(g('floor'), 20), unit_type: parseUnitType(g('unit_type')),
      area: parseNum(g('area')), price: parseNum(g('price')), status: parseUnitStatus(g('status'), !!buyer),
      buyer_name: buyer ? buyer.slice(0, 160) : null, buyer_national_id: str(g('buyer_national_id'), 30), buyer_phone: str(g('buyer_phone'), 30),
      buyer_address: str(g('buyer_address'), 300), contract_date: parseDate(g('contract_date')), delivery_date: parseDate(g('delivery_date')),
    };
    if (map.contract_date !== undefined && String(g('contract_date') ?? '').trim() && !u.contract_date) problems.push({ row: rowNo, msg: 'تاريخ التعاقد مش مفهوم — اتساب فاضي', soft: true });
    units.push(u);
  });
  return { units, problems };
  function str(v, n) { const s = String(v ?? '').trim(); return s ? s.slice(0, n) : null; }
}
