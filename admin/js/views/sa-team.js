// admin/js/views/sa-team.js
// 👥 الفريق: أداء كل موظف (مكالمات، نتايج، رسايل، مهام، اشتراكات) + آخر نشاط
// والمالك بس: إضافة موظفين سيلز/تليسيلز وتحديد صلاحياتهم وإيقافهم

import { saApiJson } from '../api.js';
import { esc, toast, fmtDateTime } from '../ui.js';

const PRESET_LABELS = { telesales: 'تليسيلز', sales: 'سيلز', supervisor: 'مشرف' };

// ===== دعوة الموظف: رسالة جاهزة (رابط اللوحة + الدخول + تثبيت التطبيق) على واتساب بضغطة =====
const e164 = (phone) => {
  const t = String(phone || '').trim(); if (!t) return '';
  const d = t.replace(/[٠-٩]/g, c => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(/\D/g, '');
  if (!d) return '';
  if (t.startsWith('+') || d.startsWith('00')) return d.replace(/^00/, '');
  if (/^05\d{8}$/.test(d)) return '966' + d.slice(1);
  if (/^01[0125]\d{8}$/.test(d)) return '20' + d.slice(1);
  if (/^1[0125]\d{8}$/.test(d)) return '20' + d;
  if (/^(20|966)\d{8,10}$/.test(d)) return d;
  return d.length >= 11 ? d : '';
};
export function inviteText({ name, email, password }) {
  const url = location.origin + '/';
  return [
    `أهلاً ${name || ''} 👋`,
    'اتسجّلت في فريق مُوكِّل. كل اللي محتاجه هنا:',
    '',
    `🔗 لوحة الفريق: ${url}`,
    `📧 الإيميل: ${email}`,
    password ? `🔑 كلمة السر: ${password}` : '🔑 كلمة السر: هتوصلك من المسؤول',
    '',
    '📲 تثبيت التطبيق على موبايلك:',
    '• أندرويد (Chrome): القايمة ⋮ ← «تثبيت التطبيق»',
    '• آيفون (Safari): زرار المشاركة ← «إضافة إلى الشاشة الرئيسية»',
    '',
    'بعد ما تدخل: افتح «🔔 الإشعارات» وفعّلها عشان توصلك مهامك ومتابعاتك على الموبايل، وابدأ من صفحة «📞 شغلي».',
  ].join('\n');
}

function openInvite(m, { fresh = false } = {}) {
  document.getElementById('adm-invite-modal')?.remove();
  const md = document.createElement('div');
  md.id = 'adm-invite-modal'; md.className = 'modal-overlay show';
  md.innerHTML = `<div class="modal-card" style="max-width:520px">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><h3 style="margin:0">📨 دعوة ${esc(m.full_name)}</h3><button class="icon-btn" data-x>✕</button></div>
    ${fresh ? '<p class="meta" style="margin:0 0 8px">✅ الحساب اتعمل. ابعتله الدعوة دلوقتي بضغطة واحدة:</p>' : ''}
    ${m.password === undefined ? `<label class="label">كلمة سر جديدة (اختياري — لو كتبت واحدة بتتحفظ وتتبعت في الدعوة)</label><input class="input" data-newpw type="text" dir="ltr" autocomplete="new-password" placeholder="سيبها فاضية لو مش هتبعتها">` : `<label class="adm-sw"><input type="checkbox" data-inc ${m.password ? 'checked' : ''}><span><b>ضمّن كلمة السر في الرسالة</b><small>الموظف بيدخل بيها أول مرة</small></span></label>`}
    <label class="label">نص الدعوة (تقدر تعدّله)</label>
    <textarea class="input" data-text rows="11" style="line-height:1.7"></textarea>
    <div class="adm-actions" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
      <a class="btn btn-sm" data-wa target="_blank" rel="noopener" style="background:#25D366;border-color:#25D366;color:#fff;text-decoration:none">💬 ابعت على واتساب</a>
      <button class="btn btn-ghost btn-sm" data-copy type="button">📋 انسخ</button>
      <a class="btn btn-ghost btn-sm" data-mail style="text-decoration:none">✉️ إيميل</a>
    </div>
    <p class="meta" data-nophone style="margin-top:8px" hidden>⚠️ مفيش رقم موبايل مفهوم للموظف، فزرار واتساب هيفتح من غير رقم وتختار أنت جهة الاتصال.</p>
  </div>`;
  document.body.appendChild(md);
  md.addEventListener('click', (e) => { if (e.target === md || e.target.closest('[data-x]')) md.remove(); });
  const ta = md.querySelector('[data-text]'), num = e164(m.phone);
  let pw = m.password || '';
  const links = () => {
    md.querySelector('[data-wa]').href = `https://wa.me/${num}?text=${encodeURIComponent(ta.value)}`;
    md.querySelector('[data-mail]').href = `mailto:${encodeURIComponent(m.email)}?subject=${encodeURIComponent('دعوتك لفريق مُوكِّل')}&body=${encodeURIComponent(ta.value)}`;
  };
  const render = () => { ta.value = inviteText({ name: m.full_name, email: m.email, password: pw }); links(); };
  md.querySelector('[data-nophone]').hidden = !!num;
  ta.addEventListener('input', links);
  md.querySelector('[data-inc]')?.addEventListener('change', (e) => { pw = e.target.checked ? m.password : ''; render(); });
  const np = md.querySelector('[data-newpw]');
  if (np) np.addEventListener('change', async () => {
    const v = np.value.trim();
    if (!v) { pw = ''; return render(); }
    if (v.length < 8) { toast('كلمة السر 8 حروف على الأقل', 'bad'); return; }
    try { await saApiJson(`/api/superadmin/team/${m.id}`, { method: 'PATCH', body: JSON.stringify({ password: v }) }); pw = v; toast('🔑 اتغيّرت كلمة السر', 'ok'); render(); }
    catch (e) { toast(e.message, 'bad'); }
  });
  md.querySelector('[data-copy]').addEventListener('click', async () => { try { await navigator.clipboard.writeText(ta.value); toast('📋 اتنسخت', 'ok'); } catch { ta.select(); toast('حدّد النص وانسخه', 'bad'); } });
  render();
}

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
      const live = d.agents.filter(a => a.active || a.contacts || a.open);
      const sum = (f) => live.reduce((t, a) => t + f(a), 0);
      const reached = (a) => o(a, 'answered') + o(a, 'interested') + o(a, 'not_interested') + o(a, 'callback') + o(a, 'subscribed');
      const conv = (a) => (a.contacts ? Math.round((o(a, 'subscribed') / a.contacts) * 100) : 0);
      const ranked = [...live].sort((x, y) => (o(y, 'subscribed') - o(x, 'subscribed')) || (y.contacts - x.contacts));
      const maxC = Math.max(1, ...live.map(a => a.contacts));
      const canMove = owner || (me.permissions || []).includes('work.assign');
      const kpi = (ic, l, v, cls = '') => `<div class="adm-kpi"><span>${ic} ${l}</span><b class="${cls}">${v}</b></div>`;
      const cards = ranked.map((a, i) => {
        const load = a.open + a.overdue * 0;
        const medal = a.contacts || o(a, 'subscribed') ? ['🥇', '🥈', '🥉'][i] || '' : '';
        return `<div class="adm-agent ${a.active ? '' : 'is-off'}">
          <div class="adm-agent-h">
            <div><strong>${medal} ${esc(a.full_name)}</strong>${a.role === 'owner' ? ' 👑' : ''}
              <div class="meta">${esc(a.job_title || '')}${a.active ? '' : ' · موقوف'} · آخر دخول: ${esc(fmtDateTime(a.last_login_at) || '—')}</div></div>
            ${a.overdue ? `<span class="adm-pill adm-pill-warn">⏰ ${a.overdue} متأخرة</span>` : ''}
          </div>
          <div class="adm-agent-bar" title="مكالمات/تواصل"><i style="width:${Math.round((a.contacts / maxC) * 100)}%"></i></div>
          <div class="adm-agent-grid">
            <div><b>${a.contacts}</b><span>تواصل</span></div>
            <div><b>${reached(a)}</b><span>ردّوا</span></div>
            <div><b>${o(a, 'interested')}</b><span>مهتم</span></div>
            <div><b class="adm-good">${o(a, 'subscribed')}</b><span>اشترك</span></div>
            <div><b>${conv(a)}%</b><span>تحويل</span></div>
            <div><b>${a.messages}</b><span>رسايل</span></div>
            <div><b>${a.assigned}</b><span>عملاء معاه</span></div>
            <div><b>${a.open}</b><span>مهام مفتوحة</span></div>
            <div><b>${a.tasks_done}</b><span>مهام خلصت</span></div>
          </div>
          ${canMove && a.role !== 'owner' && (a.assigned || a.open) ? `<div class="adm-actions"><button class="btn btn-ghost btn-sm" data-move="${a.id}">🔀 انقل شغله لموظف تاني</button></div>` : ''}
        </div>`;
      }).join('');
      box.innerHTML = `
        <div class="adm-kpis">
          ${kpi('📞', 'تواصل', sum(a => a.contacts))}
          ${kpi('✅', 'اشتراكات من الفريق', sum(a => o(a, 'subscribed')), 'adm-good')}
          ${kpi('💬', 'رسايل متابعة', sum(a => a.messages))}
          ${kpi('📋', 'مهام مفتوحة', sum(a => a.open))}
          ${kpi('⏰', 'متأخرة', sum(a => a.overdue), sum(a => a.overdue) ? 'adm-bad' : '')}
          ${kpi('💰', 'عملاء دافعين', sum(a => a.paying))}
        </div>
        <div class="adm-agents">${cards || '<div class="empty">مفيش موظفين لسه</div>'}</div>
        <details class="adm-details"><summary>📑 الجدول التفصيلي</summary>
        <div class="adm-table-wrap">
          <table class="adm-table">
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
        </table></div></details>
        <h4 style="margin:18px 0 8px;font-size:14px">🕒 آخر نشاط للفريق</h4>
        ${d.feed.length ? d.feed.map(f => `
          <div class="adm-feed">
            <span>${f.channel === 'whatsapp' ? '💬' : f.channel === 'meeting' ? '🤝' : '📞'} <strong>${esc(f.agent_name || '')}</strong> ← <a href="#" data-open-office="${f.office_id}">${esc(f.office_name || '')}</a>: ${esc(f.outcome_label)}
              ${f.note ? `<span style="color:var(--text-soft)">— ${esc(f.note)}</span>` : ''}</span>
            <span style="font-size:12px;color:var(--text-soft);white-space:nowrap">${esc(fmtDateTime(f.created_at))}</span>
          </div>`).join('') : '<div class="empty">لسه مفيش نشاط متسجّل</div>'}`;
      box.querySelectorAll('[data-move]').forEach(b => b.addEventListener('click', () => openMove(d.agents.find(a => a.id === Number(b.dataset.move)), d.agents)));
      box.querySelectorAll('[data-open-office]').forEach(a => a.addEventListener('click', (e) => {
        e.preventDefault(); document.dispatchEvent(new CustomEvent('adm-open-office', { detail: Number(a.dataset.openOffice) }));
      }));
    } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }

  // نقل كل عملاء ومهام موظف لموظف تاني (لو غايب أو سايب الشغل)
  function openMove(from, agents) {
    document.getElementById('adm-move-modal')?.remove();
    const targets = agents.filter(a => a.active && a.id !== from.id);
    const md = document.createElement('div');
    md.id = 'adm-move-modal'; md.className = 'modal-overlay show';
    md.innerHTML = `<div class="modal-card" style="max-width:440px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 style="margin:0">🔀 نقل شغل ${esc(from.full_name)}</h3><button class="icon-btn" data-x>✕</button></div>
      <p class="meta" style="margin:0 0 10px">هينتقل ${from.assigned} عميل و${from.open} مهمة مفتوحة. سجل المكالمات القديم بيفضل باسم صاحبه.</p>
      <label class="label">انقلهم لـ</label>
      <select class="select" data-to><option value="">— من غير مسؤول (وتتلغي المهام المفتوحة) —</option>${targets.map(a => `<option value="${a.id}">${esc(a.full_name)}</option>`).join('')}</select>
      <button class="btn btn-primary btn-block" data-go style="margin-top:14px">تأكيد النقل</button></div>`;
    document.body.appendChild(md);
    md.addEventListener('click', (e) => { if (e.target === md || e.target.closest('[data-x]')) md.remove(); });
    md.querySelector('[data-go]').addEventListener('click', async (e) => {
      const to = md.querySelector('[data-to]').value;
      if (!to && !confirm('العملاء هيبقوا من غير مسؤول والمهام المفتوحة هتتلغي. تكمّل؟')) return;
      e.currentTarget.disabled = true;
      try {
        const r = await saApiJson(`/api/superadmin/team/${from.id}/reassign`, { method: 'POST', body: JSON.stringify({ to: to ? Number(to) : null }) });
        toast(`✅ اتنقل ${r.offices} عميل و${r.tasks} مهمة`, 'ok'); md.remove(); loadPerf();
        if (owner) loadMembers();
      } catch (err) { toast(err.message, 'bad'); e.currentTarget.disabled = false; }
    });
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
            <button class="btn btn-ghost btn-sm" data-invite="${m.id}">📨 ابعت دعوة</button>
            <button class="btn btn-ghost btn-sm" data-toggle="${m.id}" style="color:${m.active ? 'var(--danger)' : 'var(--success)'}">${m.active ? '⛔ إيقاف' : '✅ تفعيل'}</button></div>` : ''}
        </div>`).join('');
      box.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openMember(team.members.find(m => m.id === Number(b.dataset.edit)))));
      box.querySelectorAll('[data-invite]').forEach(b => b.addEventListener('click', () => { const m = team.members.find(x => x.id === Number(b.dataset.invite)); openInvite({ id: m.id, full_name: m.full_name, email: m.email, phone: m.phone }); }));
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
        toast(m ? '✅ اتحفظ' : '✅ الحساب اتعمل', 'ok');
        md.remove(); loadMembers(); loadPerf();
        if (!m) openInvite({ full_name: body.full_name, email: body.email, phone: body.phone, password: body.password }, { fresh: true });
      } catch (err) { toast(err.message, 'bad'); e.currentTarget.disabled = false; }
    });
  }
}
