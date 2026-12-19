// admin/js/views/sa-clients.js
// 👥 كل العملاء (مكاتب + محتملين) بفلاتر تفاعلية، و📇 ملف العميل اللي بيتفتح من أي مكان في اللوحة.
// الملف بيتفتح بأي عنصر عليه data-client="office:12" أو "lead:3".

import { saApiJson } from '../api.js';
import { esc, toast, fmtDate, fmtDateTime, fmtMoney, cairoDay } from '../ui.js';
import { contactButtons, openLogModal } from '../dial.js';
import { messageFor } from './sa-subscriptions.js';
import { toExcel } from '../exporter.js';

const STAGES = { lead: '📥 محتمل', trial: '🧪 تجربة', paid: '💎 مشترك', ended: '⛔ خلص/موقوف' };
const toDate = (s) => new Date(String(s).includes('T') ? s : String(s).replace(' ', 'T') + 'Z');
const cairoOf = (s) => (s ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(toDate(s)) : '');

// مجموعات الفلاتر: جوه المجموعة اختيار واحد، وبين المجموعات بيتجمعوا مع بعض
const GROUPS = [
  ['contact', 'التواصل', [
    ['no', '🆕 لسه ما حدّش كلّمه', (r) => !r.contacted],
    ['yes', '✅ اتكلمنا', (r) => r.contacted],
    ['today', '📞 اتكلم النهارده', (r, t) => cairoOf(r.last_contact_at) === t],
  ]],
  ['due', 'المتابعة', [
    ['late', '⏰ متأخرة', (r, t) => r.next_followup_at && r.next_followup_at < t],
    ['today', '🔔 النهارده', (r, t) => r.next_followup_at === t],
    ['tomorrow', '📅 بكرة', (r, t) => r.next_followup_at === cairoDay(1)],
    ['later', '🗓️ بعدين', (r) => r.next_followup_at > cairoDay(1)],
    ['none', '➖ من غير متابعة', (r) => !r.next_followup_at],
  ]],
  ['verdict', 'الاهتمام', [
    ['yes', '👍 مهتم', (r) => r.verdict === 'yes'],
    ['no', '👎 مش مهتم', (r) => r.verdict === 'no'],
    ['unknown', '❔ لسه مش معروف', (r) => !r.verdict],
  ]],
  ['stage', 'المرحلة', Object.entries(STAGES).map(([k, l]) => [k, l, (r) => r.stage === k])],
  ['need', 'محتاج تدخّل', [
    ['not_started', '😴 ما بدأش', (r) => r.segment === 'not_started'],
    ['stalled', '🐌 وقف', (r) => r.segment === 'stalled'],
    ['ending', '⏳ التجربة بتخلص', (r) => r.segment === 'ending'],
    ['renew', '🔄 تجديد قرّب', (r) => r.segment === 'renew_soon'],
    ['lapsed', '💔 خلص وماجدّدش', (r) => ['expired', 'lapsed'].includes(r.segment)],
  ]],
];

function followChip(r, today) {
  if (!r.next_followup_at) return '';
  if (r.next_followup_at < today) return `<span class="adm-bad">⏰ متابعة فاتت ${esc(fmtDate(r.next_followup_at))}</span>`;
  if (r.next_followup_at === today) return '<span class="adm-bad">🔔 متابعة النهارده</span>';
  return `📅 متابعة ${esc(fmtDate(r.next_followup_at))}`;
}
const subMsg = (r) => (['trial_ending', 'trial_expired', 'paid_ending', 'paid_expired'].includes(r.sub_state)
  ? messageFor({ state: r.sub_state, end: r.sub_end, days: r.sub_days, plan_label: r.plan_label, owner_name: r.person }) : '');
const myTask = (tasks, me) => (tasks || []).find((t) => t.assigned_to === me && t.due_at <= cairoDay())?.id || null;
const buttons = (r, me) => contactButtons({
  phone: r.phone, country: r.country || 'EG', officeName: r.title, name: r.kind === 'office' ? r.person : r.title,
  ...(r.kind === 'office' ? { officeId: r.id, taskId: myTask(r.tasks, me), waText: subMsg(r) } : { leadId: r.id }),
});

// ============================================================
// القايمة
// ============================================================
export function mountClients(host, me, { mine = false } = {}) {
  const f = { q: '', assigned: mine ? String(me.id) : '', by: '', country: '', contact: '', due: '', verdict: '', stage: '', need: '' };
  let data = null, shown = 60, seq = 0, agents = null;
  const picked = new Set(), toAgents = new Set();
  host.innerHTML = `
    <div class="adm-cl-bar">
      <input class="input" data-f="q" placeholder="🔎 اسم أو رقم أو إيميل" aria-label="بحث">
      <select class="select" data-f="assigned" aria-label="المسؤول"${mine ? ' hidden' : ''}></select>
      <select class="select" data-f="by" aria-label="مين كلّمه"></select>
      <select class="select" data-f="country" aria-label="الدولة"><option value="">كل الدول</option><option value="EG">🇪🇬 مصر</option><option value="SA">🇸🇦 السعودية</option></select>
      <button class="btn btn-ghost btn-sm" data-clear type="button">✕ مسح الفلاتر</button>
      <button class="btn btn-ghost btn-sm" data-export type="button" hidden>⬇️ Excel</button>
      <button class="btn btn-primary btn-sm" data-dial type="button" title="عميل ورا عميل بالترتيب اللي قدامك">📲 ابدأ الاتصال المتواصل</button>
    </div>
    <div data-groups></div>
    <div class="adm-sum" data-sum></div>
    <div class="adm-bulk" data-bulk hidden></div>
    <div data-list><div class="skeleton"></div><div class="skeleton"></div></div>`;
  const $ = (s) => host.querySelector(s);

  const matches = (r, skip) => {
    if (f.assigned && skip !== 'assigned' && (f.assigned === 'none' ? r.assigned_to : String(r.assigned_to) !== f.assigned)) return false;
    if (f.by && !r.contacted_by.includes(Number(f.by))) return false;
    if (f.country && (r.country || 'EG') !== f.country) return false;
    if (f.q) {
      const hay = `${r.title} ${r.person || ''} ${r.phone || ''} ${r.email || ''}`.toLowerCase();
      if (!hay.includes(f.q.toLowerCase())) return false;
    }
    return GROUPS.every(([g, , opts]) => !f[g] || skip === g || opts.find((o) => o[0] === f[g])[2](r, data.today));
  };

  function fillSelects() {
    const people = (idKey, nameKey) => [...new Map(data.rows.filter((r) => r[idKey]).map((r) => [r[idKey], r[nameKey] || '—'])).entries()];
    const opt = ([v, l]) => `<option value="${v}">${esc(l)}</option>`;
    $('[data-f="assigned"]').innerHTML = `<option value="">كل المسؤولين</option><option value="${data.me}">المتوزعين عليّا</option><option value="none">مش متوزّعين</option>`
      + people('assigned_to', 'assigned_name').filter(([id]) => id !== data.me).map(opt).join('');
    $('[data-f="by"]').innerHTML = `<option value="">آخر أو أي تواصل: الكل</option>` + people('last_contact_by_id', 'last_contact_by').map(([id, l]) => opt([id, id === data.me ? 'أنا كلّمته' : `كلّمه ${l}`])).join('');
    host.querySelectorAll('select[data-f]').forEach((s) => { s.value = f[s.dataset.f]; });
    $('[data-export]').hidden = !data.can.export;
  }

  function draw() {
    if (!host.isConnected) return;
    const rows = data.rows.filter((r) => matches(r));
    // الأعداد على كل زرار = لو دوست عليه دلوقتي هيطلع كام
    $('[data-groups]').innerHTML = GROUPS.map(([g, label, opts]) => {
      const base = data.rows.filter((r) => matches(r, g));
      return `<div class="adm-cl-group"><span>${label}</span><div class="adm-cl-chips">${opts.map(([k, l, fn]) => {
        const n = base.filter((r) => fn(r, data.today)).length;
        return n || f[g] === k ? `<button type="button" class="adm-chip ${f[g] === k ? 'on' : ''} ${g === 'due' && k === 'late' ? 'is-bad' : ''}" data-g="${g}" data-v="${k}" aria-pressed="${f[g] === k}">${l} <b>${n}</b></button>` : '';
      }).join('') || '<em>—</em>'}</div></div>`;
    }).join('');
    // المتأخر الأول، وبعده النهارده، وبعده اللي لسه ما اتكلمش
    const rank = (r) => (r.next_followup_at && r.next_followup_at <= data.today ? 0 : !r.contacted ? 1 : r.next_followup_at ? 2 : 3);
    rows.sort((a, b) => rank(a) - rank(b) || String(a.next_followup_at || '').localeCompare(String(b.next_followup_at || '')) || String(b.created_at).localeCompare(String(a.created_at)));
    $('[data-sum]').innerHTML = `<span>👥 ${rows.length} من ${data.rows.length} عميل</span>`;
    $('[data-list]').innerHTML = rows.length ? rows.slice(0, shown).map((r) => `
      <div class="item adm-crm ${r.next_followup_at && r.next_followup_at <= data.today ? 'is-due' : ''}">
        <div class="top">
          <span class="name">${data.can.assign ? `<input type="checkbox" data-pick="${r.kind}:${r.id}" ${picked.has(`${r.kind}:${r.id}`) ? 'checked' : ''} aria-label="اختيار"> ` : ''}<a href="#" data-client="${r.kind}:${r.id}">${esc(r.title || '—')}</a></span>
          <span class="badge">${r.kind === 'lead' ? '📥 ' : ''}${esc(r.segment_label || '')}</span>
        </div>
        <div class="meta">${r.person ? '👤 ' + esc(r.person) + ' · ' : ''}🧑‍💼 ${esc(r.assigned_name || 'مش متوزّع')}${r.contact_hidden ? ' · 🔒' : ''}</div>
        <div class="meta">${r.contacted
          ? `✅ ${r.last_contact_by ? 'كلّمه ' + esc(r.last_contact_by) : 'اتكلمنا'}${r.last_contact_at ? ' · ' + esc(fmtDateTime(r.last_contact_at)) : ''}${r.last_outcome_label ? ' · ' + esc(r.last_outcome_label) : ''}`
          : '🆕 لسه ما حدّش كلّمه'}${r.verdict === 'yes' ? ' · 👍 مهتم' : r.verdict === 'no' ? ' · 👎 مش مهتم' : ''}${r.next_followup_at ? ' · ' + followChip(r, data.today) : ''}</div>
        ${r.last_note ? `<div class="meta">📝 ${esc(r.last_note)}</div>` : ''}
        <div class="adm-actions">${buttons(r, data.me)}<button class="btn btn-ghost btn-sm" type="button" data-client="${r.kind}:${r.id}">📇 ملف العميل</button></div>
      </div>`).join('') + (rows.length > shown ? `<button class="btn btn-ghost btn-block" type="button" data-more>عرض المزيد (${rows.length - shown})</button>` : '')
      : '<div class="empty">مفيش عملاء بالفلاتر دي</div>';
    host.filtered = rows;
    drawBulk();
  }

  // ---------- توزيع من نفس الشاشة (مكاتب ومحتملين مع بعض) ----------
  function drawBulk() {
    const box = $('[data-bulk]');
    box.hidden = !data.can.assign || !picked.size;
    if (box.hidden) return;
    if (!agents) {
      agents = [];
      saApiJson('/api/superadmin/team/agents').then((a) => { agents = a; drawBulk(); }).catch(() => { agents = null; });
    }
    box.innerHTML = `<strong>✅ ${picked.size} عميل</strong>
      <button class="btn btn-ghost btn-sm" type="button" data-all>اختار كل الظاهر (${host.filtered.length})</button>
      <span class="adm-chips">${agents.map((a) => `<button type="button" class="adm-chip ${toAgents.has(a.id) ? 'on' : ''}" data-to="${a.id}">${esc(a.full_name)}</button>`).join('')}</span>
      <button class="btn btn-primary btn-sm" type="button" data-assign>📤 وزّع عليهم</button>
      <button class="btn btn-ghost btn-sm" type="button" data-unassign>↩️ شيل التوزيع</button>
      <button class="btn btn-ghost btn-sm" type="button" data-nopick>إلغاء</button>`;
  }

  async function assign(unassign) {
    if (!unassign && !toAgents.size) return toast('اختار موظف واحد على الأقل', 'bad');
    if (unassign && !confirm(`تشيل التوزيع عن ${picked.size} عميل؟ مهام المكاتب المفتوحة هتتلغي.`)) return;
    const ids = (kind) => [...picked].filter((k) => k.startsWith(kind + ':')).map((k) => Number(k.split(':')[1]));
    const who = unassign ? { unassign: true } : { agent_ids: [...toAgents] };
    const post = (path, body) => saApiJson(path, { method: 'POST', body: JSON.stringify(body) });
    try {
      const offices = ids('office'), leads = ids('lead');
      // السيرفر بيقبل 200 مكتب و2000 محتمل في المرة
      for (let i = 0; i < offices.length; i += 200) await post('/api/superadmin/work/assign', { office_ids: offices.slice(i, i + 200), ...who });
      for (let i = 0; i < leads.length; i += 2000) await post('/api/superadmin/leads/assign', { lead_ids: leads.slice(i, i + 2000), ...who });
      toast(unassign ? '↩️ اتشال التوزيع' : `✅ اتوزّع ${picked.size} عميل`, 'ok');
      picked.clear(); load();
    } catch (e) { toast(e.message, 'bad'); load(); }
  }

  host.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-g]');
    if (chip) { f[chip.dataset.g] = f[chip.dataset.g] === chip.dataset.v ? '' : chip.dataset.v; shown = 60; return draw(); }
    if (e.target.closest('[data-more]')) { shown += 60; return draw(); }
    if (e.target.closest('[data-clear]')) {
      Object.keys(f).forEach((k) => { f[k] = ''; }); if (mine) f.assigned = String(me.id);
      host.querySelectorAll('[data-f]').forEach((el) => { el.value = f[el.dataset.f]; }); shown = 60; return draw();
    }
    if (e.target.closest('[data-export]')) return exportRows();
    if (e.target.closest('[data-dial]')) return openDialer((host.filtered || []).filter((r) => r.phone));
    if (e.target.closest('[data-all]')) { host.filtered.forEach((r) => picked.add(`${r.kind}:${r.id}`)); return draw(); }
    if (e.target.closest('[data-nopick]')) { picked.clear(); return draw(); }
    const to = e.target.closest('[data-to]');
    if (to) { const id = Number(to.dataset.to); toAgents.has(id) ? toAgents.delete(id) : toAgents.add(id); return drawBulk(); }
    if (e.target.closest('[data-assign]')) return assign(false);
    if (e.target.closest('[data-unassign]')) return assign(true);
  });
  host.addEventListener('change', (e) => {
    const c = e.target.closest('[data-pick]');
    if (c) { c.checked ? picked.add(c.dataset.pick) : picked.delete(c.dataset.pick); drawBulk(); }
  });
  host.querySelectorAll('[data-f]').forEach((el) => el.addEventListener(el.dataset.f === 'q' ? 'input' : 'change', () => {
    f[el.dataset.f] = el.value.trim(); shown = 60; if (data) draw();
  }));

  async function exportRows() {
    const cols = [['العميل', (r) => r.title], ['المسؤول عن المكتب', (r) => r.person], ['التليفون', (r) => r.phone], ['الإيميل', (r) => r.email],
      ['المرحلة', (r) => STAGES[r.stage]], ['الحالة', (r) => r.segment_label], ['الموظف', (r) => r.assigned_name], ['آخر مين كلمه', (r) => r.last_contact_by],
      ['آخر تواصل', (r) => cairoOf(r.last_contact_at)], ['النتيجة', (r) => r.last_outcome_label], ['مهتم؟', (r) => (r.verdict === 'yes' ? 'مهتم' : r.verdict === 'no' ? 'مش مهتم' : '')],
      ['المتابعة الجاية', (r) => r.next_followup_at], ['آخر ملاحظة', (r) => r.last_note]];
    try {
      await toExcel({ title: 'العملاء', blocks: [{ type: 'table', columns: cols.map(([label, value]) => ({ label, value })), rows: host.filtered || [] }] }, 'mowakkil-clients');
    } catch (e) { toast(e.message, 'bad'); }
  }

  async function load() {
    const mySeq = ++seq;
    try {
      const d = await saApiJson('/api/superadmin/clients');
      if (mySeq !== seq) return;
      data = d; fillSelects(); draw();
    } catch (e) { $('[data-list]').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }
  // أي تسجيل تواصل من أي شاشة → القايمة تتحدث (أو أول ما ترجع لها)
  let stale = false;
  document.addEventListener('adm-logged', () => { if (host.offsetParent) load(); else stale = true; });
  window.addEventListener('hashchange', () => setTimeout(() => { if (stale && host.offsetParent) { stale = false; load(); } }, 0));
  load();
}

// ============================================================
// 📇 ملف العميل
// ============================================================
const row = (label, value) => (value || value === 0 ? `<div class="adm-cl-fact"><span>${label}</span><b>${value}</b></div>` : '');
const PLAN_STATUS = { trial: 'تجربة', active: 'نشط', expired: 'منتهي', cancelled: 'ملغي', suspended: 'موقوف' };

function timeline(contacts, messages, d) {
  const all = [
    ...contacts.map((c) => ({ at: c.created_at, who: c.agent_name, title: `${d.channels?.[c.channel] || ''} · ${d.outcomes?.[c.outcome] || c.outcome}`, note: c.note, next: c.next_followup_at })),
    ...messages.map((m) => ({ at: m.sent_at, who: m.agent_name, title: `رسالة متابعة · ${m.title || m.template_key}` })),
  ].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  if (!all.length) return '<div class="empty">🆕 لسه ما حدّش كلّم العميل ده</div>';
  return `<div class="adm-cl-time">${all.map((x) => `<div><div><b>${esc(x.title)}</b><span>${esc(fmtDateTime(x.at))}</span></div>
    <p>🧑‍💼 ${esc(x.who || '—')}${x.next ? ' · المتابعة: ' + esc(fmtDate(x.next)) : ''}</p>${x.note ? `<p class="note">📝 ${esc(x.note)}</p>` : ''}</div>`).join('')}</div>`;
}

function officeHtml(d) {
  const o = d.office, admin = d.users[0] || {};
  const open = d.tasks.filter((t) => t.status === 'open');
  const phone = admin.phone || '';
  return {
    person: admin.full_name,
    title: o.title,
    badge: o.sub_state_label,
    actions: contactButtons({ phone, country: o.country, officeId: o.id, officeName: o.title, name: admin.full_name, taskId: myTask(open, d.me) }),
    log: () => openLogModal({ officeId: o.id, officeName: o.title, taskId: myTask(open, d.me) }),
    html: `
      <h4>بيانات العميل</h4>
      <div class="adm-cl-facts">
        ${row('صاحب المكتب', esc(admin.full_name || ''))}
        ${row('التليفون', admin.contact_hidden ? '🔒 مخفي' : phone ? `<span dir="ltr">${esc(phone)}</span>` : 'مفيش رقم')}
        ${row('الإيميل', esc(admin.email || ''))}
        ${row('الدولة', o.country === 'SA' ? '🇸🇦 السعودية' : '🇪🇬 مصر')}
        ${row('سجّل يوم', esc(fmtDate(o.created_at)))}
        ${row('جه منين', esc([o.signup_source, o.signup_campaign].filter(Boolean).join(' · ')))}
        ${row('الموظف المسؤول', esc(o.assigned_name || 'مش متوزّع'))}
        ${row('المتابعة الجاية', o.next_followup_at ? esc(fmtDate(o.next_followup_at)) : 'مفيش')}
        ${row('رسايل المتابعة', o.stopped ? '⏸ متوقفة' : '')}
      </div>
      ${o.note ? `<div class="adm-cl-note">📝 ${esc(o.note)}</div>` : ''}
      <h4>الاشتراك</h4>
      <div class="adm-cl-facts">
        ${row('الحالة', esc(o.sub_state_label || PLAN_STATUS[o.sub_status] || ''))}
        ${row('الباقة', esc(o.plan_label || ''))}
        ${row(o.sub_state?.startsWith('paid') ? 'لحد' : 'نهاية الفترة', o.sub_end ? esc(fmtDate(o.sub_end)) : '')}
        ${row('فاضل', o.sub_days > 0 ? `${o.sub_days} يوم` : '')}
        ${row('دفع', o.amount_paid ? esc(fmtMoney(o.amount_paid)) : '')}
      </div>
      <h4>استخدامه للنظام</h4>
      <div class="adm-cl-facts">
        ${row('قضايا', d.usage.cases)}${row('موكلين', d.usage.clients)}${row('مستخدمين', d.usage.users)}
        ${row('آخر حركة', d.usage.last_activity_at ? esc(fmtDateTime(d.usage.last_activity_at)) : 'مفيش')}
      </div>
      ${d.users.length > 1 ? `<h4>مستخدمين المكتب</h4>${d.users.map((u) => `<div class="meta">👤 ${esc(u.full_name || '—')}${u.phone ? ` · <span dir="ltr">${esc(u.phone)}</span>` : ''}</div>`).join('')}` : ''}
      ${open.length ? `<h4>مهام مفتوحة</h4>${open.map((t) => `<div class="meta">📌 ${esc(d.kinds[t.kind] || t.kind)} · ${esc(fmtDate(t.due_at))} · ${esc(t.agent_name || '')}${t.note ? ' — ' + esc(t.note) : ''}</div>`).join('')}` : ''}
      <h4>سجل التواصل</h4>
      ${timeline(d.contacts, d.messages, d)}`,
    office: o.id,
  };
}

function leadHtml(d) {
  const l = d.lead;
  const name = l.name || l.company || l.phone || 'عميل محتمل';
  return {
    person: l.name,
    title: name,
    badge: '📥 محتمل · ' + (d.statuses[l.status] || l.status),
    actions: contactButtons({ phone: l.phone, country: l.country, leadId: l.id, officeName: name, name }),
    log: () => openLogModal({ leadId: l.id, officeName: name }),
    html: `
      <h4>بيانات العميل</h4>
      <div class="adm-cl-facts">
        ${row('المكتب / الشركة', esc(l.company || ''))}
        ${row('التليفون', l.phone ? `<span dir="ltr">${esc(l.phone)}</span>` : 'مفيش رقم')}
        ${row('الإيميل', esc(l.email || ''))}
        ${row('المدينة', esc(l.city || ''))}
        ${row('الدولة', l.country === 'SA' ? '🇸🇦 السعودية' : '🇪🇬 مصر')}
        ${row('المصدر', esc(l.source || l.batch_name || ''))}
        ${row('اتضاف يوم', esc(fmtDate(l.created_at)))}
        ${row('الموظف المسؤول', esc(l.agent_name || 'مش متوزّع'))}
        ${row('المتابعة الجاية', l.next_followup_at ? esc(fmtDate(l.next_followup_at)) : 'مفيش')}
      </div>
      ${l.note ? `<div class="adm-cl-note">📝 ${esc(l.note)}</div>` : ''}
      <h4>سجل التواصل</h4>
      ${timeline(d.contacts, [], d)}`,
  };
}

// وضع الاتصال المتواصل: ملف العميل نفسه، وبعد ما تسجّل النتيجة يفتح اللي بعده
let queue = null; // { list, i }
export function openDialer(list) {
  if (!list.length) return toast('مفيش عملاء ليهم رقم في القايمة دي', 'bad');
  queue = { list, i: 0 };
  openClientCard(list[0].kind, list[0].id);
}
function step(by) {
  queue.i += by;
  const r = queue.list[queue.i];
  if (!r) { queue = null; document.getElementById('adm-client-card')?.remove(); return toast('🎉 خلصت القايمة', 'ok'); }
  openClientCard(r.kind, r.id);
}

export async function openClientCard(kind, id) {
  document.getElementById('adm-client-card')?.adm_dispose?.();
  document.getElementById('adm-client-card')?.remove();
  const m = document.createElement('div');
  m.id = 'adm-client-card';
  m.className = 'modal-overlay show';
  m.dataset.key = `${kind}:${id}`;
  m.innerHTML = `<div class="modal-card adm-cl-card" role="dialog" aria-label="ملف العميل"><button class="icon-btn adm-cl-x" data-x aria-label="قفل">✕</button><div data-body><div class="skeleton"></div><div class="skeleton"></div></div></div>`;
  document.body.appendChild(m);
  const onKey = (e) => { if (e.key === 'Escape' && !document.getElementById('adm-log-modal')) close(); };
  const close = () => { queue = null; m.remove(); document.removeEventListener('keydown', onKey); };
  document.addEventListener('keydown', onKey);
  m.adm_dispose = () => document.removeEventListener('keydown', onKey);
  let view = null;
  m.addEventListener('click', (e) => {
    if (e.target.closest('[data-x]') || (e.target === m && !queue)) return close();
    if (e.target.closest('[data-skip]')) return step(1);
    if (e.target.closest('[data-back]')) return step(-1);
    if (e.target.closest('[data-card-log]')) view.log();
    if (e.target.closest('[data-card-office]')) { close(); location.hash = '#/office/' + view.office; }
  });
  try {
    const [d, sales] = await Promise.all([saApiJson(`/api/superadmin/clients/${kind}/${id}`), saApiJson('/api/superadmin/sales').catch(() => null)]);
    if (!m.isConnected) return;
    view = kind === 'lead' ? leadHtml(d) : officeHtml(d);
    const me = document.querySelector('.adm-user b')?.textContent || '';
    const script = sales?.script ? sales.script.replaceAll('{name}', view.person || view.title || '').replaceAll('{me}', me) : '';
    m.querySelector('[data-body]').innerHTML = `
      ${queue ? `<div class="adm-queue"><b>📲 ${queue.i + 1} من ${queue.list.length}</b>
        <button class="btn btn-ghost btn-sm" type="button" data-back ${queue.i ? '' : 'disabled'}>السابق</button>
        <button class="btn btn-ghost btn-sm" type="button" data-skip>تخطّي ⏭️</button></div>` : ''}
      <div class="adm-cl-head"><h3>${esc(view.title || '—')}</h3><span class="badge">${esc(view.badge || '')}</span></div>
      <div class="adm-actions">${view.actions}
        <button class="btn btn-primary btn-sm" type="button" data-card-log>📝 سجّل تواصل</button>
        ${view.office ? '<button class="btn btn-ghost btn-sm" type="button" data-card-office>🏢 صفحة المكتب</button>' : ''}
      </div>
      ${script ? `<details class="adm-guide adm-script"${queue ? ' open' : ''}><summary>📜 سكريبت المكالمة</summary><p>${esc(script)}</p></details>` : ''}
      ${view.html}`;
  } catch (e) { m.querySelector('[data-body]').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

export function installClientCard() {
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-client]');
    if (!el) return;
    e.preventDefault();
    const [kind, id] = el.dataset.client.split(':');
    if (Number(id)) openClientCard(kind, Number(id));
  });
  // بعد تسجيل تواصل والملف مفتوح → يتحدث
  document.addEventListener('adm-logged', (e) => {
    const open = document.getElementById('adm-client-card');
    if (!open) return;
    const [kind, id] = open.dataset.key.split(':');
    const logged = kind === 'lead' ? e.detail?.leadId : e.detail?.officeId;
    if (queue && logged === Number(id)) return step(1);
    openClientCard(kind, Number(id));
  });
}
