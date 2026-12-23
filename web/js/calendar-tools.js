// web/js/calendar-tools.js
// أدوات مشتركة لشاشتي «الأحكام ومواعيد الطعن» و«حاسبة التقادم»:
//  • قايمة عطلات المكتب + السبت (بتدخل في حساب م 18 مرافعات)
//  • رابط اشتراك التقويم (Google / Apple / Outlook)
//  • «📅 أضف للتقويم» لميعاد واحد (ملف .ics)
import { apiJson } from './api.js';
import { esc, toast } from './ui.js';
import { HOLIDAY_KINDS, suggestHolidays } from './holidays.js';
import { downloadIcs } from './ics.js';

export async function loadOfficeCalendar() {
  try {
    const r = await apiJson('/api/holidays', { skipCache: true });
    return { weekend: r.weekend || [5], holidays: r.holidays || [] };
  } catch { return { weekend: [5], holidays: [] }; }
}

export function addToCalendar(ev) {
  downloadIcs({ ...ev, uid: ev.uid || `mowakkil-${Date.now()}@mowakkil` }, 'mowakkil-' + ev.date + '.ics');
  toast('📅 اتنزل ملف التقويم — افتحه عشان يتضاف لتقويمك', 'ok');
}

// ------------------------------------------------------------ العطلات
export async function openHolidaysPanel(box, onChange) {
  box.style.display = '';
  const cal = await loadOfficeCalendar();
  const year = new Date().getFullYear();
  const byYear = {};
  for (const h of cal.holidays) (byYear[h.date.slice(0, 4)] ||= []).push(h);
  const opt = (v, l, s) => `<option value="${v}" ${s ? 'selected' : ''}>${esc(l)}</option>`;
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap">
      <h3 style="margin:0">🗓️ العطلات وأيام الإجازة</h3>
      <button class="ghost" data-close style="padding:4px 12px">✕ قفل</button>
    </div>
    <p style="font-size:13px;color:var(--ink-soft);line-height:1.8;margin:8px 0">
      حاسبة مواعيد الطعن بتمد آخر يوم لو جه عطلة (م 18 مرافعات). العطلات الثابتة (7 و25 يناير، 25 أبريل، 1 مايو، 30 يونيو، 23 يوليو، 6 أكتوبر) والجمعة محسوبين لوحدهم.
      القايمة دي للعطلات المتغيرة وإجازات المحاكم.</p>
    <label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" id="h-sat" style="width:auto" ${cal.weekend.includes(6) ? 'checked' : ''}> السبت إجازة أسبوعية كمان</label>
    <div style="font-size:12.5px;color:#7A4B00;margin:0 0 10px">⚠️ تأكد من عمل الدائرة والقلم يوم السبت قبل ما تفعّلها.</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:end;margin-bottom:10px">
      <div><label>ضيف الأعياد الهجرية وشم النسيم لسنة</label><select id="h-year">${[year - 1, year, year + 1, year + 2].map(y => opt(y, y, y === year)).join('')}</select></div>
      <button class="ghost" id="h-suggest" style="padding:6px 12px">➕ ضيف الاقتراح</button>
    </div>
    <div style="font-size:12.5px;color:#7A4B00;margin:0 0 10px">⚠️ الأعياد الهجرية محسوبة <b>تقريبي</b> (التاريخ الرسمي برؤية الهلال وعدد الأيام بقرار الحكومة) — راجع قرار الدولة وعدّل التاريخ لو اختلف.</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:end;border:1px dashed var(--border-soft);border-radius:10px;padding:8px;margin-bottom:10px">
      <div><label>التاريخ</label><input type="date" id="h-date"></div>
      <div style="flex:1 1 180px"><label>الاسم</label><input id="h-label" placeholder="مثلاً: إجازة عيد الفطر بقرار / عطلة المحكمة"></div>
      <div><label>النوع</label><select id="h-kind">${Object.entries(HOLIDAY_KINDS).map(([k, l]) => opt(k, l, k === 'recess')).join('')}</select></div>
      <button class="primary" id="h-add" style="padding:6px 12px">➕ ضيف</button>
    </div>
    <div id="h-list">${Object.keys(byYear).sort().reverse().map(y => `
      <h4 style="margin:10px 0 6px">${y}</h4>
      <div style="display:grid;gap:4px">${byYear[y].map(h => `
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;font-size:13.5px;padding:4px 8px;border-radius:8px;background:var(--surface-2,#F8FAFC)">
          <span><b>${esc(h.date)}</b> — ${esc(h.label)} <span style="color:var(--ink-soft)">(${esc(HOLIDAY_KINDS[h.kind] || '')})</span>
            ${h.approx ? '<span style="color:#B54708;font-size:12px">· تقريبي — راجع قرار الدولة</span>' : ''}</span>
          <span style="display:flex;gap:4px">
            ${h.approx ? `<button class="ghost" data-h-ok="${h.id}" style="padding:2px 8px;font-size:12px">✓ مؤكد</button>` : ''}
            <button class="ghost" data-h-del="${h.id}" style="padding:2px 8px;font-size:12px">🗑️</button></span>
        </div>`).join('')}</div>`).join('') || '<div class="empty" style="padding:10px">مفيش عطلات متغيرة لسه — ضيف اقتراح السنة أو عطلة بإيدك.</div>'}</div>`;
  const $ = s => box.querySelector(s);
  const done = async msg => { if (msg) toast(msg, 'ok'); await openHolidaysPanel(box, onChange); onChange?.(); };
  const run = async (fn, msg) => { try { await fn(); await done(msg); } catch (e) { toast(e.message, 'bad'); } };
  $('[data-close]').addEventListener('click', () => { box.style.display = 'none'; box.innerHTML = ''; });
  $('#h-sat').addEventListener('change', () => run(() => apiJson('/api/holidays/weekend', { method: 'PATCH', body: JSON.stringify({ weekend: $('#h-sat').checked ? [5, 6] : [5] }) }),
    $('#h-sat').checked ? 'السبت بقى إجازة في الحساب' : 'الجمعة بس'));
  $('#h-suggest').addEventListener('click', () => {
    const y = Number($('#h-year').value);
    const preview = suggestHolidays(y).map(h => `${h.date} ${h.label}`).join('\n');
    if (!confirm(`هيتضاف (تقريبي — راجعه):\n\n${preview}\n\nاللي انت كاتبه بإيدك في نفس اليوم مش هيتغير.`)) return;
    run(() => apiJson('/api/holidays/suggest', { method: 'POST', body: JSON.stringify({ year: y }) }), 'اتضاف — راجع التواريخ');
  });
  $('#h-add').addEventListener('click', () => run(() => apiJson('/api/holidays', { method: 'POST', body: JSON.stringify({
    date: $('#h-date').value, label: $('#h-label').value.trim(), kind: $('#h-kind').value }) }), 'اتضافت'));
  box.querySelectorAll('[data-h-del]').forEach(b => b.addEventListener('click', () =>
    run(() => apiJson(`/api/holidays/${b.dataset.hDel}`, { method: 'DELETE' }), 'اتشالت')));
  box.querySelectorAll('[data-h-ok]').forEach(b => b.addEventListener('click', () => {
    const h = cal.holidays.find(x => String(x.id) === b.dataset.hOk);
    run(() => apiJson(`/api/holidays/${h.id}`, { method: 'PATCH', body: JSON.stringify({ date: h.date, label: h.label, kind: h.kind }) }), 'اتأكدت');
  }));
}

// ------------------------------------------------------------ رابط التقويم
export async function openCalendarLinkPanel(box) {
  box.style.display = '';
  let st = { active: false };
  try { st = await apiJson('/api/calendar-feed', { skipCache: true }); } catch {}
  const draw = (url = null) => {
    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap">
        <h3 style="margin:0">📅 اربط مواعيدك بتقويم الموبايل أو الكمبيوتر</h3>
        <button class="ghost" data-close style="padding:4px 12px">✕ قفل</button>
      </div>
      <p style="font-size:13px;color:var(--ink-soft);line-height:1.8;margin:8px 0">
        رابط خاص بيك بس: الجلسات، والمهام، وآخر مواعيد الطعن، وآخر أيام التقادم — اللي من حقك تشوفه بس. بيتحدث لوحده كل كام ساعة في Google Calendar وApple وOutlook.</p>
      <label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" id="cf-hide" style="width:auto" ${st.hide_clients !== false ? 'checked' : ''} ${st.active || url ? '' : 'disabled'}> اخفي أسماء الموكلين (رقم القضية والمحكمة بس)</label>
      ${url ? `
        <div style="border:1px solid #F3C77A;background:#FFF7E6;border-radius:10px;padding:10px;margin:8px 0">
          <b>انسخ الرابط دلوقتي — مش هيظهر تاني:</b>
          <input id="cf-url" readonly value="${esc(url)}" style="direction:ltr;margin-top:6px;font-size:12px">
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
            <button class="primary" id="cf-copy" style="padding:6px 12px">📋 انسخ</button>
            <a class="btn ghost" href="https://calendar.google.com/calendar/r/settings/addbyurl" target="_blank" rel="noopener" style="padding:6px 12px">Google Calendar ←</a>
          </div>
          <div style="font-size:12.5px;color:#7A4B00;margin-top:6px">⚠️ أي حد معاه الرابط يقدر يشوف مواعيدك — ما تبعتهوش لحد. لو اتسرّب دوس «رابط جديد».</div>
        </div>` : st.active ? `<div style="font-size:13px;margin:8px 0">✅ فيه رابط شغال من ${esc(String(st.created_at || '').slice(0, 10))}${st.last_used_at ? ` — آخر تحديث من التقويم ${esc(String(st.last_used_at).slice(0, 16))}` : ''}. لو ضاع منك اعمل رابط جديد.</div>` : ''}
      <ol style="font-size:12.5px;color:var(--ink-soft);line-height:1.9;padding-inline-start:18px">
        <li><b>Google:</b> من الكمبيوتر: الإعدادات ← «إضافة تقويم» ← «من عنوان URL» ← الصق الرابط. بيظهر على الموبايل لوحده.</li>
        <li><b>آيفون:</b> الإعدادات ← التقويم ← الحسابات ← إضافة حساب ← آخر ← «إضافة تقويم مشترك».</li>
        <li><b>Outlook:</b> إضافة تقويم ← «الاشتراك من الويب».</li>
        <li>Google بيستخدم تنبيهاته هو؛ آيفون وOutlook بيستخدموا تنبيهات الرابط (قبل الطعن بـ 7 و3 ويوم، وقبل التقادم بـ 30 و7 ويوم).</li>
      </ol>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button class="primary" id="cf-new" style="padding:6px 12px">${st.active || url ? '🔄 رابط جديد (القديم يبطل)' : '🔗 اعمل الرابط'}</button>
        ${st.active || url ? '<button class="ghost" id="cf-off" style="padding:6px 12px">⛔ وقّف الرابط</button>' : ''}
      </div>`;
    const $ = s => box.querySelector(s);
    $('[data-close]').addEventListener('click', () => { box.style.display = 'none'; box.innerHTML = ''; });
    $('#cf-copy')?.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText($('#cf-url').value); toast('📋 اتنسخ', 'ok'); } catch { $('#cf-url').select(); toast('انسخه يدوي', 'bad'); }
    });
    $('#cf-hide').addEventListener('change', async () => {
      try { await apiJson('/api/calendar-feed', { method: 'PATCH', body: JSON.stringify({ hide_clients: $('#cf-hide').checked }) }); st.hide_clients = $('#cf-hide').checked; toast('اتحفظ', 'ok'); }
      catch (e) { toast(e.message, 'bad'); }
    });
    $('#cf-new').addEventListener('click', async () => {
      if ((st.active || url) && !confirm('الرابط القديم هيبطل، ولازم تحط الجديد في التقويم تاني. تكمل؟')) return;
      try {
        const r = await apiJson('/api/calendar-feed', { method: 'POST', body: JSON.stringify({ hide_clients: $('#cf-hide').checked }) });
        st = { active: true, hide_clients: r.hide_clients };
        draw(r.url);
      } catch (e) { toast(e.message, 'bad'); }
    });
    $('#cf-off')?.addEventListener('click', async () => {
      if (!confirm('توقف الرابط؟ التقويم مش هيتحدث تاني لحد ما تعمل رابط جديد.')) return;
      try { await apiJson('/api/calendar-feed', { method: 'DELETE' }); st = { active: false }; draw(); toast('اتوقف', 'ok'); }
      catch (e) { toast(e.message, 'bad'); }
    });
  };
  draw();
}
