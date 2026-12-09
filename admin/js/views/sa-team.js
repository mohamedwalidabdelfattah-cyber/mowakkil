// admin/js/views/sa-team.js
// 👥 الفريق: أداء كل موظف (مكالمات، نتايج، رسايل، مهام، اشتراكات) + آخر نشاط
// والمالك بس: إضافة موظفين سيلز/تليسيلز وتحديد صلاحياتهم وإيقافهم

import { saApiJson } from '../api.js';
import { esc, toast, fmtDateTime } from '../ui.js';

const PRESET_LABELS = { telesales: 'تليسيلز', sales: 'سيلز', supervisor: 'مشرف' };

export function mountTeam(host, me) {
  const owner = me.role === 'owner';
  host.innerHTML = `
    <div class="section-header" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center">
      <h3 style="margin:0">📊 أداء الفريق</h3>
      <select class="select" data-days style="max-width:150px">
        <option value="1">النهارده</option><option value="7" selected>آخر 7 أيام</option><option value="30">آخر 30 يوم</option>
      </select>
    </div>
    <div data-perf><div class="skeleton"></div></div>
    ${owner ? `
    <div class="section-header" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:22px">
      <h3 style="margin:0">👥 حسابات الفريق والصلاحيات</h3>
      <button class="btn btn-primary btn-sm" data-add style="margin-inline-start:auto">➕ موظف جديد</button>
    </div>
    <div data-members><div class="skeleton"></div></div>` : ''}`;

  const daysSel = host.querySelector('[data-days]');
  daysSel.addEventListener('change', loadPerf);
  loadPerf();
  if (owner) { loadMembers(); host.querySelector('[data-add]').addEventListener('click', () => openMember(null)); }

  async function loadPerf() {
    const box = host.querySelector('[data-perf]');
    try {
      const d = await saApiJson(`/api/superadmin/team/performance?days=${daysSel.value}`);
      const o = (a, k) => a.outcomes[k] || 0;
      box.innerHTML = `
        <div class="adm-table-wrap"><table class="adm-table">
          <thead><tr>
            <th>الموظف</th><th>عملاء معاه</th><th>مكالمات/تواصل</th><th>ردّوا</th><th>مهتم</th><th>اشترك</th><th>ما ردّش/مشغول</th>
            <th>رسايل متابعة</th><th>مهام خلصت</th><th>مفتوحة</th><th>متأخرة</th><th>عملاء دافعين</th><th>آخر دخول</th>
          </tr></thead>
          <tbody>${d.agents.filter(a => a.active || a.contacts || a.open).map(a => `
            <tr ${a.active ? '' : 'style="opacity:.55"'}>
              <td><strong>${esc(a.full_name)}</strong>${a.role === 'owner' ? ' 👑' : ''}<div style="font-size:11.5px;color:var(--text-soft)">${esc(a.job_title || '')}${a.active ? '' : ' · موقوف'}</div></td>
              <td>${a.assigned}</td><td><strong>${a.contacts}</strong></td>
              <td>${o(a, 'answered') + o(a, 'interested') + o(a, 'not_interested') + o(a, 'callback') + o(a, 'subscribed')}</td>
              <td>${o(a, 'interested')}</td><td class="adm-good">${o(a, 'subscribed')}</td><td>${o(a, 'no_answer') + o(a, 'busy')}</td>
              <td>${a.messages}</td><td>${a.tasks_done}</td><td>${a.open}</td>
              <td class="${a.overdue ? 'adm-bad' : ''}">${a.overdue}</td><td>${a.paying}</td>
              <td style="font-size:12px">${esc(fmtDateTime(a.last_login_at) || '—')}</td>
            </tr>`).join('')}</tbody>
        </table></div>
        <h4 style="margin:18px 0 8px;font-size:14px">🕒 آخر نشاط للفريق</h4>
        ${d.feed.length ? d.feed.map(f => `
          <div class="adm-feed">
            <span>${f.channel === 'whatsapp' ? '💬' : f.channel === 'meeting' ? '🤝' : '📞'} <strong>${esc(f.agent_name || '')}</strong> ← <a href="#" data-open-office="${f.office_id}">${esc(f.office_name || '')}</a>: ${esc(f.outcome_label)}
              ${f.note ? `<span style="color:var(--text-soft)">— ${esc(f.note)}</span>` : ''}</span>
            <span style="font-size:12px;color:var(--text-soft);white-space:nowrap">${esc(fmtDateTime(f.created_at))}</span>
          </div>`).join('') : '<div class="empty">لسه مفيش نشاط متسجّل</div>'}`;
      box.querySelectorAll('[data-open-office]').forEach(a => a.addEventListener('click', (e) => {
        e.preventDefault(); document.dispatchEvent(new CustomEvent('adm-open-office', { detail: Number(a.dataset.openOffice) }));
      }));
    } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }

  let team = null;
  async function loadMembers() {
    const box = host.querySelector('[data-members]');
    try {
      team = await saApiJson('/api/superadmin/team');
      box.innerHTML = team.members.map(m => `
        <div class="item">
          <div class="top">
            <span class="name">${esc(m.full_name)} ${m.role === 'owner' ? '👑' : ''} <span style="font-weight:400;font-size:12.5px;color:var(--text-soft)">${esc(m.job_title || (m.role === 'owner' ? 'المالك' : ''))}</span></span>
            <span class="badge ${m.active ? 'active' : 'suspended'}">${m.active ? 'شغال' : 'موقوف'}</span>
          </div>
          <div class="meta"><span class="mono">${esc(m.email)}</span>${m.phone ? ' · ' + esc(m.phone) : ''} · عملاء: ${m.assigned_offices} · مهام مفتوحة: ${m.open_tasks}${m.overdue_tasks ? ` (<span class="adm-bad">${m.overdue_tasks} متأخرة</span>)` : ''}</div>
          <div class="meta" style="font-size:12px">${m.role === 'owner' ? 'كل الصلاحيات' : (m.permissions.length ? m.permissions.map(p => esc(team.catalog[p] || p)).join(' · ') : 'من غير صلاحيات إضافية — بيشوف شغله والعملاء المتوزعين عليه بس')}</div>
          ${m.role !== 'owner' ? `<div class="adm-actions"><button class="btn btn-ghost btn-sm" data-edit="${m.id}">✏️ تعديل الصلاحيات</button>
            <button class="btn btn-ghost btn-sm" data-toggle="${m.id}" style="color:${m.active ? 'var(--danger)' : 'var(--success)'}">${m.active ? '⛔ إيقاف' : '✅ تفعيل'}</button></div>` : ''}
        </div>`).join('');
      box.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openMember(team.members.find(m => m.id === Number(b.dataset.edit)))));
      box.querySelectorAll('[data-toggle]').forEach(b => b.addEventListener('click', async () => {
        const m = team.members.find(x => x.id === Number(b.dataset.toggle));
        if (m.active && !confirm(`توقف حساب «${m.full_name}»؟ مش هيقدر يدخل تاني لحد ما تفعّله.`)) return;
        try {
          await saApiJson(`/api/superadmin/team/${m.id}`, { method: 'PATCH', body: JSON.stringify({ active: !m.active }) });
          toast(m.active ? '⛔ اتوقف' : '✅ اتفعّل', 'ok'); loadMembers(); loadPerf();
        } catch (e) { toast(e.message, 'bad'); }
      }));
    } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }

  async function openMember(m) {
    if (!team) team = await saApiJson('/api/superadmin/team');
    document.getElementById('adm-member-modal')?.remove();
    const md = document.createElement('div');
    md.id = 'adm-member-modal';
    md.className = 'modal-overlay show';
    const has = new Set(m?.permissions || team.presets.telesales);
    md.innerHTML = `
      <div class="modal-card" style="max-width:520px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
          <h3 style="margin:0">${m ? '✏️ ' + esc(m.full_name) : '➕ موظف جديد'}</h3>
          <button class="icon-btn" data-x>✕</button>
        </div>
        <label class="label">الاسم</label><input class="input" data-k="full_name" value="${esc(m?.full_name || '')}">
        <label class="label">الوظيفة</label><input class="input" data-k="job_title" placeholder="تليسيلز / سيلز / مشرف" value="${esc(m?.job_title || '')}">
        <label class="label">الموبايل</label><input class="input" data-k="phone" value="${esc(m?.phone || '')}" dir="ltr">
        ${m ? '' : `<label class="label">الإيميل (للدخول)</label><input class="input" data-k="email" type="email" dir="ltr" autocomplete="off">`}
        <label class="label">${m ? 'كلمة سر جديدة (سيبها فاضية لو مش هتغيّرها)' : 'كلمة السر (8 حروف على الأقل)'}</label>
        <input class="input" data-k="password" type="text" dir="ltr" autocomplete="new-password">
        <label class="label" style="margin-top:12px">الصلاحيات</label>
        <div class="adm-chips" style="margin-bottom:8px">
          ${Object.keys(team.presets).map(k => `<button type="button" class="adm-chip" data-preset="${k}">قالب ${PRESET_LABELS[k] || k}</button>`).join('')}
        </div>
        <div class="adm-perms">
          ${Object.entries(team.catalog).map(([k, l]) => `<label><input type="checkbox" data-perm="${k}" ${has.has(k) ? 'checked' : ''}> ${esc(l)}</label>`).join('')}
        </div>
        <div style="font-size:12px;color:var(--text-soft);margin-top:6px">أي موظف بيشوف «شغلي» والعملاء المتوزعين عليه ويسجّل مكالماته حتى من غير صلاحيات. إضافة الموظفين وحذف المكاتب للمالك بس.</div>
        <button class="btn btn-primary btn-block" data-save style="margin-top:14px">💾 حفظ</button>
      </div>`;
    document.body.appendChild(md);
    md.addEventListener('click', (e) => { if (e.target === md || e.target.closest('[data-x]')) md.remove(); });
    md.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => {
      const set = new Set(team.presets[b.dataset.preset]);
      md.querySelectorAll('[data-perm]').forEach(c => { c.checked = set.has(c.dataset.perm); });
      const jt = md.querySelector('[data-k="job_title"]'); if (!jt.value) jt.value = PRESET_LABELS[b.dataset.preset] || '';
    }));
    md.querySelector('[data-save]').addEventListener('click', async (e) => {
      const v = (k) => md.querySelector(`[data-k="${k}"]`)?.value.trim() ?? '';
      const body = {
        full_name: v('full_name'), job_title: v('job_title'), phone: v('phone'),
        permissions: [...md.querySelectorAll('[data-perm]:checked')].map(c => c.dataset.perm),
      };
      if (!m) { body.email = v('email'); body.password = v('password'); }
      else if (v('password')) body.password = v('password');
      e.currentTarget.disabled = true;
      try {
        await saApiJson(m ? `/api/superadmin/team/${m.id}` : '/api/superadmin/team', { method: m ? 'PATCH' : 'POST', body: JSON.stringify(body) });
        toast(m ? '✅ اتحفظ' : '✅ الحساب اتعمل — ابعتله رابط اللوحة والإيميل وكلمة السر', 'ok');
        md.remove(); loadMembers(); loadPerf();
      } catch (err) { toast(err.message, 'bad'); e.currentTarget.disabled = false; }
    });
  }
}
