// admin/js/views/sa-revenue.js
// 💰 الإيرادات: الدفعات المقبولة بالشهر والباقة وطريقة الدفع (كل عملة لوحدها) + تصدير Excel

import { saApiJson } from '../api.js';
import { esc, toast, fmtDate } from '../ui.js';
import { toExcel } from '../exporter.js';

const CUR = { EGP: 'ج.م', SAR: 'ر.س' };
const PLAN = { starter: 'الأساسية', pro: 'الاحترافية', plus: 'المتقدمة', lifetime_basic: 'تأسيس', lifetime_pro: 'متكامل' };
const METHOD = { vodafone_cash: 'فودافون كاش', instapay: 'إنستاباي', bank_transfer: 'تحويل بنكي' };
const PERIOD = { monthly: 'شهري', yearly: 'سنوي', lifetime: 'مدى الحياة' };
const fmt = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
const curOf = (c) => CUR[c] || c;
const monthLabel = (m) => { const [y, mo] = m.split('-'); return `${['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'][Number(mo) - 1]} ${y}`; };

function chart(rows, months) {
  const map = new Map(rows.map(r => [r.m, r.total]));
  const list = [];
  const d = new Date(); d.setUTCDate(1);
  for (let i = months - 1; i >= 0; i--) {
    const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1));
    const key = `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}`;
    list.push({ m: key, v: map.get(key) || 0 });
  }
  const max = Math.max(1, ...list.map(x => x.v)), W = 600, H = 160, pad = 22, gw = W / list.length, bw = Math.max(8, gw * .6);
  let g = '';
  list.forEach((x, i) => {
    const bh = (H - pad - 8) * (x.v / max), cx = i * gw + gw / 2;
    g += `<rect x="${cx - bw / 2}" y="${H - pad - bh}" width="${bw}" height="${Math.max(x.v ? bh : 2, 2)}" rx="4" fill="${x.v ? '#D4AF37' : 'var(--border,#E4E7EC)'}"><title>${esc(monthLabel(x.m))}: ${fmt(x.v)}</title></rect>`;
    if (list.length <= 12 || i % 2 === 0) g += `<text x="${cx}" y="${H - 6}" font-size="10" text-anchor="middle" fill="#98A2B3">${x.m.slice(5)}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" style="width:100%;height:160px;display:block">${g}</svg>`;
}

export async function mountRevenue(host) {
  host.innerHTML = `
    <div class="section-header" style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">
      <h3 style="margin:0">💰 الإيرادات</h3>
      <select class="select" data-m style="max-width:160px"><option value="3">آخر 3 شهور</option><option value="6">آخر 6 شهور</option><option value="12" selected>آخر 12 شهر</option><option value="24">آخر 24 شهر</option></select>
      <button class="btn btn-ghost btn-sm" data-x style="margin-inline-start:auto">⬇️ تصدير Excel</button>
    </div>
    <p class="meta" style="margin:8px 0 12px">من طلبات الدفع المقبولة (بتاريخ قبولها). كل عملة لوحدها من غير تحويل بينهم.</p>
    <div data-body><div class="skeleton" style="height:160px"></div></div>`;
  const body = host.querySelector('[data-body]'), sel = host.querySelector('[data-m]');
  let data = null;
  const load = async () => {
    body.innerHTML = '<div class="skeleton" style="height:160px"></div>';
    try { data = await saApiJson('/api/superadmin/revenue?months=' + sel.value); draw(); }
    catch (e) { body.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  };
  const draw = () => {
    const d = data;
    const curs = [...new Set(d.by_month.map(r => r.cur))];
    if (!curs.length) { body.innerHTML = '<div class="empty">مفيش دفعات مقبولة في الفترة دي</div>'; return; }
    const now = new Date(), key = (dt) => `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    const cur0 = key(now), prev0 = key(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
    body.innerHTML = curs.map(c => {
      const rows = d.by_month.filter(r => r.cur === c);
      const get = (m) => rows.find(r => r.m === m)?.total || 0;
      const total = rows.reduce((t, r) => t + r.total, 0), count = rows.reduce((t, r) => t + r.n, 0);
      const a = get(cur0), b = get(prev0), delta = b ? Math.round(((a - b) / b) * 100) : null;
      const plans = d.by_plan.filter(r => r.cur === c), methods = d.by_method.filter(r => r.cur === c);
      const line = (l, v, n, tot) => `<div class="adm-att-row"><b>${esc(l)}</b><span>${fmt(v)} ${curOf(c)} · ${n} دفعة · ${tot ? Math.round((v / tot) * 100) : 0}%</span></div>`;
      return `<div class="adm-panel" style="margin-bottom:14px">
        <div class="adm-panel-h"><h3>${c === 'SAR' ? '🇸🇦' : '🇪🇬'} إيرادات بـ ${curOf(c)}</h3><span class="adm-pill">الإجمالي ${fmt(total)} ${curOf(c)}</span></div>
        <div class="adm-kpis" style="margin-bottom:10px">
          <div class="adm-kpi"><span>الشهر ده</span><b>${fmt(a)}</b></div>
          <div class="adm-kpi"><span>الشهر اللي فات</span><b>${fmt(b)}</b></div>
          <div class="adm-kpi"><span>التغيّر</span><b class="${delta == null ? '' : delta >= 0 ? 'adm-good' : 'adm-bad'}">${delta == null ? '—' : (delta >= 0 ? '+' : '') + delta + '%'}</b></div>
          <div class="adm-kpi"><span>عدد الدفعات</span><b>${count}</b></div>
        </div>
        ${chart(rows, d.months)}
        <div class="adm-grid2" style="margin-top:12px">
          <div><h4 style="margin:0 0 6px;font-size:13.5px">حسب الباقة</h4>${plans.map(r => line(`${PLAN[r.plan] || r.plan} · ${PERIOD[r.period] || r.period}`, r.total, r.n, total)).join('')}</div>
          <div><h4 style="margin:0 0 6px;font-size:13.5px">حسب طريقة الدفع</h4>${methods.map(r => line(METHOD[r.method] || r.method, r.total, r.n, total)).join('')}</div>
        </div>
      </div>`;
    }).join('') + `
      <div class="adm-panel"><div class="adm-panel-h"><h3>🧾 آخر الدفعات</h3></div>
        ${d.payments.slice(0, 25).map(p => `<a class="adm-att-row" href="#/office/${p.office_id}"><b>${esc(p.office_name || '')}</b><span>${fmt(p.amount)} ${curOf(p.cur)} · ${esc(PLAN[p.plan] || p.plan)} · ${esc(METHOD[p.method] || p.method)} · ${esc(fmtDate(p.paid_at))}</span></a>`).join('')}
      </div>`;
  };
  sel.addEventListener('change', load);
  host.querySelector('[data-x]').addEventListener('click', async (e) => {
    if (!data?.payments?.length) return toast('مفيش دفعات للتصدير', 'bad');
    const b = e.currentTarget; b.disabled = true;
    try {
      await toExcel({
        title: 'إيرادات مُوكِّل',
        blocks: [{
          type: 'table',
          columns: [
            { label: 'التاريخ', value: p => (p.paid_at || '').slice(0, 10) }, { label: 'المكتب', value: p => p.office_name || '' },
            { label: 'الباقة', value: p => PLAN[p.plan] || p.plan }, { label: 'الفترة', value: p => PERIOD[p.period] || p.period },
            { label: 'المبلغ', value: p => p.amount }, { label: 'العملة', value: p => curOf(p.cur) }, { label: 'طريقة الدفع', value: p => METHOD[p.method] || p.method },
          ],
          rows: data.payments,
        }],
      }, 'mowakkil-revenue');
      toast('✅ اتصدّر الملف', 'ok');
    } catch (err) { toast(err.message, 'bad'); }
    b.disabled = false;
  });
  load();
}
