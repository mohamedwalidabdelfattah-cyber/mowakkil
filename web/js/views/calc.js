// web/js/views/calc.js — حاسبة الرسوم القضائية (بتحسب على الجهاز، من غير طلب للسيرفر)
import { fmtMoney } from '../ui.js';
import { DEGREES, calcCourtFee, FEE_DISCLAIMER } from '../court-fees.js';

export async function render(host) {
  host.innerHTML = `
    <div class="card">
      <h3>حاسبة الرسوم القضائية</h3>
      <div class="row">
        <div><label>قيمة الدعوى (جنيه)</label><input id="f-value" type="number" placeholder="50000"></div>
        <div><label>نوع الدعوى</label>
          <select id="f-known"><option value="known">معلومة القيمة</option><option value="unknown">مجهولة القيمة</option></select>
        </div>
      </div>
      <label>درجة التقاضي</label>
      <select id="f-degree">${DEGREES.map(d => `<option value="${d.id}"${d.id === 'primary' ? ' selected' : ''}>${d.label}</option>`).join('')}</select>
      <button class="primary" style="margin-top:12px" id="calc-btn">احسب</button>
      <div id="fee-result"></div>
      <div class="warn">⚠️ ${FEE_DISCLAIMER}</div>
    </div>`;

  const valueBox = host.querySelector('#f-value');
  const syncKnown = () => {
    const d = DEGREES.find(x => x.id === host.querySelector('#f-degree').value);
    const sel = host.querySelector('#f-known');
    const onlyFixed = !d?.known || d?.always;
    if (onlyFixed && !sel.disabled) { sel.dataset.prev = sel.value; sel.value = 'unknown'; }
    if (!onlyFixed && sel.disabled) sel.value = sel.dataset.prev || 'known';
    sel.disabled = onlyFixed;
    valueBox.disabled = sel.value === 'unknown';
  };
  host.querySelector('#f-degree').addEventListener('change', syncKnown);
  host.querySelector('#f-known').addEventListener('change', syncKnown);
  syncKnown();

  host.querySelector('#calc-btn').addEventListener('click', () => {
    const out = calcCourtFee({
      value: parseFloat(valueBox.value) || 0,
      known: host.querySelector('#f-known').value,
      degree: host.querySelector('#f-degree').value,
    });
    const box = host.querySelector('#fee-result');
    box.innerHTML = `<div class="item">
      <div style="font-size:12px;color:var(--ink-soft)">${out.degreeLabel} · ${out.kind === 'fixed' ? 'رسم ثابت' : 'رسم نسبي'}</div>
      <div class="name mono" style="font-size:22px">${fmtMoney(out.fee)} جنيه</div>
      <div style="font-size:13px;color:var(--ink-soft);margin-top:6px">${out.note}</div>
    </div>`;
  });
}
