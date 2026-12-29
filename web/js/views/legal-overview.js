// web/js/views/legal-overview.js
// تقرير الإدارة القانونية (شركات بس): المخاطر والمخصصات، المحامين الخارجيين، العقود، الطلبات، توزيع الشغل.
import { apiJson } from '../api.js';
import { esc, skeleton, empty, fmtMoney } from '../ui.js';
import { can } from '../access.js';

const RISK = [
  { id: 'high', label: 'عالي', cls: 'rk-high' },
  { id: 'medium', label: 'متوسط', cls: 'rk-medium' },
  { id: 'low', label: 'منخفض', cls: 'rk-low' },
  { id: 'none', label: 'لسه متقدرتش', cls: 'rk-none' },
];
const ROLE_LABEL = { admin: 'مدير الإدارة', partner: 'شريك', lawyer: 'محامي', secretary: 'سكرتير', accountant: 'محاسب', trainee: 'متدرب', custom: 'دور مخصص' };
const money = v => (v == null || v === '' ? '—' : fmtMoney(v));
const riskOf = id => RISK.find(r => r.id === id) || RISK[3];
const riskBadge = id => `<span class="risk-badge ${riskOf(id).cls}">${riskOf(id).label}</span>`;
const card = (n, l, tone = '') => `<div class="lo-card"><div class="lo-num${tone ? ' lo-' + tone : ''}">${n ?? '—'}</div><div class="meta" style="margin:0">${l}</div></div>`;

export async function render(host) {
  host.innerHTML = `<div class="card">${skeleton(4, 'list')}</div>`;
  let d;
  try { d = await apiJson('/api/legal-overview', { skipCache: true }); }
  catch (e) { host.innerHTML = `<div class="card">${empty(esc(e.message), '⚠️')}</div>`; return; }
  const { risk, contracts: k, requests: q } = d;
  const ag = risk.against, by = risk.by;
  const sumSide = s => RISK.reduce((a, r) => ({ n: a.n + s[r.id].n, claim: a.claim + s[r.id].claim, provision: a.provision + s[r.id].provision }), { n: 0, claim: 0, provision: 0 });
  const agT = sumSide(ag), byT = sumSide(by);
  const riskRows = RISK.map(r => ({ level: r.label, id: r.id, an: ag[r.id].n, aclaim: ag[r.id].claim, aprov: ag[r.id].provision, bn: by[r.id].n, bclaim: by[r.id].claim }));
  const overBudget = d.outside.filter(o => o.used_pct != null && o.used_pct >= 100).length;

  host.innerHTML = `
    <div class="app-top">
      <div><h2>📊 تقرير الإدارة القانونية</h2><div class="meta" style="margin:2px 0 0">صورة كاملة للإدارة في صفحة واحدة · لحد ${esc(d.today)}</div></div>
      <div id="lo-export"></div>
    </div>

    <div class="card">
      <h3 style="margin:0 0 4px">⚠️ المخاطر والمخصصات</h3>
      <div class="meta" style="margin:0 0 10px">القضايا المفتوحة. «على الشركة» = صفة الشركة مدعى عليه أو متهم أو مستأنف ضده. قدّر الخطر والمخصص من «تعديل» في ملف القضية.</div>
      <div class="lo-grid">
        ${card(money(agT.claim), `مطالبات على الشركة (${agT.n} قضية)`, agT.claim ? 'bad' : '')}
        ${card(money(ag.high.claim), `منها خطر عالي (${ag.high.n})`, ag.high.n ? 'bad' : '')}
        ${card(money(risk.total.provision), 'إجمالي المخصصات المقترحة', 'warn')}
        ${card(money(byT.claim), `مطالبات الشركة على الغير (${byT.n} قضية)`, 'ok')}
      </div>
      <div class="cti-table-wrap" style="margin-top:10px"><table class="cti-table">
        <thead><tr><th>درجة الخطر</th><th>على الشركة</th><th>قيمة المطالبات</th><th>المخصص</th><th>للشركة</th><th>قيمة المطالبات</th></tr></thead>
        <tbody>${riskRows.map(r => `<tr><td>${riskBadge(r.id)}</td><td>${r.an}</td><td>${money(r.aclaim)}</td><td>${money(r.aprov)}</td><td>${r.bn}</td><td>${money(r.bclaim)}</td></tr>`).join('')}</tbody>
      </table></div>
      ${ag.none.n + by.none.n ? `<div class="meta" style="margin:8px 0 0">💡 ${ag.none.n + by.none.n} قضية لسه من غير تقدير خطر.</div>` : ''}
      ${d.top_risk.length ? `<h4 style="margin:14px 0 6px">أعلى القضايا خطورة</h4>
      <div class="cti-table-wrap"><table class="cti-table">
        <thead><tr><th>القضية</th><th>الخطر</th><th>المطالبة</th><th>المخصص</th><th>الخصم</th></tr></thead>
        <tbody>${d.top_risk.map(c => `<tr class="lo-link" data-case="${c.id}" tabindex="0"><td><b>${esc(c.case_number || 'قضية #' + c.id)}</b><div class="meta" style="margin:0">${esc(c.court || '')}</div></td>
          <td>${riskBadge(c.risk_level)}</td><td>${money(c.claim_amount)}</td><td>${money(c.provision)}</td><td>${esc(c.opponent_name || '—')}<div class="meta" style="margin:0">${esc(c.client_role || '')}</div></td></tr>`).join('')}</tbody>
      </table></div>` : ''}
    </div>

    <div class="card">
      <h3 style="margin:0 0 10px">💼 المحامين الخارجيين</h3>
      ${d.outside.length ? `<div class="cti-table-wrap"><table class="cti-table">
        <thead><tr><th>المكتب</th><th>قضايا مفتوحة</th><th>الميزانية</th><th>المصروف</th><th>المستهلك</th></tr></thead>
        <tbody>${d.outside.map(o => `<tr><td><b>${esc(o.name)}</b></td><td>${o.open_cases}</td><td>${money(o.budget)}</td><td>${money(o.spent)}</td>
          <td>${o.used_pct == null ? '—' : `<span class="lo-pct lo-${o.used_pct >= 100 ? 'bad' : o.used_pct >= 80 ? 'warn' : 'ok'}">${o.used_pct}%</span>`}</td></tr>`).join('')}</tbody>
      </table></div>${overBudget ? `<div class="meta" style="margin:8px 0 0;color:var(--danger,#c0392b)">⚠️ ${overBudget} مكتب عدّى الميزانية.</div>` : ''}`
        : '<div class="meta">مفيش محامين خارجيين مسجلين. ضيفهم من «المحامون الخارجيون».</div>'}
    </div>

    <div class="lo-two">
      <div class="card">
        <h3 style="margin:0 0 10px">📑 العقود</h3>
        <div class="lo-grid">
          ${card(k.active, 'عقد ساري')}${card(money(k.active_value), 'قيمة العقود السارية')}
          ${card(k.expiring_90, 'بينتهي خلال 90 يوم', k.expiring_90 ? 'warn' : '')}${card(k.notice_30, 'ميعاد إخطار خلال 30 يوم', k.notice_30 ? 'bad' : '')}
        </div>
        ${k.expiring.length ? `<div class="lo-list">${k.expiring.map(x => `<button class="lo-row" data-contract="${x.id}"><span><b>${esc(x.title)}</b> <span class="meta" style="margin:0">${esc(x.counterparty || '')}</span></span><span class="mono">${esc(x.end_date)}</span></button>`).join('')}</div>` : ''}
      </div>
      <div class="card">
        <h3 style="margin:0 0 10px">📨 طلبات الإدارات <span class="meta" style="font-weight:400">آخر 90 يوم + المفتوح</span></h3>
        <div class="lo-grid">
          ${card(q.open, 'مفتوح')}${card(q.overdue, 'متأخر عن الميعاد', q.overdue ? 'bad' : '')}
          ${card(q.unassigned, 'من غير مسؤول', q.unassigned ? 'warn' : '')}${card(q.on_time_pct != null ? q.on_time_pct + '%' : null, 'اتقفل في الميعاد')}
          ${card(q.avg_first_response_days, 'متوسط أيام أول رد')}${card(q.total, 'كل الطلبات')}
        </div>
      </div>
    </div>

    <div class="card">
      <h3 style="margin:0 0 10px">👥 توزيع الشغل</h3>
      ${d.workload.length ? `<div class="cti-table-wrap"><table class="cti-table">
        <thead><tr><th>العضو</th><th>قضايا مفتوحة</th><th>عقود مسؤول عنها</th><th>طلبات مفتوحة</th><th>طلبات متأخرة</th></tr></thead>
        <tbody>${d.workload.map(u => `<tr><td><b>${esc(u.full_name || '—')}</b><div class="meta" style="margin:0">${esc(ROLE_LABEL[u.role] || u.role)}</div></td>
          <td>${u.cases}</td><td>${u.contracts}</td><td>${u.requests}</td><td>${u.overdue ? `<b style="color:var(--danger,#c0392b)">${u.overdue}</b>` : 0}</td></tr>`).join('')}</tbody>
      </table></div>` : '<div class="meta">مفيش أعضاء.</div>'}
    </div>`;

  host.querySelectorAll('[data-case]').forEach(el => {
    const go = async () => { const { showCaseDetail } = await import('./cases.js'); showCaseDetail(Number(el.dataset.case), 'overview'); };
    el.addEventListener('click', go);
    el.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  });
  host.querySelectorAll('[data-contract]').forEach(el => el.addEventListener('click', async () => {
    const { showView } = await import('../router.js');
    showView('contracts', { open: el.dataset.contract });
  }));

  if (can('export.use')) {
    const { mountExportMenu } = await import('../exporter.js');
    mountExportMenu(host.querySelector('#lo-export'), () => ({
      title: `تقرير الإدارة القانونية — ${d.today}`,
      blocks: [
        { type: 'kv', heading: 'المخاطر', pairs: [
          ['مطالبات على الشركة', agT.claim, 'money'], ['عدد القضايا على الشركة', agT.n, 'number'], ['منها خطر عالي', ag.high.claim, 'money'],
          ['إجمالي المخصصات', risk.total.provision, 'money'], ['مطالبات الشركة على الغير', byT.claim, 'money']] },
        { type: 'table', heading: 'المخاطر حسب الدرجة', columns: [
          { key: 'level', label: 'الدرجة' }, { key: 'an', label: 'على الشركة', type: 'number' }, { key: 'aclaim', label: 'قيمة المطالبات', type: 'money' },
          { key: 'aprov', label: 'المخصص', type: 'money' }, { key: 'bn', label: 'للشركة', type: 'number' }, { key: 'bclaim', label: 'قيمة المطالبات', type: 'money' }], rows: riskRows },
        { type: 'table', heading: 'أعلى القضايا خطورة', columns: [
          { key: 'case_number', label: 'القضية' }, { key: 'court', label: 'المحكمة' }, { key: 'risk', label: 'الخطر' }, { key: 'claim_amount', label: 'المطالبة', type: 'money' },
          { key: 'provision', label: 'المخصص', type: 'money' }, { key: 'opponent_name', label: 'الخصم' }], rows: d.top_risk.map(c => ({ ...c, risk: riskOf(c.risk_level).label })) },
        { type: 'table', heading: 'المحامين الخارجيين', columns: [
          { key: 'name', label: 'المكتب' }, { key: 'open_cases', label: 'قضايا مفتوحة', type: 'number' }, { key: 'budget', label: 'الميزانية', type: 'money' },
          { key: 'spent', label: 'المصروف', type: 'money' }, { key: 'used_pct', label: '% المستهلك', type: 'number' }], rows: d.outside },
        { type: 'kv', heading: 'العقود', pairs: [['عقود سارية', k.active, 'number'], ['قيمة العقود السارية', k.active_value, 'money'],
          ['بينتهي خلال 90 يوم', k.expiring_90, 'number'], ['ميعاد إخطار خلال 30 يوم', k.notice_30, 'number']] },
        { type: 'kv', heading: 'طلبات الإدارات', pairs: [['مفتوح', q.open, 'number'], ['متأخر', q.overdue, 'number'], ['من غير مسؤول', q.unassigned, 'number'],
          ['% اتقفل في الميعاد', q.on_time_pct ?? '', 'number'], ['متوسط أيام أول رد', q.avg_first_response_days ?? '', 'number']] },
        { type: 'table', heading: 'توزيع الشغل', columns: [
          { key: 'full_name', label: 'العضو' }, { key: 'cases', label: 'قضايا', type: 'number' }, { key: 'contracts', label: 'عقود', type: 'number' },
          { key: 'requests', label: 'طلبات', type: 'number' }, { key: 'overdue', label: 'متأخر', type: 'number' }], rows: d.workload },
      ],
    }), { filename: 'تقرير-الإدارة-القانونية' });
  }
}
