// admin/js/views/sa-insights.js
// أقسام لوحة الإدارة الجديدة: نظرة عامة (رسم + اللي محتاج متابعة)، المستخدمين، سجل العمليات، الإعدادات،
// وبحث سريع (Ctrl/⌘ + K) في المكاتب والأقسام.

import { saApiJson } from '../api.js';
import { esc, fmtDate, fmtDateTime } from '../ui.js';

const DAY = 86400000;
const num = (n) => Number(n || 0).toLocaleString('en-US');
const PLAN = { starter: 'الأساسية', pro: 'الاحترافية', plus: 'المتقدمة', lifetime_basic: 'تأسيس', lifetime_pro: 'متكامل' };

// ---------- 📈 نظرة عامة ----------
function barChart(rows) {
  // آخر 30 يوم كاملة (الأيام اللي مفيهاش تسجيل = 0)
  const map = new Map(rows.map(r => [r.d, r.n]));
  const series = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(Date.now() - i * DAY).toISOString().slice(0, 10);
    series.push({ d, n: map.get(d) || 0 });
  }
  const max = Math.max(1, ...series.map(s => s.n)), total = series.reduce((a, s) => a + s.n, 0);
  const W = 600, H = 150, pad = 20, gw = W / series.length, bw = Math.max(5, gw * .62);
  let g = '';
  [0.5, 1].forEach(f => { const y = 6 + (H - pad - 6) * (1 - f); g += `<line x1="0" x2="${W}" y1="${y}" y2="${y}" stroke="var(--border-soft,#EEF1F5)"/>`; });
  series.forEach((s, i) => {
    const bh = (H - pad - 6) * (s.n / max), x = i * gw + (gw - bw) / 2;
    g += `<rect x="${x}" y="${s.n ? H - pad - bh : H - pad - 2}" width="${bw}" height="${s.n ? Math.max(bh, 3) : 2}" rx="3" fill="${s.n ? '#D4AF37' : 'var(--border,#E4E7EC)'}"><title>${esc(s.d)}: ${s.n}</title></rect>`;
    if (i % 7 === 6 || i === series.length - 1) g += `<text x="${x + bw / 2}" y="${H - 5}" font-size="10.5" text-anchor="middle" fill="#98A2B3">${esc(s.d.slice(5))}</text>`;
  });
  return { total, svg: `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="تسجيلات آخر 30 يوم" style="width:100%;height:150px;display:block">${g}</svg>` };
}

const daysLeft = (iso) => {
  const d = Math.ceil((new Date(iso).getTime() - Date.now()) / DAY);
  return d <= 0 ? 'النهارده' : d === 1 ? 'بكرة' : `بعد ${d} أيام`;
};

export async function mountOverviewExtras(el, { can }) {
  if (!can('sources.view')) { el.innerHTML = ''; return; }
  el.innerHTML = '<div class="skeleton" style="height:170px;border-radius:14px"></div>';
  try {
    const [d, pays] = await Promise.all([
      saApiJson('/api/superadmin/insights'),
      can('payments.view') ? saApiJson('/api/superadmin/payment-requests?status=pending').catch(() => []) : Promise.resolve([]),
    ]);
    const ch = barChart(d.signups || []);
    const rate = d.new_30d ? Math.round((d.converted_30d / d.new_30d) * 100) : 0;
    const list = (rows, kind) => rows.length
      ? rows.map(r => `<a class="adm-att-row" href="#/office/${r.id}"><b>${esc(r.name)}</b><span>${kind === 'trial' ? 'التجربة تخلص' : (PLAN[r.plan] || r.plan) + ' · ينتهي'} ${esc(daysLeft(r.ends_at))}</span></a>`).join('')
      : '<div class="adm-att-empty">✅ مفيش حاجة محتاجة تدخّل</div>';
    el.innerHTML = `
      <div class="adm-grid2">
        <div class="adm-panel">
          <div class="adm-panel-h"><h3>📈 التسجيلات آخر 30 يوم</h3><span class="adm-pill">${num(ch.total)} مكتب جديد</span></div>
          ${ch.svg}
          <div class="adm-panel-f">تحوّلوا لاشتراك مدفوع: <b>${num(d.converted_30d)}</b> من <b>${num(d.new_30d)}</b> (${rate}%)</div>
        </div>
        <div class="adm-panel">
          ${(pays || []).length ? `<div class="adm-panel-h"><h3>💳 طلبات دفع مستنية مراجعتك</h3><span class="adm-pill adm-pill-warn">${pays.length}</span></div>
            ${pays.slice(0, 6).map(p => `<a class="adm-att-row" href="#/payments"><b>${esc(p.office_name_ar || p.office_name || '')}</b><span>${esc(PLAN[p.plan] || p.plan || '')} · ${esc(fmtDate(p.created_at))}</span></a>`).join('')}
            <div style="height:14px"></div>` : ''}
          <div class="adm-panel-h"><h3>⏳ تجارب بتخلص خلال 3 أيام</h3><span class="adm-pill adm-pill-warn">${(d.trials_ending || []).length}</span></div>
          ${list(d.trials_ending || [], 'trial')}
          <div class="adm-panel-h" style="margin-top:14px"><h3>🔔 اشتراكات تنتهي خلال أسبوع</h3><span class="adm-pill adm-pill-warn">${(d.renewals_due || []).length}</span></div>
          ${list(d.renewals_due || [], 'renew')}
        </div>
      </div>`;
  } catch (e) { el.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

// ---------- 👥 المستخدمين ----------
export function mountUsers(el, { resetAndShow }) {
  el.innerHTML = `
    <div class="section-header" style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">
      <h3 style="margin:0">👥 مستخدمين كل المكاتب</h3>
      <input id="sa-users-q" class="input" placeholder="ابحث بالاسم أو الإيميل أو رقم التليفون…" style="max-width:340px;flex:1 1 220px" autocomplete="off">
    </div>
    <p class="meta" style="margin:8px 0 12px">اكتب حرفين على الأقل. مفيد لما عميل يكلمك ومعاك رقمه بس: تلاقيه وتغيّر كلمة سره من هنا.</p>
    <div id="sa-users-list"></div>`;
  const q = el.querySelector('#sa-users-q'), box = el.querySelector('#sa-users-list');
  let t, seq = 0;
  const run = async () => {
    const v = q.value.trim();
    if (v.length < 2) { box.innerHTML = '<div class="empty">اكتب اسم أو رقم عشان تدوّر</div>'; return; }
    const mine = ++seq;
    box.innerHTML = '<div class="skeleton"></div>';
    try {
      const rows = await saApiJson('/api/superadmin/users?q=' + encodeURIComponent(v));
      if (mine !== seq) return;
      if (!rows.length) { box.innerHTML = '<div class="empty">مفيش نتايج</div>'; return; }
      box.innerHTML = rows.map(u => `
        <div class="adm-urow">
          <div class="adm-urow-main">
            <b>${esc(u.full_name || '—')}</b>
            <span class="adm-badge-role">${esc({ admin: 'صاحب المكتب', lawyer: 'محامي', secretary: 'سكرتير', accountant: 'محاسب' }[u.role] || u.role || '')}</span>
            <div class="meta" dir="ltr" style="text-align:start">${esc(u.email || '')}${u.phone ? ' · ' + esc(u.phone) : ''}</div>
            <div class="meta">🏢 <a href="#/office/${u.office_id}">${esc(u.office_name || '')}</a> · آخر دخول: ${u.last_login_at ? esc(fmtDate(u.last_login_at)) : 'ولا مرة'}</div>
          </div>
          <div class="adm-urow-act"><button class="btn btn-ghost btn-sm" data-reset="${u.id}">🔑 كلمة سر جديدة</button></div>
          <div class="adm-urow-res" data-res="${u.id}"></div>
        </div>`).join('');
      box.querySelectorAll('[data-reset]').forEach(b => b.addEventListener('click', () => {
        const u = rows.find(x => x.id === Number(b.dataset.reset));
        resetAndShow(u, b, box.querySelector(`[data-res="${u.id}"]`));
      }));
    } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  };
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(run, 300); });
  run();
}

// ---------- 🧾 سجل العمليات ----------
const ACTIONS = {
  plan_change: ['💎', 'غيّر الباقة', m => `${PLAN[m?.from] || m?.from || '—'} ← ${PLAN[m?.to] || m?.to || ''}`],
  approve_payment: ['✅', 'قبل طلب دفع', m => `${PLAN[m?.plan] || m?.plan || ''} · ${m?.days === 'lifetime' ? 'مدى الحياة' : (m?.days || '') + ' يوم'}`],
  reject_payment: ['❌', 'رفض طلب دفع', m => m?.reason || ''],
  trial_extend: ['🎁', 'مدّد الاشتراك/التجربة', m => `${m?.days || ''} يوم`],
  status_change: ['🔁', 'غيّر حالة المكتب', m => ({ active: 'تفعيل', suspended: 'إيقاف' }[m?.status] || m?.status || '')],
  delete_office: ['🗑️', 'حذف مكتب', () => ''],
  password_reset_by_super: ['🔑', 'غيّر كلمة سر مستخدم', () => ''],
  password_request_dismissed: ['🙈', 'تجاهل طلب كلمة سر', () => ''],
  sa_login: ['🔐', 'سجّل دخول للوحة', () => ''],
  sa_staff_create: ['➕', 'أضاف موظف', () => ''],
  sa_staff_update: ['✏️', 'عدّل موظف', () => ''],
  sa_password_change: ['🔐', 'غيّر كلمة سر حسابه', () => ''],
  sa_assign: ['📌', 'وزّع مكاتب', () => ''],
  sa_unassign: ['📤', 'سحب توزيع', () => ''],
  plan_price_update: ['💲', 'عدّل أسعار باقة', m => `${PLAN[m?.plan] || m?.plan || ''}: ${m?.from?.price_egp ?? ''} ← ${m?.to?.price_egp ?? ''} ج/شهر`],
  broadcast: ['📣', 'أرسل رسالة جماعية', m => `«${m?.title || ''}» · ${m?.count || 0} مكتب`],
  sa_reassign: ['🔀', 'نقل شغل موظف', m => `${m?.offices || 0} عميل · ${m?.tasks || 0} مهمة`],
  bank_settings_update: ['🏦', 'عدّل إعدادات التحويل البنكي', m => (m?.enabled ? 'مفعّل' : 'مقفول')],
};
const actionInfo = (a) => ACTIONS[a] || (String(a).startsWith('subscription_') ? ['🎛️', 'إدارة اشتراك (' + String(a).slice(13) + ')', m => [PLAN[m?.plan] || m?.plan, m?.days && m.days + ' يوم', m?.reason].filter(Boolean).join(' · ')] : ['•', a, () => '']);

export function mountAudit(el) {
  const opts = [['', 'كل العمليات'], ['plan_change', 'تغيير باقة'], ['approve_payment', 'قبول دفع'], ['reject_payment', 'رفض دفع'], ['subscription', 'إدارة اشتراك'], ['status_change', 'إيقاف/تفعيل'], ['delete_office', 'حذف مكتب'], ['password_reset_by_super', 'كلمات سر'], ['sa_login', 'دخول اللوحة']];
  el.innerHTML = `
    <div class="section-header" style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">
      <h3 style="margin:0">🧾 سجل العمليات</h3>
      <select id="sa-audit-f" class="select" style="max-width:200px">${opts.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
      <button class="btn btn-ghost btn-sm" id="sa-audit-r">🔄 تحديث</button>
    </div>
    <p class="meta" style="margin:8px 0 12px">كل حاجة اتعملت من لوحة الإدارة: مين عملها، على أنهي مكتب، وإمتى. للمالك بس.</p>
    <div id="sa-audit-list"></div>`;
  const box = el.querySelector('#sa-audit-list'), f = el.querySelector('#sa-audit-f');
  const load = async () => {
    box.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>';
    try {
      const rows = await saApiJson('/api/superadmin/audit?limit=150' + (f.value ? '&action=' + f.value : ''));
      if (!rows.length) { box.innerHTML = '<div class="empty">مفيش عمليات مسجلة</div>'; return; }
      box.innerHTML = rows.map(r => {
        const [ic, label, detail] = actionInfo(r.action);
        const det = detail(r.metadata);
        const oid = r.office_id || (r.entity === 'office' ? r.entity_id : null);
        return `<div class="adm-log-row">
          <span class="adm-log-ic">${ic}</span>
          <div class="adm-log-main">
            <div><b>${esc(r.admin_name || 'النظام')}</b> ${esc(label)}${r.office_name ? ` — ${oid ? `<a href="#/office/${oid}">${esc(r.office_name)}</a>` : esc(r.office_name)}` : ''}</div>
            ${det ? `<div class="meta">${esc(det)}</div>` : ''}
          </div>
          <time class="meta">${esc(fmtDateTime(r.created_at))}</time>
        </div>`;
      }).join('');
    } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  };
  f.addEventListener('change', load);
  el.querySelector('#sa-audit-r').addEventListener('click', load);
  load();
}

// ---------- ⚙️ الإعدادات ----------
export function mountSettings(el, { openBank, isOwner, go }) {
  const card = (ic, title, text, btn) => `<div class="adm-set-card"><span class="adm-nav-ic">${ic}</span><div><b>${title}</b><p>${text}</p>${btn || ''}</div></div>`;
  el.innerHTML = `
    <div class="adm-set-grid">
      ${isOwner ? card('🏦', 'التحويل البنكي (السعودية)', 'بيانات الحساب اللي بتظهر للعميل السعودي في صفحة الدفع: IBAN وSWIFT واسم المستفيد.', '<button class="btn btn-primary btn-sm" data-set="bank">تعديل البيانات</button>') : ''}
      ${card('💳', 'طلبات الدفع', 'مراجعة التحويلات وتفعيل الاشتراكات.', '<button class="btn btn-ghost btn-sm" data-go="payments">فتح</button>')}
      ${card('🤖', 'الذكاء الاصطناعي', 'فحص مفاتيح ونماذج الذكاء الاصطناعي وفهرسة القوانين.', '<button class="btn btn-ghost btn-sm" data-go="ai">فتح</button>')}
      ${card('🚨', 'التنبيهات', 'قنوات التنبيه (تليجرام) وآخر الأعطال.', '<button class="btn btn-ghost btn-sm" data-go="alerts">فتح</button>')}
      ${isOwner ? card('🧾', 'سجل العمليات', 'راجع كل اللي اتعمل من اللوحة.', '<button class="btn btn-ghost btn-sm" data-go="audit">فتح</button>') : ''}
      ${isOwner ? card('👥', 'فريق الإدارة', 'ضيف موظفين وحدد صلاحياتهم.', '<button class="btn btn-ghost btn-sm" data-go="team">فتح</button>') : ''}
      ${card('🌐', 'تطبيق المكاتب', 'افتح التطبيق زي ما العملاء بيشوفوه.', '<a class="btn btn-ghost btn-sm" href="https://mowakkil-2026.pages.dev" target="_blank" rel="noopener">فتح التطبيق ↗</a>')}
      ${card('📲', 'تثبيت لوحة الإدارة', 'ثبّتها كتطبيق على الموبايل أو الكمبيوتر.', '<button class="btn btn-ghost btn-sm" data-adm-install>تنزيل التطبيق</button>')}
    </div>`;
  el.querySelector('[data-set="bank"]')?.addEventListener('click', openBank);
  el.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
}

// ---------- 🔎 بحث سريع (Ctrl/⌘ + K) ----------
export function installPalette({ sections, go, openOffice }) {
  let box = null, offices = null, loadedAt = 0, seq = 0;
  const close = () => { box?.remove(); box = null; document.body.classList.remove('adm-lock'); };
  const loadOffices = async () => {
    if (offices && Date.now() - loadedAt < 60000) return offices;
    offices = await saApiJson('/api/superadmin/offices').catch(() => offices || []);
    loadedAt = Date.now();
    return offices;
  };
  const norm = (s) => String(s || '').toLowerCase().replace(/[ً-ْ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
  const open = async () => {
    if (box) return close();
    box = document.createElement('div');
    box.className = 'adm-pal';
    box.innerHTML = `<div class="adm-pal-card" role="dialog" aria-label="بحث سريع">
      <input class="adm-pal-in" placeholder="ابحث عن مكتب (اسم/إيميل/تليفون) أو اذهب لقسم…" autocomplete="off" aria-label="بحث">
      <div class="adm-pal-list" role="listbox"></div>
      <div class="adm-pal-hint">↑↓ للتنقل · Enter للفتح · Esc للإغلاق</div></div>`;
    document.body.appendChild(box);
    document.body.classList.add('adm-lock');
    const input = box.querySelector('input'), list = box.querySelector('.adm-pal-list');
    let items = [], idx = 0;
    const paint = () => {
      list.innerHTML = items.length ? items.map((it, i) => `<button type="button" class="adm-pal-it${i === idx ? ' on' : ''}" data-i="${i}" role="option"><span>${it.ic}</span><b>${esc(it.title)}</b><small>${esc(it.sub || '')}</small></button>`).join('') : '<div class="adm-pal-empty">مفيش نتايج</div>';
      list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
    };
    const pick = (it) => { close(); if (it) it.run(); };
    const run = async () => {
      const q = norm(input.value.trim()), mine = ++seq;
      const secs = sections.filter(s => !q || norm(s.label).includes(q)).slice(0, q ? 4 : 12).map(s => ({ ic: s.ic, title: s.label, sub: 'قسم', run: () => go(s.key) }));
      let offs = [];
      if (q.length >= 2) {
        const all = await loadOffices();
        if (mine !== seq) return;
        offs = all.filter(o => [o.name_ar, o.name, o.owner_name, o.owner_phone, o.owner_email].some(v => norm(v).includes(q)) || String(o.id) === q)
          .slice(0, 8).map(o => ({ ic: '🏢', title: o.name_ar || o.name, sub: [o.owner_name, o.owner_phone].filter(Boolean).join(' · '), run: () => openOffice(o.id) }));
      }
      items = [...offs, ...secs]; idx = 0; paint();
    };
    input.addEventListener('input', run);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { idx = Math.min(items.length - 1, idx + 1); paint(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { idx = Math.max(0, idx - 1); paint(); e.preventDefault(); }
      else if (e.key === 'Enter') { pick(items[idx]); e.preventDefault(); }
    });
    list.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) pick(items[Number(b.dataset.i)]); });
    box.addEventListener('mousedown', (e) => { if (e.target === box) close(); });
    input.focus(); run();
  };
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); open(); }
    else if (e.key === 'Escape' && box) close();
  });
  return open;
}
