// web/js/views/counsel.js
// وضع الشركة: المحامين ومكاتب المحاماة الخارجيين اللي الشركة بتشغّلهم — وقضايا كل واحد وميزانيتها
import { apiJson } from '../api.js';
import { esc, empty, toast, fmtMoney, cur, skeleton, bindPanels } from '../ui.js';
import { can } from '../access.js';
import { openModal } from '../modal.js';

let showInactive = false;

export async function render(host) {
  host.innerHTML = `<div class="card">${skeleton(3, 'list')}</div>`;
  const load = async () => {
    let list = [];
    try { list = await apiJson('/api/outside-counsel' + (showInactive ? '?include_inactive=1' : ''), { skipCache: true }); }
    catch (e) { host.innerHTML = `<div class="card" style="color:var(--danger)">⚠️ ${esc(e.message)}</div>`; return; }
    list = Array.isArray(list) ? list : [];
    const canEdit = can('cases.edit');
    const totalBudget = list.reduce((s, o) => s + Number(o.total_budget || 0), 0);
    const totalSpent = list.reduce((s, o) => s + Number(o.total_spent || 0), 0);
    const over = o => Number(o.total_budget) > 0 && Number(o.total_spent) > Number(o.total_budget);
    host.innerHTML = `
      <div class="app-top">
        <div>
          <h2>المحامون الخارجيون</h2>
          <div class="meta" style="margin:2px 0 0">${list.length} محامي / مكتب${totalBudget ? ` · إجمالي الميزانيات ${fmtMoney(totalBudget)} ${cur()}` : ''}${totalSpent ? ` · المصروف الفعلي ${fmtMoney(totalSpent)} ${cur()}` : ''}</div>
        </div>
        ${can('cases.create') ? '<button class="btn btn-primary" data-toggle-panel="oc-panel">➕ محامي خارجي</button>' : ''}
      </div>
      <div class="card" id="oc-panel" hidden>
        <h3>➕ إضافة محامي أو مكتب خارجي</h3>
        <div class="row">
          <div><label>اسم المكتب أو المحامي *</label><input id="oc-name" placeholder="مثال: مكتب النجد للمحاماة"></div>
          <div><label>التخصص</label><input id="oc-spec" placeholder="عمالي / تجاري / عقاري"></div>
        </div>
        <div class="row">
          <div><label>المسؤول عن التواصل</label><input id="oc-contact" placeholder="الاسم"></div>
          <div><label>الموبايل</label><input id="oc-phone" type="tel" inputmode="tel"></div>
        </div>
        <label>الإيميل</label><input id="oc-email" type="email" dir="ltr">
        <button class="primary" style="margin-top:10px" id="oc-add">حفظ</button>
      </div>
      <div class="card">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin:0">
          <input type="checkbox" id="oc-inactive" ${showInactive ? 'checked' : ''} style="width:18px;height:18px"> عرض الموقوفين
        </label>
        <div class="meta" style="margin-top:6px;line-height:1.7">اربط القضية بالمحامي الخارجي من «تعديل بيانات القضية»، وحط ميزانيته. المصروف الفعلي = المصاريف المتسجلة على قضاياه (من ملف القضية ← المصاريف القانونية).</div>
      </div>
      <div id="oc-list">
        ${list.length ? list.map(o => `
          <div class="item">
            <div class="top">
              <span class="name">${esc(o.name)}${o.active ? '' : ' <span class="badge">موقوف</span>'}</span>
              <span class="badge">${Number(o.open_cases || 0)} قضية شغالة</span>
            </div>
            <div class="meta">${[o.specialty, o.contact_name, o.phone, o.email].filter(Boolean).map(esc).join(' · ') || '—'}</div>
            ${Number(o.total_budget) || Number(o.total_spent) ? `<div class="meta">💼 الميزانية: ${Number(o.total_budget) ? fmtMoney(o.total_budget) + ' ' + cur() : '—'} · 💸 المصروف: ${fmtMoney(o.total_spent || 0)} ${cur()}${over(o) ? ` · <b style="color:#B42318">⚠️ فوق الميزانية بـ ${fmtMoney(Number(o.total_spent) - Number(o.total_budget))}</b>` : ''}</div>` : ''}
            ${canEdit ? `<div class="acts">
              <button class="ghost" data-oc-edit="${o.id}">✏️ تعديل</button>
              ${o.active ? `<button class="ghost" data-oc-stop="${o.id}" style="color:var(--danger)">⏸ إيقاف</button>` : `<button class="ghost" data-oc-on="${o.id}">▶️ تشغيل</button>`}
            </div>` : ''}
          </div>`).join('') : empty('لسه مفيش محامين خارجيين — ضيف أول مكتب بتتعامل معاه', '🤝')}
      </div>`;
    bindPanels(host);
    host.querySelector('#oc-inactive')?.addEventListener('change', (e) => { showInactive = e.target.checked; load(); });
    host.querySelector('#oc-add')?.addEventListener('click', async () => {
      const v = (id) => host.querySelector('#' + id)?.value.trim() || null;
      const body = { name: v('oc-name'), specialty: v('oc-spec'), contact_name: v('oc-contact'), phone: v('oc-phone'), email: v('oc-email') };
      if (!body.name) return toast('اكتب اسم المكتب أو المحامي', 'bad');
      try { await apiJson('/api/outside-counsel', { method: 'POST', body: JSON.stringify(body) }); toast('✅ اتضاف', 'ok'); load(); }
      catch (e) { toast('⚠️ ' + e.message, 'bad'); }
    });
    host.querySelectorAll('[data-oc-edit]').forEach(b => b.addEventListener('click', async () => {
      const o = list.find(x => x.id === Number(b.dataset.ocEdit));
      if (!o) return;
      const saved = await openModal({
        title: '✏️ تعديل المحامي الخارجي', submitText: 'حفظ',
        fields: [
          { name: 'name', label: 'الاسم', required: true },
          { name: 'specialty', label: 'التخصص' },
          { name: 'contact_name', label: 'المسؤول عن التواصل' },
          { name: 'phone', label: 'الموبايل', type: 'tel' },
          { name: 'email', label: 'الإيميل', type: 'email' },
          { name: 'notes', label: 'ملاحظات', type: 'textarea' },
        ],
        initialData: { name: o.name, specialty: o.specialty || '', contact_name: o.contact_name || '', phone: o.phone || '', email: o.email || '', notes: o.notes || '' },
        onSubmit: async (d) => { await apiJson(`/api/outside-counsel/${o.id}`, { method: 'PATCH', body: JSON.stringify(d) }); },
      });
      if (saved) { toast('✅ اتعدّل', 'ok'); load(); }
    }));
    host.querySelectorAll('[data-oc-stop]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm('إيقاف المحامي ده؟ قضاياه القديمة هتفضل مربوطة بيه.')) return;
      try { await apiJson(`/api/outside-counsel/${b.dataset.ocStop}`, { method: 'DELETE' }); toast('⏸ اتوقف', 'ok'); load(); }
      catch (e) { toast('⚠️ ' + e.message, 'bad'); }
    }));
    host.querySelectorAll('[data-oc-on]').forEach(b => b.addEventListener('click', async () => {
      try { await apiJson(`/api/outside-counsel/${b.dataset.ocOn}`, { method: 'PATCH', body: JSON.stringify({ active: 1 }) }); toast('▶️ اتشغّل', 'ok'); load(); }
      catch (e) { toast('⚠️ ' + e.message, 'bad'); }
    }));
  };
  await load();
}
