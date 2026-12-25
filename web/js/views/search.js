// web/js/views/search.js
import { apiJson } from '../api.js';
import { esc, toast, skeleton } from '../ui.js';
import { mountExportMenu } from '../exporter.js';
import { mountAiMeter } from '../ai-usage.js';
import { mountDocStudio, saveDocDialog } from '../doc-studio.js';
import { dateLocale, fmtDay, hijriDate, isSaudi } from '../country.js';
import { AI_MODES, aiMode, checkModeInput } from '../ai-modes.js';
import { bindDictation, dictationSupported } from '../dictation.js';

const GOV_LINKS = [
  { name: 'منصة مصر الرقمية', desc: 'خدمات التوثيق والتقاضي الإلكتروني', url: 'https://digital.gov.eg', icon: '🇪🇬' },
  { name: 'البوابة القانونية للتشريعات', desc: 'كل القوانين واللوائح والقرارات', url: 'https://elpai.idsc.gov.eg', icon: '📖' },
  { name: 'محكمة النقض', desc: 'المبادئ والأحكام الصادرة', url: 'https://www.cc.gov.eg', icon: '⚖️' },
  { name: 'مجلس الدولة', desc: 'أحكام القضاء الإداري', url: 'https://www.esc.gov.eg', icon: '🏛️' },
  { name: 'وزارة العدل', desc: 'خدمات الشهر العقاري والتوثيق', url: 'https://www.moj.gov.eg', icon: '📋' },
  { name: 'مصلحة الضرائب المصرية', desc: 'الخدمات الضريبية والقوانين', url: 'https://www.eta.gov.eg', icon: '💰' },
  { name: 'هيئة الاستثمار', desc: 'قوانين وخدمات الاستثمار', url: 'https://www.gafi.gov.eg', icon: '🏢' },
  { name: 'جهاز حماية المستهلك', desc: 'شكاوى وقوانين حماية المستهلك', url: 'https://www.consumer.gov.eg', icon: '🛡️' },
];

// المكتب السعودي: الجهات والمنصات العدلية السعودية
const GOV_LINKS_SA = [
  { name: 'منصة ناجز', desc: 'الخدمات العدلية الإلكترونية: رفع الدعاوى والجلسات والتنفيذ', url: 'https://najiz.sa', icon: '🇸🇦' },
  { name: 'هيئة الخبراء بمجلس الوزراء', desc: 'نصوص الأنظمة واللوائح السعودية الرسمية', url: 'https://laws.boe.gov.sa', icon: '📖' },
  { name: 'وزارة العدل', desc: 'الخدمات العدلية والتوثيق والمبادئ القضائية', url: 'https://www.moj.gov.sa', icon: '⚖️' },
  { name: 'ديوان المظالم', desc: 'القضاء الإداري وأحكامه', url: 'https://www.bog.gov.sa', icon: '🏛️' },
  { name: 'النيابة العامة', desc: 'خدمات النيابة والقضايا الجزائية', url: 'https://www.pp.gov.sa', icon: '📋' },
  { name: 'هيئة الزكاة والضريبة والجمارك', desc: 'ضريبة القيمة المضافة والفوترة الإلكترونية', url: 'https://zatca.gov.sa', icon: '💰' },
  { name: 'وزارة التجارة', desc: 'السجلات التجارية والأنظمة التجارية', url: 'https://mc.gov.sa', icon: '🏢' },
  { name: 'الهيئة السعودية للمحامين', desc: 'شؤون المهنة والتراخيص', url: 'https://sba.gov.sa', icon: '🛡️' },
];
const govLinks = () => (isSaudi() ? GOV_LINKS_SA : GOV_LINKS);

// ترحيب الشات: المكتب السعودي بالفصحى ومن غير ذكر قاعدة النصوص المصرية
function chatWelcome(withFiles) {
  const p = (inner) => `<h3 style="margin:0 0 8px;font-size:20px">${isSaudi() ? 'أهلاً بك!' : 'أهلاً بيك!'}</h3>
    <p style="color:var(--text-soft);margin:0 0 20px;font-size:14px;line-height:1.7">${inner}</p>`;
  if (isSaudi()) {
    return p(`أنا مساعدك القانوني، أجيب وفق <strong>الأنظمة السعودية</strong> مستندًا إلى نصوصها الرسمية (<strong>أكثر من 340 نظاماً ولائحة سارية — نحو 14,700 مادة</strong>: العمل، المرافعات، الإجراءات الجزائية، التنفيذ، المحاماة، المعاملات المدنية، الأحوال الشخصية، الشركات وغيرها)، ويمكنني البحث في <strong>الإنترنت</strong> عند الحاجة.`
      + (withFiles ? '<br>يمكنك أيضًا رفع ملف (PDF/Word/صورة) لأحلّله.' : ''));
  }
  return p(`أنا مساعدك القانوني. بستخدم قاعدة بيانات فيها <strong>5,828 مادة قانونية</strong>
    + بقدر أدور في <strong>الإنترنت</strong> لو محتاج.` + (withFiles ? '<br>ممكن كمان ترفع ملف (PDF/Word/صورة) وأنا أحلله.' : ''));
}
const legalSystemWord = () => (isSaudi() ? 'الأنظمة السعودية' : 'القانون المصري');

export async function render(host) {
  host.innerHTML = `
    <div class="tabs" style="display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap">
      <button class="tab-btn primary" data-tab="chat">💬 مساعد قانوني ذكي</button>
      <button class="tab-btn ghost" data-tab="analyze">🧠 تحليل ذكي</button>
      <button class="tab-btn ghost" data-tab="generate">📝 المستندات</button>
    </div>
    <div id="ai-meter-host" style="margin-bottom:12px"></div>

    <!-- ==================== شات المساعد ==================== -->
    <div id="tab-chat" class="tab-content">
      <div class="card" style="padding:0;overflow:hidden">
        <div class="chat-header">
          <div class="chat-avatar" role="img" aria-label="مُوكِّل"></div>
          <div style="flex:1">
            <div class="chat-title">المساعد القانوني الذكي</div>
            <div class="chat-subtitle">يبحث في قاعدة البيانات + الإنترنت</div>
          </div>
          <button class="chat-new-btn" id="chat-new" title="محادثة جديدة">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
              <line x1="12" y1="5" x2="12" y2="19"/>
              <line x1="5" y1="12" x2="19" y2="12"/>
            </svg>
          </button>
          <button class="chat-new-btn" id="chat-history-btn" title="المحادثات السابقة">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
              <circle cx="12" cy="12" r="10"/>
              <polyline points="12 6 12 12 16 14"/>
            </svg>
          </button>
        </div>

        <div class="chat-casebar" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px 14px;border-bottom:1px solid var(--border-soft);background:var(--bg)">
          <span style="font-size:13px;font-weight:600">📁 بتسأل عن:</span>
          <select id="chat-case" style="flex:1;min-width:200px;max-width:460px;padding:6px 10px"><option value="">💬 سؤال قانوني عام</option></select>
          <span id="chat-case-hint" style="font-size:12px;color:var(--ink-soft)"></span>
        </div>

        <div class="chat-modes" role="group" aria-label="أوضاع جاهزة">
          <span class="chat-modes-lbl">⚡ أوضاع جاهزة:</span>
          ${AI_MODES.map(m => `<button type="button" class="chat-mode" data-mode="${m.id}" aria-pressed="false">${m.icon} ${esc(m.label)}</button>`).join('')}
        </div>
        <style>
          .chat-modes{display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:8px 14px;border-bottom:1px solid var(--border-soft)}
          .chat-modes-lbl{font-size:12.5px;font-weight:700;color:var(--ink-soft,#667085)}
          .chat-mode{padding:4px 10px !important;font-size:12.5px !important;min-height:0 !important;border-radius:999px !important;border:1px solid var(--border-soft,#e4e7ec) !important;background:var(--surface,#fff) !important;color:var(--ink,#101828) !important;box-shadow:none !important;white-space:nowrap}
          .chat-mode[aria-pressed="true"]{background:var(--brand,#0B2447) !important;color:#fff !important;border-color:var(--brand,#0B2447) !important}
          .chat-mic-btn{display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;flex:none;border-radius:50%;border:none;background:transparent;color:var(--ink-soft,#667085);cursor:pointer;padding:0 !important;min-height:0 !important;box-shadow:none !important}
          .chat-mic-btn.rec-on{background:#D92D20 !important;color:#fff !important;animation:micPulse 1.2s ease-in-out infinite}
          @keyframes micPulse{50%{box-shadow:0 0 0 6px rgba(217,45,32,.2)}}
          @media (prefers-reduced-motion:reduce){.chat-mic-btn.rec-on{animation:none}}
        </style>

        <div id="chat-messages" class="chat-messages">
          <div class="chat-welcome">
            ${chatWelcome(true)}
            <div id="chat-sugg"></div>
          </div>
        </div>

        <div id="chat-attachment" class="chat-attachment" style="display:none">
          <div class="chat-attachment-info">
            <span class="chat-attachment-icon">📎</span>
            <span class="chat-attachment-name" id="chat-attachment-name"></span>
            <button class="chat-attachment-remove" id="chat-attachment-remove">✕</button>
          </div>
        </div>

        <div class="chat-input-area">
          <label class="chat-attach-btn" title="إرفاق ملف">
            <input type="file" id="chat-file-input" accept=".pdf,.docx,.txt,.jpg,.jpeg,.png,.webp" style="display:none">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
            </svg>
          </label>
          <textarea id="chat-input" class="chat-input" placeholder="اكتب سؤالك القانوني..." rows="1"></textarea>
          <button type="button" id="chat-mic" class="chat-mic-btn" title="إملاء بالصوت" aria-label="إملاء بالصوت" aria-pressed="false" style="display:none">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="17" x2="12" y2="22"/></svg>
          </button>
          <button id="chat-send" class="chat-send-btn" title="إرسال">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="22" y1="2" x2="11" y2="13"/>
              <polygon points="22 2 15 22 11 13 2 9 22 2"/>
            </svg>
          </button>
        </div>
      </div>

      <div class="card" style="margin-top:16px">
        <h3>🌐 بوابات حكومية رسمية</h3>
        <div class="gov-links-grid">
          ${govLinks().map(link => `
            <a class="gov-link" href="${link.url}" target="_blank" rel="noopener">
              <div class="gov-link-icon">${link.icon}</div>
              <div class="gov-link-body">
                <div class="gov-link-name">${esc(link.name)}</div>
                <div class="gov-link-desc">${esc(link.desc)}</div>
              </div>
              <div class="gov-link-arrow">↗</div>
            </a>
          `).join('')}
        </div>
      </div>
    </div>

    <!-- ==================== تحليل ذكي ==================== -->
    <div id="tab-analyze" class="tab-content" style="display:none">
      <div class="card">
        <h3>🧠 التحليل الذكي</h3>
        <p style="font-size:12.5px;color:var(--ink-soft);margin-top:-6px">
          حلل عقد، قضية، أو مستند — وطلع المخاطر والدفوع والتوصيات.
        </p>

        <label>نوع التحليل</label>
        <div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap">
          <button class="analyze-type-btn primary" data-type="contract">📄 عقد</button>
          <button class="analyze-type-btn ghost" data-type="case">⚖️ قضية</button>
          <button class="analyze-type-btn ghost" data-type="document">📋 مستند</button>
          <button class="analyze-type-btn ghost" data-type="judgment">🏛️ حكم</button>
          <button class="analyze-type-btn ghost" data-type="compare">🔀 مقارنة نسختين</button>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin-bottom:6px">
          <div><label>⚡ ربط بقضية (اختياري)</label><select id="analyze-case"><option value="">— من غير —</option></select>
            <div style="font-size:11.5px;color:var(--text-3);margin-top:4px">لو سبت النص فاضي، هنحلل مستندات القضية المرفوعة وجلساتها.</div></div>
          <div id="analyze-party-wrap" hidden><label>الطرف اللي بنمثله</label><input id="analyze-party" placeholder="مثلاً: المستأجر / شركة النيل"></div>
        </div>

        <label style="margin-top:10px" id="analyze-text-label">النص</label>
        <textarea id="analyze-text" placeholder="الصق النص هنا..." style="min-height:140px"></textarea>
        <div id="analyze-b-wrap" hidden>
          <label style="margin-top:10px">النسخة الجديدة</label>
          <textarea id="analyze-text-b" placeholder="الصق النسخة الجديدة هنا..." style="min-height:140px"></textarea>
          <label class="file-btn ghost" style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;padding:8px 14px;border-radius:8px;margin-top:6px">
            📎 رفع النسخة الجديدة
            <input type="file" id="analyze-file-b" accept=".pdf,.docx,.txt,.jpg,.jpeg,.png,.webp,.heic" multiple style="display:none">
          </label>
        </div>

        <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">
          <label class="file-btn ghost" style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;padding:8px 14px;border-radius:8px">
            📎 رفع ملف القضية (PDF / صور / Word — ممكن أكتر من ملف)
            <input type="file" id="analyze-file" accept=".pdf,.docx,.txt,.jpg,.jpeg,.png,.webp,.heic" multiple style="display:none">
          </label>
          <button class="primary" id="analyze-btn">🧠 حلل</button>
        </div>
        <div id="analyze-file-name" style="font-size:12px;color:var(--ink-soft);margin-top:6px"></div>

        <div id="analyze-out" style="margin-top:14px"></div>
        <div class="warn">⚠️ التحليل استرشادي — راجعه مع محامٍ متخصص.</div>
      </div>

      <div class="card">
        <h3>📚 التحليلات السابقة</h3>
        <div id="analyses-list"><div style="color:var(--ink-soft);font-size:13px">جاري التحميل...</div></div>
      </div>
    </div>

    <!-- ==================== المستندات: قوالب + توليد + محفوظة (doc-studio.js) ==================== -->
    <div id="tab-generate" class="tab-content" style="display:none"></div>
  `;

  mountAiMeter(host.querySelector('#ai-meter-host'));

  // ==================== Tab Switching ====================
  const tabs = host.querySelectorAll('.tab-btn');
  const contents = {
    chat: host.querySelector('#tab-chat'),
    analyze: host.querySelector('#tab-analyze'),
    generate: host.querySelector('#tab-generate'),
  };

  tabs.forEach(btn => {
    btn.addEventListener('click', () => {
      tabs.forEach(b => { b.classList.remove('primary'); b.classList.add('ghost'); });
      btn.classList.remove('ghost');
      btn.classList.add('primary');
      Object.values(contents).forEach(c => c.style.display = 'none');
      const target = btn.dataset.tab;
      if (contents[target]) contents[target].style.display = '';
      if (target === 'analyze') loadAnalyses();
    });
  });

  // ==================== Chat Logic ====================
  let chatHistory = [];
  let currentSessionId = null;
  let attachmentText = null;
  let attachmentName = '';

  const chatMessages = host.querySelector('#chat-messages');
  const chatInput = host.querySelector('#chat-input');
  const chatSend = host.querySelector('#chat-send');
  const chatFileInput = host.querySelector('#chat-file-input');
  const chatAttachment = host.querySelector('#chat-attachment');
  const chatAttachmentName = host.querySelector('#chat-attachment-name');
  const chatAttachmentRemove = host.querySelector('#chat-attachment-remove');

  chatSend.addEventListener('click', sendMessage);
  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });
  chatInput.addEventListener('input', () => {
    chatInput.style.height = 'auto';
    chatInput.style.height = Math.min(chatInput.scrollHeight, 120) + 'px';
  });

  // ==================== الأوضاع الجاهزة + الإملاء ====================
  const DEFAULT_PH = chatInput.placeholder;
  let activeMode = null;
  function setMode(id) {
    activeMode = id && id !== activeMode ? id : null;
    host.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === activeMode ? 'true' : 'false'));
    chatInput.placeholder = activeMode ? aiMode(activeMode).placeholder : DEFAULT_PH;
    if (activeMode) chatInput.focus();
  }
  host.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
  const micBtn = host.querySelector('#chat-mic');
  if (dictationSupported()) {
    micBtn.style.display = '';
    bindDictation(micBtn, chatInput, { lang: isSaudi() ? 'ar-SA' : 'ar-EG', onError: m => toast(m, 'bad') });
  }

  // ==================== اقتراحات (حسب التخصص، أو أسئلة عن القضية المختارة) ====================
  let currentCaseId = null;
  let suggArea = 'general';
  function fillSuggestions() {
    const box = chatMessages.querySelector('#chat-sugg');
    if (!box) return;
    const list = currentCaseId ? CASE_QUESTIONS : (SPECIALTY_QUESTIONS()[suggArea] || []);
    const areas = currentCaseId ? '' : '<div class="chat-areas" style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center;margin-bottom:10px">'
      + SPECIALTIES.map(([k, label]) => '<button class="' + (k === suggArea ? 'primary' : 'ghost') + '" data-area="' + k + '" style="padding:4px 10px;font-size:12.5px">' + label + '</button>').join('') + '</div>';
    box.innerHTML = areas + '<div class="chat-suggestions">'
      + list.map(([q, label]) => '<button class="chat-suggestion" data-suggestion="' + esc(q) + '">' + esc(label || q) + '</button>').join('') + '</div>';
    box.querySelectorAll('[data-area]').forEach(b => b.addEventListener('click', () => { suggArea = b.dataset.area; fillSuggestions(); }));
    box.querySelectorAll('[data-suggestion]').forEach(btn => btn.addEventListener('click', () => { chatInput.value = btn.dataset.suggestion; sendMessage(); }));
  }
  fillSuggestions();

  // ==================== اختيار قضية للمحادثة ====================
  const caseSel = host.querySelector('#chat-case');
  const caseHint = host.querySelector('#chat-case-hint');
  function setCase(id, { silent } = {}) {
    currentCaseId = id ? Number(id) : null;
    caseSel.value = currentCaseId ? String(currentCaseId) : '';
    caseHint.textContent = currentCaseId ? 'المساعد شايف بيانات القضية وجلساتها ومستنداتها وتحليلاتها' : '';
    if (!silent) fillSuggestions();
  }
  const casesReady = apiJson('/api/cases').then(cs => {
    caseSel.innerHTML += (cs || []).map(c => '<option value="' + c.id + '">' + esc([c.case_number, c.client_name, c.court].filter(Boolean).join(' — ') || 'قضية #' + c.id) + '</option>').join('');
  }).catch(() => {});
  caseSel.addEventListener('change', () => {
    const next = caseSel.value;
    // تغيير القضية في نص محادثة = محادثة جديدة (عشان السياقين ميتلخبطوش)
    if (chatHistory.length && !confirm('تغيير القضية هيبدأ محادثة جديدة. متأكد؟')) { caseSel.value = currentCaseId ? String(currentCaseId) : ''; return; }
    if (chatHistory.length) resetChat();
    setCase(next);
  });
  // جاي من زرار «اسأل المساعد» في ملف القضية
  try {
    const fromCase = sessionStorage.getItem('mowakkil_chat_case');
    if (fromCase) { sessionStorage.removeItem('mowakkil_chat_case'); casesReady.then(() => setCase(fromCase)); }
  } catch {}

  host.querySelector('#chat-new').addEventListener('click', () => {
    if (chatHistory.length > 0 && !confirm('هيتم بدء محادثة جديدة. متأكد؟')) return;
    resetChat();
  });

  host.querySelector('#chat-history-btn').addEventListener('click', showHistoryModal);

  chatFileInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    attachmentName = file.name;
    chatAttachmentName.textContent = file.name;
    chatAttachment.style.display = 'block';
    toast('جاري استخراج النص...', 'ok');

    try {
      attachmentText = await extractAnyFile(file, host);
      toast(`✅ تم استخراج ${attachmentText.length} حرف`, 'ok');
    } catch (err) {
      toast('فشل: ' + err.message, 'bad');
      chatAttachment.style.display = 'none';
      attachmentText = null;
      attachmentName = '';
    }
  });

  chatAttachmentRemove.addEventListener('click', () => {
    chatAttachment.style.display = 'none';
    chatFileInput.value = '';
    attachmentText = null;
    attachmentName = '';
  });

  function resetChat() {
    setMode(null);
    chatHistory = [];
    currentSessionId = null;
    attachmentText = null;
    attachmentName = '';
    chatAttachment.style.display = 'none';
    chatFileInput.value = '';
    chatMessages.innerHTML = `
      <div class="chat-welcome">
        ${chatWelcome(false)}
        <div id="chat-sugg"></div>
      </div>
    `;
    fillSuggestions();
  }

  function scrollToBottom() {
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function addMessage(role, content, opts = {}) {
    const welcome = chatMessages.querySelector('.chat-welcome');
    if (welcome) welcome.remove();

    const msg = document.createElement('div');
    msg.className = `chat-message chat-message-${role}`;
    if (role === 'user') {
      msg.innerHTML = `<div class="chat-bubble chat-bubble-user">${esc(content).replace(/\n/g, '<br>')}</div>`;
    } else {
      msg.innerHTML = `
        <div class="chat-bubble chat-bubble-assistant">
          <div class="chat-ai-icon">⚖️</div>
          <div class="chat-ai-text">${formatAIResponse(content)}</div>
        </div>
      `;
      // نسخ / Word / حفظ في القضية — للإجابات الحقيقية بس (مش رسايل الخطأ)
      if (opts.actions !== false && !/^⚠️|^معلش، حصل خطأ/.test(content)) {
        const bar = document.createElement('div');
        bar.className = 'chat-answer-actions';
        bar.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:10px;padding-top:8px;border-top:1px dashed var(--border-soft)';
        bar.innerHTML = '<button class="ghost" data-a="copy" style="padding:3px 10px;font-size:12px">📋 نسخ</button><span data-a="export"></span><button class="ghost" data-a="save" style="padding:3px 10px;font-size:12px">💾 حفظ في القضية</button><div class="meta" style="flex-basis:100%;margin:4px 0 0;font-size:11.5px">⚠️ مسودة من الذكاء الاصطناعي للمراجعة — مش بديل عن رأي المحامي. راجع المواد والمواعيد من مصدرها قبل الاعتماد عليها.</div>';
        const plain = String(content).replace(/\*\*/g, '');
        const question = opts.question || '';
        bar.querySelector('[data-a="copy"]').addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(plain); toast('📋 اتنسخ', 'ok'); } catch { toast('انسخ يدوي', 'bad'); }
        });
        mountExportMenu(bar.querySelector('[data-a="export"]'), () => ({
          title: 'رأي قانوني', meta: question ? [['السؤال', question.slice(0, 300)]] : [], blocks: [{ type: 'text', text: plain }],
        }), { formats: ['word', 'pdf'], label: '⬇️ Word', filename: 'رأي قانوني' });
        bar.querySelector('[data-a="save"]').addEventListener('click', () => saveDocDialog({
          title: question ? 'رأي قانوني: ' + question.slice(0, 70) : 'رأي قانوني', body: plain, source: 'ai', case_id: currentCaseId,
        }));
        // جوه فقاعة الإجابة نفسها (رسالة الشات flex، فلو اتحطت جنبها بتتمط)
        (msg.querySelector('.chat-ai-text') || msg).appendChild(bar);
      }
    }
    chatMessages.appendChild(msg);
    scrollToBottom();
  }

  function addTyping() {
    const msg = document.createElement('div');
    msg.className = 'chat-message chat-message-assistant';
    msg.id = 'typing-indicator';
    msg.innerHTML = `
      <div class="chat-bubble chat-bubble-assistant">
        <div class="chat-ai-icon">⚖️</div>
        <div class="typing-dots"><span></span><span></span><span></span></div>
      </div>
    `;
    chatMessages.appendChild(msg);
    scrollToBottom();
  }

  function removeTyping() {
    document.getElementById('typing-indicator')?.remove();
  }

  async function sendMessage() {
    let text = chatInput.value.trim();
    const mode = activeMode ? aiMode(activeMode) : null;
    if (mode) {
      const chk = checkModeInput(mode.id, { text, hasCase: !!currentCaseId, hasAttachment: !!attachmentText });
      if (!chk.ok) { toast(chk.error, 'bad'); return; }
      if (!text) text = mode.prompt;
    }
    if (!text && !attachmentText) return;

    // ✅ ندمج النص + الملف في رسالة واحدة
    let messageContent = text;
    if (attachmentText) {
      if (attachmentText.length > 10000) toast('⚠️ الملف طويل — هيتحلل أول 10,000 حرف بس', 'bad');
      messageContent += `\n\n---\n📎 **محتوى الملف المرفق (${attachmentName}):**\n${attachmentText.slice(0, 20000)}`;
    }

    // نعرض للمستخدم النص الأساسي بس
    const displayText = (mode ? `${mode.icon} ${mode.label}: ` : '') + (text || `📎 ${attachmentName}`);
    addMessage('user', displayText);

    chatHistory.push({ role: 'user', content: messageContent });

    chatInput.value = '';
    chatInput.style.height = 'auto';
    if (mode) setMode(null);
    chatSend.disabled = true;
    addTyping();

    try {
      // ✅ بنبعت chatHistory (فيه الملف مدمج)
      const data = await apiJson('/api/chat', {
        method: 'POST',
        body: JSON.stringify({
          messages: chatHistory,
          session_id: currentSessionId,
          case_id: currentCaseId,
          ...(mode ? { mode: mode.id } : {}),
        }),
      });

      removeTyping();

      if (data.session_id) currentSessionId = data.session_id;

      if (data.answer) {
        addMessage('assistant', data.answer, { question: text });
        chatHistory.push({ role: 'assistant', content: data.answer });
      } else {
        addMessage('assistant', 'معلش، حصل خطأ. جرب تاني.');
      }

      // نصفّر المرفق
      attachmentText = null;
      attachmentName = '';
      chatAttachment.style.display = 'none';
      chatFileInput.value = '';
    } catch (e) {
      removeTyping();
      addMessage('assistant', `⚠️ ${e.message || 'حصل خطأ في الاتصال'}`);
    } finally {
      chatSend.disabled = false;
      chatInput.focus();
    }
  }

  async function showHistoryModal() {
    try {
      const data = await apiJson('/api/chat/sessions');
      const sessions = data.items || [];

      document.getElementById('chat-history-modal')?.remove();

      const modal = document.createElement('div');
      modal.id = 'chat-history-modal';
      modal.className = 'modal-overlay show';
      modal.innerHTML = `
        <div class="modal-card" style="max-width:520px;max-height:80vh;overflow:auto">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
            <h3 style="margin:0">📚 المحادثات السابقة</h3>
            <button class="icon-btn" data-action="close">✕</button>
          </div>
          ${sessions.length ? sessions.map(s => `
            <div class="chat-history-item" data-session-id="${s.id}">
              <div class="chat-history-title">${esc(s.title || 'محادثة')}</div>
              <div class="chat-history-meta">
                ${s.case_number ? '📁 قضية ' + esc(s.case_number) + ' · ' : ''}${new Date(s.updated_at).toLocaleDateString(dateLocale())}
              </div>
              <button class="chat-history-delete" data-delete-id="${s.id}" title="حذف">🗑</button>
            </div>
          `).join('') : '<div style="color:var(--text-soft);text-align:center;padding:40px">مفيش محادثات سابقة</div>'}
        </div>
      `;
      document.body.appendChild(modal);

      modal.addEventListener('click', async (e) => {
        if (e.target === modal || e.target.closest('[data-action="close"]')) {
          modal.remove();
          return;
        }

        const deleteBtn = e.target.closest('[data-delete-id]');
        if (deleteBtn) {
          e.stopPropagation();
          if (!confirm('متأكد من حذف المحادثة؟')) return;
          await apiJson(`/api/chat/sessions/${deleteBtn.dataset.deleteId}`, { method: 'DELETE' });
          modal.remove();
          showHistoryModal();
          return;
        }

        const item = e.target.closest('[data-session-id]');
        if (item) {
          const sid = item.dataset.sessionId;
          try {
            const d = await apiJson(`/api/chat/sessions/${sid}`);
            currentSessionId = sid;
            setCase(d.session?.case_id || null, { silent: true }); // المحادثة كانت عن قضية → نرجّع نفس السياق
            chatHistory = (d.messages || []).map(m => ({ role: m.role, content: m.content }));
            chatMessages.innerHTML = '';
            let lastQ = '';
            d.messages.forEach(m => { if (m.role === 'user') lastQ = m.content.split('\n---\n')[0]; addMessage(m.role, m.content, { question: lastQ }); });
            modal.remove();
          } catch (err) {
            toast(err.message, 'bad');
          }
        }
      });
    } catch (e) {
      toast('فشل جلب المحادثات: ' + e.message, 'bad');
    }
  }

  // ==================== تحليل ذكي ====================
  let analyzeType = 'contract';
  host.querySelectorAll('.analyze-type-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      host.querySelectorAll('.analyze-type-btn').forEach(b => { b.classList.remove('primary'); b.classList.add('ghost'); });
      btn.classList.remove('ghost');
      btn.classList.add('primary');
      analyzeType = btn.dataset.type;
      // المقارنة: نسختين + الطرف اللي بنمثله
      const cmp = analyzeType === 'compare';
      host.querySelector('#analyze-b-wrap').hidden = !cmp;
      host.querySelector('#analyze-party-wrap').hidden = !cmp;
      host.querySelector('#analyze-text-label').textContent = cmp ? 'النسخة القديمة' : analyzeType === 'judgment' ? 'نص الحكم' : 'النص';
    });
  });
  // قايمة القضايا للربط
  apiJson('/api/cases').then(cs => {
    const sel = host.querySelector('#analyze-case');
    if (sel) sel.innerHTML += (cs || []).map(c => `<option value="${c.id}">${esc([c.case_number, c.client_name, c.court].filter(Boolean).join(' — ') || 'قضية #' + c.id)}</option>`).join('');
  }).catch(() => {});
  // قراءة الملفات: Word/نص في المتصفح، وPDF والصور على السيرفر (بيقرا الممسوح ضوئياً وصور الموبايل وخط الإيد)
  async function readFiles(files, target, status) {
    const list = [...files];
    if (!list.length) return;
    status.textContent = `⏳ جاري قراءة ${list.length} ملف… (الملفات الممسوحة والصور ممكن تاخد دقيقة)`;
    try {
      const { text, files: info } = await extractFiles(list);
      target.value = text;
      const bad = info.filter(f => f.error);
      status.innerHTML = `📎 ${esc(list.map(f => f.name).join('، '))} — اتقرا ${text.length.toLocaleString('ar-EG')} حرف` +
        (bad.length ? `<div style="color:var(--bad,#b42318)">⚠️ ${bad.map(f => esc(f.name + ': ' + f.error)).join('<br>⚠️ ')}</div>` : '') +
        `<div>راجع النص تحت قبل التحليل — تقدر تعدّل فيه.</div>`;
      toast(text ? '✅ الملفات اتقرت' : 'مقدرناش نقرا الملفات', text ? 'ok' : 'bad');
    } catch (err) {
      status.textContent = '';
      toast('فشل: ' + err.message, 'bad');
    }
  }

  host.querySelector('#analyze-file-b').addEventListener('change', async (e) => {
    await readFiles(e.target.files, host.querySelector('#analyze-text-b'), host.querySelector('#analyze-file-name'));
    e.target.value = '';
  });

  let uploadedFileName = '';
  host.querySelector('#analyze-file').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    if (!files.length) return;
    uploadedFileName = files.map(f => f.name).join('، ').slice(0, 200);
    host.querySelector('#analyze-text').value = '';
    await readFiles(files, host.querySelector('#analyze-text'), host.querySelector('#analyze-file-name'));
    e.target.value = '';
  });

  host.querySelector('#analyze-btn').addEventListener('click', async () => {
    const text = host.querySelector('#analyze-text').value.trim();
    const box = host.querySelector('#analyze-out');
    const case_id = host.querySelector('#analyze-case').value || null;
    let body;
    if (analyzeType === 'compare') {
      const textB = host.querySelector('#analyze-text-b').value.trim();
      if (text.length < 30 || textB.length < 30) return toast('حط النسختين: القديمة والجديدة', 'bad');
      body = { text_a: text, text_b: textB, our_party: host.querySelector('#analyze-party').value.trim(), case_id };
    } else {
      // مربوط بقضية من غير نص → السيرفر بيحلل ملف القضية نفسه (بياناتها وجلساتها ومستنداتها)
      if (text.length < 30 && !case_id) return toast('ارفع ملف أو الصق النص (30 حرف على الأقل) — أو اختار القضية من «ربط بقضية» وهنحلل مستنداتها', 'bad');
      body = { text: text.length < 30 ? '' : text, file_name: uploadedFileName || null, case_id };
    }

    box.innerHTML = skeleton(6);
    try {
      const data = await apiJson(`/api/analyze/${analyzeType}`, { method: 'POST', body: JSON.stringify(body) });

      box.innerHTML = renderAnalysisResult(data);
      mountKeyDates(box, data);
      loadAnalyses();
    } catch (e) {
      box.innerHTML = `<div class="warn">${esc(e.message)}</div>`;
    }
  });

  // جاي من زرار «حلل العقد» في سجل العقود (حسابات الشركات): نفتح «تحليل ذكي» على نوع «عقد» ونربط القضية لو فيه
  try {
    const raw = sessionStorage.getItem('mowakkil_analyze_contract');
    if (raw) {
      sessionStorage.removeItem('mowakkil_analyze_contract');
      const pre = JSON.parse(raw) || {};
      host.querySelector('[data-tab="analyze"]')?.click();
      host.querySelector('.analyze-type-btn[data-type="contract"]')?.click();
      const caseSel = host.querySelector('#analyze-case');
      if (pre.case_id && caseSel) {
        const pick = () => { if (caseSel.querySelector(`option[value="${Number(pre.case_id)}"]`)) caseSel.value = String(Number(pre.case_id)); };
        pick(); setTimeout(pick, 1500);
      }
      const ta = host.querySelector('#analyze-text');
      if (ta) { ta.placeholder = `ارفع ملف «${String(pre.title || 'العقد').slice(0, 80)}» أو الصق نصه هنا`; ta.focus(); }
    }
  } catch {}

  async function loadAnalyses() {
    const list = host.querySelector('#analyses-list');
    if (!list) return;
    try {
      const data = await apiJson('/api/analyze/history?limit=10');
      if (!data.items || !data.items.length) {
        list.innerHTML = '<div style="color:var(--ink-soft);font-size:13px">مفيش تحليلات سابقة</div>';
        return;
      }
      list.innerHTML = data.items.map(item => `
        <div class="item" style="cursor:pointer" data-id="${item.id}">
          <div class="name">${esc(item.title || 'تحليل')}</div>
          <div class="meta">${esc(TYPE_LABELS[item.type] || item.type)}${item.case_number ? ' · 📁 قضية ' + esc(item.case_number) : ''} · ${esc(item.created_at)}</div>
        </div>
      `).join('');

      list.querySelectorAll('.item').forEach(el => {
        el.addEventListener('click', async () => {
          const id = el.dataset.id;
          try {
            const detail = await apiJson('/api/analyze/history/' + id);
            host.querySelector('#analyze-out').innerHTML = renderAnalysisResult(detail);
            mountKeyDates(host.querySelector('#analyze-out'), detail);
            host.querySelector('#analyze-out').scrollIntoView({ behavior: 'smooth' });
          } catch (e) { toast(e.message, 'bad'); }
        });
      });
    } catch (e) {
      list.innerHTML = `<div class="warn">${esc(e.message)}</div>`;
    }
  }

  // ==================== المستندات ====================
  mountDocStudio(host.querySelector('#tab-generate'));
}

// ============================================================
// Markdown formatting
// ============================================================
// جداول Markdown (| أ | ب |) → جدول حقيقي بدل صفوف شرط وخطوط
function mdTables(src) {
  const lines = src.split('\n'), out = [];
  const isRow = l => /^\s*\|.*\|\s*$/.test(l);
  const isSep = l => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  for (let i = 0; i < lines.length; i++) {
    if (isRow(lines[i]) && isSep(lines[i + 1] || '')) {
      const head = cells(lines[i]); const body = [];
      i += 2;
      while (i < lines.length && isRow(lines[i])) body.push(cells(lines[i++]));
      i--;
      out.push(`<div style="overflow-x:auto"><table class="ai-table"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${
        body.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    } else out.push(lines[i]);
  }
  return out.join('\n');
}

function formatAIResponse(text) {
  if (!text) return '';
  let html = esc(text).replace(/\r/g, '');
  html = mdTables(html);
  html = html.replace(/^[ \t]*([-_*=ـ][ \t]*){3,}$/gm, '<hr>');
  html = html.replace(/^[ \t]*(-{2,}|_{2,}|ـ{2,})[ \t]*(تنبيه)[ \t]*\1?[ \t]*$/gm, '<strong>$2:</strong>');
  html = html.replace(/[-_ـ]{4,}/g, '..........'); // فراغات تتملي → نقط
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  html = html.replace(/^### (.+)$/gm, '<h4>$1</h4>');
  html = html.replace(/^## (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^# (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^[-*] (.+)$/gm, '<li>$1</li>');
  html = html.replace(/(<li>.*<\/li>)/s, '<ul>$1</ul>');
  html = html.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');
  html = html.replace(/\n\n/g, '</p><p>');
  html = html.replace(/\n/g, '<br>');
  html = html.replace(/<br>(<hr>|<div style="overflow-x:auto">)|(<hr>|<\/div>)<br>/g, '$1$2');
  if (!html.startsWith('<')) html = '<p>' + html + '</p>';
  return html;
}

// ============================================================
// Extract files
// ============================================================
// Word/نص بيتقروا في المتصفح (سريع ومجاني)؛ PDF والصور بتتبعت للسيرفر عشان يقراها بأقوى طريقة
async function extractFiles(files) {
  const local = [], remote = [];
  for (const f of files) (/\.(docx|txt)$/i.test(f.name) ? local : remote).push(f);
  const parts = [], info = [];
  for (const f of local) {
    try {
      const text = f.name.toLowerCase().endsWith('.txt') ? await f.text() : await extractWordText(f);
      parts.push({ name: f.name, text }); info.push({ name: f.name, chars: text.length });
    } catch (e) { info.push({ name: f.name, error: e.message }); }
  }
  if (remote.length) {
    const fd = new FormData();
    remote.forEach(f => fd.append('files', f, f.name));
    const r = await apiJson('/api/analyze/extract', { method: 'POST', body: fd });
    if (r.text) parts.push({ name: remote.length > 1 ? '' : remote[0].name, text: r.text, already: remote.length > 1 });
    info.push(...(r.files || []));
  }
  const multi = files.length > 1;
  const text = parts.map(p => (multi && !p.already ? `===== ملف: ${p.name} =====\n` : '') + String(p.text || '').trim()).filter(Boolean).join('\n\n');
  return { text, files: info };
}

// ملف واحد (مرفق المحادثة): نفس القراءة القوية
async function extractAnyFile(file) {
  const { text, files } = await extractFiles([file]);
  if (!text && files[0]?.error) throw new Error(files[0].error);
  return text;
}

async function extractWordText(file) {
  if (!window.mammoth) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js');
  const arrayBuffer = await file.arrayBuffer();
  const result = await window.mammoth.extractRawText({ arrayBuffer });
  return result.value;
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = reject;
    document.head.appendChild(s);
  });
}

// ============================================================
// Analysis rendering
// ============================================================
// أسئلة جاهزة حسب التخصص (القانون حسب دولة المكتب)
const SPECIALTIES = [['general', '⚖️ عام'], ['criminal', '🚔 جنائي'], ['family', '👪 أسرة'], ['labor', '💼 عمل'], ['rent', '🏠 إيجارات'], ['civil', '📄 مدني وتجاري']];
const SPECIALTY_QUESTIONS = () => {
  const sys = legalSystemWord();
  const work = isSaudi() ? 'نظام العمل' : 'قانون العمل';
  return {
    general: [['إيه شروط صحة عقد البيع؟', '📄 شروط صحة عقد البيع'], ['عندي قضية تعويض عن ضرر، إيه نقاط الضعف اللي ممكن تكون ضدي؟', '⚖️ نقاط ضعف قضية تعويض'], ['إيه شروط الطلاق للضرر في ' + sys + '؟', '💔 شروط الطلاق للضرر'], ['إيه أحكام ' + work + ' بخصوص الفصل التعسفي؟', '💼 الفصل التعسفي']],
    criminal: [['إيه أركان جريمة خيانة الأمانة وإزاي أدافع فيها؟', '🔎 أركان خيانة الأمانة'], ['إمتى يجوز التصالح في الجنح وإيه أثره؟', '🤝 التصالح في الجنح'], ['إيه شروط الدفع ببطلان القبض والتفتيش؟', '🚫 بطلان القبض والتفتيش'], ['إيه الفرق بين الجنحة والجناية في العقوبة والإجراءات؟', '📚 جنحة أم جناية']],
    family: [['إزاي بتتحسب نفقة الأولاد والزوجة؟', '💰 حساب النفقة'], ['إيه ترتيب الحاضنين وسن انتهاء الحضانة؟', '👶 ترتيب الحضانة'], ['إيه شروط الطلاق للضرر وإزاي أثبته؟', '💔 الطلاق للضرر'], ['إيه حقوق الزوجة عند الخلع؟', '📜 حقوق الخلع']],
    labor: [['إيه أحكام ' + work + ' بخصوص الفصل التعسفي والتعويض عنه؟', '🚪 الفصل التعسفي'], ['إزاي تتحسب مكافأة نهاية الخدمة؟', '🧮 مكافأة نهاية الخدمة'], ['إيه مستحقات العامل لما يستقيل؟', '📝 مستحقات الاستقالة'], ['إيه حقوق العامل في الإجازات والساعات الإضافية؟', '⏰ الإجازات والإضافي']],
    rent: [['إمتى يحق للمالك طلب إخلاء المستأجر؟', '🏚️ أسباب الإخلاء'], ['إزاي أثبت العلاقة الإيجارية من غير عقد مكتوب؟', '🧾 إثبات الإيجار'], ['إيه حقوق المستأجر لو المالك امتنع عن الصيانة؟', '🔧 الصيانة والترميم'], ['إيه أحكام زيادة الأجرة وانتهاء العقد؟', '📈 الأجرة وانتهاء العقد']],
    civil: [['إمتى تسقط الدعوى المدنية بالتقادم؟', '⌛ التقادم'], ['إيه شروط أمر الأداء وإمتى ألجأ له؟', '📃 أمر الأداء'], ['إيه شروط صحة الشيك والحماية القانونية ليه؟', '🏦 الشيك'], ['إمتى يحق فسخ العقد مع التعويض؟', '✂️ فسخ العقد']],
  };
};
// لما تكون المحادثة عن قضية
const CASE_QUESTIONS = [
  ['لخّصلي القضية دي وموقفنا فيها باختصار', '🧾 ملخص القضية وموقفنا'],
  ['إيه أقوى الدفوع والأسانيد اللي ممكن نستخدمها في القضية دي؟', '🛡️ أقوى الدفوع'],
  ['إيه المستندات أو الأدلة الناقصة اللي محتاجين نجهزها؟', '📂 المستندات الناقصة'],
  ['اعملي خطة للجلسة الجاية: نقول إيه ونقدم إيه؟', '🗓️ خطة الجلسة الجاية'],
  ['إيه المخاطر اللي لازم أنبّه الموكل ليها؟', '⚠️ المخاطر على الموكل'],
];

const TYPE_LABELS = { contract: 'تحليل عقد', case: 'تحليل قضية', document: 'تحليل مستند', judgment: 'تحليل حكم', compare: 'مقارنة نسختين', case_ai: 'تحليل القضية' };
const TYPE_ICONS = { contract: '📄', case: '⚖️', document: '📋', judgment: '🏛️', compare: '🔀' };

const addDaysISO = (iso, days) => {
  const d = new Date(String(iso).slice(0, 10) + 'T12:00:00');
  if (isNaN(d)) return '';
  d.setDate(d.getDate() + Number(days));
  return d.toISOString().slice(0, 10);
};

/**
 * «📅 مواعيد مهمة»: المواعيد اللي التحليل طلّعها (+ آخر ميعاد للطعن في الحكم) ← مهام في الأجندة بضغطة.
 * التاريخ يتعدّل قبل الإضافة، والمهمة بتتربط بالقضية لو التحليل مربوط بيها.
 */
export function mountKeyDates(box, data) {
  const r = data?.result || {};
  const items = (Array.isArray(r.key_dates) ? r.key_dates : [])
    .filter(x => x && (x.title || x.detail))
    .map(x => ({ date: /^\d{4}-\d{2}-\d{2}$/.test(String(x.date || '')) ? x.date : '', title: String(x.title || x.detail).slice(0, 150), detail: String(x.detail || '') }));
  // الحكم: آخر ميعاد للطعن محسوب من تاريخ الحكم لو بيبدأ منه
  const ar = r.appeal_route;
  if (data?.type === 'judgment' && ar?.period_days > 0 && !/غير قابل/.test(ar.type || '')) {
    const fromJudgment = /صدور/.test(ar.starts_from || '') && /^\d{4}-\d{2}-\d{2}$/.test(String(r.judgment_date || ''));
    items.unshift({
      date: fromJudgment ? addDaysISO(r.judgment_date, ar.period_days) : '',
      title: `⏰ آخر ميعاد للطعن (${ar.type}) — ${ar.period_days} يوم من ${ar.starts_from || '—'}`,
      detail: `${ar.legal_basis || ''}${fromJudgment ? '' : ' — حدد التاريخ من تاريخ الإعلان'}`, urgent: true,
    });
  }
  if (!items.length) return;
  const wrap = document.createElement('div');
  wrap.className = 'ai-result-card';
  wrap.innerHTML = `
    <div class="ai-result-header"><span class="ai-result-icon">📅</span><span class="ai-result-title">مواعيد مهمة — حوّلها لمهام</span></div>
    <div class="ai-result-body">
      ${items.map((x, i) => `
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:6px 0;border-bottom:1px solid var(--border-soft)">
          <input type="checkbox" data-kd="${i}" ${x.date ? 'checked' : ''} style="width:auto">
          <input type="date" data-kd-date="${i}" value="${esc(x.date)}" style="width:auto">
          <div style="flex:1;min-width:180px"><div style="font-weight:600${x.urgent ? ';color:var(--danger)' : ''}">${esc(x.title)}</div>
            ${x.detail ? `<div style="font-size:12px;color:var(--ink-soft)">${esc(x.detail)}</div>` : ''}</div>
        </div>`).join('')}
      <div style="display:flex;gap:8px;align-items:center;margin-top:10px;flex-wrap:wrap">
        <button class="primary" data-kd-add>➕ أضف المختار للمهام</button>
        <span style="font-size:12px;color:var(--ink-soft)">⚠️ راجع كل تاريخ قبل الإضافة — المواعيد القانونية بتتحسب حسب الإعلان ونوع الدعوى.</span>
      </div>
    </div>`;
  box.appendChild(wrap);
  wrap.querySelectorAll('[data-kd-date]').forEach(inp => inp.addEventListener('change', () => {
    const cb = wrap.querySelector(`[data-kd="${inp.dataset.kdDate}"]`); if (inp.value) cb.checked = true;
  }));
  wrap.querySelector('[data-kd-add]').addEventListener('click', async (e) => {
    const chosen = items.map((x, i) => ({ ...x, i, on: wrap.querySelector(`[data-kd="${i}"]`).checked, date: wrap.querySelector(`[data-kd-date="${i}"]`).value }))
      .filter(x => x.on);
    if (!chosen.length) return toast('اختار موعد واحد على الأقل', 'bad');
    if (chosen.some(x => !x.date)) return toast('حدد التاريخ لكل موعد مختار', 'bad');
    e.target.disabled = true;
    let n = 0;
    for (const x of chosen) {
      try {
        await apiJson('/api/tasks', { method: 'POST', body: JSON.stringify({
          title: x.title.replace(/^⏰\s*/, ''), due_date: x.date, case_id: data.case_id || null,
          notes: [x.detail, `من ${TYPE_LABELS[data.type] || 'التحليل'}${data.title ? ': ' + data.title : ''}`].filter(Boolean).join('\n'),
        }) });
        n++;
        wrap.querySelector(`[data-kd="${x.i}"]`).checked = false;
        wrap.querySelector(`[data-kd="${x.i}"]`).disabled = true;
      } catch (err) { toast(err.message, 'bad'); }
    }
    e.target.disabled = false;
    if (n) toast(`✅ اتضاف ${n} ${n === 1 ? 'مهمة' : 'مهام'} — هتلاقيها في المهام والأجندة`, 'ok');
  });
}

export function renderAnalysisResult(data) {
  if (!data || !data.result) return '<div class="warn">مفيش نتيجة</div>';
  const r = data.result;
  const type = data.type || 'تحليل';

  if (typeof r !== 'object') {
    return `<div class="ai-result-card"><div class="ai-result-body">${esc(String(r))}</div></div>`;
  }

  let html = `
    <div class="analysis-header">
      <div class="analysis-icon">${TYPE_ICONS[type] || '📋'}</div>
      <div>
        <div class="analysis-title">${esc(r.summary || 'تحليل قانوني')}</div>
        <div class="analysis-type">${TYPE_LABELS[type] || 'تحليل'}</div>
      </div>
    </div>
  `;

  if (r.summary) html += `<div class="ai-result-card"><div class="ai-result-header"><span class="ai-result-icon">📋</span><span class="ai-result-title">الملخص</span></div><div class="ai-result-body" dir="rtl">${esc(r.summary)}</div></div>`;

  // ---- الحكم ----
  if (type === 'judgment') {
    const kv = [['المحكمة', r.court], ['رقم الدعوى', r.case_number], ['تاريخ الحكم', r.judgment_date], ['لصالح', r.in_favor]].filter(([, v]) => v);
    if (kv.length) html += `<div class="ai-result-card"><div class="ai-result-header"><span class="ai-result-icon">🏛️</span><span class="ai-result-title">بيانات الحكم</span></div><div class="ai-result-body">${kv.map(([k, v]) => `<div><strong>${k}:</strong> ${esc(String(v))}</div>`).join('')}</div></div>`;
    if (r.ruling) html += `<div class="ai-result-card"><div class="ai-result-header"><span class="ai-result-icon">⚖️</span><span class="ai-result-title">المنطوق</span></div><div class="ai-result-body" dir="rtl" style="white-space:pre-wrap">${esc(r.ruling)}</div></div>`;
    const ar = r.appeal_route;
    if (ar && ar.type) html += `<div class="ai-result-card ai-result-danger"><div class="ai-result-header"><span class="ai-result-icon">⏰</span><span class="ai-result-title">طريق الطعن وميعاده</span></div><div class="ai-result-body">
      <div><strong>${esc(ar.type)}</strong>${ar.period_days ? ` — خلال <strong>${esc(String(ar.period_days))} يوم</strong>` : ''}${ar.starts_from ? ` من ${esc(ar.starts_from)}` : ''}</div>
      ${ar.legal_basis ? `<div class="defense-basis">📚 ${esc(ar.legal_basis)}</div>` : ''}
      <div style="font-size:12px;color:var(--ink-soft);margin-top:4px">⚠️ تأكد من الميعاد بنفسك — بيختلف حسب نوع الدعوى وتاريخ الإعلان.</div></div></div>`;
    if (Array.isArray(r.grounds) && r.grounds.length) html += `<div class="ai-result-card"><div class="ai-result-header"><span class="ai-result-icon">🎯</span><span class="ai-result-title">أسباب الطعن المحتملة</span></div><div class="ai-result-body">${r.grounds.map((g, i) => typeof g === 'string' ? `<div class="defense-item"><strong>${i + 1}.</strong> ${esc(g)}</div>` : `<div class="defense-item"><div class="defense-text"><strong>${i + 1}. ${esc(g.ground || '')}</strong></div>${g.explanation ? `<div class="defense-basis">${esc(g.explanation)}</div>` : ''}</div>`).join('')}</div></div>`;
    if (Array.isArray(r.execution_notes) && r.execution_notes.length) html += renderListSection('🔨', 'التنفيذ', r.execution_notes, 'neutral');
  }

  // ---- المقارنة ----
  if (type === 'compare' && Array.isArray(r.changes) && r.changes.length) {
    const badge = imp => /لصالح/.test(imp) ? '🟢 لصالحنا' : /ضد/.test(imp) ? '🔴 ضدنا' : '⚪ محايد';
    html += `<div class="ai-result-card"><div class="ai-result-header"><span class="ai-result-icon">🔀</span><span class="ai-result-title">التغييرات (${r.changes.length})</span></div><div class="ai-result-body">${r.changes.map(c => `
      <div class="term-item">
        <div class="term-clause" style="display:flex;justify-content:space-between;gap:8px">📌 ${esc(c.clause || '')}<span style="white-space:nowrap">${badge(String(c.impact || ''))}</span></div>
        ${c.before ? `<div class="term-issue">قبل: ${esc(c.before)}</div>` : ''}
        ${c.after ? `<div class="term-suggestion">بعد: ${esc(c.after)}</div>` : ''}
        ${c.explanation ? `<div style="font-size:12.5px;margin-top:4px">${esc(c.explanation)}</div>` : ''}
      </div>`).join('')}</div></div>`;
  }
  if (type === 'compare' && Array.isArray(r.added) && r.added.length) html += renderListSection('➕', 'بنود اتضافت', r.added, 'info');
  if (type === 'compare' && Array.isArray(r.removed) && r.removed.length) html += renderListSection('➖', 'بنود اتشالت', r.removed, 'danger');

  // ---- الالتزامات (العقد) ----
  if (Array.isArray(r.obligations) && r.obligations.length) {
    html += `<div class="ai-result-card"><div class="ai-result-header"><span class="ai-result-icon">🤝</span><span class="ai-result-title">الالتزامات</span></div><div class="ai-result-body"><ul class="ai-result-list">${r.obligations.map(o => typeof o === 'string' ? `<li>${esc(o)}</li>` : `<li><strong>${esc(o.party || '')}:</strong> ${esc(o.obligation || '')}${o.due ? ` <span style="color:var(--ink-soft)">(${esc(o.due)})</span>` : ''}</li>`).join('')}</ul></div></div>`;
  }
  if (Array.isArray(r.strengths) && r.strengths.length) html += renderListSection('💪', 'نقاط القوة', r.strengths, 'success');
  if (Array.isArray(r.weaknesses) && r.weaknesses.length) html += renderListSection('⚠️', 'نقاط الضعف', r.weaknesses, 'danger');
  if (Array.isArray(r.defenses) && r.defenses.length) {
    html += `<div class="ai-result-card"><div class="ai-result-header"><span class="ai-result-icon">🛡️</span><span class="ai-result-title">الدفوع المقترحة</span></div><div class="ai-result-body">${r.defenses.map((d, i) => {
      if (typeof d === 'string') return `<div class="defense-item"><strong>${i + 1}.</strong> ${esc(d)}</div>`;
      return `<div class="defense-item"><div class="defense-type">${d.type === 'شكلي' ? '📋 شكلي' : '⚖️ موضوعي'}</div><div class="defense-text">${esc(d.defense || '')}</div>${d.legal_basis ? `<div class="defense-basis">📚 ${esc(d.legal_basis)}</div>` : ''}</div>`;
    }).join('')}</div></div>`;
  }
  if (Array.isArray(r.risks) && r.risks.length) {
    html += `<div class="ai-result-card"><div class="ai-result-header"><span class="ai-result-icon">🚨</span><span class="ai-result-title">المخاطر</span></div><div class="ai-result-body">${r.risks.map(risk => {
      if (typeof risk === 'string') return `<div class="risk-item">${esc(risk)}</div>`;
      const sev = risk.severity || 'medium';
      const sevLabel = sev === 'high' ? '🔴 عالي' : sev === 'low' ? '🟢 منخفض' : '🟡 متوسط';
      return `<div class="risk-item risk-${sev}"><div class="risk-header"><span class="risk-title">${esc(risk.risk || '')}</span><span class="risk-severity">${sevLabel}</span></div>${risk.clause ? `<div class="risk-explanation">📌 ${esc(risk.clause)}</div>` : ''}${risk.explanation ? `<div class="risk-explanation">${esc(risk.explanation)}</div>` : ''}</div>`;
    }).join('')}</div></div>`;
  }
  if (Array.isArray(r.unfair_terms) && r.unfair_terms.length) {
    html += `<div class="ai-result-card"><div class="ai-result-header"><span class="ai-result-icon">📝</span><span class="ai-result-title">بنود محتاجة تعديل</span></div><div class="ai-result-body">${r.unfair_terms.map(t => `<div class="term-item"><div class="term-clause">📌 ${esc(t.clause || '')}</div>${t.issue ? `<div class="term-issue">⚠️ ${esc(t.issue)}</div>` : ''}${t.suggestion ? `<div class="term-suggestion">✅ ${esc(t.suggestion)}</div>` : ''}</div>`).join('')}</div></div>`;
  }
  if (Array.isArray(r._naqd) && r._naqd.length) {
    html += `<div class="ai-result-card"><div class="ai-result-header"><span class="ai-result-icon">🏛️</span><span class="ai-result-title">أحكام نقض مرتبطة</span></div><div class="ai-result-body">${r._naqd.map(p => `<div class="defense-item"><div class="defense-text"><strong>${esc(p.cite)}</strong></div>${p.article ? `<div class="defense-basis">📚 ${esc(p.article)}</div>` : ''}<div style="font-size:13px;line-height:1.8;margin-top:4px">${esc(p.text)}</div></div>`).join('')}<div style="font-size:12px;color:var(--ink-soft);margin-top:6px">⚠️ مبادئ منقولة آلياً من مجموعات المكتب الفني — راجعها على الأصل قبل الاستشهاد.</div></div></div>`;
  }
  if (Array.isArray(r.recommendations) && r.recommendations.length) html += renderListSection('💡', 'التوصيات', r.recommendations, 'info');
  if (r.success_probability) {
    const p = r.success_probability;
    const cls = p.includes('عالي') ? 'high' : p.includes('منخفض') ? 'low' : 'medium';
    html += `<div class="success-probability success-${cls}"><div class="success-label">🎯 تقييم فرص النجاح</div><div class="success-value">${esc(p)}</div></div>`;
  }
  if (r.overall_assessment) html += `<div class="ai-result-card"><div class="ai-result-header"><span class="ai-result-icon">⭐</span><span class="ai-result-title">التقييم العام</span></div><div class="ai-result-body" dir="rtl">${esc(r.overall_assessment)}</div></div>`;

  const otherSections = [
    { key: 'parties', icon: '👥', title: 'الأطراف' },
    { key: 'dates', icon: '📅', title: 'التواريخ' },
    { key: 'amounts', icon: '💰', title: 'المبالغ' },
    { key: 'key_facts', icon: '📌', title: 'الوقائع' },
    { key: 'legal_issues', icon: '⚖️', title: 'المسائل القانونية' },
    { key: 'missing_info', icon: '❓', title: 'معلومات ناقصة' },
    { key: 'missing_clauses', icon: '➕', title: 'بنود ناقصة في العقد' },
  ];
  otherSections.forEach(s => {
    if (Array.isArray(r[s.key]) && r[s.key].length) html += renderListSection(s.icon, s.title, r[s.key], 'neutral');
  });

  html += AI_DRAFT_NOTE;
  return html;
}

// تحذير ثابت تحت أي نتيجة من الذكاء الاصطناعي
export const AI_DRAFT_NOTE = `<div class="meta ai-draft-note" style="margin-top:10px;font-size:12px">⚠️ مسودة من الذكاء الاصطناعي للمراجعة — مش بديل عن رأي المحامي. راجع المواد والمواعيد من مصدرها قبل الاعتماد عليها.</div>`;

function renderListSection(icon, title, items, variant = 'neutral') {
  return `<div class="ai-result-card ai-result-${variant}"><div class="ai-result-header"><span class="ai-result-icon">${icon}</span><span class="ai-result-title">${title}</span></div><div class="ai-result-body"><ul class="ai-result-list">${items.map(x => `<li>${esc(typeof x === 'string' ? x : JSON.stringify(x))}</li>`).join('')}</ul></div></div>`;
} 
