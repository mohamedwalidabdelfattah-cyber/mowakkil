// admin/js/views/sa-broadcast.js
// 📣 رسالة جماعية: إشعار جوه التطبيق لكل مستخدمي المكاتب في فئة تختارها (للمالك بس)

import { saApiJson } from '../api.js';
import { esc, toast } from '../ui.js';

export function mountBroadcast(host) {
  host.innerHTML = `
    <div class="section-header"><h3 style="margin:0">📣 رسالة جماعية للمكاتب</h3></div>
    <p class="meta" style="margin:8px 0 12px">بتظهر كإشعار جوه تطبيق كل مستخدمي المكاتب المختارة. مينفعش تتسحب بعد الإرسال، فراجعها كويس.</p>
    <div class="adm-bc">
      <label class="label">العنوان (80 حرف)</label>
      <input class="input" data-k="title" maxlength="80" placeholder="مثلاً: ميزة جديدة: تقارير الإيرادات">
      <label class="label">نص الرسالة (اختياري)</label>
      <textarea class="input" data-k="body" rows="4" maxlength="500" placeholder="اكتب التفاصيل باختصار…"></textarea>
      <label class="label">رابط عند الضغط (اختياري)</label>
      <input class="input" data-k="link" dir="ltr" placeholder="#/settings أو https://…">
      <label class="label" style="margin-top:12px">لمين؟</label>
      <div class="adm-bc-aud">
        <select class="select" data-a="sub_status"><option value="">كل حالات الاشتراك</option><option value="trial">🎁 في التجربة</option><option value="active">✅ مشتركين</option><option value="expired">⌛ منتهي</option></select>
        <select class="select" data-a="plan"><option value="">كل الباقات</option><option value="starter">الأساسية</option><option value="pro">الاحترافية</option><option value="plus">المتقدمة</option></select>
        <select class="select" data-a="country"><option value="">كل الدول</option><option value="EG">🇪🇬 مصر</option><option value="SA">🇸🇦 السعودية</option></select>
      </div>
      <div class="adm-bc-count" data-count>…</div>
      <button class="btn btn-primary" data-send type="button">📤 أرسل</button>
    </div>`;
  const val = (sel) => host.querySelector(sel).value.trim();
  const audience = () => {
    const a = {};
    host.querySelectorAll('[data-a]').forEach(s => { if (s.value) a[s.dataset.a] = s.value; });
    return a;
  };
  const countEl = host.querySelector('[data-count]');
  let seq = 0;
  const preview = async () => {
    const mine = ++seq; countEl.textContent = '…';
    try {
      const r = await saApiJson('/api/superadmin/broadcast', { method: 'POST', body: JSON.stringify({ preview: true, audience: audience() }) });
      if (mine === seq) countEl.innerHTML = `هتوصل لـ <b>${r.count}</b> مكتب`;
    } catch (e) { if (mine === seq) countEl.textContent = e.message; }
  };
  host.querySelectorAll('[data-a]').forEach(s => s.addEventListener('change', preview));
  preview();
  host.querySelector('[data-send]').addEventListener('click', async (e) => {
    const title = val('[data-k="title"]');
    if (!title) return toast('اكتب العنوان الأول', 'bad');
    if (!confirm(`هتبعت «${title}» لكل مستخدمي المكاتب المختارة. مينفعش تتسحب بعد الإرسال. تكمّل؟`)) return;
    const b = e.currentTarget; b.disabled = true;
    try {
      const r = await saApiJson('/api/superadmin/broadcast', {
        method: 'POST',
        body: JSON.stringify({ title, body: val('[data-k="body"]'), link: val('[data-k="link"]') || null, audience: audience() }),
      });
      toast(`✅ اتبعتت لـ ${r.sent} مكتب`, 'ok');
      host.querySelectorAll('[data-k]').forEach(i => { i.value = ''; });
    } catch (err) { toast(err.message, 'bad'); }
    b.disabled = false;
  });
}
