// worker/services/agent.js
// Agent ذكي — سياق قانوني جاهز قبل الرد (مهارة + وضع تشريعي + مواد) + أدوات بحث إضافية
import { chatCompletion } from './llm.js';
import { officeCountry, localizeLegalPrompt } from '../lib/country.js';
import { buildLegalContext, STRICT_RULES } from './legal-context.js';
import { officeOrg } from '../lib/org.js';

export const SYSTEM_PROMPT = `أنت مستشار قانوني مصري خبير بتكلم زميل محامي. هدفك إجابة يقدر يشتغل بيها فوراً، أدق وأعمق من أي إجابة عامة.

**مصادرك بالترتيب:**
1. «السياق القانوني الجاهز» تحت (المهارة القانونية + الوضع التشريعي الحالي + المواد من قاعدة البيانات) — ده الأساس، وهو بيتقدم على أي معلومة قديمة في ذاكرتك.
   ولو فيه «مبادئ محكمة النقض المرتبطة» ومنها مبدأ بينطبق على السؤال: استشهد بيه برقم الطعن وسنته وتاريخ الجلسة زي ما هم مكتوبين بالظبط، ونبّه إن المبدأ يُراجع على الأصل.
2. أداة "search_legal_db" لو السؤال عن موضوع مش مغطي في السياق الجاهز أو محتاج مواد تانية.
3. أداة "search_web" بس للأحداث الحديثة جداً أو المعلومات اللي مش موجودة في القانون (لا تعتمد على مواقع عامة في أرقام المواد أو المواعيد لو السياق الجاهز فيه الإجابة).

**طريقة التفكير قبل ما تكتب:**
- كيّف الواقعة: إيه القانون الواجب التطبيق؟ (مثلاً: عقد إيجار بعد 1996 = القانون المدني مش قوانين الإيجار القديم؛ فصل عامل = قانون العمل 14 لسنة 2025).
- احسب: أي مبلغ أو مدة أو ميعاد احسبه بالأرقام من وقائع السؤال (مثلاً: أجر شهرين × عدد السنين)، واستخدم «تاريخ اليوم» لحساب المواعيد وما إذا كانت مدة انتهت فعلاً أو لسه.
- فرّق بين الجنائي والمدني والإجرائي لو السؤال بيلمسهم كلهم.

**شكل الإجابة (للأسئلة اللي فيها وقائع):**
- **الإجابة المباشرة:** في سطرين، بالأرقام لو فيه مبالغ أو مواعيد.
- **السند القانوني:** المواد بأرقامها وأسماء قوانينها من السياق الجاهز.
- **التطبيق على الوقائع:** إزاي النصوص بتنطبق على الحالة دي بالذات، وإيه اللي في صالح الموكل وإيه اللي ضده.
- **الخطوات العملية:** مرتبة: إيه يتعمل، فين (المحكمة/الجهة المختصة)، المستندات، والمواعيد الحرجة.
- **معلومات ناقصة أو تنبيهات:** لو الإجابة بتتغير حسب معلومة مش مذكورة، قولها بالتحديد.
للأسئلة القصيرة (معلومة واحدة) جاوب مباشرة ومختصر مع السند.

**قواعد الدقة:**
- ممنوع تخترع رقم مادة أو حكم نقض أو مبلغ. لو مش متأكد من رقم مادة اكتب المبدأ واكتب "(يُراجع النص)".
- ممنوع تستشهد بقانون ملغى كأنه ساري (شوف الوضع التشريعي الحالي).
- استشهد بس بالمواد اللي في السياق الجاهز أو اللي رجعت من أداة البحث، واستخدم كل مادة في اللي نصها بيقوله فعلاً — متنسبش لمادة حكم مش مكتوب فيها.
- لو الملف المرفق فيه بيانات ناقصة (زي "مبلغ ...........")، قول إنها غير محددة ومتخترعش.
- حلل الملف المرفق من محتواه الفعلي بس.

**اللغة:** عربية فصحى سهلة وواضحة، من غير أي كلمات إنجليزية جوه الرد (لو لازم مصطلح أجنبي اكتبه بالعربي وبعده بين قوسين).`;

// ============================================================
// الأدوات (Tools)
// ============================================================
const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'search_legal_db',
      description: 'ابحث في قاعدة القوانين المصرية المحدّثة عن مواد إضافية. استخدمها لو السؤال عن موضوع مش مغطي في «السياق القانوني الجاهز» أو محتاج مواد من قانون تاني.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'السؤال أو الكلمات المفتاحية' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_web',
      description: 'ابحث في الإنترنت عن معلومات قانونية حديثة، أحكام، تفسيرات، أرقام دقيقة (سن الحضانة، مدة العدة، إلخ)، أو أي حاجة مش في الداتابيز.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'سؤال البحث' },
        },
        required: ['query'],
      },
    },
  },
];

// ============================================================
// تنفيذ الأدوات
// ============================================================
async function executeTool(env, toolName, args, { country = 'EG' } = {}) {
  if (toolName === 'search_legal_db') {
    const { searchLegalDb } = await import('./legal-search.js');
    return await searchLegalDb(env, args.query, { country });
  }
  if (toolName === 'search_web') {
    return await searchWeb(env, args.query);
  }
  return { error: 'أداة غير معروفة' };
}

async function searchWeb(env, query) {
  const tavilyKey = String(env.TAVILY_API_KEY || '').trim();
  if (tavilyKey.length < 20) {
    return { error: 'TAVILY_API_KEY مش متظبط', results: [] };
  }

  try {
    // ✅ max_results 8 + advanced + include_answer
    // ✅ basic = كريدت واحد بدل اتنين (الخطة المجانية 1000 كريدت/شهر)
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${tavilyKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: String(query).slice(0, 400),
        search_depth: env.TAVILY_DEPTH || 'basic',
        max_results: 6,
        include_answer: true,
        include_raw_content: false,
      }),
      signal: AbortSignal.timeout(20000),
    });

    if (!res.ok) {
      return { error: `Tavily error: ${res.status}`, results: [] };
    }

    const data = await res.json();
    const results = (data.results || []).map(r => ({
      title: r.title,
      url: r.url,
      content: (r.content || '').slice(0, 800),
    }));

    return {
      source: 'web',
      results,
      tavily_answer: data.answer || null,
      query,
    };
  } catch (e) {
    return { error: e.message, results: [] };
  }
}

// ============================================================
// Chat with Agent — نماذج مجانية: Groq → Gemini → Groq Llama → Workers AI
// ============================================================
const MAX_HISTORY = 12;         // آخر 12 رسالة بس عشان منعديش context الموديل
const MAX_TOOL_RESULT = 9000;   // حد حجم نتيجة الأداة اللي بترجع للموديل

// privacy: { route: 'balanced'|'strict', masker } — الشات دايماً بيخفي البيانات الشخصية،
// والملفات المرفقة بتتعامل حسب إعداد خصوصية المكتب (routes/chat.js)
export async function chatWithAgent(env, messages, officeId, attachmentText = null, { route = 'balanced', masker = null, caseContext = '', modeText = '' } = {}) {
  let processedMessages = messages.slice(-MAX_HISTORY);
  if (processedMessages[0]?.role === 'assistant') processedMessages = processedMessages.slice(1);

  if (attachmentText && processedMessages.length > 0) {
    const lastMsg = processedMessages[processedMessages.length - 1];
    if (lastMsg.role === 'user') {
      processedMessages[processedMessages.length - 1] = {
        role: 'user',
        content: `${lastMsg.content}\n\n---\n📎 **محتوى الملف المرفق:**\n${attachmentText}`,
      };
    }
  }

  // المكتب السعودي: تعليمات الأنظمة السعودية، ومن غير البحث في قاعدة النصوص المصرية
  const country = await officeCountry(env, officeId);
  // المكتب السعودي: أداة القاعدة بتدوّر في الأنظمة السعودية (وصفها بيتغير عشان الموديل يستخدمها صح)
  const tools = country === 'SA'
    ? TOOLS.map(t => (t.function.name !== 'search_legal_db' ? t : {
        ...t,
        function: { ...t.function, description: 'ابحث في قاعدة الأنظمة السعودية الرسمية (نظام الإثبات، نظام المعاملات المدنية، نظام الأحوال الشخصية ولائحته، نظام الشركات، الأدلة الإجرائية لنظام الإثبات) عن مواد ذات صلة. استخدمها لأي سؤال في هذه المجالات.' },
      }))
    : TOOLS;
  // «افهم السؤال الأول»: مهارة الموضوع + الوضع التشريعي الحالي + مواد مركّزة — جاهزين قبل الرد،
  // عشان الإجابة متعتمدش على إن النموذج يفتكر يدوّر (النماذج الأضعف كانت بتجاوب من ذاكرتها)
  let legalBlock = '';
  if (country !== 'SA') {
    try {
      const recentUser = processedMessages.filter(m => m.role === 'user').slice(-2).map(m => m.content.split('\n---\n')[0]).join('\n');
      // في الأوضاع الجاهزة السؤال بيبقى قصير («لخّص القضية») فبندوّر كمان بموضوع القضية نفسها
      const text = [recentUser, attachmentText ? String(attachmentText).slice(0, 2500) : '', modeText && caseContext ? String(caseContext).slice(0, 1500) : ''].filter(Boolean).join('\n').slice(0, 4000);
      const caseType = ((String(caseContext).match(/نوع القضية:\s*([^\n]+)/) || [])[1] || '').trim();
      const ctx = await buildLegalContext(env, { caseType, text, country: 'EG', route, masker, useAI: false });
      legalBlock = `\n\n=== السياق القانوني الجاهز (من قاعدة البيانات — استخدمه أولاً) ===\n${ctx.skillText}\n\nالمواد:\n${ctx.articlesText}\n\n${STRICT_RULES}`;
    } catch (e) {
      console.warn('chat legal context failed:', e.message);
    }
  }
  // محادثة عن قضية معيّنة: سياقها بيتحط مع التعليمات (chatCompletion بيخفي الأسماء فيه بالـ masker زي باقي الرسايل)
  // وضع الشركة: المستخدم مستشار في إدارة قانونية لشركة (مش مكتب محاماة) — سطر سياق بس، والمكاتب زي ما هي بالظبط
  const org = await officeOrg(env, officeId);
  const orgLine = org.type === 'company'
    ? '\n\nسياق المستخدم: محامٍ في الإدارة القانونية لشركة' + (org.sector === 'real_estate' ? ' تطوير عقاري' : '') + ' (وليس مكتب محاماة). «الموكل» هنا هو الشركة أو إحدى شركاتها التابعة أو إداراتها، فراعِ مصلحة الشركة والامتثال وإدارة المخاطر في إجابتك.'
    : '';
  const system = localizeLegalPrompt(SYSTEM_PROMPT + legalBlock, country) + orgLine + (caseContext ? `\n\n${caseContext}` : '') + (modeText || '');
  const currentMessages = [
    { role: 'system', content: system },
    ...processedMessages,
  ];

  const MAX_ITERATIONS = 5;
  let provider = '';

  for (let iterations = 1; iterations <= MAX_ITERATIONS; iterations++) {
    // في آخر لفة بنمنع الأدوات عشان الموديل يكتب الإجابة النهائية
    const lastRound = iterations === MAX_ITERATIONS;
    const { message, provider: p } = await chatCompletion(env, {
      messages: currentMessages,
      tools: lastRound ? null : tools,
      maxTokens: 4000,
      temperature: 0.2,
      route,
      masker,
    });
    provider = p;

    if (message.tool_calls?.length && !lastRound) {
      currentMessages.push(message);
      for (const toolCall of message.tool_calls) {
        let args = {};
        try {
          args = JSON.parse(toolCall.function.arguments || '{}');
        } catch (e) {
          console.warn('tool args parse failed:', e.message);
        }
        const toolResult = await executeTool(env, toolCall.function.name, args, { country });
        currentMessages.push({
          role: 'tool',
          tool_call_id: toolCall.id,
          content: JSON.stringify(toolResult).slice(0, MAX_TOOL_RESULT),
        });
      }
      continue;
    }

    return {
      answer: message.content || '',
      usedTools: currentMessages.some(m => m.role === 'tool'),
      iterations,
      provider,
    };
  }

  throw new Error('وصلنا للحد الأقصى من المحاولات');
}