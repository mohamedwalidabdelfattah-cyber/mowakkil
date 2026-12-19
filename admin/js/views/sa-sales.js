// admin/js/views/sa-sales.js — 🎯 متابعة الفريق النهارده (للي معاه متابعة الفريق)، وهدف اليوم عند الموظف.
import { saApiJson } from '../api.js';
import { esc, toast } from '../ui.js';

const hour = (s) => (s ? new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit', numberingSystem: 'latn' }).format(new Date(s.replace(' ', 'T') + 'Z')) : '—');
const bar = (n, target) => (target ? `<div class="adm-goal"><i style="width:${Math.min(100, Math.round((n / target) * 100))}%" class="${n >= target ? 'done' : ''}"></i></div>` : '');
const onLog = (host, fn) => document.addEventListener('adm-logged', () => { if (host.offsetParent) fn(); });

// شريط «هدفي النهارده» فوق شغلي
export function mountMyGoal(host) {
  const load = async () => {
    try {
      const d = await saApiJson('/api/superadmin/sales');
      const m = d.me, t = d.daily_target;
      host.innerHTML = `<div class="adm-goal-box"><b>🎯 ${t ? `هدف النهارده: ${m.contacts} من ${t}` : `تواصل النهارده: ${m.contacts}`}</b>
        <span>ردّوا ${m.reached} · مهتمين ${m.interested} · اشتركوا ${m.subscribed}${t && m.contacts >= t ? ' · 🎉 حققت الهدف' : ''}</span>${bar(m.contacts, t)}</div>`;
    } catch { host.innerHTML = ''; }
  };
  onLog(host, load);
  load();
}

export function mountSalesControl(host) {
  const load = async () => {
    try {
      const d = await saApiJson('/api/superadmin/sales');
      host.innerHTML = `
        <div class="section-header" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
          <h3 style="margin:0">🟢 الفريق النهارده</h3><button class="btn btn-ghost btn-sm" type="button" data-r>🔄 تحديث</button></div>
        <div class="adm-live">${(d.team || []).map((a) => `
          <div class="item">
            <div class="top"><span class="name">${a.role === 'owner' ? '👑 ' : ''}${esc(a.name || '')}</span><span class="badge">${a.contacts}${d.daily_target ? ' / ' + d.daily_target : ''} تواصل</span></div>
            ${bar(a.contacts, d.daily_target)}
            <div class="meta">ردّوا ${a.reached} · مهتمين ${a.interested} · اشتركوا ${a.subscribed}</div>
            <div class="meta">أول تواصل ${hour(a.first_at)} · آخر تواصل ${hour(a.last_at)}</div>
            <div class="meta">📌 ${a.open_tasks} مهمة${a.overdue ? ` · <span class="adm-bad">⏰ ${a.overdue} متأخرة</span>` : ''} · 📥 ${a.leads} محتمل${a.new_leads ? ` (${a.new_leads} لسه جديد)` : ''}</div>
          </div>`).join('')}</div>
        ${d.can_edit ? `
        <details class="adm-guide" style="margin-top:12px"><summary>⚙️ الهدف اليومي وسكريبت المكالمة</summary>
          <label class="label">هدف التواصل اليومي لكل موظف (0 = من غير هدف)</label>
          <input type="number" class="input" data-target min="0" max="500" value="${d.daily_target}" style="max-width:160px">
          <label class="label" style="margin-top:10px">سكريبت المكالمة والردود على الاعتراضات</label>
          <textarea class="input" data-script rows="8" maxlength="4000" placeholder="أهلاً {name}، معاك {me} من مُوكِّل…">${esc(d.script)}</textarea>
          <p class="meta">{name} = اسم العميل، {me} = اسم الموظف. بيظهر للموظف في ملف العميل ووضع الاتصال.</p>
          <button class="btn btn-primary btn-sm" type="button" data-save style="margin-bottom:12px">💾 حفظ</button>
        </details>` : ''}
        <hr style="margin:18px 0;border:0;border-top:1px solid var(--border,#E4E7EC)">`;
      host.querySelector('[data-r]').onclick = load;
      const save = host.querySelector('[data-save]');
      if (save) save.onclick = async () => {
        save.disabled = true;
        try {
          await saApiJson('/api/superadmin/sales/settings', { method: 'PUT', body: JSON.stringify({ daily_target: host.querySelector('[data-target]').value, script: host.querySelector('[data-script]').value }) });
          toast('✅ اتحفظ', 'ok'); load();
        } catch (e) { toast(e.message, 'bad'); save.disabled = false; }
      };
    } catch (e) { host.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  };
  onLog(host, load);
  load();
}
