// admin/js/views/sa-referrals.js — «🎁 ادعُ واكسب»: إعدادات البرنامج (المالك) + كل الدعوات والمراجعة
import { saApiJson } from '../api.js';
import { esc, toast } from '../ui.js';

const nf = n => Number(n || 0).toLocaleString('en-US');

export async function mountReferrals(host, { isOwner }) {
  host.innerHTML = '<p class="meta">جاري التحميل…</p>';
  let d;
  try { d = await saApiJson('/api/superadmin/referrals'); } catch (e) { host.textContent = e.message; return; }
  const s = d.settings;
  const review = d.rows.filter(r => r.status === 'review').length;
  host.innerHTML = `
    <h3 style="margin-top:0">🎁 ادعُ واكسب</h3>
    <p class="meta" style="line-height:1.8">كل مكتب بياخد لينك دعوة في «حسابي». اللي يسجّل من اللينك بياخد تجربة أطول، وصاحب الدعوة بياخد أيام مجانية حسب الإعدادات تحت. الأيام بتتضاف لآخر اشتراكه (أو تجربته).</p>
    ${isOwner ? `
    <div class="card" style="margin:10px 0;padding:12px">
      <label class="adm-sw"><input type="checkbox" data-k="enabled" ${s.enabled ? 'checked' : ''}><span><b>البرنامج شغال</b><small>وهو مقفول: محدش بيشوف الكارت، والتسجيل بكود زي العادي بالظبط</small></span></label>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-top:10px">
        <div><label class="label">أيام لصاحب الدعوة</label><input class="input" type="number" lang="en" dir="ltr" min="1" max="365" data-k="inviter_days" value="${s.inviter_days}"></div>
        <div><label class="label">إمتى ياخدها</label><select class="input" data-k="trigger">
          <option value="paid" ${s.trigger === 'paid' ? 'selected' : ''}>بعد أول دفع للمكتب الجديد (أأمن)</option>
          <option value="signup" ${s.trigger === 'signup' ? 'selected' : ''}>أول ما المكتب الجديد يسجّل</option></select></div>
        <div><label class="label">تجربة المكتب الجديد (يوم)</label><input class="input" type="number" lang="en" dir="ltr" min="15" max="90" data-k="invitee_trial_days" value="${s.invitee_trial_days}"></div>
        <div><label class="label">أقصى أيام لصاحب الدعوة في السنة</label><input class="input" type="number" lang="en" dir="ltr" min="0" max="3650" data-k="yearly_cap_days" value="${s.yearly_cap_days}"></div>
      </div>
      <button class="btn btn-primary btn-sm" data-save style="margin-top:10px">💾 حفظ</button>
    </div>` : `<p><b>${s.enabled ? '✅ البرنامج شغال' : 'البرنامج مقفول'}</b> <span class="meta">· ${nf(s.inviter_days)} يوم لصاحب الدعوة ${s.trigger === 'paid' ? 'بعد أول دفع' : 'عند التسجيل'}</span></p>`}
    <h4 style="margin:14px 0 6px">الدعوات (${nf(d.rows.length)})${review ? ` · <span style="color:var(--danger)">${nf(review)} محتاجة مراجعة</span>` : ''}</h4>
    ${d.rows.length ? d.rows.map(r => `
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px 0;border-bottom:1px solid var(--border-soft)">
        <div style="flex:1;min-width:220px">
          <b>${esc(r.referrer_name)}</b> عزم <b>${esc(r.invitee_name)}</b>
          <div class="meta" style="font-size:12px">${esc(String(r.created_at || '').slice(0, 10))} · ${esc(r.status_ar)}${r.reward_days ? ` · +${nf(r.reward_days)} يوم` : ''}${r.paid_at ? ' · دفع' : ''}${r.note ? ` · ${esc(r.note)}` : ''}</div>
        </div>
        ${r.status === 'review' ? `<button class="btn btn-primary btn-sm" data-act="approve" data-id="${r.id}">✅ موافقة</button><button class="btn btn-ghost btn-sm" data-act="reject" data-id="${r.id}">رفض</button>` : ''}
        ${r.status === 'rewarded' ? `<button class="btn btn-ghost btn-sm" data-act="revoke" data-id="${r.id}">إلغاء المكافأة</button>` : ''}
      </div>`).join('') : '<p class="meta">لسه مفيش دعوات.</p>'}`;
  host.querySelector('[data-save]')?.addEventListener('click', async () => {
    const v = k => host.querySelector(`[data-k="${k}"]`);
    try {
      await saApiJson('/api/superadmin/referrals/settings', { method: 'PUT', body: JSON.stringify({
        enabled: v('enabled').checked, inviter_days: Number(v('inviter_days').value), trigger: v('trigger').value,
        invitee_trial_days: Number(v('invitee_trial_days').value), yearly_cap_days: Number(v('yearly_cap_days').value),
      }) });
      toast('✅ اتحفظ', 'ok'); mountReferrals(host, { isOwner });
    } catch (e) { toast(e.message, 'bad'); }
  });
  host.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', async () => {
    const act = b.dataset.act;
    const text = { approve: 'موافقة على الدعوة؟ لو المكتب الجديد دفع، المكافأة هتتضاف دلوقتي.', reject: 'رفض الدعوة؟ صاحبها مش هياخد مكافأة.', revoke: 'إلغاء المكافأة؟ ده بيعلّم السجل بس — الأيام اللي اتضافت شيلها يدوي من «الاشتراكات» لو لازم.' }[act];
    if (!confirm(text)) return;
    const note = act === 'approve' ? '' : (prompt('السبب (بيتسجل):', '') || '');
    try { await saApiJson(`/api/superadmin/referrals/${b.dataset.id}/decide`, { method: 'POST', body: JSON.stringify({ action: act, note }) }); toast('✅ تم', 'ok'); mountReferrals(host, { isOwner }); }
    catch (e) { toast(e.message, 'bad'); }
  }));
}
