// worker/lib/intake-draft.js
// تنضيف اللي الذكاء الاصطناعي طلّعه من صورة صحيفة الدعوى أو الرول (مسودة — المحامي بيراجعها قبل الحفظ).
// أي قيمة مش بالشكل الصح بتتشال بدل ما تتحفظ غلط، وبنكمّل من النص نفسه بتعبيرات بسيطة.
import { parseDateCell, parseTimeCell, buildCaseNumber, latinDigits, cleanPhone } from '../../web/js/import-map.js';

const s = (v, n = 200) => { const t = latinDigits(v ?? '').toString().replace(/\s+/g, ' ').trim(); return t && !/^(null|غير (مذكور|محدد|واضح)|—|-|لا يوجد|n\/a)$/i.test(t) ? t.slice(0, n) : ''; };
const names = v => (Array.isArray(v) ? v : v ? [v] : []).map(x => s(typeof x === 'object' ? x?.name : x, 200)).filter(Boolean).slice(0, 10);

/** «رقم 1234 لسنة 2025» من النص (أول واحد) */
export function caseNumberFromText(text) {
  const t = latinDigits(text || '');
  const m = t.match(/(?:رقم|القضي[ةه]|الدعو[ىي])\s*(?:رقم)?\s*[:：]?\s*(\d{1,7})\s*(?:لسن[ةه]|\/)\s*(\d{4})/);
  return m ? `${m[1]} لسنة ${m[2]}` : '';
}

/** أول تاريخ جلسة في النص: «بجلسة 12/3/2026» أو «جلسة يوم ... الموافق 2026/03/12» */
export function sessionDateFromText(text) {
  const t = latinDigits(text || '');
  const m = t.match(/(?:جلس[ةه]|الموافق|لجلس[ةه])[^\d]{0,40}(\d{1,4}[/\-.]\d{1,2}[/\-.]\d{2,4})/);
  return m ? parseDateCell(m[1]) : null;
}

function cleanSession(x) {
  const date = parseDateCell(x?.session_date ?? x?.date);
  return {
    case_number: buildCaseNumber(s(x?.case_number, 60), s(x?.case_year ?? x?.year, 4)).slice(0, 120),
    court: s(x?.court),
    circuit: s(x?.circuit, 60),
    session_date: date,
    session_time: parseTimeCell(s(x?.session_time ?? x?.time, 12)),
    parties: s(x?.parties, 300),
    decision: s(x?.decision ?? x?.notes, 500),
  };
}

/**
 * @param raw  JSON من النموذج: { kind, case:{...}, sessions:[...] }
 * @param text نص الـ OCR (لاستكمال رقم القضية وتاريخ الجلسة)
 * @returns { kind: 'petition'|'roll'|'unknown', case, sessions, warnings }
 */
export function normalizeDraft(raw, text = '') {
  const r = raw && typeof raw === 'object' ? raw : {};
  const kind = ['petition', 'roll'].includes(r.kind) ? r.kind : 'unknown';
  const c = r.case && typeof r.case === 'object' ? r.case : {};
  const warnings = [];
  const kase = {
    case_number: buildCaseNumber(s(c.case_number, 60), s(c.case_year ?? c.year, 4)).slice(0, 120) || caseNumberFromText(text),
    court: s(c.court),
    circuit: s(c.circuit, 60),
    degree: s(c.degree, 60),
    case_type: s(c.case_type, 80),
    subject: s(c.subject, 2000),
    plaintiffs: names(c.plaintiffs),
    defendants: names(c.defendants),
    claim_amount: Number(latinDigits(c.claim_amount ?? '').replace(/[,\s]/g, '')) > 0 ? Number(latinDigits(c.claim_amount).replace(/[,\s]/g, '')) : null,
    session_date: parseDateCell(s(c.session_date, 30)) || sessionDateFromText(text),
    session_time: parseTimeCell(s(c.session_time, 12)),
    client_phone: cleanPhone(s(c.client_phone, 30)) || '',
  };
  if (kase.claim_amount && kase.claim_amount > 1e13) kase.claim_amount = null;
  const sessions = (Array.isArray(r.sessions) ? r.sessions : []).slice(0, 150).map(cleanSession).filter(x => x.case_number || x.session_date);
  if (kind === 'petition' && !kase.case_number) warnings.push('رقم القضية مش ظاهر — غالباً الصحيفة لسه ما اتقيدتش، اكتبه بعد القيد.');
  if (kind === 'petition' && !kase.session_date) warnings.push('تاريخ الجلسة مش ظاهر — راجعه من الصحيفة.');
  if (sessions.some(x => !x.session_date)) warnings.push('فيه سطور في الرول من غير تاريخ — هتاخد تاريخ الرول اللي هتكتبه.');
  return { kind, case: kase, sessions, warnings };
}

export const DRAFT_SYSTEM = `انت مساعد إدخال بيانات في مكتب محاماة مصري. هيجيلك نص متقري بالـ OCR من صورة مستند قضائي.
حدّد نوعه: "petition" (صحيفة دعوى/طعن/إعلان فيها قضية واحدة) أو "roll" (رول/أجندة جلسات فيها كذا قضية) أو "unknown".
طلّع البيانات اللي مكتوبة فعلاً بس. ممنوع تخمّن أو تألّف أي رقم أو اسم أو تاريخ — لو مش موجود سيبه "".
التواريخ بالشكل YYYY-MM-DD، والساعة HH:MM (24 ساعة). الأرقام بالأرقام الإنجليزي.
رجّع JSON بس من غير أي كلام:
{"kind":"petition|roll|unknown",
 "case":{"case_number":"الرقم بس","case_year":"السنة","court":"المحكمة","circuit":"الدائرة","degree":"جزئي|ابتدائي|استئناف|نقض|محكمة الأسرة|اقتصادية ابتدائية|...","case_type":"مدني|جنح|أحوال شخصية|تجاري|عمالي|إداري|...","subject":"الموضوع والطلبات في سطرين","plaintiffs":["المدعين"],"defendants":["المدعى عليهم"],"claim_amount":"","session_date":"","session_time":"","client_phone":""},
 "sessions":[{"case_number":"","case_year":"","court":"","circuit":"","session_date":"","session_time":"","parties":"الخصوم باختصار","decision":"القرار/الطلب لو مكتوب"}]}
في الصحيفة: sessions فاضية. في الرول: case فاضي والقضايا كلها في sessions.`;
