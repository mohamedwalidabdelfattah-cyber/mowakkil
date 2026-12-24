// web/js/finance-performance.js
// «📊 الأداء المالي»: نفس الرسوم اللي كانت في الرئيسية (الإيرادات والمصاريف + توزيع المصاريف + مصادر الدخل)
// بنفس الفلاتر — اتنقلت لأول «الإدارة المالية» عشان الرئيسية تبقى خفيفة. مكتبة الرسوم بتتحمّل بس هنا.
import { apiJson, hasFeature } from './api.js';
import { empty, fmtMoney, skeleton, cur, localISO, monthStartISO } from './ui.js';
import { icon } from './icons.js';
import { PALETTE, SERIES, areaGradient } from './chart-theme.js';
import { can } from './access.js';

const PERIODS = [
  ['7d', '7 أيام'], ['30d', '30 يوم'], ['month', 'الشهر'], ['3m', '3 شهور'], ['year', 'السنة'],
];
let period = 'month';
let charts = {};

/** اللي يقدر يشوف الرسوم: الماليات في الباقة + صلاحية الأتعاب والتقارير (زي الرئيسية القديمة) */
export function canSeePerformance() {
  return hasFeature('finance') && can('fees.view') && can('reports.view');
}

function rangeFor(p) {
  const now = new Date();
  const today = localISO(now);
  switch (p) {
    case '7d':  return { from: new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10), to: today };
    case '30d': return { from: new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10), to: today };
    case '3m':  return { from: new Date(now.getFullYear(), now.getMonth() - 2, 1).toISOString().slice(0, 10), to: today };
    case 'year': return { from: new Date(now.getFullYear(), 0, 1).toISOString().slice(0, 10), to: today };
    default:    return { from: monthStartISO(now), to: today };
  }
}

export async function mountPerformance(slot) {
  if (!slot || !canSeePerformance()) { if (slot) slot.innerHTML = ''; return; }
  const withAccounting = hasFeature('accounting') && can('accounting.view');
  const range = rangeFor(period);
  const months = period === 'year' ? 12 : period === '3m' ? 3 : 6;
  if (!slot.innerHTML) slot.innerHTML = `<div class="chart-card" id="fin-perf">${skeleton(1, 'chart')}</div>`;
  const quiet = p => apiJson(p, { silent: true }).catch(() => null);
  const [trend, summary, pl] = await Promise.all([
    quiet(`/api/reports/monthly-trend?months=${months}`),
    withAccounting ? quiet(`/api/reports/accounting-summary?from=${range.from}&to=${range.to}`) : null,
    withAccounting ? quiet(`/api/reports/profit-loss?from=${range.from}&to=${range.to}`) : null,
  ]);
  if (!slot.isConnected) return;
  const t = trend || [];
  const s = summary || {};
  const p = pl || {};
  Object.values(charts).forEach(c => c?.destroy?.());
  charts = {};
  slot.innerHTML = `
    <div class="chart-card" id="fin-perf">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
        <h3 style="margin:0;display:flex;align-items:center;gap:8px">📊 الأداء المالي</h3>
        <div class="filter-tabs" role="tablist">
          ${PERIODS.map(([k, l]) => `<button data-fp-period="${k}" class="${period === k ? 'active' : ''}">${l}</button>`).join('')}
        </div>
      </div>
      ${withAccounting ? `<div style="display:flex;gap:16px;font-size:13px;margin-bottom:6px">
        <span><span class="meta" style="margin:0">الإيرادات</span> <strong style="color:var(--text)">${fmtMoney(s.revenue || 0)}</strong></span>
        <span><span class="meta" style="margin:0">المصاريف</span> <strong style="color:var(--text)">${fmtMoney(s.expenses || 0)}</strong></span>
      </div>` : ''}
      <div class="chart-wrapper lg"><canvas id="chart-monthly"></canvas></div>
    </div>
    ${withAccounting ? `<div class="charts-grid">
      <div class="chart-card">
        <h3>${icon('receipt')} توزيع المصاريف</h3>
        <div class="chart-wrapper sm"><canvas id="chart-expenses"></canvas></div>
      </div>
      <div class="chart-card">
        <h3>${icon('banknote')} مصادر الدخل</h3>
        <div class="chart-wrapper sm"><canvas id="chart-revenue"></canvas></div>
      </div>
    </div>` : ''}`;
  slot.querySelectorAll('[data-fp-period]').forEach(b => b.addEventListener('click', () => {
    period = b.dataset.fpPeriod;
    mountPerformance(slot);
  }));
  const canvas = slot.querySelector('#chart-monthly');
  whenChartReady(() => {
    if (!canvas.isConnected) return;
    drawMonthlyChart({ months: t.map(x => x.label), revenues: t.map(x => x.revenue), expenses: t.map(x => x.expenses) });
    if (withAccounting) {
      drawExpensesChart(p.expense_groups || {});
      drawRevenueChart(p.revenues || []);
    }
  });
}

// مكتبة الرسوم بتتحمل من النت: لو لسه موصلتش نستناها
function whenChartReady(fn, tries = 0) {
  if (typeof window.Chart !== 'undefined') return requestAnimationFrame(fn);
  if (tries > 60) return; // 15 ثانية
  setTimeout(() => whenChartReady(fn, tries + 1), 250);
}

const money = v => `${Number(v || 0).toLocaleString('en-US')} ${cur()}`;

function drawMonthlyChart(data) {
  const ctx = document.getElementById('chart-monthly');
  if (!ctx || typeof Chart === 'undefined') return;
  if (!data.months.length) {
    ctx.parentElement.innerHTML = empty('مفيش بيانات كفاية للرسم في الفترة دي', '📈');
    return;
  }
  const c2d = ctx.getContext('2d');
  window.Chart?.getChart?.(ctx)?.destroy();
  charts.monthly = new Chart(ctx, {
    type: 'line',
    data: {
      labels: data.months,
      datasets: [
        { label: 'الإيرادات', data: data.revenues, borderColor: PALETTE.gold, backgroundColor: areaGradient(c2d, '#E2931C'), fill: true },
        { label: 'المصاريف', data: data.expenses, borderColor: PALETTE.navy2, backgroundColor: 'transparent', borderDash: [5, 4], fill: false },
      ],
    },
    options: {
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { position: 'top', align: 'start' },
        tooltip: { callbacks: { label: c => ` ${c.dataset.label}: ${money(c.parsed.y)}` } },
      },
      scales: {
        x: { grid: { display: false } },
        y: { beginAtZero: true, ticks: { callback: v => Number(v).toLocaleString('en-US') } },
      },
    },
  });
}

function drawExpensesChart(groups) {
  const ctx = document.getElementById('chart-expenses');
  if (!ctx || typeof Chart === 'undefined') return;
  const data = [
    ['مرتبات', groups.salaries], ['مكتب', groups.office], ['قضايا', groups.cases], ['إدارية', groups.admin],
  ].map(([label, value]) => ({ label, value: value || 0 })).filter(d => d.value > 0);
  if (!data.length) {
    ctx.parentElement.innerHTML = empty('مفيش مصاريف في الفترة دي', '💸');
    return;
  }
  window.Chart?.getChart?.(ctx)?.destroy();
  charts.expenses = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: data.map(d => d.label),
      datasets: [{ data: data.map(d => d.value), backgroundColor: data.map((_, i) => SERIES[i % SERIES.length]), hoverOffset: 6 }],
    },
    options: {
      cutout: '70%',
      plugins: { tooltip: { callbacks: { label: c => ` ${c.label}: ${money(c.parsed)}` } } },
    },
  });
}

function drawRevenueChart(revenues) {
  const ctx = document.getElementById('chart-revenue');
  if (!ctx || typeof Chart === 'undefined') return;
  if (!revenues.length) {
    ctx.parentElement.innerHTML = empty('مفيش إيرادات في الفترة دي', '💰');
    return;
  }
  window.Chart?.getChart?.(ctx)?.destroy();
  charts.revenue = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: revenues.map(r => r.name),
      datasets: [{
        data: revenues.map(r => r.amount),
        backgroundColor: revenues.map((_, i) => (i === 0 ? PALETTE.gold : SERIES[(i + 1) % SERIES.length])),
        maxBarThickness: 38,
      }],
    },
    options: {
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ` ${money(c.parsed.y)}` } } },
      scales: {
        x: { grid: { display: false } },
        y: { beginAtZero: true, ticks: { callback: v => Number(v).toLocaleString('en-US') } },
      },
    },
  });
}
