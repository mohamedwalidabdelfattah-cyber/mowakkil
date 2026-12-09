// web/js/views/sa-radar.js
// «📡 رادار التشريعات» جوه تاب القوانين في لوحة السوبر أدمن:
// اللي السيرفر لقاه لوحده (كل يوم الساعة 5 الصبح) من قوانين وقرارات وإصدارات أحكام جديدة — عشان المكتبة تفضل محدّثة.
import { saApiJson } from '../api.js';
import { esc, toast } from '../ui.js';

const KIND = { law: ['📜', 'تشريع / قرار'], rulings: ['⚖️', 'إصدار أحكام'] };
const fmt = iso => { try { return new Date(iso).toLocaleDateString('ar-EG', { dateStyle: 'medium' }); } catch { return ''; } };

export async function mountRadar(box) {
  if (!box) return;
  box.innerHTML = '<div class="skeleton"></div>';
  let d;
  try { d = await saApiJson('/api/superadmin/radar'); }
  catch (e) { box.innerHTML = `<div class="empty">تعذر تحميل الرادار: ${esc(e.message)}</div>`; return; }
  render(box, d.items || [], d.sources || []);
}

function render(box, items, sources) {
  const open = items.filter(i => i.status === 'new');
  const rest = items.filter(i => i.status !== 'new').slice(0, 15);
  const row = i => `
    <div class="item" style="padding:10px 0;border-bottom:1px solid var(--border)">
      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <strong>${KIND[i.kind]?.[0] || '•'} ${esc(i.title)}</strong>
        <span class="meta">${esc(fmt(i.at))} · ${esc(i.source || '')}</span>
      </div>
      <div class="meta" style="margin-top:4px;line-height:1.7">
        ${esc(KIND[i.kind]?.[1] || '')}${i.ref ? ` · رقم ${esc(i.ref)}` : ''}
        ${i.in_library ? ` · <span style="color:var(--c-success,green)">موجود في المكتبة: ${esc(i.in_library)}</span>` : (i.kind === 'law' && i.ref ? ' · <b>مش موجود في المكتبة</b>' : '')}
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
        <a class="btn btn-ghost" href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">🔗 افتح الخبر</a>
        ${i.status === 'new' ? `
          <button class="btn btn-ghost" data-id="${esc(i.id)}" data-st="done">✅ اتضاف / اتعمل</button>
          <button class="btn btn-ghost" data-id="${esc(i.id)}" data-st="ignored">🙈 تجاهل</button>`
        : `<span class="meta">${i.status === 'done' ? '✅ اتعمل' : '🙈 اتجاهل'}</span>
           <button class="btn btn-ghost" data-id="${esc(i.id)}" data-st="new">↩️ رجّعه</button>`}
      </div>
    </div>`;
  box.innerHTML = `
    <div class="card" style="margin-bottom:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <h4 style="margin:0">📡 رادار التشريعات ${open.length ? `<span class="badge badge-warning">${open.length} جديد</span>` : ''}</h4>
        <button class="btn btn-ghost" data-act="run">🔄 افحص دلوقتي</button>
      </div>
      <p class="meta" style="line-height:1.8;margin:6px 0 8px">
        كل يوم السيرفر بيفحص ${esc(sources.join('، ') || 'المصادر')} ويطلّع القوانين والقرارات والتعديلات الجديدة وإصدارات أحكام النقض،
        ويبعتلك تنبيه. افتح الخبر، ولو قانون: ضيفه من «إضافة قانون» تحت (وغيّر حالة القديم لو اتلغى أو اتعدّل).
      </p>
      ${open.length ? open.map(row).join('') : '<div class="empty">مفيش جديد محتاج مراجعة ✅</div>'}
      ${rest.length ? `<details style="margin-top:8px"><summary class="meta">اللي اتراجع قبل كده (${rest.length})</summary>${rest.map(row).join('')}</details>` : ''}
    </div>`;
  box.querySelector('[data-act="run"]').addEventListener('click', async e => {
    e.target.disabled = true; e.target.textContent = '⏳ بيفحص…';
    try {
      const r = await saApiJson('/api/superadmin/radar/run', { method: 'POST' });
      toast(r.fresh ? `لقى ${r.fresh} جديد` : 'مفيش جديد', 'ok');
      render(box, r.items || [], sources);
    } catch (err) { toast(err.message, 'bad'); e.target.disabled = false; e.target.textContent = '🔄 افحص دلوقتي'; }
  });
  box.querySelectorAll('[data-st]').forEach(b => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      const r = await saApiJson('/api/superadmin/radar', { method: 'PATCH', body: JSON.stringify({ id: b.dataset.id, status: b.dataset.st }) });
      const it = items.find(x => x.id === b.dataset.id); if (it) it.status = r.item.status;
      render(box, items, sources);
    } catch (err) { toast(err.message, 'bad'); b.disabled = false; }
  }));
}
