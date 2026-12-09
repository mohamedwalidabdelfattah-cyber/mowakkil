// admin/js/views/sa-work.js
// 📞 شغلي: مكالمات ومتابعات الموظف (النهارده والمتأخر والجاي) + تسجيل نتيجة كل مكالمة
// 🎯 العملاء والمكالمات: فلترة العملاء (تجربة بتخلص، مبدأش، وقف، اشتراكه خلص…) وتوزيعهم على الفريق

import { saApiJson } from '../api.js';
import { esc, toast, fmtDate, fmtDateTime, cairoDay } from '../ui.js';
import { waLinkFor } from '../phone.js';

const KIND_ICON = { call: '📞', whatsapp: '💬', followup: '🔁' };
const openOffice = (id) => document.dispatchEvent(new CustomEvent('adm-open-office', { detail: id }));
const telLink = (p) => (p ? 'tel:' + String(p).replace(/[^\d+]/g, '') : '');

// ============================================================
// نافذة تسجيل نتيجة التواصل (مشتركة بين «شغلي» و«العملاء»)
// ============================================================
export function openLogModal({ officeId, officeName, taskId = null, outcomes, channels, defaultChannel = 'call' }, onDone) {
  document.getElementById('adm-log-modal')?.remove();
  const m = document.createElement('div');
  m.id = 'adm-log-modal';
  m.className = 'modal-overlay show';
  const quick = [['', 'من غير'], [cairoDay(1), 'بكرة'], [cairoDay(3), 'بعد 3 أيام'], [cairoDay(7), 'بعد أسبوع']];
  m.innerHTML = `
    <div class="modal-card" style="max-width:460px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
        <h3 style="margin:0">📝 نتيجة التواصل — ${esc(officeName || '')}</h3>
        <button class="icon-btn" data-x>✕</button>
      </div>
      <label class="label">الطريقة</label>
      <div class="adm-chips" data-group="channel">
        ${Object.entries(channels).map(([k, l]) => `<button type="button" class="adm-chip ${k === defaultChannel ? 'on' : ''}" data-v="${k}">${esc(l)}</button>`).join('')}
      </div>
      <label class="label" style="margin-top:10px">النتيجة</label>
      <div class="adm-chips" data-group="outcome">
        ${Object.entries(outcomes).filter(([k]) => k !== 'sent').map(([k, l]) => `<button type="button" class="adm-chip" data-v="${k}">${esc(l)}</button>`).join('')}
      </div>
      <label class="label" style="margin-top:10px">ملاحظات</label>
      <textarea class="input" id="adm-log-note" rows="3" placeholder="قال إيه؟ محتاج إيه؟"></textarea>
      <label class="label" style="margin-top:10px">المتابعة الجاية</label>
      <div class="adm-chips" data-group="next">
        ${quick.map(([v, l], i) => `<button type="button" class="adm-chip ${i === 0 ? 'on' : ''}" data-v="${v}">${l}</button>`).join('')}
        <input type="date" class="input" id="adm-log-date" style="max-width:160px;padding:6px 8px">
      </div>
      <button class="btn btn-primary btn-block" data-save style="margin-top:14px">💾 حفظ</button>
    </div>`;
  document.body.appendChild(m);
  const val = { channel: defaultChannel, outcome: '', next: '' };
  m.querySelectorAll('.adm-chips').forEach(g => g.addEventListener('click', (e) => {
    const b = e.target.closest('.adm-chip'); if (!b) return;
    g.querySelectorAll('.adm-chip').forEach(x => x.classList.toggle('on', x === b));
    val[g.dataset.group] = b.dataset.v;
    if (g.dataset.group === 'next') m.querySelector('#adm-log-date').value = '';
    // «يكلّمني تاني» من غير ميعاد → نقترح بكرة
    if (g.dataset.group === 'outcome' && ['callback', 'no_answer', 'interested'].includes(b.dataset.v) && !val.next) {
      const t = m.querySelector(`[data-group="next"] [data-v="${cairoDay(1)}"]`); t?.click();
    }
  }));
  m.querySelector('#adm-log-date').addEventListener('change', (e) => {
    val.next = e.target.value;
    m.querySelectorAll('[data-group="next"] .adm-chip').forEach(x => x.classList.remove('on'));
  });
  m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-x]')) m.remove(); });
  m.querySelector('[data-save]').addEventListener('click', async (e) => {
    if (!val.outcome) return toast('اختار النتيجة', 'bad');
    e.currentTarget.disabled = true;
    try {
      const r = await saApiJson('/api/superadmin/work/contacts', {
        method: 'POST',
        body: JSON.stringify({
          office_id: officeId, task_id: taskId, channel: val.channel, outcome: val.outcome,
          note: m.querySelector('#adm-log-note').value, next_followup_at: val.next || null,
        }),
      });
      toast(r.next_task ? '✅ اتسجّل، واتعملت متابعة في ميعادها' : '✅ اتسجّل', 'ok');
      m.remove();
      onDone?.();
    } catch (err) { toast(err.message, 'bad'); e.currentTarget.disabled = false; }
  });
}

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
    <div class="adm-sum" data-sum></div>
    <div data-list><div class="skeleton"></div></div>`;
  const list = host.querySelector('[data-list]');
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

  async function load() {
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
        const wa = t.owner_phone ? (waLinkFor(t.owner_phone, `أهلاً ${t.owner_name || ''}، معاك فريق مُوكِّل.`) || '') : '';
        return `
        <div class="item adm-task ${t.overdue ? 'is-late' : ''}" data-id="${t.id}">
          <div class="top">
            <span class="name">${KIND_ICON[t.kind] || '📌'} <a href="#" data-office="${t.office_id}">${esc(t.office_name)}</a></span>
            <span class="badge ${t.status === 'done' ? 'active' : t.overdue ? 'suspended' : 'trial'}">${t.status === 'done' ? '✅ ' + esc(t.outcome_label || 'خلصت') : t.status === 'cancelled' ? 'اتلغت' : (t.overdue ? '⏰ ' : '📅 ') + esc(fmtDate(t.due_at))}</span>
          </div>
          <div class="meta">👤 ${esc(t.owner_name || '—')} ${t.owner_phone ? `· <span class="mono">${esc(t.owner_phone)}</span>` : t.contact_hidden ? '· 🔒' : ''}
            · ${esc(d.kinds[t.kind] || t.kind)}${st.agent !== 'me' ? ` · 🧑‍💼 ${esc(t.agent_name || '')}` : ''}</div>
          ${t.note ? `<div class="meta">📝 ${esc(t.note)}</div>` : ''}
          ${t.last_outcome_label ? `<div class="meta" style="font-size:12px">آخر تواصل: ${esc(t.last_outcome_label)} · ${esc(fmtDateTime(t.last_contact_at))}</div>` : ''}
          ${t.status === 'open' ? `
          <div class="adm-actions">
            ${t.owner_phone ? `<a class="btn btn-ghost btn-sm" href="${telLink(t.owner_phone)}">📞 اتصل</a>` : ''}
            ${wa ? `<a class="btn btn-ghost btn-sm" href="${esc(wa)}" target="_blank" rel="noopener" style="color:#128C4A">💬 واتساب</a>` : ''}
            <button class="btn btn-primary btn-sm" data-log="${t.id}">📝 سجّل النتيجة</button>
            <button class="btn btn-ghost btn-sm" data-snooze="${t.id}" title="أجّلها ليوم بكرة">⏭️ بكرة</button>
          </div>` : ''}
        </div>`;
      }).join('');
      list.querySelectorAll('[data-office]').forEach(a => a.addEventListener('click', (e) => { e.preventDefault(); openOffice(Number(a.dataset.office)); }));
      list.querySelectorAll('[data-log]').forEach(b => b.addEventListener('click', () => {
        const t = rows.find(x => x.id === Number(b.dataset.log));
        openLogModal({ officeId: t.office_id, officeName: t.office_name, taskId: t.id, outcomes: d.outcomes, channels: d.channels, defaultChannel: t.kind === 'whatsapp' ? 'whatsapp' : 'call' }, load);
      }));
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
    <div class="adm-seg" data-seg></div>
    <div class="adm-bulk" data-bulk hidden></div>
    <div data-list><div class="skeleton"></div></div>`;
  const list = host.querySelector('[data-list]');
  let deb;
  host.querySelectorAll('[data-f]').forEach(el => el.addEventListener(el.dataset.f === 'q' ? 'input' : 'change', () => {
    st[el.dataset.f] = el.type === 'checkbox' ? (el.checked ? '1' : '') : el.value.trim();
    clearTimeout(deb); deb = setTimeout(load, el.dataset.f === 'q' ? 300 : 0);
  }));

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
    if (!rows.length) { list.innerHTML = '<div class="empty">مفيش عملاء بالفلتر ده</div>'; renderBulk(); return; }
    const pick = data.can.assign;
    list.innerHTML = `
      ${pick ? `<label class="adm-selall"><input type="checkbox" data-all ${rows.every(r => selected.has(r.id)) ? 'checked' : ''}> اختار الكل (${rows.length})</label>` : ''}
      ${rows.map(o => {
        const wa = o.owner_phone ? (waLinkFor(o.owner_phone, `أهلاً ${o.owner_name || ''}، معاك فريق مُوكِّل.`) || '') : '';
        return `
        <div class="item adm-crm ${o.due ? 'is-due' : ''}">
          <div class="top">
            <span class="name">${pick ? `<input type="checkbox" data-pick="${o.id}" ${selected.has(o.id) ? 'checked' : ''}>` : ''}
              <a href="#" data-office="${o.id}">${esc(o.office_name || 'مكتب #' + o.id)}</a>
              ${o.country === 'SA' ? '<span class="sa-country sa-country-SA">🇸🇦</span>' : ''}</span>
            <span class="badge adm-st-${o.status}">${esc(o.status_label)}</span>
          </div>
          <div class="meta">👤 ${esc(o.owner_name || '—')} ${o.owner_phone ? `· <span class="mono">${esc(o.owner_phone)}</span>` : o.contact_hidden ? '· 🔒 التليفون مخفي' : ''}
            · 📅 سجّل من ${o.days_since} يوم${o.days_left != null && ['ending', 'active', 'stalled', 'not_started'].includes(o.status) ? ` · ⏳ باقي ${Math.max(0, o.days_left)} يوم` : ''}${o.used ? '' : ' · لسه ما بدأش'}</div>
          <div class="meta" style="font-size:12.5px">
            🧑‍💼 ${o.assigned_name ? esc(o.assigned_name) : '<span style="color:var(--text-soft)">مش متوزّع</span>'}
            ${o.next_followup_at ? ` · ${o.due ? '🔔' : '📅'} متابعة ${esc(fmtDate(o.next_followup_at))}` : ''}
            ${o.last_outcome_label ? ` · آخر نتيجة: ${esc(o.last_outcome_label)} (${esc(fmtDate(o.last_contact_at))})` : ''}
            ${o.open_tasks ? ` · 📌 ${o.open_tasks} مهمة` : ''}
          </div>
          <div class="adm-actions">
            ${o.owner_phone ? `<a class="btn btn-ghost btn-sm" href="${telLink(o.owner_phone)}">📞 اتصل</a>` : ''}
            ${wa ? `<a class="btn btn-ghost btn-sm" href="${esc(wa)}" target="_blank" rel="noopener" style="color:#128C4A">💬 واتساب</a>` : ''}
            <button class="btn btn-ghost btn-sm" data-log="${o.id}">📝 سجّل تواصل</button>
          </div>
        </div>`;
      }).join('')}`;
    list.querySelectorAll('[data-office]').forEach(a => a.addEventListener('click', (e) => { e.preventDefault(); openOffice(Number(a.dataset.office)); }));
    list.querySelectorAll('[data-pick]').forEach(c => c.addEventListener('change', () => {
      const id = Number(c.dataset.pick); c.checked ? selected.add(id) : selected.delete(id); renderBulk();
    }));
    list.querySelector('[data-all]')?.addEventListener('change', (e) => {
      rows.forEach(r => e.target.checked ? selected.add(r.id) : selected.delete(r.id)); draw();
    });
    list.querySelectorAll('[data-log]').forEach(b => b.addEventListener('click', () => {
      const o = rows.find(x => x.id === Number(b.dataset.log));
      openLogModal({ officeId: o.id, officeName: o.office_name, outcomes: data.outcomes, channels: data.channels }, load);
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
