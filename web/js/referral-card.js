// web/js/referral-card.js — كارت «🎁 ادعُ واكسب» في «حسابي» (لمدير المكتب). بيظهر بس لو البرنامج شغال.
import { apiJson } from './api.js';
import { esc, toast } from './ui.js';
import { isCompany } from './org.js';

const nf = n => Number(n || 0).toLocaleString('en-US');
const dt = s => (s ? `<bdi style="white-space:nowrap">${esc(String(s).slice(0, 10))}</bdi>` : '');

export async function mountReferral(host) {
  if (isCompany()) return; // «ادعُ واكسب» للمكاتب بس
  let d;
  try { d = await apiJson('/api/referral', { skipCache: true }); } catch { return; }
  if (!d?.enabled) return;
  const r = d.rules;
  const when = r.trigger === 'paid' ? 'أول ما المكتب اللي عزمته يشترك (أول دفع)' : 'أول ما المكتب اللي عزمته يسجّل';
  const msg = `السلام عليكم 👋\nأنا بستخدم «مُوكِّل» لإدارة مكتب المحاماة: القضايا والجلسات والموكلين والحسابات في مكان واحد، وبيفكّرني بالمواعيد.\nجرّبه ${r.invitee_trial_days} يوم مجاناً من اللينك ده:\n${d.link}`;
  const card = document.createElement('div');
  card.className = 'card';
  card.id = 'ref-card';
  card.innerHTML = `
    <h3>🎁 ادعُ واكسب</h3>
    <p style="line-height:1.9;margin:0 0 10px">اعزم زميل على مُوكِّل: هو ياخد <b>تجربة ${nf(r.invitee_trial_days)} يوم</b> بدل 15، وإنت تاخد <b>${nf(r.inviter_days)} يوم مجاناً</b> على اشتراكك ${esc(when)}.</p>
    <label>لينك الدعوة بتاعك</label>
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
      <input readonly value="${esc(d.link)}" dir="ltr" style="flex:1;min-width:200px" id="ref-link">
      <button class="btn btn-ghost btn-sm" id="ref-copy">📋 نسخ</button>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
      <a class="btn btn-sm" id="ref-wa" target="_blank" rel="noopener" style="background:#25D366;border-color:#25D366;color:#fff;text-decoration:none" href="https://wa.me/?text=${encodeURIComponent(msg)}">💬 ابعته واتساب</a>
      ${navigator.share ? '<button class="btn btn-ghost btn-sm" id="ref-share">مشاركة</button>' : ''}
      <span class="meta" style="align-self:center">الكود: <b dir="ltr">${esc(d.code)}</b></span>
    </div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:14px;text-align:center">
      <div class="card" style="margin:0;padding:10px"><div style="font-size:22px;font-weight:800">${nf(d.stats.invited)}</div><div class="meta">سجّلوا من دعوتك</div></div>
      <div class="card" style="margin:0;padding:10px"><div style="font-size:22px;font-weight:800">${nf(d.stats.paid)}</div><div class="meta">اشتركوا</div></div>
      <div class="card" style="margin:0;padding:10px"><div style="font-size:22px;font-weight:800">${nf(d.stats.days_earned)}</div><div class="meta">يوم كسبتهم</div></div>
    </div>
    ${d.rows.length ? `<div style="margin-top:12px">${d.rows.map(x => `
      <div style="display:flex;justify-content:space-between;gap:8px;padding:8px 0;border-bottom:1px solid var(--border-soft, #eee);flex-wrap:wrap">
        <span><b>${esc(x.office_name)}</b> <span class="meta">· ${dt(x.created_at)}</span></span>
        <span class="meta">${esc(x.status_ar)}${x.status === 'rewarded' ? ` · +${nf(x.reward_days)} يوم` : ''}</span>
      </div>`).join('')}</div>` : ''}
    <details style="margin-top:12px"><summary style="cursor:pointer">الشروط</summary>
      <ul class="meta" style="line-height:1.9;padding-inline-start:20px;margin:8px 0 0">
        <li>المكافأة ${esc(when)}، ومرة واحدة بس لكل مكتب جديد.</li>
        <li>لازم يكون مكتب تاني فعلاً، مش حساب جديد لنفس المكتب. الدعوات اللي شكلها من نفس المكتب بتتراجع قبل المكافأة.</li>
        <li>أقصى مكافآت في السنة: ${nf(r.yearly_cap_days)} يوم.</li>
        <li>الأيام بتتضاف لآخر اشتراكك (أو لتجربتك لو لسه في التجربة). الباقات مدى الحياة مش محتاجة أيام.</li>
        <li>مُوكِّل من حقه يلغي أي مكافأة جت بطريقة مش سليمة، أو يوقف البرنامج أو يغيّر شروطه.</li>
      </ul>
    </details>`;
  host.appendChild(card);
  card.querySelector('#ref-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(d.link); toast('📋 اتنسخ', 'ok'); }
    catch { card.querySelector('#ref-link').select(); toast('حدّده وانسخه', 'bad'); }
  });
  card.querySelector('#ref-share')?.addEventListener('click', () => navigator.share({ title: 'مُوكِّل', text: msg }).catch(() => {}));
}
