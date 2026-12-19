// admin/js/views/sa-work.js
// 📞 شغلي: مكالمات ومتابعات الموظف (النهارده والمتأخر والجاي) + تسجيل نتيجة كل مكالمة
// 🎯 العملاء والمكالمات: فلترة العملاء (تجربة بتخلص، مبدأش، وقف، اشتراكه خلص…) وتوزيعهم على الفريق

import { saApiJson } from '../api.js';
import { esc, toast, fmtDate, fmtDateTime, cairoDay } from '../ui.js';
import { contactButtons, openLogModal } from '../dial.js';
import { messageFor } from './sa-subscriptions.js';
const arDate = (d) => { try { return new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'long', year: 'numeric', numberingSystem: 'latn' }).format(new Date(d)); } catch { return d ? String(d).slice(0, 10) : ''; } };
// سطر حالة الاشتراك (نفس حساب تاب «الاشتراكات») + رسالة واتساب جاهزة حسب الحالة
const SUB_MSG_STATES = ['trial_ending', 'trial_expired', 'paid_ending', 'paid_expired'];
function subLine(o) {
  if (!o.sub_state) return '';
  const end = o.sub_end ? ` · ${o.sub_state.endsWith('expired') ? 'خلص' : 'لحد'} ${esc(arDate(o.sub_end))}` : '';
  const plan = o.sub_state.startsWith('paid') || o.sub_state === 'lifetime' ? ` · ${esc(o.plan_label || '')}` : '';
  return `<span class="adm-substate">${esc(o.sub_state_label)}${plan}${end}</span>`;
}
const subMsg = (o, name) => SUB_MSG_STATES.includes(o.sub_state)
  ? messageFor({ state: o.sub_state, end: o.sub_end, days: o.sub_days, plan_label: o.plan_label, owner_name: name }) : '';

const KIND_ICON = { call: '📞', whatsapp: '💬', followup: '🔁' };
const openOffice = (id) => document.dispatchEvent(new CustomEvent('adm-open-office', { detail: id }));
const visible = (el) => !!el.offsetParent;
// عدد أيام التأخير (due_at = YYYY-MM-DD)
const lateDays = (due, today) => Math.round((new Date(today + 'T12:00:00Z') - new Date(due + 'T12:00:00Z')) / 864e5);

// ============================================================
// 📞 شغلي
// ============================================================
export function mountWork(host, me) {
  const st = { agent: 'me', due: 'today', status: 'open' };
  host.innerHTML = `
    <div class="section-header" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center">
      <h3 style="margin:0">📞 شغلي</h3>
      <select class="select" data-f="due" style="max-width:190px">
        <option value="today">النهارده والمتأخر</option>
        <option value="overdue">المتأخر بس</option>
        <option value="upcoming">الجاي</option>
        <option value="all">كل المفتوح</option>
      </select>
      <select class="select" data-f="status" style="max-width:150px">
        <option value="open">مفتوحة</option>
        <option value="done">خلصت</option>
        <option value="all">الكل</option>
      </select>
      <select class="select" data-f="agent" style="max-width:190px" hidden></select>
    </div>
    <div class="adm-today" data-today></div>
    <div class="adm-sum" data-sum></div>
    <div data-list><div class="skeleton"></div></div>`;
  const list = host.querySelector('[data-list]');
  // بعد أي تسجيل (حتى من زرار اتصال في شاشة تانية) → القايمة والأرقام تتحدث
  document.addEventListener('adm-logged', () => { if (visible(host)) load(true); });
  const agentSel = host.querySelector('[data-f="agent"]');
  host.querySelectorAll('[data-f]').forEach(s => s.addEventListener('change', () => { st[s.dataset.f] = s.value; load(); }));

  // شغل الفريق: للي معاه توزيع الشغل أو متابعة الفريق
  if (me.role === 'owner' || (me.permissions || []).some(p => p === 'work.assign' || p === 'team.monitor')) {
    saApiJson('/api/superadmin/team/agents').then(ag => {
      agentSel.innerHTML = `<option value="me">شغلي أنا</option><option value="all">كل الفريق</option>` +
        ag.filter(a => a.id !== me.id).map(a => `<option value="${a.id}">${esc(a.full_name)}</option>`).join('');
      agentSel.hidden = false;
    }).catch(() => {});
  }

  // أرقامي النهارده (مكالمات، ردّوا، مهام خلصت، رسايل) — من فهارس الموظف بس
  async function loadToday() {
    const box = host.querySelector('[data-today]');
    try {
      const t = await saApiJson('/api/superadmin/work/today');
      const o = t.outcomes || {};
      const reached = (o.answered || 0) + (o.interested || 0) + (o.not_interested || 0) + (o.callback || 0) + (o.subscribed || 0);
      box.innerHTML = `
        <div class="adm-stat"><b>${t.contacts}</b><span>تواصل النهارده</span></div>
        <div class="adm-stat"><b>${reached}</b><span>ردّوا</span></div>
        <div class="adm-stat"><b>${(o.no_answer || 0) + (o.busy || 0)}</b><span>ما ردّوش/مشغول</span></div>
        <div class="adm-stat good"><b>${o.subscribed || 0}</b><span>اشتركوا</span></div>
        <div class="adm-stat"><b>${t.tasks_done}</b><span>مهام خلصت</span></div>
        <div class="adm-stat ${t.overdue ? 'bad' : ''}"><b>${t.overdue}</b><span>متأخرة</span></div>
        <div class="adm-stat"><b>${t.due_today}</b><span>عليك النهارده</span></div>`;
    } catch { box.innerHTML = ''; }
  }

  async function load(focusNext = false) {
    if (st.agent === 'me') loadToday(); else host.querySelector('[data-today]').innerHTML = '';
    list.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>';
    const due = st.status === 'open' ? st.due : 'all';
    try {
      const d = await saApiJson(`/api/superadmin/work/tasks?agent=${st.agent}&status=${st.status}&due=${due}`);
      const rows = d.rows || [];
      const overdue = rows.filter(r => r.overdue).length;
      // رقم التاب يفضل مظبوط بعد كل تسجيل
      if (st.agent === 'me' && st.status === 'open' && st.due === 'today') {
        const bd = document.querySelector('[data-badge="work"]'); if (bd) { bd.textContent = rows.length; bd.hidden = !rows.length; }
      }
      host.querySelector('[data-sum]').innerHTML = st.status === 'open'
        ? `<span>📌 ${rows.length} مهمة</span>${overdue ? `<span class="adm-bad">⏰ ${overdue} متأخرة</span>` : ''}`
        : `<span>${rows.length} مهمة</span>`;
      if (!rows.length) {
        list.innerHTML = `<div class="empty">${st.status === 'open' ? '🎉 مفيش شغل مستني دلوقتي' : 'مفيش مهام'}</div>`;
        return;
      }
      list.innerHTML = rows.map(t => {
        const late = t.overdue ? lateDays(t.due_at, d.today) : 0;
        const badge = t.status === 'done' ? '✅ ' + esc(t.outcome_label || 'خلصت')
          : t.status === 'cancelled' ? 'اتلغت'
          : t.overdue ? `⏰ متأخرة ${late} يوم` : t.due_at === d.today ? '🔔 النهارده' : '📅 ' + esc(fmtDate(t.due_at));
        return `
        <div class="item adm-task ${t.overdue ? 'is-late' : ''}" data-id="${t.id}">
          <div class="top">
            <span class="name">${KIND_ICON[t.kind] || '📌'} <a href="#" data-client="office:${t.office_id}">${esc(t.office_name)}</a></span>
            <span class="badge ${t.status === 'done' ? 'active' : t.overdue ? 'suspended' : 'trial'}">${badge}</span>
          </div>
          <div class="meta">👤 ${esc(t.owner_name || '—')}${t.contact_hidden ? ' · 🔒' : ''}
            · ${esc(d.kinds[t.kind] || t.kind)}${st.agent !== 'me' ? ` · 🧑‍💼 ${esc(t.agent_name || '')}` : ''}</div>
          <div class="meta">${subLine(t)}</div>
          ${t.note ? `<div class="meta">📝 ${esc(t.note)}</div>` : ''}
          ${t.last_outcome_label ? `<div class="meta" style="font-size:12px">آخر تواصل: ${esc(t.last_outcome_label)} · ${esc(fmtDateTime(t.last_contact_at))}</div>` : ''}
          ${t.status === 'open' ? `
          <div class="adm-actions">
            ${contactButtons({ phone: t.owner_phone, country: t.country, officeId: t.office_id, officeName: t.office_name, taskId: t.id, name: t.owner_name, waText: subMsg(t, t.owner_name) })}
            <button class="btn btn-ghost btn-sm" data-log="${t.id}">📝 سجّل من غير اتصال</button>
            <button class="btn btn-ghost btn-sm" type="button" data-client="office:${t.office_id}">📇 ملف العميل</button>
            <button class="btn btn-ghost btn-sm" data-snooze="${t.id}" title="أجّلها ليوم بكرة">⏭️ بكرة</button>
          </div>` : ''}
        </div>`;
      }).join('');
      list.querySelectorAll('[data-open-office]').forEach(a => a.addEventListener('click', (e) => { e.preventDefault(); openOffice(Number(a.dataset.openOffice)); }));
      list.querySelectorAll('[data-log]').forEach(b => b.addEventListener('click', () => {
        const t = rows.find(x => x.id === Number(b.dataset.log));
        openLogModal({ officeId: t.office_id, officeName: t.office_name, taskId: t.id, defaultChannel: t.kind === 'whatsapp' ? 'whatsapp' : 'call' });
      }));
      // بعد تسجيل مكالمة: نروح على اللي بعدها على طول (زرار الاتصال بتاعه عليه الفوكس)
      if (focusNext) {
        const next = list.querySelector('.adm-task .adm-call');
        if (next) { next.closest('.adm-task').classList.add('adm-flash'); next.scrollIntoView({ block: 'center', behavior: 'smooth' }); next.focus({ preventScroll: true }); }
      }
      list.querySelectorAll('[data-snooze]').forEach(b => b.addEventListener('click', async () => {
        try {
          await saApiJson(`/api/superadmin/work/tasks/${b.dataset.snooze}`, { method: 'PATCH', body: JSON.stringify({ due_at: cairoDay(1) }) });
          toast('⏭️ اتأجلت لبكرة', 'ok'); load();
        } catch (e) { toast(e.message, 'bad'); }
      }));
    } catch (e) { list.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }
  load();
}

// ============================================================
// 🎯 العملاء والمكالمات: فلترة + اختيار + توزيع
// ============================================================
export function mountCrm(host, me) {
  const st = { status: '', assigned: '', due: '', new: '', q: '', country: '' };
  let data = null, agents = [];
  const selected = new Set(), pickedAgents = new Set();
  host.innerHTML = `
    <div class="section-header" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center">
      <h3 style="margin:0">🎯 العملاء والمكالمات</h3>
      <input class="input" data-f="q" placeholder="اسم المكتب أو صاحبه أو رقمه" style="max-width:230px">
      <select class="select" data-f="assigned" style="max-width:190px"><option value="">كل العملاء</option><option value="me">المتوزعين عليّا</option><option value="none">مش متوزّعين</option></select>
      <select class="select" data-f="due" style="max-width:190px"><option value="">أي ميعاد متابعة</option><option value="due">متابعتهم النهارده/فاتت</option><option value="none">مالهمش متابعة</option></select>
      <label style="display:inline-flex;gap:6px;align-items:center;font-size:13.5px"><input type="checkbox" data-f="new"> مسجّلين آخر 7 أيام</label>
      <select class="select" data-f="country" style="max-width:130px"><option value="">كل الدول</option><option value="EG">🇪🇬 مصر</option><option value="SA">🇸🇦 السعودية</option></select>
    </div>
    <div class="adm-quick" data-quick>
      <span>فلاتر سريعة:</span>
      <button class="adm-chip" data-q="mine">🙋 بتوعي</button>
      <button class="adm-chip" data-q="due">🔔 متابعتهم النهارده</button>
      <button class="adm-chip" data-q="ending">⏳ التجربة بتخلص</button>
      <button class="adm-chip" data-q="new">🆕 جداد (7 أيام)</button>
      <button class="adm-chip" data-q="notstarted">😴 ما بدأوش</button>
      <button class="adm-chip" data-q="unassigned">📭 مش متوزّعين</button>
      <button class="adm-chip" data-q="clear">✕ مسح الفلاتر</button>
    </div>
    <div class="adm-seg" data-seg></div>
    <div class="adm-bulk" data-bulk hidden></div>
    <div data-list><div class="skeleton"></div></div>`;
  const list = host.querySelector('[data-list]');
  let deb;
  host.querySelectorAll('[data-f]').forEach(el => el.addEventListener(el.dataset.f === 'q' ? 'input' : 'change', () => {
    st[el.dataset.f] = el.type === 'checkbox' ? (el.checked ? '1' : '') : el.value.trim();
    clearTimeout(deb); deb = setTimeout(load, el.dataset.f === 'q' ? 300 : 0);
  }));

  // الفلاتر السريعة: بتظبط نفس الفلاتر اللي فوق (والضغطة التانية بتلغيها)
  const QUICK = {
    mine: { assigned: 'me' }, due: { due: 'due' }, ending: { status: 'ending' }, new: { new: '1' },
    notstarted: { status: 'not_started' }, unassigned: { assigned: 'none' },
  };
  const syncInputs = () => host.querySelectorAll('[data-f]').forEach(el => {
    if (el.type === 'checkbox') el.checked = !!st[el.dataset.f]; else el.value = st[el.dataset.f] || '';
  });
  const quickOn = () => host.querySelectorAll('[data-q]').forEach(b => {
    const q = QUICK[b.dataset.q];
    b.classList.toggle('on', !!q && Object.entries(q).every(([k, v]) => st[k] === v));
  });
  host.querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', () => {
    const q = QUICK[b.dataset.q];
    if (!q) Object.keys(st).forEach(k => { st[k] = ''; });
    else if (b.classList.contains('on')) Object.keys(q).forEach(k => { st[k] = ''; });
    else Object.assign(st, q);
    syncInputs(); load();
  }));
  document.addEventListener('adm-logged', () => { if (visible(host)) load(); });

  saApiJson('/api/superadmin/team/agents').then(a => {
    agents = a;
    const sel = host.querySelector('[data-f="assigned"]');
    if (me.role === 'owner' || (me.permissions || []).includes('offices.view_all')) {
      sel.insertAdjacentHTML('beforeend', a.filter(x => x.id !== me.id).map(x => `<option value="${x.id}">متوزعين على ${esc(x.full_name)}</option>`).join(''));
    }
  }).catch(() => {});

  function renderBulk() {
    const box = host.querySelector('[data-bulk]');
    if (!data?.can.assign || !selected.size) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = `
      <strong>✅ ${selected.size} عميل مختار</strong>
      <span style="font-size:13px">على:</span>
      <span class="adm-chips" data-b="agents" title="اختار موظف أو أكتر — العملاء بيتوزعوا عليهم بالتساوي">
        ${agents.map(a => `<button type="button" class="adm-chip ${pickedAgents.has(a.id) ? 'on' : ''}" data-agent="${a.id}">${esc(a.full_name)}${a.job_title ? ' · ' + esc(a.job_title) : ''}</button>`).join('')}
      </span>
      <select class="select" data-b="kind" style="max-width:150px"><option value="call">📞 مكالمة</option><option value="whatsapp">💬 واتساب</option><option value="followup">🔁 متابعة</option></select>
      <input type="date" class="input" data-b="due" value="${cairoDay()}" style="max-width:160px">
      <input class="input" data-b="note" placeholder="تعليمات للموظف (اختياري)" style="max-width:240px">
      <button class="btn btn-primary btn-sm" data-b-go>📤 وزّع</button>
      <button class="btn btn-ghost btn-sm" data-b-un title="يرجعوا من غير مسؤول وتتلغي مهامهم المفتوحة">↩️ شيل التوزيع</button>
      <button class="btn btn-ghost btn-sm" data-b-clear>إلغاء الاختيار</button>`;
    box.querySelectorAll('[data-agent]').forEach(c => c.onclick = () => {
      const id = Number(c.dataset.agent);
      c.classList.toggle('on') ? pickedAgents.add(id) : pickedAgents.delete(id);
    });
    box.querySelector('[data-b-clear]').onclick = () => { selected.clear(); draw(); };
    box.querySelector('[data-b-go]').onclick = async (e) => {
      const agentIds = [...box.querySelectorAll('[data-agent].on')].map(c => Number(c.dataset.agent));
      if (!agentIds.length) return toast('اختار موظف واحد على الأقل', 'bad');
      e.currentTarget.disabled = true;
      try {
        const r = await saApiJson('/api/superadmin/work/assign', {
          method: 'POST',
          body: JSON.stringify({
            office_ids: [...selected], agent_ids: agentIds,
            kind: box.querySelector('[data-b="kind"]').value, due_at: box.querySelector('[data-b="due"]').value,
            note: box.querySelector('[data-b="note"]').value,
          }),
        });
        const names = Object.entries(r.per).map(([id, n]) => `${agents.find(a => a.id === Number(id))?.full_name || id}: ${n}`).join(' · ');
        toast(`✅ اتوزّع ${r.assigned} عميل (${names})`, 'ok');
        selected.clear(); load();
      } catch (err) { toast(err.message, 'bad'); e.currentTarget.disabled = false; }
    };
    box.querySelector('[data-b-un]').onclick = async () => {
      if (!confirm(`تشيل التوزيع عن ${selected.size} عميل وتلغي مهامهم المفتوحة؟`)) return;
      try {
        await saApiJson('/api/superadmin/work/assign', { method: 'POST', body: JSON.stringify({ office_ids: [...selected], unassign: true }) });
        toast('↩️ اتشال التوزيع', 'ok'); selected.clear(); load();
      } catch (err) { toast(err.message, 'bad'); }
    };
  }

  function draw() {
    const rows = data.rows;
    const segs = [['', 'الكل', data.total], ...Object.entries(data.statuses).map(([k, l]) => [k, l, data.counts[k] || 0])];
    host.querySelector('[data-seg]').innerHTML = segs.filter(([k, , n]) => !k || n).map(([k, l, n]) =>
      `<button class="adm-chip ${st.status === k ? 'on' : ''}" data-s="${k}">${esc(l)} <b>${n}</b></button>`).join('');
    host.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { st.status = b.dataset.s; load(); });
    quickOn();
    if (!rows.length) { list.innerHTML = '<div class="empty">مفيش عملاء بالفلتر ده</div>'; renderBulk(); return; }
    const pick = data.can.assign;
    list.innerHTML = `
      ${pick ? `<label class="adm-selall"><input type="checkbox" data-all ${rows.every(r => selected.has(r.id)) ? 'checked' : ''}> اختار الكل (${rows.length})</label>` : ''}
      ${rows.map(o => {
        return `
        <div class="item adm-crm ${o.due ? 'is-due' : ''}">
          <div class="top">
            <span class="name">${pick ? `<input type="checkbox" data-pick="${o.id}" ${selected.has(o.id) ? 'checked' : ''}>` : ''}
              <a href="#" data-client="office:${o.id}">${esc(o.office_name || 'مكتب #' + o.id)}</a>
              ${o.country === 'SA' ? '<span class="sa-country sa-country-SA">🇸🇦</span>' : ''}</span>
            <span class="badge adm-st-${o.status}">${esc(o.status_label)}</span>
          </div>
          <div class="meta">👤 ${esc(o.owner_name || '—')} ${o.contact_hidden ? '· 🔒 التليفون مخفي' : ''}
            · 📅 سجّل من ${o.days_since} يوم${o.days_left != null && ['ending', 'active', 'stalled', 'not_started'].includes(o.status) ? ` · ⏳ باقي ${Math.max(0, o.days_left)} يوم` : ''}${o.used ? '' : ' · لسه ما بدأش'}</div>
          <div class="meta">${subLine(o)}</div>
          <div class="meta" style="font-size:12.5px">
            🧑‍💼 ${o.assigned_name ? esc(o.assigned_name) : '<span style="color:var(--text-soft)">مش متوزّع</span>'}
            ${o.next_followup_at ? ` · ${o.due ? `<span class="adm-bad">🔔 متابعة ${esc(fmtDate(o.next_followup_at))}${o.next_followup_at.slice(0, 10) < data.today ? ' (فاتت)' : ''}</span>` : '📅 متابعة ' + esc(fmtDate(o.next_followup_at))}` : ''}
            ${o.last_outcome_label ? ` · آخر نتيجة: ${esc(o.last_outcome_label)} (${esc(fmtDate(o.last_contact_at))})` : ''}
            ${o.open_tasks ? ` · 📌 ${o.open_tasks} مهمة` : ''}
          </div>
          <div class="adm-actions">
            ${contactButtons({ phone: o.owner_phone, country: o.country, officeId: o.id, officeName: o.office_name, name: o.owner_name, waText: subMsg(o, o.owner_name) })}
            <button class="btn btn-ghost btn-sm" data-log="${o.id}">📝 سجّل تواصل</button>
            <button class="btn btn-ghost btn-sm" type="button" data-client="office:${o.id}">📇 ملف العميل</button>
          </div>
        </div>`;
      }).join('')}`;
    list.querySelectorAll('[data-open-office]').forEach(a => a.addEventListener('click', (e) => { e.preventDefault(); openOffice(Number(a.dataset.openOffice)); }));
    list.querySelectorAll('[data-pick]').forEach(c => c.addEventListener('change', () => {
      const id = Number(c.dataset.pick); c.checked ? selected.add(id) : selected.delete(id); renderBulk();
    }));
    list.querySelector('[data-all]')?.addEventListener('change', (e) => {
      rows.forEach(r => e.target.checked ? selected.add(r.id) : selected.delete(r.id)); draw();
    });
    list.querySelectorAll('[data-log]').forEach(b => b.addEventListener('click', () => {
      const o = rows.find(x => x.id === Number(b.dataset.log));
      openLogModal({ officeId: o.id, officeName: o.office_name });
    }));
    renderBulk();
  }

  async function load() {
    list.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>';
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(st)) if (v) p.set(k, v);
    try { data = await saApiJson('/api/superadmin/crm?' + p); draw(); }
    catch (e) { list.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }
  load();
}
