// admin/js/views/sa-plans.js
// 💲 الباقات والأسعار (للمالك بس): مصدر الأسعار الوحيد. صفحة الباقات وصفحة الدفع وتنبيهات الدفع والإيراد الشهري كلهم بيقروا منه.

import { saApiJson } from '../api.js';
import { esc, toast } from '../ui.js';

const NAMES = { starter: 'الأساسية', pro: 'الاحترافية', plus: 'المتقدمة' };
const fmt = (n) => Number(n || 0).toLocaleString('en-US');

export async function mountPlans(host) {
  host.innerHTML = `
    <div class="section-header"><h3 style="margin:0">💲 الباقات والأسعار</h3></div>
    <div class="adm-warn">⚠️ التغيير بيسري فوراً على: صفحة الباقات، صفحة الدفع (مصر والسعودية)، وأي طلب دفع جديد. طلبات الدفع المعلّقة حالياً بتفضل بالمبلغ القديم، والمشتركين الحاليين مش بيتأثروا لحد ما يجدّدوا.</div>
    <div data-body><div class="skeleton" style="height:160px"></div></div>`;
  const body = host.querySelector('[data-body]');
  try {
    const rows = await saApiJson('/api/superadmin/plans');
    body.innerHTML = `<div class="adm-plans">${rows.map(r => `
      <div class="adm-panel" data-plan="${esc(r.plan)}">
        <div class="adm-panel-h"><h3>${esc(NAMES[r.plan] || r.display_name)}</h3>${r.is_active ? '' : '<span class="adm-pill">مقفولة</span>'}</div>
        <div class="adm-plan-grid">
          <label>🇪🇬 شهري (ج.م)<input class="input" type="number" min="1" step="1" inputmode="numeric" data-f="price_egp" value="${r.price_egp ?? ''}"></label>
          <label>🇪🇬 سنوي (ج.م)<input class="input" type="number" min="1" step="1" inputmode="numeric" data-f="price_egp_year" value="${r.price_egp_year ?? ''}"></label>
          <label>🇸🇦 شهري (ر.س)<input class="input" type="number" min="1" step="1" inputmode="numeric" data-f="price_sar" value="${r.price_sar ?? ''}"></label>
          <label>🇸🇦 سنوي (ر.س)<input class="input" type="number" min="1" step="1" inputmode="numeric" data-f="price_sar_year" value="${r.price_sar_year ?? ''}"></label>
        </div>
        <div class="meta" data-hint style="margin:8px 0"></div>
        <button class="btn btn-primary btn-sm" data-save type="button">💾 حفظ أسعار ${esc(NAMES[r.plan] || r.plan)}</button>
      </div>`).join('')}</div>`;
    rows.forEach(r => {
      const card = body.querySelector(`[data-plan="${r.plan}"]`);
      const get = (k) => Number(card.querySelector(`[data-f="${k}"]`).value);
      const hint = () => {
        const m = get('price_egp'), y = get('price_egp_year'), ms = get('price_sar'), ys = get('price_sar_year');
        const part = (m, y, c) => (m > 0 && y > 0 ? `${c}: السنوي بيوفّر ${fmt(m * 12 - y)} (${Math.round((1 - y / (m * 12)) * 100)}%)` : '');
        card.querySelector('[data-hint]').textContent = [part(m, y, 'مصر'), part(ms, ys, 'السعودية')].filter(Boolean).join(' · ');
      };
      card.querySelectorAll('input').forEach(i => i.addEventListener('input', hint)); hint();
      card.querySelector('[data-save]').addEventListener('click', async (e) => {
        const next = {};
        for (const k of ['price_egp', 'price_egp_year', 'price_sar', 'price_sar_year']) next[k] = get(k);
        const changed = ['price_egp', 'price_egp_year', 'price_sar', 'price_sar_year'].filter(k => Number(r[k]) !== next[k]);
        if (!changed.length) return toast('مفيش تغيير', 'bad');
        const lines = changed.map(k => `${{ price_egp: 'شهري ج.م', price_egp_year: 'سنوي ج.م', price_sar: 'شهري ر.س', price_sar_year: 'سنوي ر.س' }[k]}: ${fmt(r[k])} ← ${fmt(next[k])}`).join('\n');
        if (!confirm(`تغيير أسعار ${NAMES[r.plan]}:\n${lines}\n\nهيسري فوراً على الموقع والدفع. تكمّل؟`)) return;
        const btn = e.currentTarget; btn.disabled = true;
        try {
          await saApiJson(`/api/superadmin/plans/${r.plan}`, { method: 'PUT', body: JSON.stringify(next) });
          Object.assign(r, next);
          toast('✅ اتحفظت الأسعار', 'ok');
        } catch (err) { toast(err.message, 'bad'); }
        btn.disabled = false;
      });
    });
  } catch (e) { body.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}
