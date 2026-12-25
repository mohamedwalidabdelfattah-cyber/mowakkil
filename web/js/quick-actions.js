// web/js/quick-actions.js
// أزرار سريعة جوه ملف القضية وملف الموكل: أتعاب جديدة، تسجيل دفعة، قضية جديدة، جلسة —
// الموكل والقضية متعبّيين لوحدهم، من غير ما تخرج للتحصيل أو القضايا وتختارهم تاني.
import { apiJson, hasFeature } from './api.js';
import { openModal } from './modal.js';
import { toast, cur, fmtMoney, localISO, esc } from './ui.js';
import { can } from './access.js';
import { caseTypeGroups, degreeGroups, clientRoles } from './case-types.js';
import { isSaudi } from './country.js';

const METHODS = ['نقدي', 'تحويل بنكي', 'إنستاباي', 'فودافون كاش', 'شيك'];
const remainingOf = (f) => (Number(f.amount_due) || 0) - (Number(f.amount_paid) || 0);

// الصلاحيات (والأتعاب/الدفعات محتاجة ميزة الحسابات في الباقة)
export const canAddFee = () => can('fees.create') && hasFeature('finance');
export const canAddPayment = () => can('fees.create') && hasFeature('finance');

/** شريط أزرار صغير فوق محتوى التاب. buttons: [{ key, label, primary? }] — الضغط بيبعت key لـ onClick */
export function quickBar(el, buttons, onClick) {
  const list = buttons.filter(Boolean);
  if (!list.length) return;
  el.insertAdjacentHTML('afterbegin', `<div class="quick-bar">${list.map(b =>
    `<button type="button" class="btn ${b.primary ? 'btn-primary' : 'btn-ghost'} btn-sm" data-quick="${b.key}">${b.label}</button>`).join('')}</div>`);
  el.querySelector('.quick-bar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-quick]');
    if (b) onClick(b.dataset.quick, b);
  });
}

/** أتعاب جديدة — الموكل ثابت، والقضية ثابتة (من ملف القضية) أو اختيار من قضايا الموكل */
export async function addFee({ clientId = null, caseId = null, cases = [] }, onDone) {
  const fields = [];
  if (!caseId && cases.length) {
    fields.push({ name: 'case_id', label: 'القضية (اختياري)', type: 'select',
      options: [{ value: '', label: '— أتعاب عامة للموكل —' }, ...cases.map(c => ({ value: String(c.id), label: esc(c.case_number || 'قضية #' + c.id) }))] });
  }
  fields.push(
    { name: 'amount_due', label: `المبلغ المتفق عليه (${cur()})`, type: 'number', required: true, placeholder: '15000' },
    { name: 'due_date', label: 'تاريخ الاستحقاق (اختياري)', type: 'date' },
    { name: 'paid_now', label: `اتدفع منها دلوقتي؟ (${cur()} — اختياري)`, type: 'number', placeholder: '0' },
    { name: 'method', label: 'طريقة الدفع (لو اتدفع)', type: 'select', options: METHODS },
    { name: 'notes', label: 'ملاحظات', type: 'textarea', placeholder: 'أتعاب أول درجة / مقدم أتعاب…' },
  );
  const saved = await openModal({
    title: '💰 أتعاب جديدة',
    submitText: 'حفظ',
    initialData: { method: 'نقدي' },
    fields,
    onSubmit: async (d) => {
      const amount = Number(d.amount_due);
      if (!(amount > 0)) throw new Error('اكتب المبلغ');
      const paid = Number(d.paid_now) || 0;
      if (paid < 0 || paid > amount) throw new Error('المدفوع لازم يكون بين صفر والمبلغ المتفق عليه');
      const theCase = caseId || (d.case_id ? Number(d.case_id) : null);
      const r = await apiJson('/api/fees', { method: 'POST', body: JSON.stringify({
        client_id: clientId, case_id: theCase, amount_due: amount, due_date: d.due_date || null, notes: d.notes || null,
      }) });
      // المقدم بيتسجل دفعة عادية (إيصال + قيد) مش amount_paid مباشرة
      const feeId = r?.id || r?.fee_id || r?.data?.id;
      if (paid > 0 && feeId) {
        await apiJson('/api/payments', { method: 'POST', body: JSON.stringify({
          fee_id: feeId, client_id: clientId, case_id: theCase, amount: paid, payment_date: localISO(), method: d.method || 'نقدي',
        }) });
      } else if (paid > 0) {
        toast('اتسجلت الأتعاب — سجّل الدفعة من «تسجيل دفعة»', 'bad');
      }
    },
  });
  if (saved) { toast('✅ اتسجلت الأتعاب', 'ok'); await onDone?.(); }
  return saved;
}

/** تسجيل دفعة — من أتعاب الموكل/القضية المفتوحة، أو على الحساب عموماً */
export async function addPayment({ clientId = null, caseId = null, fees = [], feeId = null }, onDone) {
  const open = fees.filter(f => remainingOf(f) > 0);
  const pre = feeId ? open.find(f => String(f.id) === String(feeId)) : (open.length === 1 ? open[0] : null);
  if (!clientId && !open.length) return toast('مفيش أتعاب مفتوحة — ضيف أتعاب الأول', 'bad');
  const feeLabel = (f) => `${f.case_number ? 'قضية ' + f.case_number : (f.notes || 'أتعاب')} — باقي ${fmtMoney(remainingOf(f))} ${cur()}`;
  const saved = await openModal({
    title: '💵 تسجيل دفعة',
    submitText: 'تسجيل',
    initialData: { fee_id: pre ? String(pre.id) : '', amount: pre ? remainingOf(pre) : '', payment_date: localISO(), method: 'نقدي' },
    fields: [
      ...(open.length ? [{ name: 'fee_id', label: 'عن أتعاب', type: 'select', options: [
        ...(clientId ? [{ value: '', label: '— على الحساب عموماً (مقدم) —' }] : []),
        ...open.map(f => ({ value: String(f.id), label: esc(feeLabel(f)) }))] }] : []),
      { name: 'amount', label: `المبلغ (${cur()})`, type: 'number', required: true },
      { name: 'payment_date', label: 'التاريخ', type: 'date', required: true },
      { name: 'method', label: 'طريقة الدفع', type: 'select', options: METHODS },
      { name: 'notes', label: 'ملاحظات', type: 'textarea' },
    ],
    onSubmit: async (d) => {
      const amount = Number(d.amount);
      if (!(amount > 0)) throw new Error('اكتب المبلغ');
      const fee = open.find(f => String(f.id) === String(d.fee_id));
      if (fee && amount > remainingOf(fee) + 0.001) throw new Error(`المبلغ أكبر من الباقي (${fmtMoney(remainingOf(fee))} ${cur()})`);
      await apiJson('/api/payments', { method: 'POST', body: JSON.stringify({
        fee_id: fee ? fee.id : null,
        client_id: clientId || fee?.client_id || null,
        case_id: fee?.case_id || caseId || null,
        amount, payment_date: d.payment_date, method: d.method, notes: d.notes || null,
      }) });
    },
  });
  if (saved) { toast('✅ اتسجلت الدفعة', 'ok'); await onDone?.(); }
  return saved;
}

/** قضية جديدة لموكل معيّن (من ملفه) */
export async function addCaseForClient(clientId, onDone) {
  const types = caseTypeGroups().flatMap(g => g.types);
  const degrees = degreeGroups().flatMap(g => g.items);
  const opt = v => ({ value: esc(v), label: esc(v) });
  const saved = await openModal({
    title: '📁 قضية جديدة للموكل',
    submitText: 'حفظ القضية',
    fields: [
      { name: 'case_number', label: isSaudi() ? 'رقم القضية (ناجز)' : 'رقم القضية' },
      { name: 'court', label: isSaudi() ? 'المحكمة والدائرة' : 'المحكمة' },
      { name: 'degree', label: isSaudi() ? 'نوع المحكمة / الدرجة' : 'الدرجة', type: 'select', options: degrees.map(opt) },
      { name: 'case_type', label: 'النوع', type: 'select', options: [{ value: '', label: '— اختر —' }, ...types.map(opt)] },
      { name: 'opponent_name', label: 'الخصم (اختياري)' },
      { name: 'client_role', label: 'صفة الموكل', type: 'select', options: [{ value: '', label: '— اختر —' }, ...clientRoles().map(opt)] },
      { name: 'subject', label: 'موضوع الدعوى (اختياري)', type: 'textarea' },
    ],
    onSubmit: async (d) => {
      if (!String(d.case_number || '').trim() && !String(d.court || '').trim()) throw new Error('اكتب رقم القضية أو المحكمة');
      await apiJson('/api/cases', { method: 'POST', body: JSON.stringify({
        client_id: clientId, case_number: String(d.case_number || '').trim(), court: String(d.court || '').trim(),
        degree: d.degree || null, case_type: d.case_type || null, opponent_name: d.opponent_name || null,
        client_role: d.client_role || null, subject: d.subject || null,
      }) });
    },
  });
  if (saved) { toast('✅ اتسجلت القضية', 'ok'); await onDone?.(); }
  return saved;
}

/** جلسة جديدة — لقضية معيّنة أو اختيار من قضايا الموكل */
export async function addSession({ caseId = null, cases = [] }, onDone) {
  const live = cases.filter(c => c.status !== 'مؤرشفة');
  if (!caseId && !live.length) return toast('الموكل ملوش قضايا — ضيف قضية الأول', 'bad');
  const saved = await openModal({
    title: '📅 جلسة جديدة', submitText: 'حفظ الجلسة',
    initialData: live.length === 1 ? { case_id: String(live[0].id) } : {},
    fields: [
      ...(caseId ? [] : [{ name: 'case_id', label: 'القضية', type: 'select', required: true,
        options: [{ value: '', label: '— اختار القضية —' }, ...live.map(c => ({ value: String(c.id), label: esc(c.case_number || 'قضية #' + c.id) }))] }]),
      { name: 'session_date', label: 'تاريخ الجلسة', type: 'date', required: true },
      { name: 'session_time', label: 'الساعة (الرول — اختياري)', type: 'time' },
      { name: 'notes', label: 'ملاحظة / قرار — بتظهر للموكل في البوابة (اختياري)', type: 'textarea' },
      { name: 'internal_note', label: '🔒 ملاحظة داخلية — للمكتب بس، مبتظهرش للموكل (اختياري)', type: 'textarea' },
    ],
    onSubmit: async (d) => {
      const cid = caseId || Number(d.case_id);
      if (!cid) throw new Error('اختار القضية');
      await apiJson('/api/sessions', { method: 'POST', body: JSON.stringify({ case_id: cid, session_date: d.session_date, session_time: d.session_time || null, notes: d.notes || null, internal_note: d.internal_note || null }) });
    },
  });
  if (saved) { toast('✅ اتسجلت الجلسة', 'ok'); await onDone?.(); }
  return saved;
}
