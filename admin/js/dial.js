// admin/js/dial.js
// زرار «اتصل» و«واتساب» جنب أي رقم عميل في اللوحة:
//  - tel:+20… (أو +966 للمكاتب السعودية) → ضغطة واحدة بتفتح الاتصال على الموبايل أو برنامج الاتصال على الكمبيوتر
//  - أول ما الموظف يضغط، فورم نتيجة المكالمة بيتفتح لوحده (رد / ما ردّش / مشغول / يكلّمني تاني الساعة… / ملاحظات / المتابعة الجاية)
// كل الأزرار بتشتغل بـ event delegation من app.js (installDialer) — أي شاشة بتحط contactButtons() وخلاص.

import { saApiJson } from './api.js';
import { esc, toast, cairoDay } from './ui.js';

export const OUTCOMES = {
  answered: 'رد واتكلمنا',
  no_answer: 'ما ردّش',
  busy: 'مشغول',
  callback: 'يكلّمني تاني',
  interested: 'مهتم',
  not_interested: 'مش مهتم',
  subscribed: 'اشترك',
  wrong_number: 'رقم غلط',
};
export const CHANNELS = { call: 'مكالمة', whatsapp: 'واتساب', meeting: 'مقابلة' };
// النتايج اللي معناها «لازم نكلّمه تاني» → بنقترح بكرة لوحدنا
const NEEDS_NEXT = ['no_answer', 'busy', 'callback', 'interested'];

// رقم دولي بـ + حسب دولة المكتب (مصر افتراضياً)
export function intlPhone(phone, country = 'EG') {
  const s = String(phone || '').trim();
  if (!s) return '';
  let d = s.replace(/\D/g, '');
  if (s.startsWith('+') || d.startsWith('00')) return '+' + d.replace(/^00/, '');
  if (country === 'SA') {
    if (/^966\d{8,9}$/.test(d)) return '+' + d;
    if (/^0\d{8,9}$/.test(d)) return '+966' + d.slice(1);
    if (/^5\d{8}$/.test(d)) return '+966' + d;
  }
  if (/^01\d{9}$/.test(d)) return '+20' + d.slice(1);       // 01xxxxxxxxx
  if (/^1\d{9}$/.test(d)) return '+20' + d;                  // من غير الصفر
  if (/^20\d{10}$/.test(d)) return '+' + d;                  // 20…
  if (/^0\d{7,9}$/.test(d)) return '+20' + d.slice(1);       // أرضي مصري
  if (d.length >= 11 && d.length <= 15) return '+' + d.replace(/^0+/, '');
  return '';
}
// عرض مقروء: +20 10 1234 5678
export function prettyPhone(p) {
  const m = String(p).match(/^\+20(\d{2})(\d{4})(\d{4})$/);
  return m ? `+20 ${m[1]} ${m[2]} ${m[3]}` : p;
}

// أزرار التواصل لعميل واحد (HTML). ctx = بيانات بتتبعت لفورم النتيجة.
export function contactButtons({ phone, country = 'EG', officeId, leadId = null, officeName = '', taskId = null, name = '', waText = '' }, { compact = false, wa = true } = {}) {
  const intl = intlPhone(phone, country);
  if (!intl) return phone ? `<span class="adm-nophone" title="${esc(phone)}">⚠️ رقم مش مفهوم: <span class="mono">${esc(phone)}</span></span>` : '';
  const data = `data-office="${Number(officeId) || ''}" data-task="${taskId || ''}" data-name="${esc(officeName)}" data-lead="${Number(leadId) || ''}"`;
  const text = waText || `أهلاً ${name || ''}، معاك فريق مُوكِّل.`;
  return `
    <a class="adm-call" href="tel:${intl}" data-call ${data} title="اتصل بـ ${esc(intl)}">📞 <span class="mono" dir="ltr">${compact ? 'اتصل' : esc(prettyPhone(intl))}</span></a>
    ${wa ? '' : '<!--'}<a class="adm-wa" href="https://wa.me/${intl.slice(1)}?text=${encodeURIComponent(text)}" target="_blank" rel="noopener" data-wa ${data} title="واتساب">💬<span class="adm-hide-sm"> واتساب</span></a>${wa ? '' : '-->'}`;
}

// ============================================================
// فورم نتيجة التواصل
// ============================================================
export function openLogModal({ officeId, leadId = null, officeName, taskId = null, defaultChannel = 'call' }, onDone) {
  if (!officeId && !leadId) return;
  document.getElementById('adm-log-modal')?.remove();
  const m = document.createElement('div');
  m.id = 'adm-log-modal';
  m.className = 'modal-overlay show';
  const quick = [['', 'من غير'], [cairoDay(0), 'النهارده'], [cairoDay(1), 'بكرة'], [cairoDay(3), 'بعد 3 أيام'], [cairoDay(7), 'بعد أسبوع']];
  const outs = Object.entries(OUTCOMES);
  m.innerHTML = `
    <div class="modal-card adm-log" style="max-width:480px" role="dialog" aria-label="نتيجة التواصل">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <h3 style="margin:0;font-size:17px">📝 نتيجة ${defaultChannel === 'whatsapp' ? 'الرسالة' : 'المكالمة'} — ${esc(officeName || '')}</h3>
        <button class="icon-btn" data-x aria-label="قفل">✕</button>
      </div>
      <label class="label">الطريقة</label>
      <div class="adm-chips" data-group="channel">
        ${Object.entries(CHANNELS).map(([k, l]) => `<button type="button" class="adm-chip ${k === defaultChannel ? 'on' : ''}" data-v="${k}">${esc(l)}</button>`).join('')}
      </div>
      <label class="label" style="margin-top:10px">النتيجة <span class="adm-kbd-hint">(أرقام 1–${outs.length} من الكيبورد)</span></label>
      <div class="adm-chips adm-outcomes" data-group="outcome">
        ${outs.map(([k, l], i) => `<button type="button" class="adm-chip" data-v="${k}"><span class="adm-k">${i + 1}</span> ${esc(l)}</button>`).join('')}
      </div>
      <label class="label" style="margin-top:10px">ملاحظات</label>
      <textarea class="input" id="adm-log-note" rows="2" placeholder="قال إيه؟ محتاج إيه؟"></textarea>
      <label class="label" style="margin-top:10px">المتابعة الجاية</label>
      <div class="adm-chips" data-group="next">
        ${quick.map(([v, l], i) => `<button type="button" class="adm-chip ${i === 0 ? 'on' : ''}" data-v="${v}">${l}</button>`).join('')}
      </div>
      <div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap">
        <input type="date" class="input" id="adm-log-date" style="max-width:170px;padding:6px 8px" aria-label="تاريخ تاني">
        <input type="time" class="input" id="adm-log-time" ${leadId ? 'hidden' : ''} style="max-width:130px;padding:6px 8px" aria-label="الساعة (اختياري)" title="الساعة (اختياري) — بتتكتب في المهمة">
      </div>
      <button class="btn btn-primary btn-block" data-save style="margin-top:14px">💾 حفظ <span class="adm-kbd-hint">(Enter)</span></button>
    </div>`;
  document.body.appendChild(m);
  const val = { channel: defaultChannel, outcome: '', next: '' };
  const pickNext = (v) => {
    val.next = v;
    m.querySelectorAll('[data-group="next"] .adm-chip').forEach(x => x.classList.toggle('on', x.dataset.v === v));
    if (v) m.querySelector('#adm-log-date').value = '';
  };
  const pickOutcome = (b) => {
    m.querySelectorAll('[data-group="outcome"] .adm-chip').forEach(x => x.classList.toggle('on', x === b));
    val.outcome = b.dataset.v;
    if (NEEDS_NEXT.includes(val.outcome) && !val.next && !m.querySelector('#adm-log-date').value) pickNext(cairoDay(1));
    if (['not_interested', 'wrong_number', 'subscribed'].includes(val.outcome)) pickNext('');
  };
  m.querySelectorAll('.adm-chips').forEach(g => g.addEventListener('click', (e) => {
    const b = e.target.closest('.adm-chip'); if (!b) return;
    if (g.dataset.group === 'outcome') return pickOutcome(b);
    if (g.dataset.group === 'next') return pickNext(b.dataset.v);
    g.querySelectorAll('.adm-chip').forEach(x => x.classList.toggle('on', x === b));
    val.channel = b.dataset.v;
  }));
  m.querySelector('#adm-log-date').addEventListener('change', (e) => {
    val.next = e.target.value;
    m.querySelectorAll('[data-group="next"] .adm-chip').forEach(x => x.classList.remove('on'));
  });
  const close = () => { m.remove(); document.removeEventListener('keydown', onKey); };
  const save = async () => {
    if (!val.outcome) return toast('اختار النتيجة', 'bad');
    const btn = m.querySelector('[data-save]');
    if (btn.disabled) return;
    btn.disabled = true;
    const time = m.querySelector('#adm-log-time').value;
    try {
      const r = await saApiJson(leadId ? `/api/superadmin/leads/${leadId}/activity` : '/api/superadmin/work/contacts', {
        method: 'POST',
        body: JSON.stringify({
          office_id: officeId, task_id: taskId || null, channel: val.channel, outcome: val.outcome,
          note: m.querySelector('#adm-log-note').value, next_followup_at: val.next || null, next_time: time || null,
        }),
      });
      toast(r.next_task ? '✅ اتسجّل، واتعملت متابعة في ميعادها' : '✅ اتسجّل', 'ok');
      close();
      document.dispatchEvent(new CustomEvent('adm-logged', { detail: { officeId, leadId, taskId } }));
      onDone?.();
    } catch (err) { toast(err.message, 'bad'); btn.disabled = false; }
  };
  // كيبورد: 1..8 للنتيجة، Enter حفظ (Ctrl+Enter جوه الملاحظات)، Esc قفل
  const onKey = (e) => {
    if (!document.body.contains(m)) return document.removeEventListener('keydown', onKey);
    const inText = e.target.matches('textarea, input');
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'Enter' && (!inText || e.ctrlKey || e.target.type === 'date' || e.target.type === 'time')) { e.preventDefault(); save(); return; }
    if (!inText && /^[1-9]$/.test(e.key)) {
      const b = m.querySelectorAll('[data-group="outcome"] .adm-chip')[Number(e.key) - 1];
      if (b) { e.preventDefault(); pickOutcome(b); }
    }
  };
  document.addEventListener('keydown', onKey);
  m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-x]')) close(); });
  m.querySelector('[data-save]').addEventListener('click', save);
}

// ضغطة «اتصل» أو «واتساب» في أي مكان → الاتصال يفتح، وفورم النتيجة يتفتح وراه على طول
export function installDialer() {
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-call], a[data-wa]');
    if (!a) return;
    e.stopPropagation();
    const ctx = { officeId: Number(a.dataset.office), leadId: Number(a.dataset.lead) || null, officeName: a.dataset.name, taskId: Number(a.dataset.task) || null, defaultChannel: a.hasAttribute('data-wa') ? 'whatsapp' : 'call' };
    // نسيب المتصفح يفتح tel:/wa.me الأول، وبعدين الفورم (بيبقى مستني لما الموظف يرجع من المكالمة)
    setTimeout(() => openLogModal(ctx), 400);
  }, true);
}
