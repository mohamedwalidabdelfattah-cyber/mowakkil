// web/js/requester-app.js
// صفحة «موظف من الإدارات» (requests.html): يقدّم طلب للإدارة القانونية ويتابع طلباته ويرد ويرفع ملفات.
// مفيش أي وصول لبيانات تانية (السيرفر بيمنع غير مسارات الطلبات).
import { apiJson, getToken, clearSession } from './api.js';
import { esc, toast, skeleton, empty } from './ui.js';
import { REQUEST_TYPES, PRIORITIES, typeOf, statusOf, isOverdue, daysBetween } from './legal-requests.js';
import { thread, uploadFile, downloadFile } from './request-ui.js';

const app = document.getElementById('rq-app');
const TONE = { ok: '#067647', warn: '#B54708', bad: '#B42318', info: '#175CD3', gray: 'var(--text-3, #667085)' };
const opt = (v, t, sel) => `<option value="${esc(v)}" ${sel ? 'selected' : ''}>${esc(t)}</option>`;
let me = null;
let filter = '';

document.addEventListener('mowakkil:auth-expired', () => location.replace('/#login'));
document.getElementById('rq-logout').addEventListener('click', () => {
  clearSession();
  location.replace('/#login');
});
const themeBtn = document.getElementById('rq-theme');
const paintTheme = () => { themeBtn.textContent = document.documentElement.dataset.theme === 'dark' ? '☀️' : '🌙'; };
themeBtn.addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme !== 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  try { localStorage.setItem('mowakkil_theme', dark ? 'dark' : 'light'); } catch {}
  paintTheme();
});
paintTheme();

async function boot() {
  if (!getToken()) return location.replace('/#login');
  try { me = await apiJson('/api/team/me', { skipCache: true }); }
  catch { return; }
  if (me?.role !== 'requester') return location.replace('/');
  document.getElementById('rq-who').textContent = [me.full_name, me.department, me.office_name].filter(Boolean).join(' · ');
  route();
}
function route() {
  const h = location.hash.match(/^#r(\d+)$/);
  if (h) detail(Number(h[1])); else if (location.hash === '#new') form(); else list();
}
window.addEventListener('hashchange', () => { if (me) route(); });

async function list() {
  app.innerHTML = `<div class="card">${skeleton(4, 'list')}</div>`;
  let d;
  try { d = await apiJson('/api/legal-requests' + (filter ? `?filter=${filter}` : ''), { skipCache: true }); }
  catch (e) { app.innerHTML = `<div class="card">${empty(esc(e.message), '⚠️')}</div>`; return; }
  const today = d.today;
  app.innerHTML = `
    <div class="rq-hero card">
      <div><h2 style="margin:0">أهلاً ${esc(me.full_name || '')} 👋</h2>
      <div class="meta" style="margin:4px 0 0">ابعت أي طلب للإدارة القانونية — مراجعة عقد، صياغة، رأي قانوني، نزاع — وتابع الرد هنا.</div></div>
      <a class="btn btn-primary" href="#new" id="rq-add">➕ طلب جديد</a>
    </div>
    <div class="filter-tabs" style="margin:10px 0">
      ${[['', 'كل طلباتي'], ['open', 'المفتوحة'], ['needs_info', '❓ مستني ردّي'], ['closed', 'المقفولة']].map(([id, l]) => `<button data-f="${id}" class="${filter === id ? 'active' : ''}">${l}</button>`).join('')}
    </div>
    <div style="display:grid;gap:10px">
      ${d.items.length ? d.items.map(r => {
        const s = statusOf(r.status), ty = typeOf(r.request_type);
        const late = isOverdue(r, today);
        return `<a class="item card" href="#r${r.id}" style="display:block;text-decoration:none;color:inherit">
          <div class="top"><span class="name"><span class="meta" style="margin:0">#${esc(r.ref_no)}</span> ${esc(r.title)}</span>
          <span class="badge rq-badge t-${s.tone}">${s.icon} ${s.reqLabel || s.label}</span></div>
          <div class="meta">${ty.icon} ${esc(ty.label)} · اتقدّم ${esc(String(r.created_at).slice(0, 10))}${r.status === 'needs_info' ? ` · <b style="color:${TONE.warn}">الإدارة القانونية محتاجة منك معلومات</b>` : ''}${late ? ` · <span style="color:${TONE.bad}">متأخر عن الميعاد</span>` : (r.due_date && ['new', 'in_review'].includes(r.status) ? ` · الرد المتوقع قبل ${esc(r.due_date)}` : '')}</div>
        </a>`;
      }).join('') : `<div class="card">${empty(filter ? 'مفيش طلبات هنا' : 'لسه مقدّمتش طلبات — دوس «طلب جديد»', '📨')}</div>`}
    </div>`;
  app.querySelectorAll('[data-f]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.f; list(); }));
}

function form() {
  app.innerHTML = `<div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center"><h3 style="margin:0">➕ طلب جديد للإدارة القانونية</h3><a href="#" class="ghost btn-sm">رجوع</a></div>
    <label>عنوان الطلب *</label><input id="f-title" maxlength="300" placeholder="مثال: مراجعة عقد توريد مع شركة النور">
    <div class="row">
      <div><label>نوع الطلب</label><select id="f-type">${REQUEST_TYPES.map(t => opt(t.id, `${t.icon} ${t.label}`, t.id === 'contract_review')).join('')}</select></div>
      <div><label>مدى الاستعجال</label><select id="f-priority">${PRIORITIES.map(p => opt(p.id, `${p.label} (خلال ${p.days} يوم)`, p.id === 'normal')).join('')}</select></div>
    </div>
    <div class="row">
      <div><label>محتاجه قبل يوم (اختياري)</label><input id="f-due" type="date"></div>
      <div><label>الإدارة</label><input id="f-dept" maxlength="80" value="${esc(me.department || '')}" placeholder="إدارتك"></div>
    </div>
    <label>التفاصيل</label><textarea id="f-desc" rows="5" maxlength="6000" placeholder="اكتب المطلوب بالظبط: الطرف التاني، القيمة، المواعيد المهمة، وأي ملاحظات"></textarea>
    <label>ملفات (اختياري — عقد، مراسلات، صور)</label><input type="file" id="f-files" multiple accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.xlsx,.xls">
    <button class="btn btn-primary" id="f-save" style="margin-top:12px;width:100%">إرسال الطلب</button>
  </div>`;
  app.querySelector('#f-title').focus();
  app.querySelector('#f-save').addEventListener('click', async ev => {
    const v = id => app.querySelector(id).value.trim();
    if (!v('#f-title')) return toast('اكتب عنوان الطلب', 'bad');
    const files = [...app.querySelector('#f-files').files];
    if (files.length > 10) return toast('أقصى حاجة 10 ملفات', 'bad');
    const big = files.find(f => f.size > 10 * 1024 * 1024);
    if (big) return toast(`الملف «${big.name}» أكبر من 10 ميجا`, 'bad');
    const btn = ev.currentTarget; btn.disabled = true; btn.textContent = '⏳ بيتبعت…';
    try {
      const r = await apiJson('/api/legal-requests', { method: 'POST', body: JSON.stringify({
        title: v('#f-title'), request_type: v('#f-type'), priority: v('#f-priority'), due_date: v('#f-due') || null,
        department: v('#f-dept') || null, description: v('#f-desc') || null,
      }) });
      let failed = 0;
      for (const f of files) { try { await uploadFile(r.id, f); } catch { failed++; } }
      toast(`✅ اتبعت الطلب رقم ${r.ref_no}${failed ? ` — ${failed} ملف مترفعش، جرّب تاني من صفحة الطلب` : ''}`, failed ? 'bad' : 'ok');
      location.hash = `#r${r.id}`;
    } catch (e) { toast('⚠️ ' + e.message, 'bad'); btn.disabled = false; btn.textContent = 'إرسال الطلب'; }
  });
}

async function detail(id) {
  app.innerHTML = `<div class="card">${skeleton(5)}</div>`;
  let d;
  try { d = await apiJson(`/api/legal-requests/${id}`, { skipCache: true }); }
  catch (e) { app.innerHTML = `<div class="card">${empty(esc(e.message), '⚠️')}<a href="#" class="ghost">رجوع</a></div>`; return; }
  const r = d.request, s = statusOf(r.status), ty = typeOf(r.request_type);
  const open = ['new', 'in_review', 'needs_info'].includes(r.status);
  const left = r.due_date && open ? daysBetween(d.today, r.due_date) : null;
  app.innerHTML = `<div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><span class="meta" style="margin:0">#${esc(r.ref_no)} · ${ty.icon} ${esc(ty.label)}</span><a href="#" class="ghost btn-sm">رجوع</a></div>
    <h3 style="margin:4px 0">${esc(r.title)}</h3>
    <div class="rq-status" style="border-color:${TONE[s.tone]}">
      <b style="color:${TONE[s.tone]}">${s.icon} ${s.reqLabel || s.label}</b>
      <span class="meta" style="margin:0">${r.status === 'needs_info' ? 'الإدارة القانونية محتاجة منك معلومات — اكتب ردك تحت' : left !== null ? (left < 0 ? 'متأخر عن الميعاد المتوقع — الإدارة القانونية بتتابع' : `الرد المتوقع خلال ${left} يوم (قبل ${esc(r.due_date)})`) : ''}${r.assignee_name ? ` · المسؤول: ${esc(r.assignee_name)}` : ''}</span>
    </div>
    ${r.description ? `<div style="white-space:pre-wrap;line-height:1.8;margin-top:8px">${esc(r.description)}</div>` : ''}
    ${r.resolution ? `<div class="card" style="margin-top:10px;border-inline-start:4px solid ${TONE[s.tone]}"><b>رد الإدارة القانونية:</b><div style="white-space:pre-wrap;margin-top:4px">${esc(r.resolution)}</div></div>` : ''}
    <h4 style="margin:14px 0 6px">📎 الملفات</h4>
    ${d.files.map(f => `<button class="ghost btn-sm" data-dl="${f.id}" data-name="${esc(f.file_name)}" style="display:block;margin-bottom:4px">⬇️ ${esc(f.file_name)}</button>`).join('') || '<div class="meta">مفيش ملفات.</div>'}
    ${open ? '<input type="file" id="d-file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.xlsx,.xls" aria-label="إضافة ملف" style="margin-top:6px">' : ''}
    <h4 style="margin:14px 0 6px">💬 المتابعة</h4>
    <div class="rq-thread">${thread(d.events, { requester: true })}</div>
    ${open ? `<textarea id="d-note" rows="3" maxlength="4000" placeholder="${r.status === 'needs_info' ? 'اكتب المعلومات المطلوبة' : 'عندك إضافة أو سؤال؟'}" style="margin-top:8px"></textarea>
      <button class="btn btn-primary" id="d-send" style="margin-top:6px">إرسال</button>` : '<div class="meta" style="margin-top:8px">الطلب اتقفل. لو محتاج حاجة تانية قدّم طلب جديد.</div>'}
  </div>`;
  app.querySelectorAll('[data-dl]').forEach(b => b.addEventListener('click', () => downloadFile(id, b.dataset.dl, b.dataset.name)));
  app.querySelector('#d-file')?.addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try { await uploadFile(id, f); toast('📎 اتضاف الملف', 'ok'); detail(id); } catch (err) { toast('⚠️ ' + err.message, 'bad'); }
  });
  app.querySelector('#d-send')?.addEventListener('click', async ev => {
    const note = app.querySelector('#d-note').value.trim();
    if (!note) return toast('اكتب الرد', 'bad');
    ev.currentTarget.disabled = true;
    try { await apiJson(`/api/legal-requests/${id}/comments`, { method: 'POST', body: JSON.stringify({ note }) }); toast('✅ اتبعت', 'ok'); detail(id); }
    catch (e) { toast('⚠️ ' + e.message, 'bad'); ev.currentTarget.disabled = false; }
  });
}

boot();
