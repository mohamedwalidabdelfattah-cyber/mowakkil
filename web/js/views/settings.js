// web/js/views/settings.js
// صفحة الإعدادات الشاملة

import { apiJson, getRole, clearCache, setSession } from '../api.js';
import { can } from '../access.js';
import { setOrgType, ORG_SIZES, SECTORS } from '../org.js';
import { toast, setOfficeMoneyPrefs } from '../ui.js';
import { getAppearance, setAppearance } from '../appearance.js';
import { pickerHTML, bindPicker } from '../ai-privacy.js';
import { deviceSupported, getRootFolder, pickRootFolder, getDeviceLabel, setDeviceLabel } from '../device-storage.js';
import { WA_KINDS, WA_DEFAULTS, WA_PLACEHOLDERS, fillTemplate, resetWaSettings } from '../whatsapp.js';

// ساعة بتوقيت القاهرة بالعربي: 7 → «7 الصبح»، 22 → «10 بالليل»
function hourLabel(h) {
  if (h === 0) return '12 بالليل';
  if (h === 12) return '12 الضهر';
  const n = h % 12;
  return h < 5 ? `${n} الفجر` : h < 12 ? `${n} الصبح` : h < 15 ? `${n} الضهر` : h < 18 ? `${n} العصر` : h < 20 ? `${n} المغرب` : `${n} بالليل`;
}

// ============================================================
// سجل الحركات: مين أضاف أو عدّل أو حذف إيه ومتى (لمالك المكتب)
// ============================================================
async function renderAuditTab(content) {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const money = (m) => {
    if (!m || typeof m !== 'object') return '';
    const v = m.amount ?? m.total ?? m.amount_due ?? m.to?.amount;
    const parts = [];
    if (m.from?.amount != null && m.to?.amount != null) parts.push(`${Number(m.from.amount).toLocaleString('en-US')} ← ${Number(m.to.amount).toLocaleString('en-US')}`);
    else if (v != null && !isNaN(Number(v))) parts.push(Number(v).toLocaleString('en-US'));
    if (m.receipt_number) parts.push(m.receipt_number);
    if (m.invoice_number) parts.push(m.invoice_number);
    if (m.lock_before !== undefined) parts.push(m.lock_before ? 'لحد ' + m.lock_before : 'اتفتح');
    return parts.join(' · ');
  };
  let kind = 'money', offset = 0, rows = [];
  const load = async (reset) => {
    if (reset) { offset = 0; rows = []; }
    const d = await apiJson(`/api/audit-log?limit=50&offset=${offset}${kind === 'money' ? '&money=1' : kind === 'security' ? '&kind=security' : ''}`, { skipCache: true });
    rows = rows.concat(d.rows || []); offset += (d.rows || []).length;
    content.innerHTML = `
      <div class="card">
        <h3>📜 سجل الحركات</h3>
        <p class="meta" style="margin:0 0 10px;line-height:1.8">كل إضافة أو تعديل أو حذف، وكل دخول أو محاولة دخول غلط، مين ومتى. للقراءة بس — محدش يقدر يعدّل السجل ده. تسجيلات الدخول بتتشال بعد 180 يوم، وباقي الحركات بتفضل.</p>
        <div class="filter-tabs" role="tablist" style="margin-bottom:10px">
          ${[['money', '💰 المالية'], ['security', '🔒 الدخول والأمان'], ['all', '📋 الكل']].map(([k, l]) => `<button data-audit-kind="${k}" class="${kind === k ? 'active' : ''}">${l}</button>`).join('')}
        </div>
        ${rows.length ? `<div class="st-table-wrap"><table class="st-table">
          <thead><tr><th>الوقت</th><th>مين</th><th>الإجراء</th><th>التفاصيل</th></tr></thead>
          <tbody>${rows.map(r => `<tr>
            <td class="mono">${esc(String(r.at || '').slice(0, 16))}</td>
            <td>${esc(r.user)}</td>
            <td>${esc(r.action_ar)} ${esc(r.entity_ar)}${r.entity_id ? ' #' + esc(r.entity_id) : ''}</td>
            <td class="mono">${esc(money(r.metadata))}</td></tr>`).join('')}</tbody></table></div>`
          : '<div class="empty" style="padding:24px">مفيش حركات لسه</div>'}
        ${(rows.length && rows.length % 50 === 0) ? '<button class="btn btn-ghost btn-sm" id="audit-more" style="margin-top:10px">عرض أكتر</button>' : ''}
      </div>`;
    content.querySelectorAll('[data-audit-kind]').forEach(b => b.addEventListener('click', () => { kind = b.dataset.auditKind; load(true).catch(err => toast(err.message, 'bad')); }));
    content.querySelector('#audit-more')?.addEventListener('click', () => load(false).catch(err => toast(err.message, 'bad')));
  };
  await load(true);
}

// ============================================================
// رسايل واتساب: تعديل القوالب الجاهزة
// ============================================================
function renderWhatsAppTab(content, settings, isAdmin, reload) {
  let custom = {};
  try { custom = settings.wa_templates ? JSON.parse(settings.wa_templates) : {}; } catch { custom = {}; }
  const sample = {
    client: 'أحمد محمود', case: '1234 لسنة 2026', court: 'محكمة شمال القاهرة',
    date: 'الأحد، 6 ديسمبر 2026', amount: '5,000', due: 'الثلاثاء، 1 ديسمبر 2026',
    office: `مكتب ${(settings.office_name_ar || 'المكتب').replace(/^مكتب\s+/, '')}`,
  };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

  content.innerHTML = `
    <div class="card">
      <h3>💬 رسايل واتساب الجاهزة</h3>
      <p class="meta" style="line-height:1.8;margin:0 0 10px">
        الرسايل دي بتظهر لما تدوس «💬 تذكير» في الأجندة أو الأتعاب أو ملف القضية أو لوحة التحكم.
        واتساب بيفتح والرسالة مكتوبة، وانت بتراجعها وتدوس إرسال بنفسك.
        الكلمات اللي بين { } بتتبدّل لوحدها، وأي سطر فيه معلومة مش موجودة بيتشال.
      </p>
      <div class="wa-chips">${Object.entries(WA_PLACEHOLDERS).map(([k, v]) => `<code title="${esc(v)}" data-chip="${k}">${k} ${esc(v)}</code>`).join('')}</div>
      <div class="wa-tpl">
        ${Object.keys(WA_KINDS).map(k => `
          <div>
            <label class="wa-label" for="wa-tpl-${k}" style="font-weight:700;color:var(--text)">${WA_KINDS[k]}
              ${custom[k] ? '<span class="badge" style="margin-inline-start:6px">معدّلة</span>' : ''}</label>
            <textarea id="wa-tpl-${k}" class="wa-text" data-kind="${k}" ${isAdmin ? '' : 'readonly'}>${esc(custom[k] || WA_DEFAULTS[k])}</textarea>
            <details style="margin-top:6px"><summary class="meta" style="cursor:pointer">معاينة</summary>
              <pre class="wa-preview" data-preview="${k}" style="white-space:pre-wrap;font:inherit;background:var(--surface-2, #F9FAFB);padding:10px;border-radius:10px;margin:6px 0 0"></pre>
            </details>
          </div>`).join('')}
      </div>
      ${isAdmin ? `
        <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap">
          <button class="btn btn-primary" id="wa-tpl-save">💾 حفظ</button>
          <button class="btn btn-ghost" id="wa-tpl-reset">↺ رجّع الرسايل الافتراضية</button>
        </div>` : '<div class="meta" style="margin-top:12px">تعديل الرسايل لمدير المكتب بس.</div>'}
    </div>`;

  let lastFocused = content.querySelector('textarea.wa-text');
  const refresh = () => content.querySelectorAll('textarea[data-kind]').forEach(ta => {
    const pre = content.querySelector(`[data-preview="${ta.dataset.kind}"]`);
    if (pre) pre.textContent = fillTemplate(ta.value, sample);
  });
  refresh();
  content.addEventListener('input', refresh);
  content.addEventListener('focusin', e => { if (e.target.matches('textarea.wa-text')) lastFocused = e.target; });
  content.querySelectorAll('[data-chip]').forEach(c => c.addEventListener('click', () => {
    if (!isAdmin || !lastFocused) return;
    const ta = lastFocused; const p = ta.selectionStart ?? ta.value.length;
    ta.value = ta.value.slice(0, p) + c.dataset.chip + ta.value.slice(ta.selectionEnd ?? p);
    ta.focus(); ta.selectionStart = ta.selectionEnd = p + c.dataset.chip.length;
    refresh();
  }));

  const save = async (templates) => {
    try {
      await apiJson('/api/settings', { method: 'PATCH', body: JSON.stringify({ wa_templates: templates }) });
      clearCache(); resetWaSettings();
      toast('اتحفظت الرسايل ✓', 'ok');
      reload();
    } catch (e) { toast('فشل الحفظ: ' + e.message, 'bad'); }
  };
  content.querySelector('#wa-tpl-save')?.addEventListener('click', () => {
    const out = {};
    content.querySelectorAll('textarea[data-kind]').forEach(ta => {
      const v = ta.value.trim();
      if (v && v !== WA_DEFAULTS[ta.dataset.kind].trim()) out[ta.dataset.kind] = v; // نحفظ المعدّل بس
    });
    save(out);
  });
  content.querySelector('#wa-tpl-reset')?.addEventListener('click', () => {
    if (confirm('ترجّع كل الرسايل للنسخة الافتراضية؟')) save({});
  });
}

// ============================================================
// الربط مع Target (سيستم المبيعات) أو أي سيستم تاني — من غير برمجة
// ============================================================
async function renderIntegrationsTab(content, isAdmin, reload) {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  if (!isAdmin) {
    content.innerHTML = `<div class="card"><h3>🔗 الربط مع Target / أنظمة تانية</h3>
      <div class="meta">الإعدادات دي فيها بيانات الموكلين، فمالك المكتب بس اللي يقدر يفتحها.</div></div>`;
    return;
  }
  let st;
  try { st = await apiJson('/api/integrations', { skipCache: true }); }
  catch (e) { content.innerHTML = `<div class="card" style="color:var(--danger)">${esc(e.message)}</div>`; return; }
  const when = t => t ? new Date(t.replace(' ', 'T') + (t.includes('Z') ? '' : 'Z')).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
  const copyRow = (id, val) => `
    <div style="display:flex;gap:6px;align-items:center;margin-top:6px">
      <input id="${id}" value="${esc(val)}" readonly dir="ltr" style="flex:1;font-family:monospace;font-size:12px">
      <button class="btn btn-ghost btn-sm" data-copy="${id}">📋 نسخ</button>
    </div>`;
  const ex = st.export, tg = st.target, wh = st.webhook;

  content.innerHTML = `
    <div class="card">
      <h3>🔗 الربط مع Target / أنظمة تانية</h3>
      <p class="meta" style="line-height:1.9;margin:0">
        لو عندك <strong>Target</strong> (سيستم المبيعات والتيلي سيلز) أو أي سيستم تاني فيه عملاء، تقدر تربطه بمُوكِّل من غير أي برمجة:
        الموكلين يروحوا لـ Target، والصفقة اللي تتقفل في Target ترجع هنا موكل جديد لوحدها. اختار اللي يناسبك من التلاتة تحت — كل واحد لوحده.
      </p>
    </div>

    <div class="card">
      <h3>١) رابط قايمة الموكلين ${ex.enabled ? '<span class="badge">شغال</span>' : ''}</h3>
      <p class="meta" style="line-height:1.8;margin:0 0 10px">
        رابط سري للقراية بس فيه موكلينك (الاسم والموبايل والإيميل والعنوان). انسخه وحطه في Target ←
        «الربط مع أنظمة تانية» ← «اسحب عملاء من سيستم تاني أو شيت»، وTarget هيجيب الموكلين الجداد كل نص ساعة من غير تكرار.
        <br>⚠️ أي حد معاه الرابط يقدر يشوف القايمة — ماتبعتوش لحد مش محتاجه، ولو اتسرّب دوس «رابط جديد».
      </p>
      ${ex.enabled ? `
        <label>رابط CSV (الأنسب لـ Target وإكسل)</label>${copyRow('ix-csv', ex.csv_url)}
        <label style="margin-top:8px;display:block">رابط JSON (للمبرمجين)</label>${copyRow('ix-json', ex.json_url)}
        <div class="meta" style="margin-top:8px">آخر مرة اتسحب: ${when(ex.last_pulled_at)}</div>
        <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
          <button class="btn btn-ghost" data-export="rotate">🔄 رابط جديد (القديم يبطل)</button>
          <button class="btn btn-ghost" data-export="disable" style="color:var(--danger)">⛔ اقفل الرابط</button>
        </div>`
      : `<button class="btn btn-primary" data-export="enable">✨ اعمل الرابط</button>`}
    </div>

    <div class="card">
      <h3>٢) ابعت الموكلين الجداد لـ Target ${tg.connected ? '<span class="badge">متربط</span>' : ''}</h3>
      <p class="meta" style="line-height:1.8;margin:0 0 10px">
        في Target: «الربط مع أنظمة تانية» ← «مفتاح ربط جديد» (اختار <strong>قراية وكتابة</strong>) ← انسخ المفتاح اللي بيبدأ بـ <code>tgt_</code> وحطه هنا.
        بعد كده أي موكل تضيفه في مُوكِّل بيروح Target لوحده (ولو رقمه موجود هناك بيتحدّث بدل ما يتكرر).
      </p>
      ${tg.connected ? `
        <div>المفتاح: <code dir="ltr">tgt_••••${esc(tg.key_last4)}</code>${tg.org_name ? ` — شركة <strong>${esc(tg.org_name)}</strong>` : ''}</div>
        <label style="display:flex;gap:8px;align-items:center;margin-top:10px;cursor:pointer">
          <input type="checkbox" id="ix-push" ${tg.push_clients ? 'checked' : ''}> ابعت كل موكل جديد لـ Target أوتوماتيك
        </label>
        <div class="meta" style="margin-top:8px">آخر إرسال: ${when(tg.last_push_at)}</div>
        ${tg.last_push_error ? `<div class="warn" style="margin-top:8px">آخر مشكلة: ${esc(tg.last_push_error)}</div>` : ''}
        <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
          <button class="btn btn-primary" id="ix-test">🔌 جرّب الربط</button>
          <button class="btn btn-ghost" id="ix-push-all">⬆️ ابعت الموكلين الموجودين كلهم</button>
          <button class="btn btn-ghost" id="ix-remove" style="color:var(--danger)">فك الربط</button>
        </div>
        <div id="ix-push-progress" class="meta" style="margin-top:8px"></div>
        <details style="margin-top:10px"><summary class="meta" style="cursor:pointer">تغيير المفتاح</summary>
          <div style="display:flex;gap:6px;margin-top:6px"><input id="ix-key" dir="ltr" placeholder="tgt_..." autocomplete="off" style="flex:1">
          <button class="btn btn-ghost" id="ix-key-save">حفظ</button></div></details>`
      : `
        <div style="display:flex;gap:6px"><input id="ix-key" dir="ltr" placeholder="tgt_..." autocomplete="off" style="flex:1">
        <button class="btn btn-primary" id="ix-key-save">🔌 اربط وجرّب</button></div>`}
      ${tg.is_default_base ? '' : `<div class="meta" style="margin-top:6px" dir="ltr">${esc(tg.api_base)}</div>`}
    </div>

    <div class="card">
      <h3>٣) لما صفقة تتقفل في Target ← موكل جديد هنا ${wh.enabled ? '<span class="badge">شغال</span>' : ''}</h3>
      <p class="meta" style="line-height:1.8;margin:0 0 10px">
        في Target: «الربط مع أنظمة تانية» ← «إشعارات لسيستم تاني (Webhook)» ← حط الرابط ده واختار حدث <strong>lead.won</strong>.
        Target هيديك <strong>مفتاح توقيع</strong> (بيبدأ بـ <code>whsec_</code>) — انسخه وحطه هنا عشان نتأكد إن الطلبات جاية من Target فعلاً.
        لو الموكل موجود بنفس الموبايل مش هيتكرر.
      </p>
      ${wh.url ? `<label>الرابط اللي هتحطه في Target</label>${copyRow('ix-wh-url', wh.url)}` : ''}
      <div style="display:flex;gap:6px;margin-top:10px">
        <input id="ix-wh-secret" dir="ltr" placeholder="${wh.has_secret ? 'المفتاح محفوظ ✓ — حط واحد جديد لو اتغيّر' : 'whsec_...'}" autocomplete="off" style="flex:1">
        <button class="btn btn-primary" id="ix-wh-save">${wh.url ? 'حفظ المفتاح' : '✨ اعمل الرابط'}</button>
      </div>
      ${wh.url ? `
        <div style="margin-top:10px">
          <label style="display:flex;gap:8px;align-items:center;cursor:pointer"><input type="checkbox" class="ix-ev" value="lead.won" ${wh.events.includes('lead.won') ? 'checked' : ''}> لما صفقة تتقفل (lead.won)</label>
          <label style="display:flex;gap:8px;align-items:center;cursor:pointer;margin-top:4px"><input type="checkbox" class="ix-ev" value="lead.created" ${wh.events.includes('lead.created') ? 'checked' : ''}> كمان أي عميل جديد يدخل Target (lead.created)</label>
        </div>
        <div class="meta" style="margin-top:8px">آخر إشعار وصل: ${when(wh.last_received_at)}</div>
        ${wh.last_error ? `<div class="warn" style="margin-top:8px">${esc(wh.last_error)}</div>` : ''}
        <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
          ${wh.has_secret ? `<button class="btn btn-ghost" id="ix-wh-toggle">${wh.enabled ? '⏸️ وقّف الاستقبال' : '▶️ شغّل الاستقبال'}</button>` : ''}
          <button class="btn btn-ghost" id="ix-wh-rotate">🔄 رابط جديد</button>
        </div>` : ''}
    </div>

    <div class="card"><p class="meta" style="margin:0;line-height:1.8">
      مبرمج عندك عايز يربط سيستم تاني؟ ابعتله رابط التصدير (١) أو صفحة مطوّري Target — كل حاجة هنا بتشتغل من غير ما حد يلمس كود مُوكِّل.
    </p></div>`;

  const post = (path, body, method = 'POST') => apiJson(path, { method, body: body ? JSON.stringify(body) : undefined });
  const run = async (btn, fn, okMsg) => {
    if (btn) btn.disabled = true;
    try { await fn(); if (okMsg) toast(okMsg, 'ok'); reload(); }
    catch (e) { toast(e.message, 'bad'); if (btn) btn.disabled = false; }
  };

  content.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', async () => {
    const inp = content.querySelector('#' + b.dataset.copy);
    try { await navigator.clipboard.writeText(inp.value); } catch { inp.select(); document.execCommand('copy'); }
    toast('اتنسخ ✓', 'ok');
  }));
  content.querySelectorAll('[data-export]').forEach(b => b.addEventListener('click', () => {
    const a = b.dataset.export;
    if (a === 'rotate' && !confirm('الرابط القديم هيبطل يشتغل فوراً، ولازم تحط الجديد في Target. تكمّل؟')) return;
    if (a === 'disable' && !confirm('تقفل الرابط؟ Target مش هيقدر يسحب موكلين تاني.')) return;
    run(b, () => post('/api/integrations/export', { action: a }), a === 'disable' ? 'الرابط اتقفل' : 'الرابط جاهز — انسخه وحطه في Target');
  }));
  content.querySelector('#ix-key-save')?.addEventListener('click', e => {
    const key = content.querySelector('#ix-key').value.trim();
    if (!key) return toast('حط المفتاح الأول', 'bad');
    run(e.target, () => post('/api/integrations/target', { api_key: key }), 'اتربط مع Target ✓');
  });
  content.querySelector('#ix-push')?.addEventListener('change', e =>
    run(null, () => post('/api/integrations/target', { push_clients: e.target.checked }), 'اتحفظ ✓'));
  content.querySelector('#ix-test')?.addEventListener('click', async e => {
    e.target.disabled = true;
    try {
      const r = await post('/api/integrations/target/test');
      toast(`الربط شغال ✓${r.org_name ? ' — ' + r.org_name : ''}${r.scope === 'read' ? ' (بس المفتاح قراية بس — مش هيقدر يبعت موكلين)' : ''}`, r.scope === 'read' ? 'bad' : 'ok');
    } catch (err) { toast(err.message, 'bad'); }
    e.target.disabled = false;
  });
  content.querySelector('#ix-remove')?.addEventListener('click', e => {
    if (!confirm('تفك الربط مع Target؟ الموكلين الجداد مش هيتبعتوا هناك تاني.')) return;
    run(e.target, () => post('/api/integrations/target', null, 'DELETE'), 'اتفك الربط');
  });
  content.querySelector('#ix-push-all')?.addEventListener('click', async e => {
    if (!confirm('هنبعت كل الموكلين الموجودين لـ Target (اللي رقمه موجود هناك هيتحدّث مش هيتكرر). تكمّل؟')) return;
    const btn = e.target, prog = content.querySelector('#ix-push-progress');
    btn.disabled = true;
    let after = 0, pushed = 0, failed = 0, lastErr = null;
    try {
      for (let i = 0; i < 1000; i++) {
        const r = await post('/api/integrations/target/push-all', { after_id: after });
        pushed += r.pushed; failed += r.failed; after = r.next_after_id; if (r.error) lastErr = r.error;
        prog.textContent = `اتبعت ${pushed}${failed ? ` — فشل ${failed}` : ''}…`;
        if (r.done) break;
      }
      prog.textContent = `خلصنا: اتبعت ${pushed} موكل${failed ? ` — فشل ${failed} (${lastErr})` : ''}`;
      toast(failed ? 'خلص مع شوية مشاكل' : 'كل الموكلين اتبعتوا لـ Target ✓', failed ? 'bad' : 'ok');
    } catch (err) { prog.textContent = ''; toast(err.message, 'bad'); }
    btn.disabled = false;
  });
  content.querySelector('#ix-wh-save')?.addEventListener('click', e => {
    const secret = content.querySelector('#ix-wh-secret').value.trim();
    run(e.target, () => post('/api/integrations/webhook', secret ? { secret } : {}),
      secret ? 'اتحفظ مفتاح التوقيع — الاستقبال شغال' : 'الرابط جاهز — حطه في Target وهات مفتاح التوقيع');
  });
  content.querySelector('#ix-wh-toggle')?.addEventListener('click', e =>
    run(e.target, () => post('/api/integrations/webhook', { enabled: !wh.enabled }), wh.enabled ? 'الاستقبال وقف' : 'الاستقبال شغال'));
  content.querySelector('#ix-wh-rotate')?.addEventListener('click', e => {
    if (!confirm('الرابط القديم هيبطل، ولازم تحط الجديد في Target. تكمّل؟')) return;
    run(e.target, () => post('/api/integrations/webhook', { rotate_url: true }), 'الرابط اتغيّر — حط الجديد في Target');
  });
  content.querySelectorAll('.ix-ev').forEach(cb => cb.addEventListener('change', () => {
    const events = [...content.querySelectorAll('.ix-ev:checked')].map(x => x.value);
    if (!events.length) { cb.checked = true; return toast('اختار حدث واحد على الأقل', 'bad'); }
    run(null, () => post('/api/integrations/webhook', { events }), 'اتحفظ ✓');
  }));
}

// ============================================================
// التخزين: مكان حفظ المستندات (سحابة / كمبيوتر المكتب) + إعداد الجهاز ده
// ============================================================
async function renderStorageTab(content, settings, isAdmin, reload) {
  const supported = deviceSupported();
  const root = supported ? await getRootFolder() : null;
  let usage = null;
  try { usage = await apiJson('/api/subscription/usage', { skipCache: true }); } catch {}
  const mode = settings.doc_storage_default || 'cloud';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  content.innerHTML = `
    <div class="card">
      <h3>💾 مكان حفظ المستندات</h3>
      <p class="meta" style="line-height:1.8;margin:0 0 12px">
        تقدر تحفظ مستندات القضايا على <strong>السحابة</strong> (بتبان على كل الأجهزة) أو في <strong>فولدر على كمبيوتر المكتب</strong>
        (مش بتتحسب من مساحة باقتك). ووقت الرفع تقدر تغيّر المكان لكل ملف.
      </p>
      <div class="att-storage">
        <label class="att-opt"><input type="radio" name="st-default" value="cloud" ${mode === 'cloud' ? 'checked' : ''} ${isAdmin ? '' : 'disabled'}>
          <span>☁️ <strong>السحابة (افتراضي)</strong><br><span class="meta" style="margin:0">بتبان من أي جهاز ومن بوابة الموكل والتحليل الذكي — بتتحسب من مساحة الباقة.</span></span></label>
        <label class="att-opt"><input type="radio" name="st-default" value="device" ${mode === 'device' ? 'checked' : ''} ${isAdmin ? '' : 'disabled'}>
          <span>💻 <strong>كمبيوتر المكتب</strong><br><span class="meta" style="margin:0">الملف بيفضل في فولدر على الجهاز اللي اترفع منه. مش بيبان على الموبايل أو أجهزة تانية، والتحليل الذكي مش بيقدر يقراه، <strong>والنسخ الاحتياطي مسؤولية المكتب</strong>.</span></span></label>
      </div>
      ${isAdmin ? `<button class="btn btn-primary" id="st-save" style="margin-top:12px">حفظ</button>` : '<div class="meta" style="margin-top:8px">تغيير الإعداد ده لمالك المكتب.</div>'}
      ${usage?.storage_mb != null || usage?.usage?.storage_mb != null ? `<div class="meta" style="margin-top:10px">المساحة المستخدمة على السحابة: ${esc(usage.storage_mb ?? usage.usage?.storage_mb)} ميجا</div>` : ''}
    </div>

    <div class="card">
      <h3>💻 الجهاز ده</h3>
      ${supported ? `
        <div class="row">
          <div><label>اسم الجهاز (بيظهر جنب الملفات)</label><input id="st-label" value="${esc(getDeviceLabel())}" placeholder="كمبيوتر المكتب"></div>
          <div><label>فولدر المستندات</label>
            <div style="display:flex;gap:8px;align-items:center;margin-top:4px">
              <strong>${root ? '📁 ' + esc(root.name) : '— لسه ما اتختارش —'}</strong>
              <button class="btn btn-ghost btn-sm" id="st-pick">${root ? 'تغيير الفولدر' : 'اختيار فولدر'}</button>
            </div>
          </div>
        </div>
        <button class="btn btn-ghost" id="st-label-save" style="margin-top:8px">حفظ اسم الجهاز</button>
        <p class="meta" style="margin:10px 0 0;line-height:1.8">جوه الفولدر ده الملفات بتتنظم لوحدها: <code>قضية 1234-2026 / توكيل / الملف.pdf</code>.
        المتصفح هيطلب إذن الوصول للفولدر أول مرة في كل جلسة.</p>`
      : `<div class="warn" style="line-height:1.8">الحفظ على الكمبيوتر متاح على <strong>جوجل كروم</strong> أو <strong>مايكروسوفت إيدج</strong> على الكمبيوتر بس.
        على الموبايل أو المتصفحات التانية المستندات بتتحفظ على السحابة.</div>`}
    </div>`;

  content.querySelector('#st-save')?.addEventListener('click', async () => {
    const v = content.querySelector('input[name="st-default"]:checked')?.value;
    try {
      await apiJson('/api/settings', { method: 'PATCH', body: JSON.stringify({ doc_storage_default: v }) });
      toast('اتحفظ مكان الحفظ الافتراضي ✓', 'ok');
    } catch (e) { toast(e.message, 'bad'); }
  });
  content.querySelector('#st-pick')?.addEventListener('click', async () => {
    try { await pickRootFolder(); toast('اتختار الفولدر ✓', 'ok'); reload(); }
    catch (e) { if (e?.name !== 'AbortError') toast(e.message, 'bad'); }
  });
  content.querySelector('#st-label-save')?.addEventListener('click', () => {
    setDeviceLabel(content.querySelector('#st-label').value);
    toast('اتحفظ اسم الجهاز ✓', 'ok');
  });
}

let currentTab = 'office';

export async function render(host) {
  // فتح تبويب معيّن (مثلاً من زرار الإعدادات في قايمة الإشعارات)
  try { const t = sessionStorage.getItem('mowakkil_settings_tab'); if (t) { currentTab = t; sessionStorage.removeItem('mowakkil_settings_tab'); } } catch {}
  const isAdmin = can('settings.manage'); // المالك والشريك (والأدوار المخصصة اللي معاها الصلاحية)

  host.innerHTML = `
    <div class="app-top">
      <h2>⚙️ الإعدادات</h2>
    </div>

    <div class="settings-layout">
      <aside class="settings-sidebar">
        <button class="settings-tab ${currentTab === 'office' ? 'active' : ''}" data-tab="office">
          <span>🏢</span> المكتب
        </button>
        <button class="settings-tab ${currentTab === 'account' ? 'active' : ''}" data-tab="account">
          <span>👤</span> حسابي
        </button>
        <button class="settings-tab ${currentTab === 'accounting' ? 'active' : ''}" data-tab="accounting">
          <span>💰</span> المحاسبة
        </button>
        <button class="settings-tab ${currentTab === 'notifications' ? 'active' : ''}" data-tab="notifications">
          <span>🔔</span> الإشعارات
        </button>
        <button class="settings-tab ${currentTab === 'appearance' ? 'active' : ''}" data-tab="appearance">
          <span>🎨</span> المظهر
        </button>
        <button class="settings-tab ${currentTab === 'plan' ? 'active' : ''}" data-tab="plan">
          <span>💎</span> الباقة
        </button>
        <button class="settings-tab ${currentTab === 'storage' ? 'active' : ''}" data-tab="storage">
          <span>💾</span> التخزين
        </button>
        <button class="settings-tab ${currentTab === 'whatsapp' ? 'active' : ''}" data-tab="whatsapp">
          <span>💬</span> رسايل واتساب
        </button>
        <button class="settings-tab ${currentTab === 'privacy' ? 'active' : ''}" data-tab="privacy">
          <span>🔒</span> الخصوصية
        </button>
        <button class="settings-tab ${currentTab === 'advanced' ? 'active' : ''}" data-tab="advanced">
          <span>⚡</span> متقدم
        </button>
        ${getRole() === 'admin' ? `<button class="settings-tab ${currentTab === 'audit' ? 'active' : ''}" data-tab="audit">
          <span>📜</span> سجل الحركات
        </button>` : ''}
      </aside>

      <div class="settings-content" id="settings-content">
        <div style="text-align:center;padding:60px;color:var(--text-soft)">
          جاري التحميل...
        </div>
      </div>
    </div>
  `;

  // Event delegation
  host.querySelectorAll('.settings-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      currentTab = btn.dataset.tab;
      host.querySelectorAll('.settings-tab').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      loadTab(host, currentTab, isAdmin);
    });
  });

  // تحميل التاب الأول
  loadTab(host, currentTab, isAdmin);
}

async function loadTab(host, tab, isAdmin) {
  const content = host.querySelector('#settings-content');
  content.innerHTML = `<div style="text-align:center;padding:40px;color:var(--text-soft)">جاري التحميل...</div>`;

  try {
    const settings = await apiJson('/api/settings');

    if (tab === 'office')             content.innerHTML = renderOfficeTab(settings, isAdmin);
    else if (tab === 'account')       content.innerHTML = renderAccountTab(isAdmin);
    else if (tab === 'accounting')    content.innerHTML = renderAccountingTab(settings, isAdmin);
    else if (tab === 'notifications') {
      await renderNotifTab(content, settings, isAdmin, () => loadTab(host, 'notifications', isAdmin));
      return;
    }
    else if (tab === 'appearance')    content.innerHTML = renderAppearanceTab();
    else if (tab === 'plan')          content.innerHTML = await renderPlanTab();
    else if (tab === 'storage') {
      await renderStorageTab(content, settings, isAdmin, () => loadTab(host, 'storage', isAdmin));
      return;
    }
    else if (tab === 'whatsapp') {
      renderWhatsAppTab(content, settings, isAdmin, () => loadTab(host, 'whatsapp', isAdmin));
      return;
    }
    else if (tab === 'integrations') {
      await renderIntegrationsTab(content, isAdmin, () => loadTab(host, 'integrations', isAdmin));
      return;
    }
    else if (tab === 'privacy') {
      const p = await apiJson('/api/settings/ai-privacy', { skipCache: true }).catch(() => ({ mode: 'balanced' }));
      content.innerHTML = `
        <div class="card">
          <h3>🔒 خصوصية الذكاء الاصطناعي لبيانات الموكلين</h3>
          <p class="meta" style="line-height:1.8;margin:0 0 14px">
            ده بيحدد إزاي مستندات ووقائع الموكلين بتتعالج لما تستخدم التحليل الذكي أو الشات بملف أو توليد المستندات.
            الأسئلة القانونية العامة مش بتتأثر. وفي كل الأحوال: أي مادة قانونية بيذكرها الذكاء الاصطناعي بتتراجع آلياً على قاعدة المواد.
          </p>
          ${pickerHTML(p.mode, { isAdmin, acceptedAt: p.accepted_at })}
        </div>`;
      bindPicker(content, { onSaved: () => loadTab(host, 'privacy', isAdmin) });
      return;
    }
    else if (tab === 'advanced')      content.innerHTML = renderAdvancedTab(isAdmin);
    else if (tab === 'audit') {
      await renderAuditTab(content);
      return;
    }

    bindTabEvents(host, tab, settings);
  } catch (e) {
    content.innerHTML = `<div class="card" style="color:var(--danger)">خطأ: ${e.message}</div>`;
  }
}

// ============================================================
// 1. تبويب المكتب
// ============================================================
function renderOfficeTab(s, isAdmin) {
  const c = (s.country || 'EG').toUpperCase();
  const org = s.org_type === 'company' ? 'company' : 'firm';
  return `
    <div class="card" data-no-org>
      <h3>🏷️ نوع الحساب</h3>
      <div class="meta" style="margin:0 0 10px">بيحدد الكلمات والقوايم في النظام كله. التغيير مش بيمسح أي بيانات — قضاياك وكل حاجة بتفضل زي ما هي.</div>
      <div class="country-pick org-pick" role="radiogroup" aria-label="نوع الحساب">
        <button type="button" class="country-opt org-opt ${org === 'firm' ? 'active' : ''}" role="radio" aria-checked="${org === 'firm'}" data-set-org="firm" ${!isAdmin ? 'disabled' : ''}><span class="cf">⚖️</span> محامي / مكتب محاماة</button>
        <button type="button" class="country-opt org-opt ${org === 'company' ? 'active' : ''}" role="radio" aria-checked="${org === 'company'}" data-set-org="company" ${!isAdmin ? 'disabled' : ''}><span class="cf">🏢</span> شركة (إدارة قانونية)</button>
      </div>
      <div class="form-grid" data-company-only style="margin-top:12px">
        <div class="form-row">
          <label class="label" for="s-org-size">حجم الفريق القانوني</label>
          <select class="input" id="s-org-size" ${!isAdmin ? 'disabled' : ''}>
            ${Object.entries(ORG_SIZES).map(([k, l]) => `<option value="${k}" ${s.org_size === k ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </div>
        <div class="form-row">
          <label class="label" for="s-sector">مجال الشركة</label>
          <select class="input" id="s-sector" ${!isAdmin ? 'disabled' : ''}>
            ${Object.entries(SECTORS).map(([k, l]) => `<option value="${k}" ${(s.sector || 'other') === k ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </div>
      </div>
      ${isAdmin ? '<button class="btn btn-ghost btn-sm" data-company-only id="save-org-details" style="margin-top:8px">💾 حفظ الحجم والمجال</button>' : '<div class="meta" style="margin-top:8px">مالك الحساب بس اللي يقدر يغيّر نوعه.</div>'}
    </div>

    ${org === 'company' ? `<div class="card" data-company-only id="ap-card">
      <h3>✅ مستويات اعتماد العقود</h3>
      <div class="meta" style="margin:0 0 6px;line-height:1.8">العادي: العقد بيتعتمد مرة واحدة من مالك الحساب أو الشريك. لو شركتك محتاجة أكتر من توقيع (مثلاً: المستشار القانوني ← مدير الإدارة القانونية ← المدير المالي)، حدد المستويات هنا بالترتيب (لحد 3).
        كل مستوى بيعتمده المسؤول عنه بس (ومالك الحساب يقدر يعتمد بداله)، ولو العقد رجع للمراجعة الاعتمادات بتبدأ من الأول. المسؤول لازم يكون عنده صلاحية تعديل القضايا.</div>
      <div id="ap-rows"></div>
      ${isAdmin ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        <button class="btn btn-ghost btn-sm" id="ap-add">➕ مستوى</button>
        <button class="btn btn-primary btn-sm" id="ap-save">💾 حفظ المستويات</button>
      </div>` : '<div class="meta" style="margin-top:8px">مالك الحساب بس اللي يقدر يغيّر المستويات.</div>'}
    </div>` : ''}

    <div class="card">
      <h3>🌍 دولة المكتب</h3>
      <div class="meta" style="margin:0 0 10px">بتحدد العملة والضريبة والتوقيت، والتواريخ (في السعودية هجري وميلادي)، والمحاكم ودرجات التقاضي وأنواع القضايا، والقوانين اللي الذكاء الاصطناعي بيجاوب بيها.</div>
      <div class="country-pick" role="radiogroup" aria-label="دولة المكتب">
        <button type="button" class="country-opt ${c === 'EG' ? 'active' : ''}" role="radio" aria-checked="${c === 'EG'}" data-set-country="EG" ${!isAdmin ? 'disabled' : ''}><span class="cf">🇪🇬</span> مصر</button>
        <button type="button" class="country-opt ${c === 'SA' ? 'active' : ''}" role="radio" aria-checked="${c === 'SA'}" data-set-country="SA" ${!isAdmin ? 'disabled' : ''}><span class="cf">🇸🇦</span> السعودية</button>
      </div>
      ${!isAdmin ? '<div class="meta" style="margin-top:8px">مالك المكتب بس اللي يقدر يغيّر الدولة.</div>' : ''}
      <div style="margin-top:16px">
        <strong>📅 عرض التاريخ في النظام</strong>
        <div class="meta" style="margin:4px 0 8px">في كل الشاشات: الأجندة والجلسات والقوايم وخانات إدخال التاريخ ورسايل واتساب. (التواريخ بتتحفظ زي ما هي — ده بيغيّر طريقة العرض بس)</div>
        <div class="date-mode-pick" role="radiogroup" aria-label="عرض التاريخ">
          ${[['hijri', '🌙 هجري'], ['gregorian', '📆 ميلادي'], ['both', '🌙📆 هجري وميلادي']].map(([k, l]) => {
            const cur = s.date_format || (c === 'SA' ? 'hijri' : 'gregorian');
            return `<button type="button" class="country-opt ${cur === k ? 'active' : ''}" role="radio" aria-checked="${cur === k}" data-set-date="${k}" ${!isAdmin ? 'disabled' : ''}>${l}</button>`;
          }).join('')}
        </div>
      </div>
    </div>

    <div class="card">
      <h3>🏢 معلومات المكتب</h3>
      <div class="form-grid">
        <div class="form-row">
          <label class="label">اسم المكتب (عربي)</label>
          <input class="input" id="s-office-name-ar" value="${escapeHtml(s.office_name_ar || '')}" ${!isAdmin ? 'disabled' : ''}>
        </div>
        <div class="form-row">
          <label class="label">اسم المكتب (إنجليزي)</label>
          <input class="input" id="s-office-name-en" value="${escapeHtml(s.office_name_en || '')}" dir="ltr" ${!isAdmin ? 'disabled' : ''}>
        </div>
        <div class="form-row" style="grid-column:1/-1">
          <label class="label">شعار المكتب (رابط)</label>
          <input class="input" id="s-logo" value="${escapeHtml(s.logo || '')}" dir="ltr" placeholder="https://..." ${!isAdmin ? 'disabled' : ''}>
        </div>
        <div class="form-row">
          <label class="label">رقم التليفون</label>
          <input class="input" id="s-phone" value="${escapeHtml(s.phone || '')}" dir="ltr" ${!isAdmin ? 'disabled' : ''}>
        </div>
        <div class="form-row">
          <label class="label">البريد الإلكتروني</label>
          <input class="input" id="s-email" value="${escapeHtml(s.email || '')}" dir="ltr" type="email" ${!isAdmin ? 'disabled' : ''}>
        </div>
        <div class="form-row">
          <label class="label">الموقع الإلكتروني</label>
          <input class="input" id="s-website" value="${escapeHtml(s.website || '')}" dir="ltr" ${!isAdmin ? 'disabled' : ''}>
        </div>
        <div class="form-row">
          <label class="label">الرقم الضريبي</label>
          <input class="input" id="s-tax" value="${escapeHtml(s.tax_number || '')}" dir="ltr" ${!isAdmin ? 'disabled' : ''}>
        </div>
        <div class="form-row">
          <label class="label">السجل التجاري</label>
          <input class="input" id="s-cr" value="${escapeHtml(s.commercial_register || '')}" dir="ltr" ${!isAdmin ? 'disabled' : ''}>
        </div>
        <div class="form-row" style="grid-column:1/-1">
          <label class="label">العنوان</label>
          <textarea class="input" id="s-address" rows="2" ${!isAdmin ? 'disabled' : ''}>${escapeHtml(s.address || '')}</textarea>
        </div>
      </div>
      ${isAdmin ? `
        <button class="btn btn-primary" id="save-office" style="margin-top:16px">
          💾 حفظ معلومات المكتب
        </button>
        <div id="s-office-status" class="status" style="margin-top:12px"></div>
      ` : `
        <div style="margin-top:12px;color:var(--text-muted);font-size:13px">
          ℹ️ التعديل متاح للمسؤول فقط
        </div>
      `}
    </div>
  `;
}

// ============================================================
// 2. تبويب الحساب
// ============================================================
function renderAccountTab(isAdmin) {
  return `
    <div class="card">
      <h3>👤 بياناتي</h3>
      <div class="form-grid">
        <div class="form-row">
          <label class="label">الاسم</label>
          <input class="input" id="s-acc-name">
        </div>
        <div class="form-row">
          <label class="label">البريد الإلكتروني</label>
          <input class="input" id="s-acc-email" type="email" dir="ltr">
        </div>
      </div>
      <button class="btn btn-primary" id="save-account" style="margin-top:16px">
        💾 حفظ البيانات
      </button>
      <div id="s-acc-status" class="status" style="margin-top:12px"></div>
    </div>

    <div class="card" style="margin-top:16px">
      <h3>🔒 تغيير كلمة المرور</h3>
      <div class="form-grid">
        <div class="form-row">
          <label class="label">كلمة المرور الحالية</label>
          <input class="input" id="s-pw-old" type="password">
        </div>
        <div class="form-row">
          <label class="label">كلمة المرور الجديدة (8 حروف على الأقل)</label>
          <input class="input" id="s-pw-new" type="password">
        </div>
      </div>
      <button class="btn btn-primary" id="save-pw" style="margin-top:16px">
        🔒 تغيير كلمة المرور
      </button>
      <button class="btn btn-ghost" id="logout-all" style="margin-top:16px">
        🚪 خروج من كل الأجهزة التانية
      </button>
      <p class="meta" style="margin:8px 0 0">لو حسيت إن حد تاني داخل على حسابك: اكتب كلمة المرور الحالية فوق ودوس «خروج من كل الأجهزة التانية». تغيير كلمة المرور كمان بيخرّج كل الأجهزة التانية.</p>
      <div id="s-pw-status" class="status" style="margin-top:12px"></div>
    </div>

    ${isAdmin ? `
      <div class="card" style="margin-top:16px">
        <h3>➕ إضافة محامٍ جديد</h3>
        <div class="form-grid">
          <div class="form-row">
            <label class="label">الاسم الكامل</label>
            <input class="input" id="s-new-name">
          </div>
          <div class="form-row">
            <label class="label">البريد الإلكتروني</label>
            <input class="input" id="s-new-email" type="email" dir="ltr">
          </div>
          <div class="form-row">
            <label class="label">كلمة المرور المبدئية</label>
            <input class="input" id="s-new-pass" type="password">
          </div>
        </div>
        <button class="btn btn-primary" id="create-user" style="margin-top:16px">
          ➕ إنشاء الحساب
        </button>
        <div id="s-new-status" class="status" style="margin-top:12px"></div>
      </div>
    ` : ''}
  `;
}

// ============================================================
// 3. تبويب المحاسبة
// ============================================================
function renderAccountingTab(s, isAdmin) {
  return `
    <div class="card">
      <h3>💰 إعدادات المحاسبة</h3>
      <div class="form-grid">
        <div class="form-row">
          <label class="label">العملة</label>
          <select class="input" id="s-currency" ${!isAdmin ? 'disabled' : ''}>
            <option value="EGP" ${s.currency === 'EGP' ? 'selected' : ''}>جنيه مصري (EGP)</option>
            <option value="SAR" ${s.currency === 'SAR' ? 'selected' : ''}>ريال سعودي (SAR)</option>
            <option value="AED" ${s.currency === 'AED' ? 'selected' : ''}>درهم إماراتي (AED)</option>
            <option value="USD" ${s.currency === 'USD' ? 'selected' : ''}>دولار أمريكي (USD)</option>
          </select>
        </div>
        <div class="form-row">
          <label class="label">نسبة ضريبة القيمة المضافة %</label>
          <input class="input" id="s-vat" type="number" min="0" max="100" step="0.1" value="${s.vat_rate || 0}" ${!isAdmin ? 'disabled' : ''}>
        </div>
        <div class="form-row">
          <label class="label">بادئة رقم الفاتورة</label>
          <input class="input" id="s-inv-prefix" value="${escapeHtml(s.invoice_prefix || '')}" placeholder="مثال: INV-" dir="ltr" ${!isAdmin ? 'disabled' : ''}>
        </div>
        <div class="form-row">
          <label class="label">بداية السنة المالية (شهر)</label>
          <select class="input" id="s-fiscal" ${!isAdmin ? 'disabled' : ''}>
            ${[1,2,3,4,5,6,7,8,9,10,11,12].map(m => `
              <option value="${m}" ${s.fiscal_year_start === m ? 'selected' : ''}>${m}</option>
            `).join('')}
          </select>
        </div>
        <div class="form-row" style="grid-column:1/-1">
          <label class="label">شروط الدفع الافتراضية (للفواتير)</label>
          <textarea class="input" id="s-inv-terms" rows="2" ${!isAdmin ? 'disabled' : ''}>${escapeHtml(s.invoice_terms || '')}</textarea>
        </div>
      </div>
      ${isAdmin ? `
        <button class="btn btn-primary" id="save-accounting" style="margin-top:16px">
          💾 حفظ إعدادات المحاسبة
        </button>
        <div id="s-acc2-status" class="status" style="margin-top:12px"></div>
      ` : ''}
    </div>
  `;
}

// ============================================================
// 4. تبويب الإشعارات
//    - على الجهاز ده (لكل مستخدم): إشعارات الجهاز + الصوت + إشعار تجريبي
//    - إشعارات المكتب (المدير بيعدّل): أنواع الإشعارات اللي بتتعمل + ميعاد تذكير الجلسات
// ============================================================
const NOTIF_GROUPS = [
  { key: 'notif_sessions', perm: 'agenda.view', icon: '⚖️', label: 'الجلسات', desc: 'تذكير قبل كل جلسة (بالساعة لو متسجلة)، وإشعار لما جلسة جديدة تتضاف.', extra: 'reminder' },
  { key: 'notif_events',   perm: 'agenda.view',   icon: '🗓️', label: 'مواعيد الأجندة', desc: 'الموعد النهائي/ميعاد الطعن: قبله بـ 3 أيام وبيوم ويومها. الاجتماع والاستشارة والإجراء: قبلها بيوم ويومها.' },
  { key: 'notif_tasks',    perm: 'tasks.view',    icon: '✅', label: 'المهام', desc: 'المهام المستحقة النهارده، ولما مهمة تتسند لحد.' },
  { key: 'notif_fees',     perm: 'fees.view',     icon: '💰', label: 'الأتعاب المتأخرة', desc: 'لما أتعاب تعدّي ميعادها بأسبوع، وبيتكرر كل أسبوع لحد ما تتدفع.' },
  { key: 'notif_payments', perm: 'fees.view', icon: '💵', label: 'التحصيل والفواتير', desc: 'دفعة جديدة اتسجلت أو فاتورة جديدة اتعملت.' },
  { key: 'notif_cases',    perm: 'cases.view',    icon: '📁', label: 'القضايا الجديدة', desc: 'لما قضية جديدة تتضاف للمكتب.' },
  { key: 'notif_clients',  perm: 'clients.view',  icon: '👤', label: 'الموكلين الجدد', desc: 'لما موكل جديد يتضاف.' },
];

async function renderNotifTab(content, s, isAdmin, reload) {
  const notif = await import('../notifications.js');
  const support = notif.deviceSupport();
  const officeOn = (k) => s[k] === undefined || s[k] === null ? true : Number(s[k]) === 1;
  const lead = Number(s.session_reminder_days ?? 1);
  const leadOpts = [[0, 'يوم الجلسة الصبح'], [1, 'قبلها بيوم'], [2, 'قبلها بيومين'], [3, 'قبلها بـ 3 أيام'], [7, 'قبلها بأسبوع']];

  // إعداداتي أنا (من السيرفر) — لو فشلت نكمّل بالافتراضي
  let mine = { muted: [], quiet_hours: true, quiet_from: 22, quiet_to: 7, remind_hour: 7, push: { configured: false, devices: 0 } };
  try { mine = { ...mine, ...(await notif.getMyNotifPrefs()) }; } catch {}
  const muted = new Set(mine.muted || []);
  const pushOk = notif.pushSupported() && mine.push?.configured;
  const dev = notif.deviceEnabled() && support === 'granted';
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone;
  const myGroups = NOTIF_GROUPS.filter(g => can(g.perm));

  const sw = (id, checked, disabled = false) => `
    <span class="nt-switch"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}><span class="nt-slider" aria-hidden="true"></span></span>`;

  const deviceDesc = support === 'unsupported'
    ? (isIOS && !standalone ? 'على الآيفون: افتح مُوكِّل من Safari ← زرار المشاركة ← «إضافة للشاشة الرئيسية»، وبعدين افتحه من الأيقونة وفعّل من هنا.' : 'المتصفح ده مش بيدعم إشعارات الجهاز.')
    : support === 'denied' ? '⚠️ المتصفح مانع الإشعارات للموقع — اسمح بيها من علامة القفل جنب عنوان الموقع وبعدين فعّلها هنا.'
    : pushOk ? 'توصلك على الموبايل أو الكمبيوتر حتى والتطبيق مقفول.'
    : 'توصلك والتطبيق مفتوح (حتى لو في الخلفية).';

  content.innerHTML = `
    <div class="card nt-card">
      <div class="nt-head">
        <div>
          <h3>📱 على الجهاز ده</h3>
          <p class="meta">فعّلها على كل جهاز بتستخدمه (الموبايل والكمبيوتر).</p>
        </div>
        <button class="btn btn-ghost btn-sm" id="nt-test">📨 ابعت إشعار تجريبي</button>
      </div>
      <label class="nt-row" for="nt-device">
        <div class="nt-row-ic">🔔</div>
        <div class="nt-row-body">
          <div class="nt-row-title">إشعارات على الجهاز</div>
          <div class="nt-row-desc" id="nt-device-desc">${deviceDesc}</div>
        </div>
        ${sw('nt-device', dev, support === 'unsupported')}
      </label>
      <label class="nt-row" for="nt-sound">
        <div class="nt-row-ic">🔊</div>
        <div class="nt-row-body">
          <div class="nt-row-title">صوت والتطبيق مفتوح</div>
          <div class="nt-row-desc">نغمة خفيفة لما يوصل إشعار جديد وانت شغال.</div>
        </div>
        ${sw('nt-sound', notif.soundEnabled())}
      </label>
    </div>

    <div class="card nt-card">
      <div class="nt-head">
        <div>
          <h3>🙋 إشعاراتي</h3>
          <p class="meta">اختار اللي يوصلك انت بس — مش بيأثر على باقي الفريق. بيتحفظ لوحده.</p>
        </div>
        <span class="nt-saved" id="nt-my-saved" role="status" aria-live="polite"></span>
      </div>
      ${myGroups.map(g => {
        const off = !officeOn(g.key);
        return `
        <div class="nt-row ${off || muted.has(g.key) ? 'off' : ''}" data-my-row="${g.key}">
          <div class="nt-row-ic">${g.icon}</div>
          <div class="nt-row-body">
            <label class="nt-row-title" for="nt-my-${g.key}">${g.label}</label>
            <div class="nt-row-desc">${off ? 'مقفولة للمكتب كله من إعدادات المكتب.' : g.desc}</div>
          </div>
          ${sw('nt-my-' + g.key, !off && !muted.has(g.key), off)}
        </div>`;
      }).join('')}
      <div class="nt-row">
        <div class="nt-row-ic">⏰</div>
        <div class="nt-row-body">
          <label class="nt-row-title" for="nt-remind">ميعاد تذكيرات اليوم</label>
          <div class="nt-row-desc">تذكير الجلسات والمهام المستحقة والمواعيد والأتعاب المتأخرة بيوصلك على الجهاز الساعة دي كل يوم. باقي الإشعارات (قضية جديدة، مهمة اتكلفت بيها…) بتوصل في لحظتها.</div>
          <div class="nt-extra">
            <select id="nt-remind" class="input">
              ${[4, 5, 6, 7, 8, 9, 10, 11, 12].map(h => `<option value="${h}" ${h === Number(mine.remind_hour ?? 7) ? 'selected' : ''}>${hourLabel(h)}</option>`).join('')}
            </select>
          </div>
        </div>
      </div>
      <div class="nt-row ${mine.quiet_hours === false ? 'off' : ''}" id="nt-quiet-row">
        <div class="nt-row-ic">🌙</div>
        <div class="nt-row-body">
          <label class="nt-row-title" for="nt-quiet">ساعات الهدوء</label>
          <div class="nt-row-desc">في الوقت ده الإشعارات مش بترن على الجهاز — بتستنى وتوصلك مع بعض أول ما يخلص. اقفلها لو عاوز كل حاجة توصل في لحظتها حتى بالليل.</div>
          <div class="nt-extra">
            <label for="nt-qfrom">من</label>
            <select id="nt-qfrom" class="input" ${mine.quiet_hours === false ? 'disabled' : ''}>
              ${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === Number(mine.quiet_from ?? 22) ? 'selected' : ''}>${hourLabel(h)}</option>`).join('')}
            </select>
            <label for="nt-qto">لـ</label>
            <select id="nt-qto" class="input" ${mine.quiet_hours === false ? 'disabled' : ''}>
              ${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === Number(mine.quiet_to ?? 7) ? 'selected' : ''}>${hourLabel(h)}</option>`).join('')}
            </select>
          </div>
        </div>
        ${sw('nt-quiet', mine.quiet_hours !== false)}
      </div>
    </div>

    ${isAdmin ? `
    <div class="card nt-card">
      <div class="nt-head">
        <div>
          <h3>🏢 إشعارات المكتب</h3>
          <p class="meta">للفريق كله: الأنواع اللي بتتعمل أصلاً. كل واحد بيشوف بس اللي من حقه حسب صلاحياته، والتذكيرات بتتعمل كل يوم الصبح بدري.</p>
        </div>
        <span class="nt-saved" id="nt-saved" role="status" aria-live="polite"></span>
      </div>
      ${NOTIF_GROUPS.map(g => `
        <div class="nt-row ${officeOn(g.key) ? '' : 'off'}" data-row="${g.key}">
          <div class="nt-row-ic">${g.icon}</div>
          <div class="nt-row-body">
            <label class="nt-row-title" for="nt-${g.key}">${g.label}</label>
            <div class="nt-row-desc">${g.desc}</div>
            ${g.extra === 'reminder' ? `
              <div class="nt-extra">
                <label for="nt-lead">ميعاد التذكير:</label>
                <select id="nt-lead" class="input">
                  ${leadOpts.map(([v, l]) => `<option value="${v}" ${v === lead ? 'selected' : ''}>${l}</option>`).join('')}
                </select>
              </div>` : ''}
          </div>
          ${sw('nt-' + g.key, officeOn(g.key))}
        </div>`).join('')}
    </div>` : ''}
  `;

  const flasher = (el) => (txt, bad = false) => {
    if (!el) return;
    el.textContent = txt; el.className = 'nt-saved show' + (bad ? ' bad' : '');
    clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('show'), 2200);
  };
  const flash = flasher(content.querySelector('#nt-saved'));
  const flashMine = flasher(content.querySelector('#nt-my-saved'));

  // على الجهاز
  content.querySelector('#nt-device')?.addEventListener('change', async (e) => {
    const on = e.target.checked;
    e.target.disabled = true;
    try {
      const r = await notif.setDeviceEnabled(on);
      if (!on) toast('إشعارات الجهاز اتقفلت', 'ok');
      else if (r?.push) toast('✓ اتفعّلت — هتوصلك حتى والتطبيق مقفول', 'ok');
      else toast('✓ اتفعّلت — هتوصلك والتطبيق مفتوح', 'ok');
    } catch (err) { e.target.checked = false; toast('⚠️ ' + err.message, 'bad'); }
    finally { e.target.disabled = false; }
  });
  content.querySelector('#nt-sound')?.addEventListener('change', (e) => notif.setSoundEnabled(e.target.checked));
  content.querySelector('#nt-test')?.addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try {
      const r = await apiJson('/api/notifications/test', { method: 'POST' });
      const d = r?.data || r || {};
      toast(d.delivered ? `✓ اتبعت — هتلاقيه في الجرس وعلى ${d.delivered === 1 ? 'جهازك' : d.delivered + ' أجهزة'}` : '✓ اتبعت — هتلاقيه في الجرس فوق', 'ok');
      notif.updateBadge();
    } catch (err) { toast('⚠️ ' + err.message, 'bad'); }
    finally { setTimeout(() => { b.disabled = false; }, 1500); }
  });

  // إشعاراتي (لكل مستخدم)
  const saveMine = async (body) => {
    try {
      await apiJson('/api/notifications/prefs', { method: 'PATCH', body: JSON.stringify(body) });
      flashMine('✓ اتحفظ');
      notif.updateBadge();
      return true;
    } catch (err) { flashMine('⚠️ ' + err.message, true); return false; }
  };
  for (const g of myGroups) {
    content.querySelector('#nt-my-' + g.key)?.addEventListener('change', async (e) => {
      const v = e.target.checked;
      if (v) muted.delete(g.key); else muted.add(g.key);
      content.querySelector(`[data-my-row="${g.key}"]`)?.classList.toggle('off', !v);
      if (!(await saveMine({ muted: [...muted] }))) {
        e.target.checked = !v;
        if (v) muted.add(g.key); else muted.delete(g.key);
        content.querySelector(`[data-my-row="${g.key}"]`)?.classList.toggle('off', v);
      }
    });
  }
  const quietUi = (on) => {
    content.querySelector('#nt-quiet-row')?.classList.toggle('off', !on);
    for (const id of ['#nt-qfrom', '#nt-qto']) { const el = content.querySelector(id); if (el) el.disabled = !on; }
  };
  content.querySelector('#nt-quiet')?.addEventListener('change', async (e) => {
    quietUi(e.target.checked);
    if (!(await saveMine({ quiet_hours: e.target.checked }))) { e.target.checked = !e.target.checked; quietUi(e.target.checked); }
  });
  // المواعيد: لو الحفظ فشل نرجّع القيمة اللي كانت
  for (const [id, key] of [['#nt-remind', 'remind_hour'], ['#nt-qfrom', 'quiet_from'], ['#nt-qto', 'quiet_to']]) {
    const el = content.querySelector(id);
    if (!el) continue;
    let prev = el.value;
    el.addEventListener('change', async () => {
      if (await saveMine({ [key]: Number(el.value) })) prev = el.value; else el.value = prev;
    });
  }

  if (!isAdmin) return;
  const patch = async (body) => {
    try {
      await apiJson('/api/settings', { method: 'PATCH', body: JSON.stringify(body) });
      clearCache();
      flash('✓ اتحفظ');
      return true;
    } catch (e) { flash('⚠️ ' + e.message, true); return false; }
  };
  for (const g of NOTIF_GROUPS) {
    content.querySelector('#nt-' + g.key)?.addEventListener('change', async (e) => {
      const v = e.target.checked;
      content.querySelector(`[data-row="${g.key}"]`)?.classList.toggle('off', !v);
      if (!(await patch({ [g.key]: v ? 1 : 0 }))) { e.target.checked = !v; content.querySelector(`[data-row="${g.key}"]`)?.classList.toggle('off', v); return; }
      reload?.(); // "إشعاراتي" فوق تتحدث (المقفول للمكتب بيتقفل عند الكل)
    });
  }
  content.querySelector('#nt-lead')?.addEventListener('change', (e) => patch({ session_reminder_days: Number(e.target.value) }));
}

// ============================================================
// 5. تبويب المظهر
// ============================================================
function renderAppearanceTab() {
  const { theme, font } = getAppearance();
  const themeOpt = (v, label, desc) => `
    <button type="button" class="ap-opt ${theme === v ? 'active' : ''}" data-theme-opt="${v}" aria-pressed="${theme === v}">
      <span class="ap-prev ap-prev-${v}" aria-hidden="true"><i></i><b></b><b></b></span>
      <span class="ap-opt-label">${label}</span>
      <span class="ap-opt-desc">${desc}</span>
    </button>`;
  const fontOpt = (v, label, px) => `
    <button type="button" class="ap-seg ${font === v ? 'active' : ''}" data-font-opt="${v}" aria-pressed="${font === v}">
      <span class="ap-seg-a" style="font-size:${px}px">أ</span> ${label}
    </button>`;
  return `
    <div class="card nt-card">
      <div class="nt-head">
        <div>
          <h3>🎨 المظهر</h3>
          <p class="meta">بيتطبّق على طول، وبيتحفظ على الجهاز ده بس — كل واحد في الفريق يختار اللي يريّحه.</p>
        </div>
        <span class="nt-saved" id="ap-saved" role="status" aria-live="polite"></span>
      </div>
      <div class="ap-group-title">الوضع</div>
      <div class="ap-choices">
        ${themeOpt('light', 'نهاري', 'خلفية فاتحة')}
        ${themeOpt('dark', 'ليلي', 'مريح للعين بالليل')}
        ${themeOpt('auto', 'تلقائي', 'زي إعداد الجهاز')}
      </div>
      <div class="ap-group-title">حجم الخط</div>
      <div class="ap-segs" role="group" aria-label="حجم الخط">
        ${fontOpt('small', 'صغير', 13)}
        ${fontOpt('medium', 'متوسط', 16)}
        ${fontOpt('large', 'كبير', 19)}
      </div>
    </div>
  `;
}

function bindAppearanceTab(host) {
  const saved = host.querySelector('#ap-saved');
  const flash = () => {
    if (!saved) return;
    saved.textContent = '✓ اتطبّق'; saved.className = 'nt-saved show';
    clearTimeout(saved._t); saved._t = setTimeout(() => saved.classList.remove('show'), 1800);
  };
  const mark = (attr, v) => host.querySelectorAll(`[${attr}]`).forEach(b => {
    const on = b.getAttribute(attr) === v;
    b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on));
  });
  host.querySelectorAll('[data-theme-opt]').forEach(b => b.addEventListener('click', () => {
    const v = b.getAttribute('data-theme-opt'); setAppearance({ theme: v }); mark('data-theme-opt', v); flash();
  }));
  host.querySelectorAll('[data-font-opt]').forEach(b => b.addEventListener('click', () => {
    const v = b.getAttribute('data-font-opt'); setAppearance({ font: v }); mark('data-font-opt', v); flash();
  }));
}

// ============================================================
// 6. تبويب الباقة
// ============================================================
async function renderPlanTab() {
  try {
    const usage = await apiJson('/api/subscription/usage');
    if (!usage) {
      return `<div class="card">مفيش بيانات اشتراك</div>`;
    }

    const items = (usage.items || []).map(it => {
      const barColor = it.is_reached ? 'var(--danger)'
                     : it.is_warning ? 'var(--warning)'
                     : 'var(--primary)';

      return `
        <div class="usage-row">
          <div class="usage-label">${it.icon} ${escapeHtml(it.label)}</div>
          <div class="usage-bar">
            <div class="usage-fill" style="width:${it.percentage}%;background:${barColor}"></div>
          </div>
          <div class="usage-num">
            ${it.used} / ${it.display_limit}
            ${it.is_reached ? '<span style="color:var(--danger);margin-right:4px">⛔</span>' : ''}
            ${it.is_warning ? '<span style="color:var(--warning);margin-right:4px">⚠️</span>' : ''}
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="card">
        <h3>💎 الباقة الحالية</h3>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;flex-wrap:wrap;gap:12px">
          <div>
            <div style="font-size:12px;color:var(--text-soft);margin-bottom:4px">الباقة</div>
            <div style="font-size:22px;font-weight:800">${escapeHtml(usage.plan_name || usage.plan)}</div>
          </div>
          <a href="/pricing" class="btn btn-primary" style="text-decoration:none">
            💳 ترقية الباقة
          </a>
        </div>
      </div>

      <div class="card" style="margin-top:16px">
        <h3>📊 الاستخدام الحالي</h3>
        <p style="color:var(--text-soft);font-size:13px;margin-bottom:16px">
          تعرّف على استهلاكك الحالي من حدود باقتك
        </p>
        ${items}
      </div>

      <div class="card" style="margin-top:16px">
        <h3>ℹ️ ملاحظات</h3>
        <ul style="list-style:none;padding:0;margin:0;font-size:13.5px;line-height:1.8;color:var(--text-soft)">
          <li>✅ المسؤول الرئيسي <strong>مستثنى</strong> من حد المستخدمين</li>
          <li>⚠️ عند <strong>80%</strong> من أي حد، هتستلم إشعار تحذيري</li>
          <li>⛔ عند <strong>100%</strong>، مش هتقدر تضيف عناصر جديدة</li>
          <li>💎 الترقية بتزيد الحدود فورًا</li>
        </ul>
      </div>
    `;
  } catch (e) {
    return `<div class="card" style="color:var(--danger)">خطأ: ${escapeHtml(e.message)}</div>`;
  }
}

// ============================================================
// 7. تبويب متقدم
// ============================================================
function renderAdvancedTab(isAdmin) {
  return `
    <div class="card">
      <h3>⚡ إعدادات متقدمة</h3>
      <p style="color:var(--text-soft);font-size:13px;margin-bottom:16px">
        أدوات متقدمة للمسؤول فقط
      </p>

      <div class="settings-actions">
        <button class="settings-action-btn" id="export-data">
          <span>📥</span>
          <div>
            <strong>تصدير البيانات</strong>
            <small>حمّل نسخة من كل بيانات المكتب (JSON)</small>
          </div>
        </button>

        ${isAdmin ? `
          <button class="settings-action-btn danger" id="reset-data">
            <span>⚠️</span>
            <div>
              <strong>إعادة تعيين البيانات</strong>
              <small>حذف كل البيانات — لا يمكن التراجع</small>
            </div>
          </button>
        ` : ''}
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <h3>ℹ️ معلومات النظام</h3>
      <div class="settings-info">
        <div class="settings-info-row">
          <span>الإصدار</span>
          <strong>v15 · 2026-10-14</strong>
        </div>
        <div class="settings-info-row">
          <span>Cloudflare Worker</span>
          <strong style="color:var(--success)">✅ يعمل</strong>
        </div>
        <div class="settings-info-row">
          <span>قاعدة البيانات</span>
          <strong style="color:var(--success)">✅ متصلة</strong>
        </div>
        <div class="settings-info-row">
          <span>الإشعارات</span>
          <strong style="color:var(--success)">✅ مفعّلة</strong>
        </div>
      </div>
    </div>
  `;
}

// ============================================================
// ربط الأحداث
// ============================================================
function bindTabEvents(host, tab, settings) {
  const save = async (btnId, statusId, data, successMsg) => {
    const btn = host.querySelector('#' + btnId);
    const st  = host.querySelector('#' + statusId);
    if (!btn || !st) return;

    btn.addEventListener('click', async () => {
      st.textContent = 'جاري الحفظ...';
      st.className = 'status';
      try {
        await apiJson('/api/settings', {
          method: 'PATCH',
          body: JSON.stringify(data()),
        });
        st.textContent = '✅ ' + successMsg;
        st.className = 'status ok';
        toast(successMsg, 'ok');
      } catch (e) {
        st.textContent = '❌ ' + e.message;
        st.className = 'status bad';
      }
    });
  };

  const val = (id) => host.querySelector('#' + id)?.value.trim() || null;
  const check = (id) => host.querySelector('#' + id)?.checked ? 1 : 0;
  const num = (id) => Number(host.querySelector('#' + id)?.value) || 0;

  // 1. المكتب
  if (tab === 'office') {
    // طريقة عرض التاريخ (هجري / ميلادي / الاتنين)
    host.querySelectorAll('[data-set-date]').forEach(b => b.addEventListener('click', async () => {
      if (b.classList.contains('active')) return;
      const date_format = b.dataset.setDate;
      try {
        await apiJson('/api/settings', { method: 'PATCH', body: JSON.stringify({ date_format }) });
        setOfficeMoneyPrefs({ date_format });
        host.querySelectorAll('[data-set-date]').forEach(x => { const on = x === b; x.classList.toggle('active', on); x.setAttribute('aria-checked', String(on)); });
        toast('✅ اتغيّرت طريقة عرض التاريخ', 'ok');
      } catch (e) { toast('⚠️ ' + e.message, 'bad'); }
    }));
    // نوع الحساب: مكتب / شركة — بيغيّر الكلمات والقوايم بس (مفيش بيانات بتتمسح) ويعيد تحميل البرنامج
    host.querySelectorAll('[data-set-org]').forEach(b => b.addEventListener('click', async () => {
      const to = b.dataset.setOrg;
      if (b.classList.contains('active')) return;
      const msg = to === 'company'
        ? 'تحويل الحساب لـ «شركة (إدارة قانونية)»؟\n\n• الموكلين هيبقى اسمهم «الجهات والشركات»\n• تحصيل الأتعاب وفواتير الموكل وبوابة الموكل هيستخبوا\n• هيظهر سجل المحامين الخارجيين والقضايا السرية\n\nمفيش أي بيانات هتتمسح، وتقدر ترجع في أي وقت.'
        : 'تحويل الحساب لـ «محامي / مكتب محاماة»؟\n\n• كل الشاشات هترجع بكلمات المكاتب\n• الأتعاب والفواتير وبوابة الموكل هيظهروا تاني\n\nمفيش أي بيانات هتتمسح، وتقدر ترجع في أي وقت.';
      if (!confirm(msg)) return;
      try {
        await apiJson('/api/settings', { method: 'PATCH', body: JSON.stringify({ org_type: to }) });
        setOrgType(to);
        clearCache?.();
        toast('✅ اتغيّر نوع الحساب', 'ok');
        setTimeout(() => location.reload(), 600);
      } catch (e) { toast('⚠️ ' + e.message, 'bad'); }
    }));
    mountApprovalChain(host, settings);
    host.querySelector('#save-org-details')?.addEventListener('click', async () => {
      try {
        await apiJson('/api/settings', { method: 'PATCH', body: JSON.stringify({ org_size: val('s-org-size'), sector: val('s-sector') }) });
        toast('✅ اتحفظ', 'ok');
      } catch (e) { toast('⚠️ ' + e.message, 'bad'); }
    });
    // دولة المكتب: بتغيّر العملة والضريبة والتوقيت وتعيد تحميل البرنامج بالإعدادات الجديدة
    host.querySelectorAll('[data-set-country]').forEach(b => b.addEventListener('click', async () => {
      const to = b.dataset.setCountry;
      if (b.classList.contains('active')) return;
      const msg = to === 'SA'
        ? 'تحويل المكتب للسعودية؟\n\n• العملة: ريال سعودي، والضريبة 15%\n• التوقيت: الرياض، والتواريخ هجري وميلادي\n• المحاكم وأنواع القضايا والأنظمة السعودية\n\nالمبالغ المسجلة قبل كده مش بتتحوّل (بتفضل بأرقامها).'
        : 'تحويل المكتب لمصر؟\n\n• العملة: جنيه مصري، والضريبة 14%\n• التوقيت: القاهرة، والتواريخ ميلادي\n• المحاكم وأنواع القضايا والقوانين المصرية\n\nالمبالغ المسجلة قبل كده مش بتتحوّل (بتفضل بأرقامها).';
      if (!confirm(msg)) return;
      // date_format: null → التاريخ يرجع لافتراضي الدولة (السعودية هجري، مصر ميلادي)
      const d = to === 'SA' ? { country: 'SA', currency: 'SAR', vat_rate: 15, date_format: null } : { country: 'EG', currency: 'EGP', vat_rate: 14, date_format: null };
      try {
        await apiJson('/api/settings', { method: 'PATCH', body: JSON.stringify(d) });
        setOfficeMoneyPrefs(d);
        clearCache?.();
        toast('✅ اتغيّرت دولة المكتب', 'ok');
        setTimeout(() => location.reload(), 600); // كل الشاشات تتبني بالإعدادات الجديدة
      } catch (e) { toast('⚠️ ' + e.message, 'bad'); }
    }));

    save('save-office', 's-office-status', () => ({
      office_name_ar: val('s-office-name-ar'),
      office_name_en: val('s-office-name-en'),
      logo: val('s-logo'),
      phone: val('s-phone'),
      email: val('s-email'),
      website: val('s-website'),
      tax_number: val('s-tax'),
      commercial_register: val('s-cr'),
      address: val('s-address'),
    }), 'تم حفظ معلومات المكتب');
  }

  // 2. الحساب
  if (tab === 'account') {
    host.querySelector('#save-account')?.addEventListener('click', async () => {
      const st = host.querySelector('#s-acc-status');
      st.textContent = 'جاري الحفظ...'; st.className = 'status';
      try {
        await apiJson('/api/auth/me', {
          method: 'PATCH',
          body: JSON.stringify({
            full_name: val('s-acc-name'),
            email: val('s-acc-email'),
          }),
        });
        st.textContent = '✅ اتحفظ'; st.className = 'status ok';
        toast('اتحفظ', 'ok');
      } catch (e) {
        st.textContent = '❌ ' + e.message; st.className = 'status bad';
      }
    });

    host.querySelector('#save-pw')?.addEventListener('click', async () => {
      const st = host.querySelector('#s-pw-status');
      st.textContent = 'جاري التغيير...'; st.className = 'status';
      try {
        const r = await apiJson('/api/auth/password', {
          method: 'PATCH',
          body: JSON.stringify({
            old_password: val('s-pw-old'),
            new_password: val('s-pw-new'),
          }),
        });
        if (r?.token) setSession({ token: r.token }); // الجهاز ده يفضل داخل، والباقي بيخرج
        st.textContent = '✅ اتغيرت — وكل الأجهزة التانية خرجت'; st.className = 'status ok';
        host.querySelector('#s-pw-old').value = '';
        host.querySelector('#s-pw-new').value = '';
      } catch (e) {
        st.textContent = '❌ ' + e.message; st.className = 'status bad';
      }
    });

    host.querySelector('#logout-all')?.addEventListener('click', async () => {
      const st = host.querySelector('#s-pw-status');
      const pw = val('s-pw-old');
      if (!pw) { st.textContent = '✋ اكتب كلمة المرور الحالية الأول'; st.className = 'status bad'; return; }
      st.textContent = 'جاري الخروج من الأجهزة التانية...'; st.className = 'status';
      try {
        const r = await apiJson('/api/auth/logout-all', { method: 'POST', body: JSON.stringify({ password: pw }) });
        if (r?.token) setSession({ token: r.token });
        host.querySelector('#s-pw-old').value = '';
        st.textContent = '✅ كل الأجهزة التانية خرجت'; st.className = 'status ok';
      } catch (e) {
        st.textContent = '❌ ' + e.message; st.className = 'status bad';
      }
    });

    host.querySelector('#create-user')?.addEventListener('click', async () => {
      const st = host.querySelector('#s-new-status');
      st.textContent = 'جاري الإنشاء...'; st.className = 'status';
      try {
        await apiJson('/api/auth/users', {
          method: 'POST',
          body: JSON.stringify({
            full_name: val('s-new-name'),
            email: val('s-new-email'),
            password: val('s-new-pass'),
            role: 'lawyer',
          }),
        });
        st.textContent = '✅ اتعمل'; st.className = 'status ok';
        toast('اتعمل', 'ok');
        host.querySelector('#s-new-name').value = '';
        host.querySelector('#s-new-email').value = '';
        host.querySelector('#s-new-pass').value = '';
      } catch (e) {
        st.textContent = '❌ ' + e.message; st.className = 'status bad';
      }
    });
  }

  // 3. المحاسبة
  if (tab === 'accounting') {
    save('save-accounting', 's-acc2-status', () => {
      const d = {
      currency: val('s-currency'),
      vat_rate: num('s-vat'),
      invoice_prefix: val('s-inv-prefix'),
      fiscal_year_start: num('s-fiscal'),
      invoice_terms: val('s-inv-terms'),
      };
      setOfficeMoneyPrefs(d); // الشاشات المالية تاخد العملة والضريبة الجديدة على طول
      return d;
    }, 'تم حفظ إعدادات المحاسبة');
  }

  // 4. الإشعارات: ليها ربط خاص في renderNotifTab

  // 5. المظهر
  if (tab === 'appearance') bindAppearanceTab(host);

  // 6. متقدم
  if (tab === 'advanced') {
    host.querySelector('#export-data')?.addEventListener('click', () => {
      toast('جاري تجهيز البيانات...', 'ok');
      window.open('/api/reports/monthly-trend?export=1', '_blank');
    });

    host.querySelector('#reset-data')?.addEventListener('click', () => {
      if (!confirm('⚠️ تحذير! سيتم حذف كل البيانات. متأكد؟')) return;
      if (!confirm('⚠️ تأكيد أخير — لا يمكن التراجع!')) return;
      toast('الاتصال بالدعم الفني مطلوب لإعادة التعيين', 'bad');
    });
  }
}

// ============================================================
// Helpers
// ============================================================
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
// مستويات اعتماد العقود (حسابات الشركات) — فاضي = اعتماد واحد زي الأول
async function mountApprovalChain(host, s) {
  const card = host.querySelector('#ap-card');
  if (!card) return;
  const rowsBox = card.querySelector('#ap-rows');
  const isAdmin = !!card.querySelector('#ap-save');
  let chain = [];
  try { chain = JSON.parse(s.contract_approval_chain || '[]'); } catch { chain = []; }
  if (!Array.isArray(chain)) chain = [];
  const team = await apiJson('/api/team/directory').catch(() => []);
  const esc2 = v => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const draw = () => {
    rowsBox.innerHTML = chain.length ? chain.map((st, i) => `<div class="ap-row" data-i="${i}">
      <div><label class="label">المستوى ${i + 1}</label><input class="input" data-k="label" maxlength="40" value="${esc2(st.label)}" placeholder="مثال: المدير المالي" ${isAdmin ? '' : 'disabled'}></div>
      <div><label class="label">المسؤول</label><select class="input" data-k="user_id" ${isAdmin ? '' : 'disabled'}><option value="">—</option>${(team || []).map(u => `<option value="${u.id}" ${Number(u.id) === Number(st.user_id) ? 'selected' : ''}>${esc2(u.full_name)}</option>`).join('')}</select></div>
      ${isAdmin ? `<button class="btn btn-ghost btn-sm" data-rm="${i}" aria-label="شيل المستوى ${i + 1}" style="color:var(--danger)">🗑</button>` : '<span></span>'}
    </div>`).join('') : '<div class="meta">مفيش مستويات — اعتماد واحد من مالك الحساب أو الشريك.</div>';
    rowsBox.querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', () => { read(); chain.splice(Number(b.dataset.rm), 1); draw(); }));
    card.querySelector('#ap-add')?.toggleAttribute('disabled', chain.length >= 3);
  };
  const read = () => {
    rowsBox.querySelectorAll('.ap-row').forEach(r => {
      const i = Number(r.dataset.i);
      chain[i] = { label: r.querySelector('[data-k=label]').value.trim(), user_id: Number(r.querySelector('[data-k=user_id]').value) || null };
    });
  };
  draw();
  card.querySelector('#ap-add')?.addEventListener('click', () => { read(); if (chain.length < 3) chain.push({ label: '', user_id: null }); draw(); });
  card.querySelector('#ap-save')?.addEventListener('click', async () => {
    read();
    if (chain.some(st => !st.label || !st.user_id)) return toast('كل مستوى محتاج اسم ومسؤول', 'bad');
    try {
      await apiJson('/api/settings', { method: 'PATCH', body: JSON.stringify({ contract_approval_chain: chain }) });
      s.contract_approval_chain = chain.length ? JSON.stringify(chain) : null;
      toast(chain.length ? `✅ اتحفظ — ${chain.length} مستوى اعتماد` : '✅ رجع لاعتماد واحد', 'ok');
    } catch (e) { toast('⚠️ ' + e.message, 'bad'); }
  });
}
