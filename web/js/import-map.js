// web/js/import-map.js
// استيراد القضايا والموكلين والجلسات من إكسل/CSV: التعرف على الأعمدة لوحده + تنضيف القيم.
// (منطق صافي من غير DOM — بيتختبر في tests/intake.test.js، والسيرفر بيعيد التحقق تاني)

export const IMPORT_MAX_ROWS = 1000;

// كل خانة: اسمها في الشاشة + الكلمات اللي ممكن تيجي في عنوان العمود (بعد التطبيع)
export const IMPORT_FIELDS = [
  { key: 'client_name', label: 'اسم الموكل', words: ['اسم الموكل', 'الموكل', 'العميل', 'اسم العميل', 'الموكل الاسم', 'client', 'client name', 'name', 'الاسم'] },
  { key: 'phone', label: 'الموبايل', words: ['موبايل', 'الموبايل', 'تليفون', 'التليفون', 'هاتف', 'الهاتف', 'رقم الموبايل', 'رقم التليفون', 'رقم الهاتف', 'جوال', 'محمول', 'phone', 'mobile', 'tel', 'واتساب'] },
  { key: 'national_id', label: 'الرقم القومي', words: ['الرقم القومي', 'رقم قومي', 'رقم البطاقه', 'البطاقه', 'الهويه', 'رقم الهويه', 'national id', 'id number'] },
  { key: 'case_number', label: 'رقم القضية', words: ['رقم القضيه', 'رقم الدعوي', 'القضيه', 'الدعوي', 'رقم', 'case', 'case number', 'case no', 'رقم الملف'] },
  { key: 'case_year', label: 'السنة', words: ['السنه', 'سنه', 'لسنه', 'year', 'سنه القضيه', 'سنه الدعوي'] },
  { key: 'court', label: 'المحكمة', words: ['المحكمه', 'محكمه', 'court', 'جهه نظر الدعوي'] },
  { key: 'circuit', label: 'الدائرة', words: ['الدائره', 'دائره', 'رقم الدائره', 'circuit', 'الداىره'] },
  { key: 'degree', label: 'الدرجة', words: ['الدرجه', 'درجه التقاضي', 'المرحله', 'degree', 'stage'] },
  { key: 'case_type', label: 'نوع القضية', words: ['نوع القضيه', 'نوع الدعوي', 'النوع', 'نوع', 'type', 'case type', 'التصنيف'] },
  { key: 'subject', label: 'الموضوع', words: ['الموضوع', 'موضوع الدعوي', 'موضوع القضيه', 'الطلبات', 'subject', 'بيان'] },
  { key: 'opponent_name', label: 'الخصم', words: ['الخصم', 'اسم الخصم', 'الخصوم', 'المدعي عليه', 'ضد', 'opponent'] },
  { key: 'client_role', label: 'صفة الموكل', words: ['صفه الموكل', 'الصفه', 'صفه', 'role'] },
  { key: 'session_date', label: 'تاريخ الجلسة', words: ['تاريخ الجلسه', 'الجلسه', 'الجلسه القادمه', 'الجلسه الجايه', 'ميعاد الجلسه', 'موعد الجلسه', 'تاريخ', 'session', 'next session', 'date'] },
  { key: 'session_time', label: 'الساعة', words: ['الساعه', 'الوقت', 'ساعه', 'time'] },
  { key: 'session_notes', label: 'القرار / ملاحظات الجلسة', words: ['القرار', 'قرار', 'ملاحظات', 'ملاحظات الجلسه', 'الطلبات في الجلسه', 'notes', 'decision'] },
  { key: 'claim_amount', label: 'قيمة الدعوى', words: ['قيمه الدعوي', 'المبلغ', 'القيمه', 'المطالبه', 'amount'] },
];

const AR_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };
export const latinDigits = s => String(s ?? '').replace(/[٠-٩۰-۹]/g, d => AR_DIGITS[d]);

/** تطبيع عنوان عمود: همزات، تاء مربوطة، ياء، تشكيل، مسافات، علامات */
export function normHeader(h) {
  return latinDigits(h).toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[_\-./:()#*،,]+/g, ' ').replace(/\s+/g, ' ').trim();
}

const W = IMPORT_FIELDS.map(f => ({ key: f.key, words: f.words.map(normHeader) }));

/** درجة تطابق عنوان مع خانة: 3 = مطابق، 2 = بيبدأ بيها/فيه الكلمة كاملة، 0 = لأ */
function score(h, words) {
  let best = 0;
  for (const w of words) {
    if (!w) continue;
    if (h === w) return 3;
    if (w.length >= 3 && (` ${h} `.includes(` ${w} `))) best = Math.max(best, w.split(' ').length > 1 ? 2.5 : 2);
  }
  return best;
}

/**
 * عناوين الأعمدة → { field: indexOfColumn }. كل عمود بيتربط بخانة واحدة بس، والأعلى درجة يكسب.
 * لو مفيش عنوان واضح للتاريخ/الموبايل بنبص على القيم نفسها (sampleRows).
 */
export function detectColumns(headers, sampleRows = []) {
  const hs = headers.map(normHeader);
  const cand = [];
  hs.forEach((h, i) => W.forEach(f => { const s = score(h, f.words); if (s) cand.push({ i, key: f.key, s }); }));
  cand.sort((a, b) => b.s - a.s || a.i - b.i);
  const map = {}; const used = new Set();
  for (const c of cand) {
    if (map[c.key] !== undefined || used.has(c.i)) continue;
    map[c.key] = c.i; used.add(c.i);
  }
  // من القيم: عمود كله تواريخ → تاريخ الجلسة، عمود كله أرقام موبايل → الموبايل
  const free = headers.map((_, i) => i).filter(i => !used.has(i));
  const col = i => sampleRows.map(r => r?.[i]).filter(v => v !== '' && v != null).slice(0, 20);
  for (const i of free) {
    const vals = col(i); if (vals.length < 2) continue;
    if (map.session_date === undefined && vals.every(v => parseDateCell(v))) { map.session_date = i; used.add(i); continue; }
    if (map.phone === undefined && vals.every(v => /^\+?\d{10,13}$/.test(latinDigits(v).replace(/[\s-]/g, '')))) { map.phone = i; used.add(i); }
  }
  return map;
}

// ---------- القيم ----------
const pad = n => String(n).padStart(2, '0');
function validYmd(y, m, d) {
  if (!(y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 ? `${y}-${pad(m)}-${pad(d)}` : null;
}

/** تاريخ من خانة إكسل: رقم مسلسل، Date، 2026-01-31، 31/1/2026، 31-1-26 → YYYY-MM-DD أو null */
export function parseDateCell(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date && !isNaN(v)) return validYmd(v.getFullYear(), v.getMonth() + 1, v.getDate());
  if (typeof v === 'number') {
    if (v < 20000 || v > 80000) return null; // مسلسل إكسل (1954 → 2119)
    const dt = new Date(Math.round((v - 25569) * 86400000));
    return validYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }
  const s = latinDigits(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/);
  if (m) return validYmd(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:\s.*)?$/);
  if (m) { let y = +m[3]; if (y < 100) y += 2000; return validYmd(y, +m[2], +m[1]); } // مصر: يوم/شهر/سنة
  if (/^\d{5}(\.\d+)?$/.test(s)) return parseDateCell(Number(s));
  return null;
}

/** الساعة: 9، 9:30، 09:30 ص، 1:00 م، كسر يوم من إكسل (0.375) → HH:MM أو null */
export function parseTimeCell(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && v > 0 && v < 1) { const mins = Math.round(v * 1440); return `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`; }
  const s = latinDigits(v).trim();
  const m = s.match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(ص|م|am|pm|صباح[اً]?|مساء[اً]?)?$/i);
  if (!m) return null;
  let h = +m[1]; const mi = +(m[2] || 0); const ap = (m[3] || '').toLowerCase();
  if (/^(م|pm|مساء)/.test(ap) && h < 12) h += 12;
  if (/^(ص|am|صباح)/.test(ap) && h === 12) h = 0;
  return h <= 23 && mi <= 59 ? `${pad(h)}:${pad(mi)}` : null;
}

/** رقم القضية بالشكل المصري «1234 لسنة 2026» (لو السنة في عمود لوحدها أو مكتوبة 1234/2026) */
export function buildCaseNumber(num, year) {
  let n = latinDigits(num ?? '').trim().replace(/\s+/g, ' ');
  let y = latinDigits(year ?? '').trim();
  if (!n) return '';
  if (/لسن[ةه]/.test(n)) return n.replace(/لسنه/g, 'لسنة');
  const m = n.match(/^(\d{1,7})\s*[/\\-]\s*(\d{4})$/);
  if (m && !y) { n = m[1]; y = m[2]; }
  if (/^\d{2}$/.test(y)) y = String(2000 + Number(y) > new Date().getFullYear() + 1 ? 1900 + Number(y) : 2000 + Number(y));
  return /^\d{4}$/.test(y) ? `${n} لسنة ${y}` : n;
}

export function cleanPhone(v) {
  const s = latinDigits(v ?? '').replace(/[^\d+]/g, '');
  return s.replace(/^\+?20(?=1\d{9}$)/, '0').replace(/^(?=1[0125]\d{8}$)/, '0').slice(0, 20);
}

const str = (v, n) => { const s = latinDigits(v ?? '').toString().replace(/\s+/g, ' ').trim(); return s ? s.slice(0, n) : ''; };

/**
 * صفوف الشيت → سجلات جاهزة للإرسال + مشاكل لكل صف.
 * @param rows   مصفوفة صفوف (من غير صف العناوين)
 * @param map    { field: colIndex } من detectColumns أو تعديل المستخدم
 * @param opts.rowOffset رقم أول صف في الشيت (للرسائل) — الافتراضي 2 (بعد العناوين)
 */
export function rowsToRecords(rows, map, { rowOffset = 2 } = {}) {
  const get = (r, k) => (map[k] === undefined || map[k] === null || map[k] === '' ? '' : r[map[k]]);
  const records = []; const problems = [];
  rows.forEach((r, idx) => {
    if (!Array.isArray(r) || r.every(v => v === '' || v == null)) return;
    const line = idx + rowOffset;
    const rec = {
      row: line,
      client_name: str(get(r, 'client_name'), 200),
      phone: cleanPhone(get(r, 'phone')),
      national_id: str(get(r, 'national_id'), 20).replace(/\D/g, ''),
      case_number: buildCaseNumber(get(r, 'case_number'), get(r, 'case_year')).slice(0, 120),
      court: str(get(r, 'court'), 200),
      circuit: str(get(r, 'circuit'), 60),
      degree: str(get(r, 'degree'), 60),
      case_type: str(get(r, 'case_type'), 80),
      subject: str(get(r, 'subject'), 2000),
      opponent_name: str(get(r, 'opponent_name'), 200),
      client_role: str(get(r, 'client_role'), 50),
      session_date: null, session_time: null,
      session_notes: str(get(r, 'session_notes'), 1000),
      claim_amount: null,
    };
    const rawDate = get(r, 'session_date');
    if (rawDate !== '' && rawDate != null) {
      rec.session_date = parseDateCell(rawDate);
      if (!rec.session_date) problems.push({ row: line, msg: `تاريخ الجلسة «${String(rawDate).slice(0, 30)}» مش مفهوم — الصف هيتسجل من غير جلسة` });
    }
    rec.session_time = parseTimeCell(get(r, 'session_time'));
    const amt = Number(latinDigits(get(r, 'claim_amount')).replace(/[,\s]/g, ''));
    if (amt > 0 && amt < 1e13) rec.claim_amount = amt;
    if (rec.circuit && rec.court && !rec.court.includes('دائر')) rec.court = `${rec.court} — الدائرة ${rec.circuit}`.slice(0, 200);
    else if (rec.circuit && !rec.court) rec.court = `الدائرة ${rec.circuit}`;
    if (!rec.client_name && !rec.case_number && !rec.court) { problems.push({ row: line, msg: 'مفيش اسم موكل ولا رقم قضية ولا محكمة — اتساب' }); return; }
    records.push(rec);
  });
  if (records.length > IMPORT_MAX_ROWS) problems.push({ row: 0, msg: `الملف فيه ${records.length} صف — هيتاخد أول ${IMPORT_MAX_ROWS} بس` });
  return { records: records.slice(0, IMPORT_MAX_ROWS), problems };
}
