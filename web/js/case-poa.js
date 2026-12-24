// web/js/case-poa.js
// كارت «📜 التوكيل» جوه القضية: مين بيغطيها، تنبيهات (للمعلومة بس)، ربط/فك توكيل الموكل، توكيل جديد مربوط، وتجديد.
// كله إضافة: القضية من غير توكيلات بيظهر لها سطر هادي وزرار، من غير أي تحذير.
import { apiJson } from './api.js';
import { esc, toast } from './ui.js';
import { can } from './access.js';
import { POA_TYPES, POA_RIGHTS, labelOf, poaStatus, POA_STATUS_LABEL, parseRights } from './papers.js';

const COLORS = { valid: '#067647', soon: '#B54708', expired: '#B42318', revoked: 'var(--ink-soft)' };
const chip = (p, today) => {
  const st = poaStatus(p, today);
  const t = st.id === 'soon' ? `بيخلص بعد ${st.left} يوم` : st.id === 'expired' ? 'منتهي' : POA_STATUS_LABEL[st.id];
  return `<span class="badge" style="color:${COLORS[st.id]};border:1px solid currentColor;background:transparent;font-size:11.5px">${esc(t)}</span>`;
};
// التواريخ في النص العربي بتتكسر على سطرين — نخليها حتة واحدة
const dt = h => String(h).replace(/(\d{4}-\d{2}-\d{2})/g, '<bdi style="white-space:nowrap">$1</bdi>');
const title = p => `توكيل ${esc(labelOf(POA_TYPES, p.poa_type))}${p.poa_number ? ` رقم <b>${esc(p.poa_number)}</b>` : ''}`;

export async function renderCasePoa(el, c) {
  if (!el || !c?.id || !can('clients.view')) { el?.remove(); return; }
  if (!c.client_id) { el.remove(); return; }
  let d;
  try { d = await apiJson(`/api/cases/${c.id}/poas`, { skipCache: true }); }
  catch { el.remove(); return; }
  const { today, items = [], cover, how, notes = [] } = d;
  const canEdit = can('clients.edit'), canAdd = can('clients.create');
  const others = items.filter(p => !cover || p.id !== cover.id);
  const st = cover ? poaStatus(cover, today).id : null;

  el.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin:0 0 8px">
      <h4 style="margin:0;font-size:14px">📜 التوكيل</h4>
      ${canAdd ? '<button class="btn btn-ghost btn-sm" data-poa-new>➕ توكيل جديد</button>' : ''}
    </div>
    ${cover ? `
      <div style="border-inline-start:4px solid ${COLORS[st]};padding:4px 10px;font-size:13.5px;line-height:1.8">
        <div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><span>${title(cover)}</span>${chip(cover, today)}</div>
        <div class="meta" style="margin:0">${cover.notary_office ? `🏛️ ${esc(cover.notary_office)} · ` : ''}${cover.expiry_date ? `📅 بينتهي ${dt(esc(cover.expiry_date))}` : 'مالوش تاريخ انتهاء'}
          · ${how === 'linked' ? '🔗 مربوط بالقضية دي' : 'عام: بيغطي كل قضايا الموكل'}</div>
        ${parseRights(cover.rights)?.length ? `<div class="meta" style="margin:0">✔️ ${parseRights(cover.rights).map(r => esc(labelOf(POA_RIGHTS, r))).join('، ')}</div>` : ''}
        ${canAdd && ['soon', 'expired'].includes(st) ? `<button class="btn btn-ghost btn-sm" data-poa-renew="${cover.id}" style="margin-top:4px">🔄 تجديد</button>` : ''}
      </div>`
    : items.length ? '' : '<div class="meta" style="margin:0">مفيش توكيل متسجل للموكل. سجّله عشان ننبهك قبل ما يخلص.</div>'}
    ${notes.length ? `<div style="margin-top:8px;padding:8px 10px;border-radius:10px;background:#FFFAEB;color:#93370D;font-size:13px;line-height:1.8">
        ${notes.map(n => `⚠️ ${dt(esc(n))}`).join('<br>')}
        <div style="font-size:11.5px;opacity:.85">للتنبيه بس — راجع نص التوكيل نفسه.</div></div>` : ''}
    ${others.length ? `<details style="margin-top:8px"><summary class="meta" style="cursor:pointer;margin:0">توكيلات تانية للموكل (${others.length})</summary>
      <div style="display:grid;gap:6px;margin-top:6px">${others.map(p => `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;font-size:13px">
          <span>${title(p)} ${chip(p, today)}</span>
          ${canEdit ? `<button class="btn btn-ghost btn-sm" data-poa-link="${p.id}" data-on="${p.linked ? 0 : 1}">${p.linked ? 'فك الربط' : '🔗 اربطه بالقضية'}</button>` : ''}
        </div>`).join('')}</div></details>` : ''}
    ${cover && how === 'linked' && canEdit ? `<button class="btn btn-ghost btn-sm" data-poa-link="${cover.id}" data-on="0" style="margin-top:6px">فك الربط</button>` : ''}
    <div id="poa-form"></div>`;

  const reload = () => renderCasePoa(el, c);
  el.querySelectorAll('[data-poa-link]').forEach(b => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      await apiJson(`/api/poas/${b.dataset.poaLink}/link`, { method: 'PATCH', body: JSON.stringify({ case_id: c.id, linked: b.dataset.on === '1' }) });
      toast(b.dataset.on === '1' ? '🔗 اتربط بالقضية' : 'اتفك الربط', 'ok'); reload();
    } catch (e) { toast(e.message, 'bad'); b.disabled = false; }
  }));
  el.querySelector('[data-poa-new]')?.addEventListener('click', () => openForm(el, c, null, reload));
  el.querySelector('[data-poa-renew]')?.addEventListener('click', () => openForm(el, c, cover, reload));
}

// فورم صغير جوه الكارت: توكيل جديد (بيتربط بالقضية) أو تجديد (نسخة بنفس البيانات والقضايا)
function openForm(el, c, renewOf, done) {
  const box = el.querySelector('#poa-form');
  const rights = new Set(parseRights(renewOf?.rights) || []);
  box.innerHTML = `
    <div style="border-top:1px dashed var(--border-soft);margin-top:10px;padding-top:10px">
      <b style="font-size:13.5px">${renewOf ? '🔄 تجديد التوكيل' : '➕ توكيل جديد للموكل ومربوط بالقضية'}</b>
      <div class="row">
        <div><label>رقم التوكيل</label><input id="pf-num" value="${esc(renewOf?.poa_number || '')}" placeholder="1234 حرف أ لسنة 2026"></div>
        ${renewOf ? '' : `<div><label>مكتب التوثيق</label><input id="pf-office" placeholder="توثيق مصر الجديدة"></div>`}
      </div>
      <div class="row">
        ${renewOf ? '' : `<div><label>نوعه</label><select id="pf-type">${POA_TYPES.map(t => `<option value="${t.id}">${esc(t.label)}</option>`).join('')}</select></div>`}
        <div><label>اتعمل في</label><input id="pf-issue" type="date"></div>
        <div><label>بينتهي في (لو له مدة)</label><input id="pf-exp" type="date"></div>
      </div>
      ${renewOf ? '' : `<label>الحقوق اللي فيه (اختياري — للتذكير)</label>
      <div style="display:flex;gap:6px 14px;flex-wrap:wrap;font-size:13px">${POA_RIGHTS.map(r => `
        <label style="display:flex;gap:4px;align-items:center;margin:0;font-weight:400"><input type="checkbox" data-right="${r.id}" ${rights.has(r.id) ? 'checked' : ''} style="width:auto">${esc(r.label)}</label>`).join('')}</div>`}
      <div style="display:flex;gap:8px;margin-top:10px"><button class="btn btn-primary btn-sm" id="pf-save">💾 حفظ</button><button class="btn btn-ghost btn-sm" id="pf-cancel">إلغاء</button></div>
    </div>`;
  const v = id => box.querySelector('#' + id)?.value.trim() || null;
  box.querySelector('#pf-cancel').addEventListener('click', () => { box.innerHTML = ''; });
  box.querySelector('#pf-save').addEventListener('click', async ev => {
    const btn = ev.currentTarget; btn.disabled = true;
    try {
      if (renewOf) {
        await apiJson(`/api/poas/${renewOf.id}/renew`, { method: 'POST', body: JSON.stringify({ poa_number: v('pf-num'), issue_date: v('pf-issue'), expiry_date: v('pf-exp') }) });
        toast('🔄 اتجدد التوكيل', 'ok');
      } else {
        const r = await apiJson('/api/poas', { method: 'POST', body: JSON.stringify({
          client_id: c.client_id, poa_number: v('pf-num'), notary_office: v('pf-office'), poa_type: v('pf-type') || 'cases',
          issue_date: v('pf-issue'), expiry_date: v('pf-exp'),
          rights: [...box.querySelectorAll('[data-right]:checked')].map(x => x.dataset.right).join(',') || null,
        }) });
        await apiJson(`/api/poas/${r.id}/link`, { method: 'PATCH', body: JSON.stringify({ case_id: c.id, linked: true }) });
        toast('✅ اتسجل التوكيل واتربط بالقضية', 'ok');
      }
      done();
    } catch (e) { toast(e.message, 'bad'); btn.disabled = false; }
  });
}
