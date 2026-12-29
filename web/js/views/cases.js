// web/js/views/cases.js
import { rememberRecent } from '../recent.js';
import { apiJson, api, uploadDocument, downloadDocument } from '../api.js';
import { esc, empty, toast, skeleton, fmtMoney, fmtDate, cur, curName, localISO, monthStartISO, monthEndISO } from '../ui.js';
import { getClients, setCases } from '../state.js';
import { caseTypeOptions, degreeOptions, caseTypeGroups, degreeGroups, clientRoles, clientRoleOptions } from '../case-types.js';
import { renderAttachments, DOC_CATEGORIES } from '../attachments.js';
import { mountExportMenu, filterMeta } from '../exporter.js';
import { bindPanels } from '../ui.js';
import { openModal } from '../modal.js';
import { hasFeature as hasFeatureFn } from '../api.js';
import { can, canView } from '../access.js';
import { openWhatsAppComposer, localDateStr } from '../whatsapp.js';
import { mountAiMeter } from '../ai-usage.js';
import { isSaudi } from '../country.js';
import { sessionActionsHTML, bindSessionActions } from '../session-edit.js';
import { editFee, canEditFee } from '../fee-edit.js';
import { quickBar, addFee, addPayment, addSession, canAddFee, canAddPayment } from '../quick-actions.js';
import { STAGES, SMART_FILTERS, caseStage, stageLabel, groupByStage } from '../case-stages.js';
import { setFirstRun } from '../first-run.js';
import { isCompany } from '../org.js';

// تقدير الخطر (وضع الشركة)
const RISK_OPTS = [{ value: 'low', label: 'منخفض' }, { value: 'medium', label: 'متوسط' }, { value: 'high', label: 'عالي' }];
const riskBadge = (v) => { const o = RISK_OPTS.find(x => x.value === v); return o ? `<span class="risk-badge rk-${v}">${o.label}</span>` : ''; };

const CASES_PAGE = 200; // القضايا بتتحمّل 200 200

let currentFilters = {
  archived: false,
  search: '',
  type: '',
  court: '',
  smart: '',  // الفلاتر الذكية: stale | fees | appeal | mine
  sort: '',   // next = بالجلسة الأقرب
};
const VIEW_KEY = 'mowakkil_cases_view';
const casesView = () => { try { return localStorage.getItem(VIEW_KEY) === 'board' ? 'board' : 'list'; } catch { return 'list'; } };

// فتح الشاشة بفلتر جاهز (من كروت الرئيسية): showView(view, { filter }) — من غيره الشاشة زي ما هي
export async function render(host, opts = {}) {
  if (opts.filter) {
    const smart = SMART_FILTERS.some(f => f.id === opts.filter.smart) ? opts.filter.smart : '';
    currentFilters = { archived: false, search: '', type: '', court: '', smart, sort: opts.filter.sort === 'next' ? 'next' : '' };
  }
  // skeleton احترافي
  host.innerHTML = `
    <div class="card">${skeleton(3, 'card')}</div>
    <div class="card">${skeleton(3, 'list')}</div>
  `;

  const loadAndRender = async () => {
    reloadCases = loadAndRender; // ملف القضية (النافذة) بيستخدمها عشان القايمة تتحدّث بعد أي تعديل
    // بناء الـ query string
    const params = new URLSearchParams();
    params.append('archived', currentFilters.archived ? '1' : '0');
    if (currentFilters.search) params.append('search', currentFilters.search);
    if (currentFilters.type)   params.append('type', currentFilters.type);
    if (currentFilters.court)  params.append('court', currentFilters.court);
    if (currentFilters.smart)  params.append('smart', currentFilters.smart);
    if (currentFilters.sort)   params.append('sort', currentFilters.sort);
    if (casesView() === 'board' || currentFilters.smart) params.append('extra', '1'); // بيانات اللوحة بس لما تتطلب
    // صفحات: أول 200 قضية، والباقي بزرار «عرض أكتر» (المكاتب الكبيرة الشاشة كانت بتهنج)
    params.append('limit', String(CASES_PAGE));

    const [cases, clients] = await Promise.all([
      apiJson(`/api/cases?${params.toString()}`),
      getClients().length ? Promise.resolve(getClients()) : apiJson('/api/clients'),
    ]);
    let hasMore = cases.length === CASES_PAGE;
    const noFilters = !currentFilters.archived && !currentFilters.search && !currentFilters.type && !currentFilters.court && !currentFilters.smart;
    // القايمة المشتركة (للقوايم المنسدلة في الشاشات التانية) بتتحفظ بس لو كاملة
    if (noFilters && !hasMore) setCases(cases);

    const clientOpts = clients.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
    const caseOpts   = cases.map(c => `<option value="${c.id}">${esc(c.case_number || c.id)}</option>`).join('');

    host.innerHTML = `
      <div class="app-top">
        <div>
          <h2>القضايا</h2>
          <div class="meta" style="margin:2px 0 0"><span id="cases-count">${cases.length}${hasMore ? '+' : ''}</span> ${currentFilters.archived ? 'قضية مؤرشفة' : 'قضية مفتوحة'}</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${can('cases.create') && can('ai.use') && !isSaudi() ? '<button class="btn btn-ghost" data-intake="photo" title="صوّر صحيفة الدعوى أو الرول والبرنامج يقرا البيانات">📷 من صورة</button>' : ''}
          ${can('cases.create') && can('clients.create') && can('agenda.create') ? '<button class="btn btn-ghost" data-intake="excel" title="استورد قضاياك وموكلينك وجلساتك من شيت إكسل">📥 من إكسل</button>' : ''}
          <button class="btn btn-ghost" data-toggle-panel="session-panel">📅 جلسة جديدة</button>
          <button class="btn btn-primary" data-toggle-panel="case-panel">➕ قضية جديدة</button>
        </div>
      </div>

      <div class="card" id="case-panel" hidden>
        <h3>إضافة قضية جديدة</h3>
        <div class="row">
          <div><label>الموكل</label>
            <select id="c-client"><option value="">— بدون تحديد —</option>${clientOpts}</select>
            ${can('clients.create') ? '<button type="button" class="btn btn-ghost btn-sm" id="c-new-client" style="margin-top:6px">➕ موكل جديد</button>' : ''}</div>
          <div><label>${isSaudi() ? 'رقم القضية (ناجز)' : 'رقم القضية'}</label><input id="c-num" placeholder="${isSaudi() ? '4470123456' : '1234 لسنة 2026'}"></div>
        </div>
        <div class="row">
          <div><label>${isSaudi() ? 'المحكمة والدائرة' : 'المحكمة'}</label><input id="c-court" placeholder="${isSaudi() ? 'المحكمة العامة بالرياض — الدائرة 12' : 'محكمة شمال القاهرة'}"></div>
          <div><label>${isSaudi() ? 'نوع المحكمة / الدرجة' : 'الدرجة'}</label>
            <select id="c-degree">${degreeOptions()}</select>
          </div>
          <div><label>النوع</label>
            <select id="c-type">
              <option value="">— اختر —</option>
              ${caseTypeOptions()}
            </select>
          </div>
          <div id="c-branch-wrap" hidden><label>الفرع</label>
            <select id="c-branch"><option value="">— من غير فرع —</option></select>
          </div>
        </div>
        ${can('agenda.create') ? `<div class="row">
          <div><label>الجلسة الجاية (اختياري — بتنزل في الأجندة والرول)</label><input id="c-next" type="date"></div>
          <div><label>الساعة (اختياري)</label><input id="c-next-time" type="time"></div>
        </div>` : ''}
        <div class="row">
          <div><label>الخصم (اختياري)</label><input id="c-opponent" placeholder="اسم الخصم"></div>
          <div><label>صفة الموكل (اختياري)</label><select id="c-role">${clientRoleOptions()}</select></div>
        </div>
        <label>موضوع الدعوى (اختياري)</label>
        <textarea id="c-subject" rows="2" placeholder="مثلاً: تعويض عن فسخ عقد توريد"></textarea>
        <label>قيمة الدعوى (اختياري)</label>
        <input id="c-claim" type="number" min="0" step="any" inputmode="decimal" placeholder="المبلغ المطالب بيه">
        ${isCompany() ? `
        <div class="row">
          <div><label>المحامي الخارجي (اختياري)</label><select id="c-oc"><option value="">— الفريق الداخلي —</option></select></div>
          <div><label>ميزانية المحامي الخارجي (اختياري)</label><input id="c-ocb" type="number" min="0" step="any" inputmode="decimal" placeholder="0"></div>
        </div>
        <label style="display:flex;align-items:center;gap:8px;margin-top:8px;font-weight:600"><input type="checkbox" id="c-conf" style="width:auto"> 🔒 قضية سرية — تظهر لفريقها ومدير الإدارة بس</label>` : ''}
        <button class="primary" style="margin-top:10px" id="add-case">حفظ القضية</button>
      </div>

      <div class="card" id="session-panel" hidden>
        <h3>إضافة جلسة لقضية</h3>
        <div class="row">
          <div><label>القضية</label><select id="sx-case">${caseOpts}</select></div>
          <div><label>تاريخ الجلسة</label><input id="sx-date" type="date"></div>
          <div><label>الساعة (الرول — اختياري)</label><input id="sx-time" type="time"></div>
        </div>
        <input id="sx-note" placeholder="ملاحظة — بتظهر للموكل (اختياري)">
        <button class="primary" style="margin-top:10px" id="add-session">حفظ الجلسة</button>
      </div>

      <!-- شريط الفلاتر -->
      <div class="filter-bar">
        <div class="filter-bar-inner">
          <div class="filter-item">
            <input type="text" class="filter-input" id="filter-search" 
                   placeholder="🔍 بحث برقم القضية أو الموكل أو الخصم..." 
                   value="${esc(currentFilters.search)}">
          </div>
          <div class="filter-item">
            <select class="filter-input" id="filter-type">
              <option value="">كل الأنواع</option>
              ${caseTypeOptions(currentFilters.type)}
            </select>
          </div>
          <div class="filter-item">
            <input type="text" class="filter-input" id="filter-court" 
                   placeholder="🏛️ بحث بالمحكمة" 
                   value="${esc(currentFilters.court)}">
          </div>
          <button class="btn btn-ghost filter-reset" id="filter-reset">🔄 مسح</button>
        </div>
      </div>

      <!-- التبويبات: المفتوحة / الأرشيف + التصدير -->
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px">
      <div class="filter-tabs">
        <button data-archived="0" class="${!currentFilters.archived ? 'active' : ''}">📂 القضايا المفتوحة</button>
        <button data-archived="1" class="${currentFilters.archived ? 'active' : ''}">🗄️ الأرشيف</button>
      </div>
      <div id="cases-export"></div>
      </div>

      <!-- لوحة المراحل والفلاتر الذكية -->
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px">
        <div class="filter-tabs" role="group" aria-label="فلاتر ذكية" style="flex-wrap:wrap;max-width:100%">
          ${SMART_FILTERS.map(f => `<button data-smart="${f.id}" title="${esc(f.hint)}" class="${currentFilters.smart === f.id ? 'active' : ''}">${f.label}</button>`).join('')}
        </div>
        <div style="display:flex;gap:6px;align-items:center">
          <select id="cases-sort" class="filter-input" style="width:auto">
            <option value="">الأحدث إضافة</option>
            <option value="next" ${currentFilters.sort === 'next' ? 'selected' : ''}>الجلسة الأقرب</option>
          </select>
          <div class="filter-tabs" role="group" aria-label="طريقة العرض">
            <button data-view="list" class="${casesView() === 'list' ? 'active' : ''}">📋 قايمة</button>
            <button data-view="board" class="${casesView() === 'board' ? 'active' : ''}">🗂️ مراحل</button>
          </div>
        </div>
      </div>

      <div id="cases-list" class="${casesView() === 'board' ? 'cases-board-host' : ''}">
        ${cases.length
          ? (casesView() === 'board' ? boardHTML(cases) : cases.map(c => caseItem(c)).join(''))
          : empty(
              Object.values(currentFilters).some(v => v) && typeof currentFilters.search === 'string'
                ? 'مفيش نتايج مطابقة للفلاتر' 
                : 'مفيش قضايا لحد الآن',
              '⚖️'
            )
        }
      </div>
      <div id="cases-more" style="text-align:center;margin:12px 0" ${hasMore ? '' : 'hidden'}>
        <button class="btn btn-ghost" id="cases-more-btn">⬇️ عرض أكتر</button>
      </div>
    `;

    bindPanels(host);
    host.querySelectorAll('[data-intake]').forEach(b => b.addEventListener('click', async () => {
      const m = await import('../intake-ui.js');
      const onDone = () => render(host);
      if (b.dataset.intake === 'photo') m.openPhotoIntake({ onDone }); else m.openExcelImport({ onDone });
    }));

    // «عرض أكتر»: الصفحة اللي بعدها من السيرفر وتتضاف تحت
    host.querySelector('#cases-more-btn')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true; btn.textContent = 'جاري التحميل...';
      try {
        const p2 = new URLSearchParams(params);
        p2.set('offset', String(cases.length));
        const more = await apiJson(`/api/cases?${p2.toString()}`);
        hasMore = more.length === CASES_PAGE;
        cases.push(...more);
        if (casesView() === 'board') { host.querySelector('#cases-list').innerHTML = boardHTML(cases); bindBoard(host, loadAndRender); }
        else host.querySelector('#cases-list').insertAdjacentHTML('beforeend', more.map(c => caseItem(c)).join(''));
        host.querySelector('#cases-count').textContent = `${cases.length}${hasMore ? '+' : ''}`;
        host.querySelector('#cases-more').hidden = !hasMore;
        if (noFilters && !hasMore) setCases(cases);
      } catch (e) { toast(e.message, 'bad'); }
      btn.disabled = false; btn.textContent = '⬇️ عرض أكتر';
    });

    // قايمة القضايا في «جلسة جديدة»: لو القضايا كتير بنجيب الكل أول ما المستخدم يفتح الاختيار
    if (hasMore) {
      const sel = host.querySelector('#sx-case');
      let full = false;
      const loadAll = async () => {
        if (full) return; full = true;
        try {
          const all = await apiJson('/api/cases?archived=0');
          const prev = sel.value;
          sel.innerHTML = all.map(c => `<option value="${c.id}">${esc(c.case_number || c.id)}</option>`).join('');
          if (prev) sel.value = prev;
        } catch { full = false; }
      };
      sel?.addEventListener('pointerdown', loadAll, { once: false });
      sel?.addEventListener('focus', loadAll);
    }

    // === التصدير (القايمة الحالية بعد الفلترة) ===
    mountExportMenu(host.querySelector('#cases-export'), () => ({
      title: currentFilters.archived ? 'القضايا المؤرشفة' : 'القضايا المفتوحة',
      landscape: true,
      meta: filterMeta([
        ['بحث', currentFilters.search], ['النوع', currentFilters.type], ['المحكمة', currentFilters.court],
      ]),
      blocks: [{
        type: 'table',
        columns: [
          { label: 'رقم القضية', key: 'case_number' },
          { label: 'الموكل', key: 'client_name' },
          { label: 'المحكمة', key: 'court' },
          { label: 'الدرجة', key: 'degree' },
          { label: 'النوع', key: 'case_type' },
          { label: 'الحالة', key: 'status' },
          { label: 'تاريخ الإضافة', key: 'created_at', type: 'date' },
        ],
        rows: cases,
      }],
    }), { filename: 'القضايا' });

    // === ربط أحداث الفلاتر ===

    let searchTimeout;
    host.querySelector('#filter-search')?.addEventListener('input', (e) => {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        currentFilters.search = e.target.value.trim();
        loadAndRender();
      }, 500);
    });

    host.querySelector('#filter-type')?.addEventListener('change', (e) => {
      currentFilters.type = e.target.value;
      loadAndRender();
    });

    host.querySelector('#filter-court')?.addEventListener('input', (e) => {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        currentFilters.court = e.target.value.trim();
        loadAndRender();
      }, 500);
    });

    host.querySelector('#filter-reset')?.addEventListener('click', () => {
      currentFilters.search = '';
      currentFilters.type = '';
      currentFilters.court = '';
      currentFilters.smart = '';
      loadAndRender();
    });
    host.querySelectorAll('[data-smart]').forEach(b => b.addEventListener('click', () => {
      currentFilters.smart = currentFilters.smart === b.dataset.smart ? '' : b.dataset.smart;
      loadAndRender();
    }));
    host.querySelector('#cases-sort')?.addEventListener('change', e => { currentFilters.sort = e.target.value; loadAndRender(); });
    // التبديل قايمة/مراحل: بيغيّر جزء القضايا بس — الكارت اللي فوق والفلاتر ما بيتعادش رسمهم
    host.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', async () => {
      if (b.dataset.view === casesView()) return;
      try { localStorage.setItem(VIEW_KEY, b.dataset.view); } catch {}
      const board = casesView() === 'board';
      host.querySelectorAll('[data-view]').forEach(x => x.classList.toggle('active', x.dataset.view === casesView()));
      const listEl = host.querySelector('#cases-list');
      if (!cases.length) return;
      if (board && !cases.some(c => 'is_mine' in c)) {
        const p2 = new URLSearchParams(params);
        p2.set('extra', '1'); p2.set('limit', String(Math.max(CASES_PAGE, cases.length)));
        try { cases.splice(0, cases.length, ...(await apiJson(`/api/cases?${p2.toString()}`))); }
        catch (e) { toast(e.message, 'bad'); return; }
      }
      listEl.className = board ? 'cases-board-host' : '';
      listEl.innerHTML = board ? boardHTML(cases) : cases.map(c => caseItem(c)).join('');
      if (board) bindBoard(host, loadAndRender);
    }));
    bindBoard(host, loadAndRender);

    host.querySelectorAll('[data-archived]').forEach(b => b.addEventListener('click', () => {
      currentFilters.archived = b.dataset.archived === '1';
      loadAndRender();
    }));

    // الفروع (المتقدمة): بتظهر بس لو المكتب عامل فروع
    fillBranchSelect(host.querySelector('#c-branch'), host.querySelector('#c-branch-wrap'));

    // وضع الشركة: قايمة المحامين الخارجيين في فورم القضية
    if (isCompany() && host.querySelector('#c-oc')) {
      apiJson('/api/outside-counsel').then(list => {
        const sel = host.querySelector('#c-oc');
        if (sel && Array.isArray(list)) sel.insertAdjacentHTML('beforeend', list.map(o => `<option value="${o.id}">${esc(o.name)}</option>`).join(''));
      }).catch(() => {});
    }

    // ➕ موكل جديد من جوه فورم القضية: الاسم والموبايل، ويتختار على طول
    host.querySelector('#c-new-client')?.addEventListener('click', () => {
      openModal({
        title: '👤 موكل جديد', submitText: 'حفظ واختياره',
        fields: [
          { name: 'name', label: 'الاسم', required: true, placeholder: 'أحمد السيد' },
          { name: 'phone', label: 'رقم الهاتف (اختياري)', type: 'tel', placeholder: '01012345678' },
        ],
        onSubmit: async (d) => {
          const body = { name: d.name.trim(), phone: (d.phone || '').trim() || null };
          let r;
          try { r = await apiJson('/api/clients', { method: 'POST', body: JSON.stringify(body) }); }
          catch (e) {
            if (e.code !== 'DUPLICATE_PHONE' || !confirm(`${e.message}\nتضيف «${body.name}» كموكل جديد برضه؟`)) throw e;
            r = await apiJson('/api/clients', { method: 'POST', body: JSON.stringify({ ...body, allow_duplicate: true }) });
          }
          const sel = host.querySelector('#c-client');
          if (sel && r?.id) {
            sel.insertAdjacentHTML('beforeend', `<option value="${r.id}">${esc(body.name)}</option>`);
            sel.value = String(r.id);
          }
          // نضيفه لقايمة الموكلين المحفوظة (من غير ما نفضّيها: الشاشات بتقرا منها على طول)
          try { const st = await import('../state.js'); const list = st.getClients(); if (Array.isArray(list) && r?.id) st.setClients([...list, { id: r.id, name: body.name, phone: body.phone }]); } catch {}
        },
      });
    });

    // === الأحداث القديمة ===
    host.querySelector('#add-case')?.addEventListener('click', async () => {
      const body = {
        client_id: host.querySelector('#c-client').value || null,
        case_number: host.querySelector('#c-num').value.trim(),
        court: host.querySelector('#c-court').value.trim(),
        degree: host.querySelector('#c-degree').value,
        case_type: host.querySelector('#c-type').value || null,
        branch_id: host.querySelector('#c-branch')?.value || null,
        opponent_name: host.querySelector('#c-opponent').value.trim() || null,
        client_role: host.querySelector('#c-role').value || null,
        subject: host.querySelector('#c-subject').value.trim() || null,
        claim_amount: host.querySelector('#c-claim').value || null,
      };
      if (isCompany()) {
        body.confidential = host.querySelector('#c-conf')?.checked ? 1 : 0;
        body.outside_counsel_id = host.querySelector('#c-oc')?.value || null;
        body.outside_budget = host.querySelector('#c-ocb')?.value || null;
      }
      if (!body.case_number && !body.court) return toast('اكتب رقم القضية أو المحكمة', 'bad');
      const created = await apiJson('/api/cases', { method: 'POST', body: JSON.stringify(body) });
      setFirstRun(false);
      // الجلسة الجاية (اختياري): بتتسجل مع القضية في نفس الخطوة
      const nextDate = host.querySelector('#c-next')?.value;
      if (nextDate && created?.id) {
        try {
          await apiJson('/api/sessions', { method: 'POST', body: JSON.stringify({ case_id: created.id, session_date: nextDate, session_time: host.querySelector('#c-next-time')?.value || null, notes: null }) });
          toast('اتحفظت القضية وجلستها الجاية', 'ok');
        } catch (e) { toast('اتحفظت القضية، بس الجلسة ما اتسجلتش: ' + e.message, 'bad'); }
      } else toast('اتحفظت القضية', 'ok');
      loadAndRender();
    });

    host.querySelector('#add-session')?.addEventListener('click', async () => {
      const case_id = host.querySelector('#sx-case').value;
      const session_date = host.querySelector('#sx-date').value;
      if (!case_id || !session_date) return toast('اختار قضية وتاريخ', 'bad');
      await apiJson('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({ case_id, session_date, session_time: host.querySelector('#sx-time').value || null, notes: host.querySelector('#sx-note').value.trim() }),
      });
      toast('اتسجلت الجلسة', 'ok');
      // نفضّي الفورم ونحدّث القايمة (عشان «الجلسة الجاية» تظهر على طول)
      ['#sx-date', '#sx-time', '#sx-note'].forEach(s => { const el = host.querySelector(s); if (el) el.value = ''; });
      loadAndRender();
    });

    // أزرار كل قضية
    host.querySelector('#cases-list').addEventListener('click', async e => {
      const btn = e.target.closest('[data-case-action]');
      if (!btn) return;
      const id = Number(btn.dataset.id);
      const action = btn.dataset.caseAction;

      if (action === 'view')     return showCaseDetail(id);
      if (action === 'ai')       return showCaseDetail(id, 'ai');
      if (action === 'edit') {
        try { const d = await apiJson(`/api/cases/${id}/profile`, { skipCache: true }); return editCaseInfo(d.case, loadAndRender); }
        catch (err) { return toast(err.message, 'bad'); }
      }
      if (action === 'archive')  { await apiJson(`/api/cases/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'مؤرشفة' }) }); loadAndRender(); }
      if (action === 'restore')  { await apiJson(`/api/cases/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'مفتوحة' }) }); loadAndRender(); }
      if (action === 'delete')   {
        if (!confirm('متأكد من الحذف؟')) return;
        try { await apiJson(`/api/cases/${id}`, { method: 'DELETE' }); }
        catch (err) {
          // القضية عليها فلوس → نسأل تاني (والأرشفة أحسن)
          if (err.code !== 'CASE_HAS_MONEY') return toast(err.message, 'bad');
          if (!confirm(`${err.message}\n\nتحذفها برضه؟`)) return;
          await apiJson(`/api/cases/${id}?force=1`, { method: 'DELETE' });
        }
        loadAndRender(); toast('اتحذفت', 'ok');
      }
    });
  };

  await loadAndRender();
}

// لون الكارت وشارته حسب قرب الجلسة
function caseState(c) {
  if (c.status === 'مؤرشفة') return ['off', 'مؤرشفة'];
  if (!c.next_session) return ['off', 'مفيش جلسة جاية'];
  const day = (v) => Date.UTC(+v.slice(0, 4), +v.slice(5, 7) - 1, +v.slice(8, 10));
  const d = new Date();
  const days = Math.round((day(String(c.next_session)) - Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
  if (days <= 0) return ['hot', 'الجلسة النهارده'];
  if (days === 1) return ['hot', 'الجلسة بكرة'];
  if (days <= 7) return ['warm', `جلسة خلال ${days} أيام`];
  return ['ok', 'جلسة محددة'];
}

// لوحة المراحل: عمود لكل مرحلة، والكارت بيتنقل بالسحب (أو من القايمة الصغيرة على الموبايل)
// ستايل مستقل (cb-*) عشان ما يورثش تنسيق كروت القايمة (.item)
const BOARD_CSS = `<style>
  .cases-board{display:flex;gap:10px;overflow-x:auto;padding:2px 2px 10px;max-width:100%}
  .cb-col.cb-none{flex-basis:130px;min-height:0}
  .cb-col{flex:0 0 min(240px,78vw);background:var(--surface-2,rgba(0,0,0,.035));border:1px solid var(--border-soft,rgba(0,0,0,.06));border-radius:12px;padding:8px;min-height:140px;box-sizing:border-box}
  .cb-head{font-weight:800;font-size:14px;margin:2px 4px 8px;display:flex;justify-content:space-between;align-items:center}
  .cb-count{font-size:12px;background:var(--surface,#fff);border-radius:999px;padding:1px 8px;color:var(--ink-soft,#667085)}
  .cb-card{background:var(--surface,#fff);border:1px solid var(--border-soft,rgba(0,0,0,.08));border-radius:10px;padding:9px 10px;margin:0 0 8px;font-size:12.5px;line-height:1.6;box-sizing:border-box;overflow:hidden}
  .cb-card[draggable="true"]{cursor:grab}
  .cb-name{font-weight:700;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .cb-line{color:var(--ink-soft,#667085);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .cb-top{display:flex;justify-content:space-between;align-items:center;gap:6px}
  .cb-num{font-weight:800;font-size:13.5px;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .cb-acts{display:flex;gap:6px;align-items:center;margin-top:8px}
  .cb-acts select{flex:1;min-width:0;width:auto!important;font-size:12px!important;padding:4px 6px!important;min-height:0!important;height:30px!important;margin:0!important;border-radius:8px!important}
  .cb-acts button{flex:0 0 auto;font-size:12px!important;padding:4px 10px!important;min-height:0!important;height:30px!important;margin:0!important;border-radius:8px!important}
  .cb-auto{flex:0 0 auto;font-size:10.5px;color:var(--ink-soft,#667085);background:var(--surface-2,rgba(0,0,0,.05));border-radius:999px;padding:0 7px}
  .cb-empty{color:var(--ink-soft,#667085);padding:6px;font-size:12px}
  /* الموبايل: الأعمدة تحت بعض بدل سكرول جانبي (السكرول الجانبي الطويل كان بيتقّل الرسم ويبوّظ الكارت اللي فوق) */
  @media (max-width:700px){
    .cases-board{flex-direction:column;overflow:visible;gap:8px;padding:0}
    .cb-col,.cb-col.cb-none{flex:none;width:100%;min-height:0}
    .cb-col.cb-none .cb-empty{display:none}
    .cb-col.cb-none .cb-head{margin-bottom:2px;opacity:.7}
  }
</style>`;
function boardHTML(cases) {
  const cols = groupByStage(cases);
  const edit = can('cases.edit');
  const today = new Date(); const t = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return `${BOARD_CSS}<div class="cases-board">
    ${STAGES.map(s => `
      <div class="cb-col${cols[s.id].length ? '' : ' cb-none'}" data-stage-col="${s.id}">
        <div class="cb-head" title="${esc(s.hint)}"><span>${s.icon} ${s.label}</span><span class="cb-count">${cols[s.id].length}</span></div>
        ${cols[s.id].map(c => {
          const st = caseStage(c);
          return `<div class="cb-card" data-card="${c.id}" ${edit ? 'draggable="true"' : ''}>
            <div class="cb-top"><span class="cb-num">${esc(c.case_number || 'قضية #' + c.id)}</span>${st.auto ? '<span class="cb-auto" title="المرحلة متحسبة تلقائي من الجلسات والأحكام — انقلها بنفسك لو مختلفة">تلقائي</span>' : ''}</div>
            ${c.client_name ? `<div class="cb-name" style="font-weight:600;font-size:12.5px">👤 ${esc(c.client_name)}</div>` : ''}
            ${c.court ? `<div class="cb-line">${esc(c.court)}</div>` : ''}
            ${c.next_session ? `<div class="cb-line" style="color:var(--primary);font-weight:600">📅 ${esc(c.next_session)}</div>` : ''}
            ${c.open_deadline && c.open_deadline >= t ? `<div class="cb-line" style="color:var(--danger)">⏳ آخر ميعاد طعن ${esc(c.open_deadline)}</div>` : ''}
            ${Number(c.fees_due) > 0.004 ? '<div class="cb-line">💰 عليها أتعاب</div>' : ''}
            <div class="cb-acts">
              ${edit ? `<select data-move="${c.id}" aria-label="نقل لمرحلة">
                ${STAGES.map(x => `<option value="${x.id}" ${x.id === st.id ? 'selected' : ''}>${x.label}</option>`).join('')}
                ${st.auto ? '' : '<option value="">رجّعها تلقائي</option>'}</select>` : ''}
              <button class="ghost" data-case-action="view" data-id="${c.id}">👁 تفاصيل</button>
            </div>
          </div>`;
        }).join('') || '<div class="cb-empty">—</div>'}
      </div>`).join('')}
  </div>`;
}

async function moveStage(id, stage, reload) {
  try {
    await apiJson(`/api/cases/${id}`, { method: 'PATCH', body: JSON.stringify({ stage: stage || null }) });
    toast(stage ? `اتنقلت لـ «${stageLabel(stage)}»` : 'المرحلة رجعت تلقائي');
    reload();
  } catch (e) { toast(e.message, 'bad'); }
}

function bindBoard(host, reload) {
  const board = host.querySelector('.cases-board');
  if (!board || !can('cases.edit')) return;
  board.querySelectorAll('[data-move]').forEach(s => s.addEventListener('change', () => moveStage(s.dataset.move, s.value, reload)));
  board.querySelectorAll('[data-card]').forEach(card => card.addEventListener('dragstart', e => {
    e.dataTransfer.setData('text/plain', card.dataset.card); e.dataTransfer.effectAllowed = 'move';
  }));
  board.querySelectorAll('[data-stage-col]').forEach(col => {
    col.addEventListener('dragover', e => { e.preventDefault(); col.style.outline = '2px dashed var(--primary)'; });
    col.addEventListener('dragleave', () => { col.style.outline = ''; });
    col.addEventListener('drop', e => {
      e.preventDefault(); col.style.outline = '';
      const id = e.dataTransfer.getData('text/plain');
      const card = board.querySelector(`[data-card="${CSS.escape(id)}"]`);
      if (!id || !card || card.parentElement === col) return;
      moveStage(id, col.dataset.stageCol, reload);
    });
  });
}

function caseItem(c) {
  const [tone, label] = caseState(c);
  const st = caseStage(c);
  return `
    <div class="item rc rc-${tone}">
      <span class="rc-state">${label}</span>
      ${'is_mine' in c || c.stage ? `<span class="badge" style="margin-inline-start:6px;font-size:11.5px" title="${st.auto ? 'متحسبة تلقائي' : 'اختيارك'}">${STAGES.find(s => s.id === st.id).icon} ${stageLabel(st.id)}</span>` : ''}
      <div class="top">
        <span class="name">${esc(c.client_name || '—')}</span>
        <span class="num mono">${isCompany() && c.confidential ? '<span class="badge-confidential">🔒 سرية</span> ' : ''}${esc(c.case_number || '—')}</span>
      </div>
      <div class="meta">${esc(c.court || '—')} · ${esc(c.degree || '')}${c.case_type ? ' · ' + esc(c.case_type) : ''}</div>
      ${c.opponent_name ? `<div class="meta">⚔️ ضد: ${esc(c.opponent_name)}${c.client_role ? ' · الموكل ' + esc(c.client_role) : ''}</div>` : ''}
      ${c.next_session ? `<div class="meta" style="color:var(--primary);font-weight:600">📅 الجلسة الجاية: ${esc(c.next_session)}</div>` : ''}
      <div class="acts">
        <button class="ghost" data-case-action="view" data-id="${c.id}" style="color:var(--primary);font-weight:700">👁 تفاصيل</button>
        ${can('ai.use') ? `<button class="ghost" data-case-action="ai" data-id="${c.id}" style="font-weight:700">🤖 تحليل ذكي</button>` : ''}
        <details class="more-acts"><summary>⋯ المزيد</summary><div>
        ${can('cases.edit') ? `<button class="ghost" data-case-action="edit" data-id="${c.id}">✏️ تعديل</button>` : ''}
        ${!can('cases.edit') ? '' : c.status === 'مؤرشفة'
          ? `<button class="ghost" data-case-action="restore" data-id="${c.id}">استرجاع</button>`
          : `<button class="ghost" data-case-action="archive" data-id="${c.id}">أرشفة</button>`}
        ${can('cases.delete') ? `<button class="ghost" data-case-action="delete" data-id="${c.id}" style="color:var(--danger)">حذف</button>` : ''}
        </div></details>
      </div>
    </div>`;
}

// ============================================================
// تفاصيل القضية (Modal شامل)
// ============================================================
// فتح قضية من البحث أو الإشعارات
document.addEventListener('mowakkil:open-case', (e) => { if (e.detail?.id) showCaseDetail(Number(e.detail.id)); });

// إعادة تحميل قايمة القضايا (بتتظبط في render)
let reloadCases = null;

// تعديل بيانات القضية: الموكل والرقم والمحكمة والدرجة والنوع
async function editCaseInfo(c, onDone) {
  let clients = [];
  try { const r = await apiJson('/api/clients'); clients = Array.isArray(r) ? r : (r.items || r.clients || []); } catch {}
  const types = caseTypeGroups().flatMap(g => g.types);
  const degrees = degreeGroups().flatMap(g => g.items);
  const withCur = (list, v) => (v && !list.includes(v) ? [v, ...list] : list);
  const opt = v => ({ value: esc(v), label: esc(v) });
  // وضع الشركة: المحامي الخارجي والميزانية والسرية
  const company = isCompany();
  let counsel = [];
  if (company) { try { const r = await apiJson('/api/outside-counsel?include_inactive=1'); counsel = (Array.isArray(r) ? r : []).filter(o => o.active || o.id === c.outside_counsel_id); } catch {} }
  const saved = await openModal({
    title: '✏️ تعديل بيانات القضية',
    submitText: 'حفظ التعديل',
    fields: [
      { name: 'client_id', label: 'الموكل', type: 'select', options: [{ value: '', label: '— بدون تحديد —' }, ...clients.map(x => ({ value: String(x.id), label: esc(x.name) }))] },
      { name: 'case_number', label: isSaudi() ? 'رقم القضية (ناجز)' : 'رقم القضية' },
      { name: 'court', label: isSaudi() ? 'المحكمة والدائرة' : 'المحكمة' },
      { name: 'degree', label: isSaudi() ? 'نوع المحكمة / الدرجة' : 'الدرجة', type: 'select', options: withCur(degrees, c.degree).map(opt) },
      { name: 'case_type', label: 'النوع', type: 'select', options: [{ value: '', label: '— اختر —' }, ...withCur(types, c.case_type).map(opt)] },
      { name: 'opponent_name', label: 'الخصم' },
      { name: 'client_role', label: 'صفة الموكل', type: 'select', options: [{ value: '', label: '— اختر —' }, ...withCur(clientRoles(), c.client_role).map(opt)] },
      { name: 'subject', label: 'موضوع الدعوى', type: 'textarea' },
      { name: 'claim_amount', label: `قيمة الدعوى (${cur()})`, type: 'number' },
      ...(company ? [
        { name: 'outside_counsel_id', label: 'المحامي الخارجي', type: 'select', options: [{ value: '', label: '— الفريق الداخلي —' }, ...counsel.map(o => ({ value: String(o.id), label: esc(o.name) }))] },
        { name: 'outside_budget', label: `ميزانية المحامي الخارجي (${cur()})`, type: 'number' },
        { name: 'confidential', label: '🔒 قضية سرية؟ (تظهر لفريقها ومدير الإدارة بس)', type: 'select', options: [{ value: '0', label: 'لأ — عادية' }, { value: '1', label: 'أيوه — سرية' }] },
        { name: 'risk_level', label: 'تقدير احتمالية الخسارة (لتقرير المخاطر)', type: 'select', options: [{ value: '', label: '— لسه متقدرتش —' }, ...RISK_OPTS] },
        { name: 'provision', label: `المخصص المقترح (${cur()})`, type: 'number' },
      ] : []),
    ],
    initialData: { client_id: String(c.client_id || ''), case_number: c.case_number || '', court: c.court || '', degree: c.degree || '', case_type: c.case_type || '',
      opponent_name: c.opponent_name || '', client_role: c.client_role || '', subject: c.subject || '', claim_amount: c.claim_amount ?? '',
      ...(company ? { outside_counsel_id: String(c.outside_counsel_id || ''), outside_budget: c.outside_budget ?? '', confidential: c.confidential ? '1' : '0',
        risk_level: c.risk_level || '', provision: c.provision ?? '' } : {}) },
    onSubmit: async (d) => {
      const body = { ...d, client_id: d.client_id || null };
      if (company) {
        body.outside_counsel_id = d.outside_counsel_id || null;
        body.outside_budget = Number(d.outside_budget) > 0 ? Number(d.outside_budget) : null;
        body.confidential = d.confidential === '1' ? 1 : 0;
        body.risk_level = d.risk_level || null;
        body.provision = d.provision === '' || d.provision == null ? null : Number(d.provision);
      }
      await apiJson(`/api/cases/${c.id}`, { method: 'PATCH', body: JSON.stringify(body) });
    },
  });
  if (saved) { toast('✅ اتعدّلت بيانات القضية', 'ok'); await onDone?.(); }
}

// حساب الشركة: العقود المربوطة بالقضية (بتظهر بس لو فيه عقود)
async function caseContracts(card, caseId) {
  if (!card) return;
  let r;
  try { r = await apiJson(`/api/contracts?case_id=${caseId}`, { silent: true, skipCache: true }); } catch { return; }
  const items = r?.items || [];
  if (!items.length || !card.isConnected) return;
  const { statusOf } = await import('../contracts.js');
  card.hidden = false;
  card.innerHTML = `<h4 style="margin:0 0 8px;font-size:14px">📑 العقود المرتبطة (${items.length})</h4>
    ${items.map(k => `<button class="ghost" data-case-ct="${k.id}" style="display:block;width:100%;text-align:start;padding:8px 10px">
      ${esc(k.title)} <span class="meta">· ${statusOf(k.status).icon} ${statusOf(k.status).label}${k.end_date ? ' · لحد ' + esc(k.end_date) : ''}</span></button>`).join('')}`;
  card.querySelectorAll('[data-case-ct]').forEach(b => b.addEventListener('click', async () => {
    const { openDetail } = await import('./contracts.js');
    openDetail(Number(b.dataset.caseCt));
  }));
}

export async function showCaseDetail(id, initialTab = 'overview') {
  document.getElementById('case-detail-modal')?.remove();

  const modal = document.createElement('div');
  modal.id = 'case-detail-modal';
  modal.className = 'modal-overlay show';
  modal.innerHTML = `
    <div class="modal-card" style="max-width:720px;max-height:85vh;overflow:auto">
      <div class="modal-header" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
        <h3 style="margin:0">📁 تفاصيل القضية</h3>
        <button class="icon-btn" data-action="close">✕</button>
      </div>
      <div id="case-detail-content">
        <div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  let waCtx = null; // بيتملى بعد ما ملف القضية يتحمّل
  modal.addEventListener('click', (e) => {
    if (e.target === modal || e.target.closest('[data-action="close"]')) {
      modal.remove();
      return;
    }
    const wb = e.target.closest('[data-wa]');
    if (wb && waCtx) waCtx(wb.dataset.wa, wb.dataset.waId);
  });

  try {
    const d = await apiJson(`/api/cases/${id}/profile`);
    const { case: c, sessions, expenses, fees, documents, tasks, stats } = d;
    rememberRecent('case', id, c.case_number || `قضية #${id}`, [c.client_name, c.court].filter(Boolean).join(' · '));
    // حساب الشركة: مفيش أتعاب على الجهة — مكانها «المصاريف القانونية» (ميزانية المحامي الخارجي مقابل المصروف الفعلي)
    const company = isCompany();
    const hideFees = company || d.hidden?.fees || !can('fees.view');
    const spent = (expenses || []).reduce((s, x) => s + (Number(x.amount) || 0), 0);
    const budget = Number(c.outside_budget) || 0;
    const hideExp = d.hidden?.expenses || !can('expenses.view');
    const todayStr = localDateStr();
    const nextSession = sessions
      .filter(s => String(s.session_date).slice(0, 10) >= todayStr)
      .sort((a, b) => String(a.session_date).localeCompare(String(b.session_date)))[0];
    waCtx = (what, rowId) => {
      const base = { phone: c.client_phone, client_name: c.client_name, case_number: c.case_number, court: c.court };
      if (what === 'session') {
        const s = sessions.find(x => String(x.id) === String(rowId)) || nextSession;
        return openWhatsAppComposer({ ...base, kind: 'session', kinds: ['session', 'update', 'general'], session_date: s?.session_date });
      }
      if (what === 'fee') {
        const f = fees.find(x => String(x.id) === String(rowId));
        if (!f) return;
        return openWhatsAppComposer({ ...base, kind: 'fee', kinds: ['fee', 'general'],
          remaining: (f.amount_due || 0) - (f.amount_paid || 0), due_date: f.due_date });
      }
      const kinds = nextSession ? ['update', 'session', 'general'] : ['general'];
      return openWhatsAppComposer({ ...base, kind: kinds[0], kinds, session_date: nextSession?.session_date });
    };

    const tabsHtml = `
      <div class="case-tabs" style="display:flex;gap:8px;margin-bottom:16px;border-bottom:1px solid var(--border-soft);overflow-x:auto">
        <button class="case-tab ${initialTab === 'overview' ? 'active' : ''}" data-tab="overview">📋 نظرة عامة</button>
        ${can('ai.use') ? `<button class="case-tab ${initialTab === 'ai' ? 'active' : ''}" data-tab="ai">🤖 تحليل ذكي</button>` : ''}
        <button class="case-tab" data-tab="sessions">📅 الجلسات (${sessions.length})</button>
        ${hideFees ? '' : `<button class="case-tab" data-tab="fees">💰 الأتعاب (${fees.length})</button>`}
        ${hideExp ? '' : `<button class="case-tab" data-tab="expenses">💸 ${company ? 'المصاريف القانونية' : 'المصاريف'} (${expenses.length})</button>`}
        ${can('documents.view') ? `<button class="case-tab" data-tab="docs">📎 المستندات (${documents.length})</button>` : ''}
        ${can('tasks.view') ? `<button class="case-tab" data-tab="tasks">✅ المهام (${tasks.length})</button>` : ''}
      </div>
    `;

    document.getElementById('case-detail-content').innerHTML = `
      <div style="text-align:center;padding:8px 0 16px;border-bottom:1px solid var(--border-soft);margin-bottom:16px">
        <div style="font-size:20px;font-weight:800">${esc(c.case_number || 'قضية #' + c.id)}${isCompany() && c.confidential ? ' <span class="badge-confidential" style="vertical-align:middle">🔒 سرية</span>' : ''}</div>
        <div style="font-size:13px;color:var(--text-soft);margin-top:4px">
          ${esc(c.court || '—')} ${c.degree ? '· ' + esc(c.degree) : ''}
        </div>
        <span class="badge ${c.status === 'مؤرشفة' ? 'suspended' : 'active'}" style="margin-top:8px;display:inline-block">
          ${esc(c.status)}
        </span>
      </div>

      <div class="stats" style="margin-bottom:16px">
        <div class="stat"><div class="l">📅 جلسات</div><div class="n primary">${stats.sessions_count}</div></div>
        ${company && (budget || (spent && !hideExp)) ? `
        <div class="stat"><div class="l">💼 الميزانية</div><div class="n">${budget ? fmtMoney(budget) : '—'}</div></div>
        <div class="stat"><div class="l">💸 المصروف الفعلي</div><div class="n">${hideExp ? '—' : fmtMoney(spent)}</div></div>
        <div class="stat"><div class="l">${budget && spent > budget ? '⚠️ فوق الميزانية' : '✅ المتبقي'}</div><div class="n ${budget && spent > budget ? 'danger' : 'success'}">${budget && !hideExp ? fmtMoney(Math.abs(budget - spent)) : '—'}</div></div>` : hideFees ? `
        <div class="stat"><div class="l">✅ مهام</div><div class="n">${stats.tasks_count}</div></div>
        <div class="stat"><div class="l">📎 مستندات</div><div class="n">${stats.documents_count}</div></div>` : `
        <div class="stat"><div class="l">💰 إجمالي الأتعاب</div><div class="n">${fmtMoney(stats.total_fees)}</div></div>
        <div class="stat"><div class="l">✅ مدفوع</div><div class="n success">${fmtMoney(stats.total_paid)}</div></div>
        <div class="stat"><div class="l">⚠️ متبقي</div><div class="n danger">${fmtMoney(stats.total_remaining)}</div></div>`}
      </div>

      ${tabsHtml}

      <div id="case-tab-content"></div>
    `;

    const renderTab = (tab) => {
      const el = document.getElementById('case-tab-content');

      if (tab === 'overview') {
        el.innerHTML = `
          <div class="card" style="background:var(--gray-50)">
            <h4 style="margin:0 0 12px;font-size:14px">👤 الموكل</h4>
            <div style="display:flex;justify-content:space-between;font-size:13.5px">
              <span>الاسم:</span>
              <strong>${esc(c.client_name || '—')}</strong>
            </div>
            ${c.client_phone ? `
              <div style="display:flex;justify-content:space-between;font-size:13.5px;margin-top:6px">
                <span>الهاتف:</span>
                <strong style="font-family:var(--font-mono)">${esc(c.client_phone)}</strong>
              </div>
            ` : ''}
            ${c.client_id ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
              <button class="btn btn-sm wa-send" data-wa="client">💬 رسالة واتساب للموكل</button>
              ${c.client_phone ? `<a class="btn btn-ghost btn-sm" href="tel:${esc(String(c.client_phone).replace(/[^\d+]/g, ''))}">📞 اتصال</a>` : ''}
              <button class="btn btn-ghost btn-sm" data-open-client>👤 ملف الموكل</button>
            </div>` : ''}
          </div>
          <div class="card" style="background:var(--gray-50)">
            <div style="display:flex;justify-content:space-between;align-items:center;margin:0 0 12px">
              <h4 style="margin:0;font-size:14px">📁 بيانات القضية</h4>
              ${can('cases.edit') ? `<button class="btn btn-ghost btn-sm" data-edit-case>✏️ تعديل البيانات</button>` : ''}
            </div>
            <div style="display:flex;justify-content:space-between;font-size:13.5px">
              <span>المحكمة:</span><strong>${esc(c.court || '—')}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:13.5px;margin-top:6px">
              <span>الدرجة:</span><strong>${esc(c.degree || '—')}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:13.5px;margin-top:6px">
              <span>النوع:</span><strong>${esc(c.case_type || '—')}</strong>
            </div>
            ${c.opponent_name ? `<div style="display:flex;justify-content:space-between;font-size:13.5px;margin-top:6px">
              <span>الخصم:</span><strong>${esc(c.opponent_name)}</strong>
            </div>` : ''}
            ${c.client_role ? `<div style="display:flex;justify-content:space-between;font-size:13.5px;margin-top:6px">
              <span>صفة الموكل:</span><strong>${esc(c.client_role)}</strong>
            </div>` : ''}
            ${c.claim_amount ? `<div style="display:flex;justify-content:space-between;font-size:13.5px;margin-top:6px">
              <span>قيمة الدعوى:</span><strong>${fmtMoney(c.claim_amount)} ${cur()}</strong>
            </div>` : ''}
            ${c.outside_counsel_name ? `<div style="display:flex;justify-content:space-between;font-size:13.5px;margin-top:6px">
              <span>المحامي الخارجي:</span><strong>${esc(c.outside_counsel_name)}${c.outside_budget ? ' · الميزانية ' + fmtMoney(c.outside_budget) + ' ' + cur() : ''}</strong>
            </div>` : ''}
            ${company && (c.risk_level || c.provision) ? `<div style="display:flex;justify-content:space-between;font-size:13.5px;margin-top:6px">
              <span>تقدير الخطر:</span><strong>${c.risk_level ? riskBadge(c.risk_level) : '—'}${c.provision ? ' · مخصص ' + fmtMoney(c.provision) + ' ' + cur() : ''}</strong>
            </div>` : ''}
            ${c.subject ? `<div style="font-size:13.5px;margin-top:8px;line-height:1.7"><span>موضوع الدعوى:</span> <strong style="font-weight:600">${esc(c.subject)}</strong></div>` : ''}
            <div style="display:flex;justify-content:space-between;font-size:13.5px;margin-top:6px">
              <span>الحالة:</span><strong>${esc(c.status)}</strong>
            </div>
            <div id="cp-branch-wrap" style="display:none;justify-content:space-between;align-items:center;gap:8px;font-size:13.5px;margin-top:6px">
              <span>الفرع:</span>
              ${can('cases.edit') ? '<select id="cp-branch" style="max-width:180px;padding:4px 8px"><option value="">— من غير فرع —</option></select>' : '<strong id="cp-branch-name">—</strong>'}
            </div>
          </div>
          <div class="card" style="background:var(--gray-50)" id="case-team-card">
            <h4 style="margin:0 0 8px;font-size:14px">👥 فريق القضية</h4>
            <div class="meta">جاري التحميل...</div>
          </div>
          <div class="card" style="background:var(--gray-50)" id="case-poa-card"><div class="meta">📜 التوكيل...</div></div>
          ${company && canView('contracts') ? '<div class="card" style="background:var(--gray-50)" id="case-contracts-card" hidden></div>' : ''}
        `;
        if (company && canView('contracts')) caseContracts(document.getElementById('case-contracts-card'), c.id);
        renderCaseTeam(document.getElementById('case-team-card'), c.id);
        import('../case-poa.js').then(m => m.renderCasePoa(document.getElementById('case-poa-card'), c)).catch(() => document.getElementById('case-poa-card')?.remove());
        fillCaseBranch(el, c);
        el.querySelector('[data-open-client]')?.addEventListener('click', async () => {
          const { showProfile } = await import('./clients.js');
          showProfile(c.client_id);
        });
        // أزرار سريعة: أكتر حاجات بتتعمل على القضية، من غير ما تدوّر على التاب
        quickBar(el, [
          can('agenda.create') && { key: 'session', label: '📅 جلسة جديدة', primary: true },
          !hideFees && canAddFee() && { key: 'fee', label: '💰 أتعاب' },
          !hideFees && canAddPayment() && fees.some(f => (f.amount_due || 0) > (f.amount_paid || 0)) && { key: 'pay', label: '💵 تسجيل دفعة' },
          !hideExp && can('expenses.create') && { key: 'expense', label: '💸 مصروف' },
          can('tasks.create') && { key: 'task', label: '✅ مهمة' },
          can('documents.create') && { key: 'doc', label: '📎 رفع مستند' },
          { key: 'tpl', label: '📚 اعمل صيغة' },
        ], async (k) => {
          if (k === 'session') return addSession({ caseId: id }, () => { reloadCases?.(); showCaseDetail(id, 'sessions'); });
          if (k === 'fee') return addFee({ clientId: c.client_id || null, caseId: id }, () => showCaseDetail(id, 'fees'));
          if (k === 'pay') return addPayment({ clientId: c.client_id || null, caseId: id, fees: fees.map(f => ({ ...f, case_number: c.case_number })) }, () => showCaseDetail(id, 'fees'));
          if (k === 'expense') return goTab('expenses', '[data-add-case-expense]');
          if (k === 'task') return goTab('tasks', '[data-add-case-task]');
          if (k === 'doc') return goTab('docs');
          if (k === 'tpl') {
            document.getElementById('case-detail-modal')?.remove();
            const { showView } = await import('../router.js');
            return showView('templates', { caseId: id });
          }
        });
        el.querySelector('[data-edit-case]')?.addEventListener('click', () =>
          editCaseInfo(c, () => { reloadCases?.(); showCaseDetail(id, 'overview'); }));
      }

      if (tab === 'sessions') {
        el.innerHTML = sessions.length
          ? sessions.map(s => `
              <div class="item" style="padding:12px 0;border-bottom:1px solid var(--border-soft)">
                <div class="top">
                  <span class="name">${esc(s.session_date)}</span>
                  <span class="badge ${String(s.session_date).slice(0, 10) >= todayStr ? 'active' : 'trial'}">
                    ${String(s.session_date).slice(0, 10) >= todayStr ? 'قادمة' : 'منتهية'}
                  </span>
                </div>
                ${s.notes ? `<div class="meta">📝 ${esc(s.notes)}</div>` : ''}
                ${s.internal_note ? `<div class="meta" title="مبتظهرش للموكل">🔒 داخلي: ${esc(s.internal_note)}</div>` : ''}
                ${s.session_time ? `<div class="meta">🕘 ${esc(s.session_time)}</div>` : ''}
                ${c.client_id && String(s.session_date).slice(0, 10) >= todayStr
                  ? `<button class="btn btn-ghost btn-sm wa-ghost" data-wa="session" data-wa-id="${s.id}" style="margin-top:6px">💬 تذكير الموكل</button>` : ''}
                ${sessionActionsHTML(s)}
              </div>
            `).join('')
          : empty('مفيش جلسات', '📅');
        // تعديل/حذف → نعيد فتح ملف القضية على تاب الجلسات بالبيانات الجديدة
        bindSessionActions(el, sessions, () => showCaseDetail(id, 'sessions'));
        // إضافة جلسة من جوه ملف القضية
        if (can('agenda.create')) {
          el.insertAdjacentHTML('afterbegin', '<button class="btn btn-primary btn-sm" data-add-case-session style="margin-bottom:10px">➕ جلسة جديدة</button>');
          el.querySelector('[data-add-case-session]').addEventListener('click', async () => {
            const saved = await openModal({
              title: '📅 جلسة جديدة', submitText: 'حفظ الجلسة',
              fields: [
                { name: 'session_date', label: 'تاريخ الجلسة', type: 'date', required: true },
                { name: 'session_time', label: 'الساعة (الرول — اختياري)', type: 'time' },
                { name: 'notes', label: 'ملاحظة / قرار — بتظهر للموكل في البوابة (اختياري)', type: 'textarea' },
                { name: 'internal_note', label: '🔒 ملاحظة داخلية — للمكتب بس، مبتظهرش للموكل (اختياري)', type: 'textarea' },
              ],
              onSubmit: async (d) => {
                await apiJson('/api/sessions', { method: 'POST', body: JSON.stringify({ case_id: id, session_date: d.session_date, session_time: d.session_time || null, notes: d.notes || null, internal_note: d.internal_note || null }) });
              },
            });
            if (saved) { toast('✅ اتسجلت الجلسة', 'ok'); reloadCases?.(); showCaseDetail(id, 'sessions'); }
          });
        }
      }

      if (tab === 'fees') {
        el.innerHTML = fees.length
          ? fees.map(f => `
              <div class="item" style="padding:12px 0;border-bottom:1px solid var(--border-soft)">
                <div class="top">
                  <span class="name">${fmtMoney(f.amount_due)} ${cur()}</span>
                  <span class="badge ${f.status === 'مدفوع بالكامل' ? 'active' : f.status === 'متأخر' ? 'suspended' : 'trial'}">${esc(f.status)}</span>
                </div>
                <div class="meta">مدفوع: ${fmtMoney(f.amount_paid)} ${cur()} · ${esc(f.due_date || '')}</div>
                ${f.notes ? `<div class="meta">📝 ${esc(f.notes)}</div>` : ''}
                ${c.client_id && f.status !== 'مدفوع بالكامل' && (f.amount_due || 0) > (f.amount_paid || 0)
                  ? `<button class="btn btn-ghost btn-sm wa-ghost" data-wa="fee" data-wa-id="${f.id}" style="margin-top:6px">💬 تذكير بالأتعاب</button>` : ''}
                ${canAddPayment() && (f.amount_due || 0) > (f.amount_paid || 0) ? `<button class="btn btn-ghost btn-sm" data-pay-fee="${f.id}" style="margin-top:6px">💵 دفعة</button>` : ''}
                ${canEditFee() ? `<button class="btn btn-ghost btn-sm" data-edit-fee="${f.id}" style="margin-top:6px">✏️ تعديل</button>` : ''}
              </div>
            `).join('')
          : empty('مفيش أتعاب', '💰');
        const feesForPay = fees.map(f => ({ ...f, case_number: c.case_number }));
        quickBar(el, [
          canAddFee() && { key: 'fee', label: '➕ أتعاب جديدة', primary: true },
          canAddPayment() && fees.some(f => (f.amount_due || 0) > (f.amount_paid || 0)) && { key: 'pay', label: '💵 تسجيل دفعة' },
        ], (k) => {
          if (k === 'fee') addFee({ clientId: c.client_id || null, caseId: id }, () => showCaseDetail(id, 'fees'));
          else addPayment({ clientId: c.client_id || null, caseId: id, fees: feesForPay }, () => showCaseDetail(id, 'fees'));
        });
        el.querySelectorAll('[data-pay-fee]').forEach(b => b.addEventListener('click', () =>
          addPayment({ clientId: c.client_id || null, caseId: id, fees: feesForPay, feeId: b.dataset.payFee }, () => showCaseDetail(id, 'fees'))));
        el.querySelectorAll('[data-edit-fee]').forEach(b => b.addEventListener('click', () => {
          const f = fees.find(x => String(x.id) === b.dataset.editFee);
          if (f) editFee(f, () => showCaseDetail(id, 'fees'));
        }));
      }

      if (tab === 'expenses') {
        const SRC = { session: 'جلسة', task: 'مهمة', general: 'مصروف' };
        const onClient = expenses.filter(x => x.billable).reduce((s, x) => s + (Number(x.amount) || 0), 0);
        el.innerHTML = `
          ${can('expenses.create') ? `<button class="btn btn-primary btn-sm" data-add-case-expense style="margin-bottom:10px">➕ مصروف على القضية</button>` : ''}
          ${onClient ? `<div class="meta" style="margin-bottom:8px">على حساب الموكل: <strong>${fmtMoney(onClient)} ${cur()}</strong> (بتظهر في كشف حسابه)</div>` : ''}
          ${expenses.length ? expenses.map(x => `
              <div class="item" style="padding:12px 0;border-bottom:1px solid var(--border-soft)">
                <div class="top">
                  <span class="name">${esc(x.description || 'مصروف')}</span>
                  <span class="num mono" style="color:var(--danger)">${fmtMoney(x.amount)} ${cur()}</span>
                </div>
                <div class="meta">📅 ${esc(x.session_date || x.date || '')} · ${SRC[x.source] || ''} · <span class="exp-who ${x.billable ? 'client' : 'office'}">${x.billable ? 'على الموكل' : 'على المكتب'}</span></div>
                ${can('expenses.delete') ? `<button class="btn btn-ghost btn-sm" data-del-case-exp="${x.source}:${x.id}" style="color:var(--danger);margin-top:6px">🗑 حذف</button>` : ''}
              </div>
            `).join('') : empty('مفيش مصاريف', '💸')}`;
        // حذف مصروف (جلسة / مهمة / عام) — كل نوع ليه مساره، والقيد في الحسابات بيتمسح معاه
        el.querySelectorAll('[data-del-case-exp]').forEach(b => b.addEventListener('click', async () => {
          const [src, xid] = b.dataset.delCaseExp.split(':');
          if (!confirm('متأكد من حذف المصروف ده؟ القيد بتاعه في الحسابات هيتمسح كمان.')) return;
          const path = `/api/expenses/${xid}?source=${src}`; // نفس حذف صفحة المصاريف (جلسة / مهمة / عام)
          try { await apiJson(path, { method: 'DELETE' }); toast('✅ اتحذف المصروف', 'ok'); showCaseDetail(id, 'expenses'); }
          catch (err) { toast(err.message, 'bad'); }
        }));
        el.querySelector('[data-add-case-expense]')?.addEventListener('click', async () => {
          const res = await openModal({
            title: '➕ مصروف على القضية',
            submitText: 'حفظ',
            initialData: { expense_date: localISO(), is_reimbursable: c.client_id ? '1' : '0', payment_method: 'نقدي' },
            fields: [
              { name: 'description', label: 'الوصف', required: true, placeholder: 'رسوم قيد الدعوى / دمغات / انتقالات' },
              { name: 'amount', label: `المبلغ (${cur()})`, type: 'number', required: true },
              { name: 'expense_date', label: 'التاريخ', type: 'date', required: true },
              { name: 'is_reimbursable', label: 'مين هيتحمّله؟', type: 'select', options: [
                ...(c.client_id ? [{ value: '1', label: 'الموكل (يتضاف لحسابه وكشف حسابه)' }] : []),
                ...(c.client_id && hasFeatureFn('accounting') ? [{ value: '2', label: 'من أمانة الموكل (مقدم المصاريف)' }] : []),
                { value: '0', label: 'المكتب' }] },
              { name: 'payment_method', label: 'اتدفع إزاي', type: 'select', options: ['نقدي', 'تحويل بنكي', 'إنستاباي', 'فودافون كاش', 'شيك'] },
            ],
            onSubmit: async (d) => {
              await apiJson('/api/expenses', { method: 'POST', body: JSON.stringify({ ...d, amount: Number(d.amount), case_id: c.id, client_id: c.client_id || null, is_reimbursable: d.is_reimbursable === '1' ? 1 : 0, paid_from_trust: d.is_reimbursable === '2' ? 1 : 0 }) });
            },
          });
          if (res) { toast('✓ اتسجل المصروف', 'ok'); showCaseDetail(c.id, 'expenses'); }
        });
      }

      if (tab === 'docs') {
        renderAttachments(el, {
          caseId: id,
          caseLabel: c.case_number, // اسم فولدر القضية لو الحفظ على كمبيوتر المكتب
          onChange: docs => {
            documents.splice(0, documents.length, ...docs);
            const t = modal.querySelector('.case-tab[data-tab="docs"]');
            if (t) t.textContent = `📎 المستندات (${docs.length})`;
          },
        });
      }

      if (tab === 'ai') {
        renderAiTab(el, c, documents);
      }

      if (tab === 'tasks') {
        el.innerHTML = tasks.length
          ? tasks.map(t => `
              <div class="item" style="padding:12px 0;border-bottom:1px solid var(--border-soft)">
                <div class="top">
                  <span class="name">${esc(t.title)}</span>
                  <span class="badge ${t.status === 'منجزة' ? 'active' : 'trial'}">${esc(t.status)}</span>
                </div>
                <div class="meta">${t.lawyer_name ? '👤 ' + esc(t.lawyer_name) + ' · ' : ''}📅 ${esc(t.due_date || '—')}</div>
                ${t.notes ? `<div class="meta">📝 ${esc(t.notes)}</div>` : ''}
              </div>
            `).join('')
          : empty('مفيش مهام', '✅');
        // إضافة مهمة للقضية من جوه ملفها
        if (can('tasks.create')) {
          el.insertAdjacentHTML('afterbegin', '<button class="btn btn-primary btn-sm" data-add-case-task style="margin-bottom:10px">➕ مهمة جديدة</button>');
          el.querySelector('[data-add-case-task]').addEventListener('click', async () => {
            const saved = await openModal({
              title: '✅ مهمة جديدة للقضية', submitText: 'حفظ المهمة',
              fields: [
                { name: 'title', label: 'المطلوب', required: true },
                { name: 'due_date', label: 'الموعد', type: 'date' },
                { name: 'notes', label: 'التفاصيل (اختياري)', type: 'textarea' },
              ],
              onSubmit: async (d) => {
                await apiJson('/api/tasks', { method: 'POST', body: JSON.stringify({ case_id: id, title: d.title, due_date: d.due_date || null, notes: d.notes || null }) });
              },
            });
            if (saved) { toast('✅ اتسجلت المهمة', 'ok'); showCaseDetail(id, 'tasks'); }
          });
        }
      }
    };

    // يفتح تاب، ولو اتحدد زرار جواه يدوس عليه (مصروف / مهمة من الأزرار السريعة)
    function goTab(tab, clickSel) {
      modal.querySelectorAll('.case-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
      renderTab(tab);
      if (clickSel) document.getElementById('case-tab-content')?.querySelector(clickSel)?.click();
    }

    renderTab(initialTab);
    modal.querySelectorAll('.case-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === initialTab));

    modal.querySelectorAll('.case-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        modal.querySelectorAll('.case-tab').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        renderTab(btn.dataset.tab);
      });
    });

  } catch (e) {
    document.getElementById('case-detail-content').innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

// ============================================================
// تبويب "تحليل ذكي" — تحليل القضية بالذكاء الاصطناعي + المهارات القانونية
// ============================================================
const AI_DRAFT_KEY = id => `mw-case-ai-draft-${id}`;

function renderAiTab(el, c, documents = []) {
  let draft = {};
  try { draft = JSON.parse(localStorage.getItem(AI_DRAFT_KEY(c.id)) || '{}'); } catch {}

  const docsList = documents.length
    ? documents.map(d => `
        <label style="display:flex;align-items:center;gap:8px;padding:6px 0;font-size:13.5px;cursor:pointer">
          <input type="checkbox" class="ai-doc" value="${d.id}" checked style="width:auto">
          <span>📄 ${esc(d.file_name)}</span>
          ${d.doc_type ? `<span class="meta">${esc(d.doc_type)}</span>` : ''}
        </label>`).join('')
    : '<div class="meta">مفيش مرفقات للقضية لسه — ارفع ملف القضية من هنا.</div>';

  el.innerHTML = `
    <div class="ai-meter-slot" style="margin-bottom:10px"></div>
    <div class="card" style="background:var(--gray-50)">
      <div style="font-size:13px;color:var(--text-soft);margin-bottom:10px">
        التحليل بيقرا <strong>مرفقات القضية</strong> وبياناتها وجلساتها تلقائياً، ويستخدم مهارة قانونية حسب نوع القضية ومواد من قاعدة البيانات القانونية.
        الوقائع اختيارية — اكتبها لو عايز تضيف تفاصيل مش موجودة في المستندات.
      </div>

      <h4 style="margin:0 0 6px;font-size:14px">📎 مستندات القضية اللي هتتحلل</h4>
      <div id="ai-docs">${docsList}</div>
      <input type="file" id="ai-upload-file" style="display:none" accept=".pdf,.docx,.txt,.jpg,.jpeg,.png">
      <div style="display:flex;gap:8px;margin:8px 0 12px;flex-wrap:wrap">
        <select id="ai-upload-type" style="flex:1;min-width:150px">
          <option value="">— نوع المستند —</option>
          ${DOC_CATEGORIES.map(c => `<option value="${esc(c.label)}">${c.icon} ${esc(c.label)}</option>`).join('')}
        </select>
        <button class="btn btn-ghost" id="ai-upload-btn" style="flex:1;min-width:150px">⬆️ رفع مستند جديد للقضية</button>
      </div>
      <div id="ai-upload-status" class="status"></div>

      <div class="row">
        <div><label>نوع القضية</label>
          <select id="ai-type"><option value="">— غير محدد —</option>${caseTypeOptions(c.case_type || '')}</select></div>
        <div><label>صفة الموكل</label>
          <select id="ai-role">
            ${['', 'مدعي', 'مدعى عليه', 'متهم', 'مجني عليه / مدعي بالحق المدني', 'طاعن', 'مطعون ضده', 'مستأنف', 'مستأنف ضده']
              .map(r => `<option value="${esc(r)}" ${draft.client_role === r ? 'selected' : ''}>${r ? esc(r) : '— اختر —'}</option>`).join('')}
          </select></div>
      </div>
      <label>الخصم</label>
      <input id="ai-opponent" placeholder="اسم الخصم وصفته (اختياري)" value="${esc(draft.opponent || '')}">
      <label style="margin-top:8px">وقائع إضافية (اختياري)</label>
      <textarea id="ai-facts" rows="4" placeholder="أي تفاصيل مش موجودة في المستندات: موقف الخصم، اللي حصل في الجلسات، اللي الموكل حكاه...">${esc(draft.facts || '')}</textarea>
      <label style="margin-top:8px">الطلبات</label>
      <textarea id="ai-requests" rows="2" placeholder="الطلبات في الدعوى أو اللي الموكل عايزه (اختياري)">${esc(draft.requests || '')}</textarea>
      <details style="margin-top:8px">
        <summary style="cursor:pointer;font-size:13px">📄 لصق نص مستند من القضية (اختياري)</summary>
        <textarea id="ai-doc" rows="5" placeholder="الصق نص صحيفة الدعوى أو العقد أو المحضر...">${esc(draft.document_text || '')}</textarea>
      </details>
      <button class="btn btn-primary" id="ai-run" style="width:100%;margin-top:12px">🤖 حلل القضية</button>
      <button class="btn btn-ghost" id="ai-ask" style="width:100%;margin-top:8px">💬 اسأل المساعد عن القضية دي</button>
    </div>
    <div id="ai-result"></div>
    <div id="ai-history" style="margin-top:12px"></div>
  `;
  mountAiMeter(el.querySelector('.ai-meter-slot'), { compact: true });

  const val = sel => el.querySelector(sel).value.trim();
  const collect = () => ({
    case_type: val('#ai-type'),
    client_role: val('#ai-role'),
    opponent: val('#ai-opponent'),
    facts: val('#ai-facts'),
    requests: val('#ai-requests'),
    document_text: val('#ai-doc'),
  });
  el.querySelectorAll('textarea, input, select').forEach(i => i.addEventListener('input', () => {
    try { localStorage.setItem(AI_DRAFT_KEY(c.id), JSON.stringify(collect())); } catch {}
  }));

  // ⬆️ رفع مستند جديد للقضية من نفس التبويب
  const upFile = el.querySelector('#ai-upload-file');
  const upStatus = el.querySelector('#ai-upload-status');
  el.querySelector('#ai-upload-btn').addEventListener('click', () => {
    if (!el.querySelector('#ai-upload-type').value) {
      upStatus.textContent = '⚠️ اختار نوع المستند الأول';
      upStatus.className = 'status bad';
      return;
    }
    upFile.click();
  });
  upFile.addEventListener('change', async () => {
    const file = upFile.files[0];
    if (!file) return;
    const upType = el.querySelector('#ai-upload-type').value || 'أخرى';
    if (file.size > 10 * 1024 * 1024) {
      upStatus.textContent = '⚠️ الملف أكبر من 10 ميجا';
      upStatus.className = 'status bad';
      return;
    }
    upStatus.textContent = '⏳ جاري الرفع...';
    upStatus.className = 'status';
    try {
      const d = await uploadDocument(file, { caseId: c.id, docType: upType });
      const newId = d?.id ?? d?.document?.id;
      const box = el.querySelector('#ai-docs');
      if (!documents.length) box.innerHTML = '';
      documents.unshift({ id: newId, file_name: file.name, doc_type: upType });
      box.insertAdjacentHTML('afterbegin', `
        <label style="display:flex;align-items:center;gap:8px;padding:6px 0;font-size:13.5px;cursor:pointer">
          <input type="checkbox" class="ai-doc" value="${esc(newId ?? '')}" checked style="width:auto">
          <span>📄 ${esc(file.name)}</span><span class="meta">${esc(upType)} · جديد</span>
        </label>`);
      upStatus.textContent = '✅ اترفع واتضاف للتحليل';
      upStatus.className = 'status ok';
    } catch (e) {
      upStatus.textContent = '⚠️ ' + e.message;
      upStatus.className = 'status bad';
    } finally {
      upFile.value = '';
    }
  });

  // يفتح المساعد القانوني على محادثة عن القضية دي (بيشوف وقائعها وجلساتها ومستنداتها وتحليلاتها)
  el.querySelector('#ai-ask')?.addEventListener('click', async () => {
    try { sessionStorage.setItem('mowakkil_chat_case', String(c.id)); } catch {}
    document.getElementById('case-detail-modal')?.remove();
    const { showView } = await import('../router.js');
    showView('search');
  });

  const out = el.querySelector('#ai-result');
  const btn = el.querySelector('#ai-run');
  btn.addEventListener('click', async () => {
    const body = collect();
    const checked = [...el.querySelectorAll('.ai-doc:checked')].map(i => Number(i.value)).filter(Boolean);
    body.document_ids = checked;
    if (!checked.length && body.facts.length < 30 && body.document_text.length < 30) {
      return toast('اختار مستند من مرفقات القضية أو اكتب الوقائع', 'bad');
    }
    btn.disabled = true;
    btn.textContent = checked.length
      ? `⏳ جاري قراءة ${checked.length} مستند وتحليل القضية (ممكن ياخد دقيقة)...`
      : '⏳ جاري التحليل (ممكن ياخد دقيقة)...';
    out.innerHTML = skeleton(5);
    try {
      const d = await apiJson(`/api/cases/${c.id}/analyze`, { method: 'POST', body: JSON.stringify(body) });
      out.innerHTML = renderCaseAnalysis(d.result, d.provider);
      mountAnalysisExport(out, d.result, c);
      mountCaseTasks(out, d.result, c.id);
      loadCaseAnalyses(el, c.id);
    } catch (e) {
      out.innerHTML = `<div class="warn">${esc(e.message)}</div>`;
    } finally {
      btn.disabled = false;
      btn.textContent = '🤖 حلل القضية';
    }
  });

  loadCaseAnalyses(el, c.id);
}

// تحليل القضية ← مهام: المواعيد الحرجة والخطوات التالية (التاريخ بيتحدد قبل الإضافة)
async function mountCaseTasks(out, r = {}, caseId) {
  const deadlines = (Array.isArray(r.deadlines) ? r.deadlines : []).map(d => typeof d === 'string'
    ? { date: '', title: d } : { date: '', title: d.item || '', detail: [d.period, d.note].filter(Boolean).join(' — ') });
  const steps = (Array.isArray(r.next_steps) ? r.next_steps : []).map(s => ({ date: '', title: typeof s === 'string' ? s : (s.step || s.title || '') }));
  const key_dates = [...deadlines, ...steps].filter(x => x.title);
  if (!key_dates.length) return;
  try {
    const { mountKeyDates } = await import('./search.js');
    mountKeyDates(out, { type: 'case_ai', title: 'تحليل القضية', case_id: caseId, result: { key_dates } });
  } catch (e) { console.warn('case tasks panel failed:', e.message); }
}

const ANALYSIS_LABELS = { case_ai: 'تحليل القضية', contract: '📄 تحليل عقد', document: '📋 تحليل مستند', judgment: '🏛️ تحليل حكم', compare: '🔀 مقارنة نسختين', case: '⚖️ تحليل قضية' };

async function loadCaseAnalyses(el, caseId) {
  const box = el.querySelector('#ai-history');
  if (!box) return;
  try {
    const d = await apiJson(`/api/cases/${caseId}/analyses`, { skipCache: true });
    const items = d.items || [];
    if (!items.length) { box.innerHTML = ''; return; }
    box.innerHTML = `
      <h4 style="margin:8px 0;font-size:14px">🗂️ تحليلات سابقة</h4>
      ${items.map(i => `
        <div class="item" style="cursor:pointer" data-analysis="${i.id}">
          <div class="name">${esc(i.title || 'تحليل')}</div>
          <div class="meta">${esc(ANALYSIS_LABELS[i.type] || 'تحليل القضية')} · ${esc(i.created_at || '')}</div>
        </div>`).join('')}`;
    box.querySelectorAll('[data-analysis]').forEach(it => it.addEventListener('click', async () => {
      try {
        const r = await apiJson(`/api/analyze/history/${it.dataset.analysis}`);
        const out = el.querySelector('#ai-result');
        if (r.type && r.type !== 'case_ai') {
          // تحليل عقد/حكم/مستند/مقارنة اتربط بالقضية من قسم الذكاء الاصطناعي
          const { renderAnalysisResult, mountKeyDates } = await import('./search.js');
          out.innerHTML = renderAnalysisResult(r);
          mountKeyDates(out, r);
        } else {
          out.innerHTML = renderCaseAnalysis(r.result);
          mountAnalysisExport(out, r.result, { case_number: r.title?.replace('تحليل قضية ', '') });
          mountCaseTasks(out, r.result, caseId);
        }
        out.scrollIntoView({ behavior: 'smooth' });
      } catch (e) { toast(e.message, 'bad'); }
    }));
  } catch {
    box.innerHTML = '';
  }
}

// تصدير التحليل (Word / PDF) — بيتحط فوق نتيجة التحليل
function mountAnalysisExport(out, r = {}, c = {}) {
  const bar = document.createElement('div');
  bar.style.cssText = 'display:flex;justify-content:flex-end;margin-top:12px';
  out.prepend(bar);
  const str = x => (typeof x === 'string' ? x : '');
  const fmtList = (arr, f) => (Array.isArray(arr) ? arr.map(x => (typeof x === 'string' ? x : f(x))).filter(Boolean) : []);
  mountExportMenu(bar, () => ({
    title: `التحليل القانوني للقضية ${c.case_number || ''}`.trim(),
    subtitle: [c.court, c.case_type].filter(Boolean).join(' · '),
    meta: filterMeta([['الموكل', c.client_name], ['تقييم فرص النجاح', r.success_probability]]),
    blocks: [
      { type: 'text', heading: 'الملخص', text: str(r.summary) },
      { type: 'kv', heading: 'التكييف والاختصاص', pairs: [['التكييف القانوني', r.classification || '—'], ['المحكمة المختصة', r.competent_court || '—'], ['فرص النجاح', `${r.success_probability || '—'} — ${r.success_reasoning || ''}`]] },
      { type: 'list', heading: 'القوانين والمواد المنطبقة', items: fmtList(r.applicable_laws, x => `${x.law || ''}${x.articles ? ' — ' + x.articles : ''}${x.relevance ? ': ' + x.relevance : ''}`) },
      { type: 'list', heading: 'نقاط القوة', items: fmtList(r.strengths, String) },
      { type: 'list', heading: 'نقاط الضعف', items: fmtList(r.weaknesses, String) },
      { type: 'list', heading: 'الدفوع الشكلية', items: fmtList(r.formal_defenses, x => `${x.defense || ''}${x.applies ? ' (' + x.applies + ')' : ''}${x.basis ? ' — السند: ' + x.basis : ''}`) },
      { type: 'list', heading: 'الدفاع الموضوعي', items: fmtList(r.substantive_defenses, x => `${x.defense || ''}${x.basis ? ' — السند: ' + x.basis : ''}`) },
      { type: 'list', heading: 'دفاع الخصم المتوقع والرد عليه', items: fmtList(r.opponent_arguments, x => `${x.argument || ''} ← الرد: ${x.response || ''}`) },
      { type: 'list', heading: 'المواعيد الحرجة', items: fmtList(r.deadlines, x => `${x.item || ''}: ${x.period || ''}${x.note ? ' (' + x.note + ')' : ''}`) },
      { type: 'list', heading: 'الأدلة والمستندات المطلوبة', items: fmtList(r.evidence_needed, String) },
      { type: 'list', heading: 'الخطوات التالية', items: fmtList(r.next_steps, String) },
      { type: 'list', heading: 'المخاطر', items: fmtList(r.risks, String) },
      { type: 'list', heading: 'معلومات ناقصة', items: fmtList(r.missing_info, String) },
      { type: 'text', heading: 'تنبيه', text: 'تحليل مساعد بالذكاء الاصطناعي — يجب مراجعته من محامٍ قبل الاعتماد عليه، وأي ميعاد أو رقم مادة يُراجع على النص الرسمي.' },
    ],
  }), { formats: ['word', 'pdf'], filename: `تحليل_قضية_${c.case_number || ''}` });
}

// ============================================================
// فريق القضية (مين مكلّف بيها) — اللي دوره "المكلّف بيها بس" بيشوف القضايا دي بس
// ============================================================
async function renderCaseTeam(el, caseId) {
  if (!el) return;
  let members = [], directory = [];
  try {
    [members, directory] = await Promise.all([
      apiJson(`/api/cases/${caseId}/members`, { skipCache: true }),
      can('cases.edit') ? apiJson('/api/team/directory') : Promise.resolve([]),
    ]);
  } catch (e) {
    el.innerHTML = `<h4 style="margin:0 0 8px;font-size:14px">👥 فريق القضية</h4><div class="meta">${esc(e.message)}</div>`;
    return;
  }
  const ids = new Set(members.map(m => m.id));
  const show = () => {
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center">
        <h4 style="margin:0;font-size:14px">👥 فريق القضية</h4>
        ${can('cases.edit') ? '<button class="btn btn-ghost btn-sm" data-team-edit>✏️ تعديل</button>' : ''}
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">
        ${members.length ? members.map(m => `<span class="badge active">${esc(m.full_name || '—')}</span>`).join('')
          : '<span class="meta">محدش متكلّف بالقضية دي لسه.</span>'}
      </div>`;
    el.querySelector('[data-team-edit]')?.addEventListener('click', edit);
  };
  const edit = () => {
    el.innerHTML = `
      <h4 style="margin:0 0 8px;font-size:14px">👥 مين مكلّف بالقضية دي؟</h4>
      <div style="display:grid;gap:6px">
        ${directory.map(u => `<label class="perm-check"><input type="checkbox" value="${u.id}" ${ids.has(u.id) ? 'checked' : ''}>
          ${esc(u.full_name || '—')} <span class="meta" style="margin:0">(${esc(u.role_label)})</span></label>`).join('')}
      </div>
      <div style="display:flex;gap:8px;margin-top:10px">
        <button class="btn btn-primary btn-sm" data-team-save>حفظ</button>
        <button class="btn btn-ghost btn-sm" data-team-cancel>إلغاء</button>
      </div>`;
    el.querySelector('[data-team-cancel]').addEventListener('click', show);
    el.querySelector('[data-team-save]').addEventListener('click', async () => {
      const user_ids = [...el.querySelectorAll('input:checked')].map(i => Number(i.value));
      try {
        await apiJson(`/api/cases/${caseId}/members`, { method: 'PUT', body: JSON.stringify({ user_ids }) });
        toast('اتحفظ فريق القضية ✓', 'ok');
        renderCaseTeam(el, caseId);
      } catch (e) { toast(e.message, 'bad'); }
    });
  };
  show();
}

// مراجعة الأسانيد آلياً (من السيرفر: verified / not_found / law_unknown)
function citeBadge(status) {
  if (status === 'verified') return '<span class="cite-badge ok">✓ متحقق</span>';
  if (status === 'not_found') return '<span class="cite-badge warn">⚠️ غير متحقق</span>';
  if (status === 'law_unknown') return '<span class="cite-badge info">ℹ️ يُراجع يدوياً</span>';
  if (status === 'repealed') return '<span class="cite-badge warn">⛔ قانون ملغى</span>';
  if (status === 'review') return '<span class="cite-badge info">🔄 عليه تعديلات — يُراجع</span>';
  return '';
}

function citationsSection(c) {
  if (!c || !c.checked) return '';
  const items = (c.items || []).map(i => `<li>${esc(i.citation)} ${citeBadge(i.status)}</li>`).join('');
  return `
    <div class="card cite-check" style="margin-bottom:10px">
      <h4 style="margin:0 0 6px;font-size:14px">🔎 مراجعة الأسانيد آلياً</h4>
      <div><span class="cite-ok">${esc(c.verified || 0)} متحقق</span> من ${esc(c.checked)} استشهاد في قاعدة المواد
        ${c.not_found ? ` · <span class="cite-warn">${esc(c.not_found)} غير متحقق</span>` : ''}
        ${c.law_unknown ? ` · ${esc(c.law_unknown)} بقوانين مش في القاعدة` : ''}
        ${c.repealed ? ` · <span class="cite-warn">${esc(c.repealed)} بقانون ملغى</span>` : ''}
        ${c.review ? ` · ${esc(c.review)} بقوانين عليها تعديلات` : ''}</div>
      ${items ? `<ul style="margin:8px 0 0;padding-inline-start:20px">${items}</ul>` : ''}
      <div class="meta" style="font-size:12px;margin-top:6px">«غير متحقق» معناها إن المادة مش موجودة في قاعدة المواد عندنا — ممكن تكون غلط أو القاعدة ناقصة. راجعها على النص الرسمي قبل التقديم.</div>
    </div>`;
}

function renderCaseAnalysis(r = {}, provider = '') {
  if (r._raw) {
    return `<div class="card"><h4>📝 التحليل</h4><div style="white-space:pre-wrap">${esc(r.summary || '')}</div></div>`;
  }
  const list = (arr, fmt = x => esc(typeof x === 'string' ? x : JSON.stringify(x))) =>
    Array.isArray(arr) && arr.length ? `<ul style="margin:0;padding-inline-start:20px">${arr.map(x => `<li style="margin-bottom:6px">${fmt(x)}</li>`).join('')}</ul>` : '<div class="meta">—</div>';
  const section = (icon, title, html) => `
    <div class="card" style="margin-bottom:10px">
      <h4 style="margin:0 0 8px;font-size:14px">${icon} ${title}</h4>
      ${html}
    </div>`;
  const prob = String(r.success_probability || '');
  const probColor = prob.includes('عالي') ? 'var(--success)' : prob.includes('منخفض') ? 'var(--danger)' : 'var(--warning, #AF6D0A)';
  const meta = r._meta || {};

  return `
    <div style="margin-top:12px">
      ${section('📌', 'الملخص', `<div>${esc(r.summary || '—')}</div>
        ${r.classification ? `<div class="meta" style="margin-top:6px">⚖️ التكييف: ${esc(r.classification)}</div>` : ''}
        ${r.competent_court ? `<div class="meta">🏛️ المحكمة المختصة: ${esc(r.competent_court)}</div>` : ''}`)}
      ${prob ? section('🎯', 'تقييم فرص النجاح', `<strong style="color:${probColor}">${esc(prob)}</strong>
        <div class="meta" style="margin-top:4px">${esc(r.success_reasoning || '')}</div>`) : ''}
      ${section('📚', 'القوانين والمواد المنطبقة', list(r.applicable_laws, x => typeof x === 'string' ? esc(x)
        : `<strong>${esc(x.law || '')}</strong>${x.articles ? ` — ${esc(x.articles)}` : ''}${citeBadge(x.verification)}<div class="meta">${esc(x.relevance || '')}</div>`))}
      ${citationsSection(meta.citations)}
      ${Array.isArray(r._naqd) && r._naqd.length ? section('🏛️', 'أحكام نقض مرتبطة بالقضية', `
        ${r._naqd.map(p => `<div style="margin-bottom:10px"><strong>${esc(p.cite)}</strong>${p.article ? `<div class="meta">مرتبط بـ: ${esc(p.article)}</div>` : ''}<div style="line-height:1.8;margin-top:2px">${esc(p.text)}</div></div>`).join('')}
        <div class="meta" style="font-size:12px">⚠️ مبادئ من مجموعات المكتب الفني منقولة آلياً — راجعها على الأصل قبل ما تستشهد بيها. تلاقيها كاملة في «المكتبة القانونية».</div>`) : ''}
      ${section('💪', 'نقاط القوة', list(r.strengths))}
      ${section('⚠️', 'نقاط الضعف', list(r.weaknesses))}
      ${section('📋', 'الدفوع الشكلية', list(r.formal_defenses, x => typeof x === 'string' ? esc(x)
        : `<strong>${esc(x.defense || '')}</strong>${x.applies ? ` <span class="meta">(${esc(x.applies)})</span>` : ''}<div class="meta">${esc(x.basis || '')}</div>`))}
      ${section('⚖️', 'الدفاع الموضوعي', list(r.substantive_defenses, x => typeof x === 'string' ? esc(x)
        : `<strong>${esc(x.defense || '')}</strong><div class="meta">${esc(x.basis || '')}</div>`))}
      ${section('🥊', 'دفاع الخصم المتوقع والرد عليه', list(r.opponent_arguments, x => typeof x === 'string' ? esc(x)
        : `<strong>${esc(x.argument || '')}</strong><div class="meta">↩️ ${esc(x.response || '')}</div>`))}
      ${section('⏰', 'المواعيد الحرجة', list(r.deadlines, x => typeof x === 'string' ? esc(x)
        : `<strong>${esc(x.item || '')}</strong>: ${esc(x.period || '')}${x.note ? `<div class="meta">${esc(x.note)}</div>` : ''}`))}
      ${section('🗂️', 'الأدلة والمستندات المطلوبة', list(r.evidence_needed))}
      ${section('➡️', 'الخطوات التالية', list(r.next_steps))}
      ${section('🚨', 'المخاطر', list(r.risks))}
      ${section('❓', 'معلومات ناقصة', list(r.missing_info))}
      ${Array.isArray(meta.documents) && meta.documents.length ? `
        <div class="meta" style="font-size:12px;margin-top:6px">📎 المستندات المقروءة:
          ${meta.documents.map(d => d.read
            ? `✅ ${esc(d.file_name)}`
            : `⚠️ ${esc(d.file_name)} (${esc(d.error || 'مفيش نص')})`).join(' · ')}
        </div>` : ''}
      <div class="meta" style="font-size:12px;margin-top:6px">
        ${meta.skill ? `🧠 المهارة المستخدمة: ${esc(meta.skill)} · ` : ''}📚 مواد من الداتابيز: ${esc(meta.articles_found ?? 0)}
        ${provider ? ` · 🤖 ${esc(provider)}` : ''}
        ${meta.privacy ? ` · 🔒 ${esc({ strict: 'وضع سري', balanced: 'وضع متوازن', off: 'موقوف' }[meta.privacy.mode] || meta.privacy.mode)}${meta.privacy.masked ? ` (اتخفى ${esc(meta.privacy.masked)} بيان شخصي)` : ''}` : ''}
        <br>⚠️ تحليل مساعد بالذكاء الاصطناعي — لازم مراجعته من محامٍ قبل الاعتماد عليه، وأي ميعاد أو رقم مادة يُراجع على النص الرسمي.
      </div>
    </div>`;
}
// ============================================================
// الفروع (الباقة المتقدمة)
// ============================================================
async function loadBranches() {
  if (!hasFeatureFn('finance_advanced')) return [];
  try { const l = await apiJson('/api/branches', { silent: true }); return (l || []).filter(b => b.active); } catch { return []; }
}
async function fillBranchSelect(sel, wrap) {
  if (!sel) return;
  const list = await loadBranches();
  if (!list.length || !sel.isConnected) return;
  sel.insertAdjacentHTML('beforeend', list.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join(''));
  if (wrap) wrap.hidden = false;
}
async function fillCaseBranch(root, c) {
  const wrap = root.querySelector('#cp-branch-wrap');
  if (!wrap) return;
  const list = await loadBranches();
  if (!list.length || !wrap.isConnected) return;
  wrap.style.display = 'flex';
  const sel = root.querySelector('#cp-branch');
  if (!sel) { const n = root.querySelector('#cp-branch-name'); if (n) n.textContent = list.find(b => b.id === c.branch_id)?.name || '—'; return; }
  sel.insertAdjacentHTML('beforeend', list.map(b => `<option value="${b.id}" ${b.id === c.branch_id ? 'selected' : ''}>${esc(b.name)}</option>`).join(''));
  sel.addEventListener('change', async () => {
    try {
      await apiJson(`/api/cases/${c.id}`, { method: 'PATCH', body: JSON.stringify({ branch_id: sel.value || null }) });
      c.branch_id = sel.value ? Number(sel.value) : null;
      toast('✅ اتغيّر الفرع', 'ok');
    } catch (e) { toast('⚠️ ' + e.message, 'bad'); sel.value = c.branch_id || ''; }
  });
}
