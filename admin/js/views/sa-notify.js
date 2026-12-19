// admin/js/views/sa-notify.js
// 🔔 الإشعارات: (1) إشعارات جهازك (Web Push) (2) للمالك: التحكم في تنبيهات التجديد (العميل + الفريق + ملخصك)

import { saApiJson } from '../api.js';
import { esc, toast, fmtDate } from '../ui.js';

const keyBytes = (b64) => { const p = '='.repeat((4 - b64.length % 4) % 4); const raw = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, c => c.charCodeAt(0)); };
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const STEP_LABEL = { p3: 'قبل بـ3 أيام', p1: 'قبل بيوم', p0: 'يوم الانتهاء', pm3: 'بعد 3 أيام', pm7: 'بعد 7 أيام', pm14: 'بعد 14 يوم', pm30: 'بعد 30 يوم', t3: 'قبل بـ3 أيام', t1: 'قبل بيوم', t0: 'يوم الانتهاء', tm2: 'بعد يومين', tm5: 'بعد 5 أيام', tm10: 'بعد 10 أيام' };
// الـ service worker ممكن ما يبقاش جاهز (مش متسجّل/مش مدعوم): من غير مهلة الصفحة كانت هتفضل بتحمّل
const swReady = () => Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(() => r(null), 4000))]);
const TASK = { whatsapp: '💬 واتساب', call: '📞 مكالمة' };

export async function mountNotify(host, me) {
  const isOwner = me?.role === 'owner';
  host.innerHTML = `
    <div class="section-header"><h3 style="margin:0">🔔 الإشعارات</h3></div>
    <div class="adm-panel" data-device><div class="skeleton"></div></div>
    <div data-settings>${isOwner ? '<div class="skeleton"></div>' : ''}</div>`;
  const $ = (s) => host.querySelector(s);

  // ---------- جهازك ----------
  async function drawDevice() {
    const box = $('[data-device]');
    let info = { configured: false, devices: 0 };
    try { info = await saApiJson('/api/superadmin/notify/push'); } catch {}
    let subbed = false;
    let reg = null;
    if (supported()) { try { reg = await swReady(); subbed = !!(await reg?.pushManager.getSubscription()); } catch {} }
    const perm = supported() ? Notification.permission : 'unsupported';
    const status = !supported() || !reg ? '❌ المتصفح ده ما بيدعمش إشعارات الجهاز (على الآيفون: ثبّت اللوحة على الشاشة الرئيسية الأول)'
      : !info.configured ? '❌ إشعارات الجهاز مش متاحة على السيرفر دلوقتي'
      : perm === 'denied' ? '🚫 الإشعارات متحظورة من إعدادات المتصفح. فعّلها من إعدادات الموقع وارجع.'
      : subbed ? '✅ مفعّلة على الجهاز ده' : '⚪ مش مفعّلة على الجهاز ده';
    box.innerHTML = `<h4 style="margin:0 0 6px">📱 إشعارات جهازك</h4>
      <p class="meta" style="margin:0 0 10px">بتوصلك على الموبايل/الكمبيوتر حتى والصفحة مقفولة: مهامك النهارده، متابعات العملاء المحتملين، وتجديدات العملاء.</p>
      <div style="margin-bottom:10px">${status}${info.devices ? ` <span class="meta">· أجهزتك المفعّلة: ${info.devices}</span>` : ''}</div>
      <div class="adm-actions" style="display:flex;gap:8px;flex-wrap:wrap">
        ${supported() && info.configured && !subbed && perm !== 'denied' ? '<button class="btn btn-primary btn-sm" data-on type="button">🔔 فعّل الإشعارات</button>' : ''}
        ${subbed ? '<button class="btn btn-ghost btn-sm" data-test type="button">🧪 جرّب إشعار</button><button class="btn btn-ghost btn-sm" data-off type="button">🔕 وقّف على الجهاز ده</button>' : ''}
      </div>`;
    box.querySelector('[data-on]')?.addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      try {
        if ((await Notification.requestPermission()) !== 'granted') throw new Error('لازم توافق على الإشعارات من المتصفح');
        const reg = await swReady();
        if (!reg) throw new Error('الخدمة لسه بتجهّز، حدّث الصفحة وجرّب تاني');
        let sub = await reg.pushManager.getSubscription();
        if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(info.public_key) });
        await saApiJson('/api/superadmin/notify/push/subscribe', { method: 'POST', body: JSON.stringify(sub.toJSON()) });
        toast('✅ اتفعّلت', 'ok');
      } catch (err) { toast(err.message || 'تعذّر التفعيل', 'bad'); }
      drawDevice();
    });
    box.querySelector('[data-test]')?.addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      try { await saApiJson('/api/superadmin/notify/push/test', { method: 'POST' }); toast('📨 اتبعت، لازم يوصلك دلوقتي', 'ok'); }
      catch (err) { toast(err.message, 'bad'); }
      e.currentTarget.disabled = false;
    });
    box.querySelector('[data-off]')?.addEventListener('click', async () => {
      try {
        const sub = await (await swReady())?.pushManager.getSubscription();
        if (sub) { await saApiJson('/api/superadmin/notify/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint }) }); await sub.unsubscribe(); }
        toast('🔕 اتوقّفت', 'ok');
      } catch (err) { toast(err.message, 'bad'); }
      drawDevice();
    });
  }

  // ---------- إعدادات التنبيهات (المالك) ----------
  async function drawSettings() {
    const box = $('[data-settings]');
    if (!isOwner) return;
    let d;
    try { d = await saApiJson('/api/superadmin/notify/settings'); } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
    const S = d.settings;
    const chip = (attr, val, on, label) => `<button type="button" class="adm-chip ${on ? 'on' : ''}" ${attr}="${val}">${label}</button>`;
    const sw = (key, on, label, sub = '') => `<label class="adm-sw"><input type="checkbox" data-sw="${key}" ${on ? 'checked' : ''}><span><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</span></label>`;
    const stepRows = (kind) => d.steps.filter(s => s.kind === kind).map(s =>
      `<label class="adm-sw adm-sw-s"><input type="checkbox" data-step="${s.id}" ${S.team.steps[s.id] ? 'checked' : ''}><span><b>${STEP_LABEL[s.id]}</b> · ${TASK[s.task]}<small>${esc(s.note)}</small></span></label>`).join('');
    box.innerHTML = `
      <div class="adm-panel" style="margin-top:12px">
        <h4 style="margin:0 0 4px">👥 تنبيهات العميل (جوه التطبيق + إشعار على جهازه)</h4>
        <p class="meta" style="margin:0 0 8px">قنوات السيرفر: إشعار الجهاز ${d.channels.push ? '✅' : '❌ مش متاح'}</p>
        ${sw('customer.enabled', S.customer.enabled, 'تنبيه العميل قبل انتهاء باقته', 'يوم الانتهاء ثابت دايماً (القفل التلقائي بعد فترة السماح بيعتمد عليه)')}
        <div style="margin:8px 0"><b>الاشتراك المدفوع:</b> <span class="adm-chips" style="display:inline-flex">${[7, 3, 1].map(n => chip('data-pd', n, S.customer.paid_days.includes(n), n === 1 ? 'قبل بيوم' : `قبل بـ${n} ${n === 7 ? 'أيام' : 'أيام'}`)).join('')}</span></div>
        <div><b>التجربة المجانية:</b> <span class="adm-chips" style="display:inline-flex">${[3, 1].map(n => chip('data-td', n, S.customer.trial_days.includes(n), n === 1 ? 'قبل بيوم' : 'قبل بـ3 أيام')).join('')}</span></div>
      </div>
      <div class="adm-panel" style="margin-top:12px" id="adm-auto-msgs">
        <h4 style="margin:0 0 4px">✏️ نصوص الرسايل التلقائية</h4>
        <p class="meta" style="margin:0 0 8px">بتوصل للعميل لوحدها جوه التطبيق وعلى جهازه. تقدر تكتب {المكتب} و{التاريخ} وهيتملوا وقت الإرسال. بعد التعديل دوس «حفظ الإعدادات» تحت.</p>
        ${Object.entries(d.messages).map(([id, m]) => { const own = S.customer.messages?.[id] || {}; return `
          <details class="adm-guide"><summary>${esc(m.when)}${own.title || own.body ? ' · ✏️ متعدّلة' : ''}</summary>
            <label class="label">العنوان</label><input class="input" data-mt="${id}" maxlength="100" value="${esc(own.title || m.title)}">
            <label class="label" style="margin-top:8px">نص الرسالة</label><textarea class="input" data-mb="${id}" rows="3" maxlength="600">${esc(own.body || m.body)}</textarea>
            <button class="btn btn-ghost btn-sm" type="button" data-reset="${id}" style="margin:8px 0 12px">↩️ رجّع النص الأصلي</button>
          </details>`; }).join('')}
        <details class="adm-guide"><summary>📨 آخر رسايل اتبعتت للعملاء (${d.sent.length})</summary>
          ${d.sent.length ? d.sent.map(x => `<div class="adm-att-row"><b>${esc(x.office_name || '')} · ${esc(x.title)}<div class="meta">${esc(x.body || '')}</div></b><span>${esc(fmtDate(x.created_at))}</span></div>`).join('') : '<p class="meta">لسه مفيش رسايل اتبعتت.</p>'}
        </details>
      </div>
      <div class="adm-panel" style="margin-top:12px">
        <h4 style="margin:0 0 4px">🗂️ متابعة الفريق للتجديد</h4>
        ${sw('team.enabled', S.team.enabled, 'اعمل مهام تجديد تلقائية للفريق في «شغلي»', 'واتساب/مكالمة قبل الانتهاء وبعده لحد ما العميل يجدّد')}
        ${sw('team.push', S.team.push, 'ابعت للموظف إشعار على جهازه بمهامه', 'مرة في اليوم، فيها المهام والعملاء المحتملين المطلوب متابعتهم')}
        <label style="display:flex;gap:8px;align-items:center;margin:8px 0">وقت الإشعار اليومي (بتوقيت القاهرة)
          <select class="select" data-hour style="max-width:110px">${Array.from({ length: 14 }, (_, i) => i + 7).map(h => `<option value="${h}" ${S.team.push_hour === h ? 'selected' : ''}>${h <= 12 ? h + ' ص' : (h - 12) + ' م'}${h === 12 ? ' ظهراً' : ''}</option>`).join('')}</select></label>
        <details class="adm-details" open><summary>💎 الاشتراك المدفوع — مراحل المتابعة</summary>${stepRows('paid')}</details>
        <details class="adm-details"><summary>⏳ التجربة المجانية — مراحل المتابعة</summary>${stepRows('trial')}</details>
      </div>
      <div class="adm-panel" style="margin-top:12px">
        <h4 style="margin:0 0 4px">📊 ملخصك اليومي</h4>
        <p class="meta" style="margin:0 0 6px">قنوات: Telegram ${d.channels.telegram ? '✅' : '❌ مش متوصّل'}</p>
        ${sw('owner_summary', S.owner_summary, 'ابعتلي ملخص الاشتراكات كل يوم', 'مين بيخلص وإيه اللي اتقفل وطلبات الدفع المستنية')}
      </div>
      <button class="btn btn-primary" data-save type="button" style="margin-top:14px">💾 حفظ الإعدادات</button>`;
    box.querySelectorAll('[data-reset]').forEach(b => b.addEventListener('click', () => {
      const m = d.messages[b.dataset.reset];
      box.querySelector(`[data-mt="${b.dataset.reset}"]`).value = m.title;
      box.querySelector(`[data-mb="${b.dataset.reset}"]`).value = m.body;
    }));
    box.querySelectorAll('[data-pd],[data-td]').forEach(b => b.addEventListener('click', () => b.classList.toggle('on')));
    box.querySelector('[data-save]').addEventListener('click', async (e) => {
      const g = (k) => box.querySelector(`[data-sw="${k}"]`).checked;
      const days = (attr) => [...box.querySelectorAll(`[${attr}].on`)].map(b => Number(b.getAttribute(attr)));
      const steps = Object.fromEntries([...box.querySelectorAll('[data-step]')].map(i => [i.dataset.step, i.checked]));
      const messages = Object.fromEntries(Object.keys(d.messages).map(id => [id, { title: box.querySelector(`[data-mt="${id}"]`).value, body: box.querySelector(`[data-mb="${id}"]`).value }]));
      const settings = { customer: { enabled: g('customer.enabled'), paid_days: days('data-pd'), trial_days: days('data-td'), messages }, team: { enabled: g('team.enabled'), push: g('team.push'), push_hour: Number(box.querySelector('[data-hour]').value), steps }, owner_summary: g('owner_summary') };
      const btn = e.currentTarget;
      btn.disabled = true;
      try { await saApiJson('/api/superadmin/notify/settings', { method: 'PUT', body: JSON.stringify({ settings }) }); toast('✅ اتحفظت الإعدادات', 'ok'); }
      catch (err) { toast(err.message, 'bad'); }
      btn.disabled = false;
    });
  }

  await Promise.all([drawDevice(), drawSettings()]);
}
