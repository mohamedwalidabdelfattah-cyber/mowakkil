// admin/js/views/sa-mypass.js — «🔐 كلمة السر بتاعتي»: أي حد في فريق الإدارة بيغيّر كلمة سره هو بس، بالقديمة.
// بعد التغيير كل الأجهزة التانية بتخرج، والجهاز ده بيفضل داخل بتوكن جديد.
import { saApiJson, setSAToken } from '../api.js';
import { toast } from '../ui.js';

export function openMyPassword() {
  document.getElementById('adm-mypass-modal')?.remove();
  const md = document.createElement('div');
  md.id = 'adm-mypass-modal'; md.className = 'modal-overlay show';
  md.innerHTML = `<div class="modal-card" style="max-width:440px">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><h3 style="margin:0">🔐 تغيير كلمة السر بتاعتي</h3><button class="icon-btn" data-x type="button" aria-label="إغلاق">✕</button></div>
    <form data-f>
      <label class="label" for="mp-cur">كلمة السر الحالية</label>
      <input class="input" id="mp-cur" type="password" dir="ltr" autocomplete="current-password" required>
      <label class="label" for="mp-new">كلمة السر الجديدة (8 حروف على الأقل)</label>
      <input class="input" id="mp-new" type="password" dir="ltr" autocomplete="new-password" minlength="8" required>
      <label class="label" for="mp-new2">اكتبها تاني</label>
      <input class="input" id="mp-new2" type="password" dir="ltr" autocomplete="new-password" minlength="8" required>
      <label class="adm-sw" style="margin-top:6px"><input type="checkbox" data-show><span><b>إظهار</b></span></label>
      <p class="meta" style="margin:8px 0">بعد التغيير، أي جهاز تاني داخل بحسابك هيخرج، والجهاز ده هيفضل داخل.</p>
      <div class="status" data-st></div>
      <button class="btn btn-primary" type="submit" style="width:100%;min-height:44px">💾 غيّر كلمة السر</button>
    </form>
  </div>`;
  document.body.appendChild(md);
  const $ = (s) => md.querySelector(s);
  md.addEventListener('click', (e) => { if (e.target === md || e.target.closest('[data-x]')) md.remove(); });
  $('[data-show]').addEventListener('change', (e) => md.querySelectorAll('input[type=password],input[data-pw]').forEach(i => { i.dataset.pw = '1'; i.type = e.target.checked ? 'text' : 'password'; }));
  setTimeout(() => $('#mp-cur').focus(), 50);
  $('[data-f]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const st = $('[data-st]'), btn = $('button[type=submit]');
    const cur = $('#mp-cur').value, nw = $('#mp-new').value, nw2 = $('#mp-new2').value;
    const bad = (m) => { st.className = 'status bad'; st.textContent = m; };
    if (nw.length < 8) return bad('كلمة السر الجديدة لازم 8 حروف على الأقل');
    if (nw !== nw2) return bad('كلمتين السر الجداد مش زي بعض');
    if (nw === cur) return bad('كلمة السر الجديدة لازم تختلف عن الحالية');
    btn.disabled = true; st.className = 'status'; st.textContent = '⏳ لحظة...';
    try {
      const r = await saApiJson('/api/superadmin/me/password', { method: 'POST', body: JSON.stringify({ current_password: cur, new_password: nw }) });
      if (r?.token) setSAToken(r.token);
      md.remove();
      toast('✅ كلمة السر اتغيّرت. الأجهزة التانية خرجت.', 'ok');
    } catch (err) { bad(err.message || 'حصلت مشكلة'); btn.disabled = false; }
  });
}
