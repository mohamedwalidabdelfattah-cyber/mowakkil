import { cors, fail, json, preflight } from './lib/response.js';
import { getAuthUser } from './lib/auth.js';
import { matchRoute } from './lib/router.js';
import { withPushQueue } from './lib/push-queue.js';
import { checkSubscription } from './middleware/subscription.js';

// ---- route modules ----
import * as authRoutes            from './routes/auth.js';
import * as signupRoutes          from './routes/signup.js';
import * as superadminRoutes      from './routes/superadmin.js';
import * as officeRoutes          from './routes/office.js';
import * as clientsRoutes         from './routes/clients.js';
import * as casesRoutes           from './routes/cases.js';
import * as lawyersRoutes         from './routes/lawyers.js';
import * as feesRoutes            from './routes/fees.js';
import * as paymentsRoutes        from './routes/payments.js';
import * as sessionsRoutes        from './routes/sessions.js';
import * as tasksRoutes           from './routes/tasks.js';
import * as judgmentsRoutes       from './routes/judgments.js'; // الأحكام ومواعيد الطعن
import * as limitationsRoutes     from './routes/limitations.js'; // حاسبة التقادم
import * as papersRoutes          from './routes/papers.js'; // التوكيلات والتنفيذ وأوراق المحضرين
import * as outsideCounselRoutes  from './routes/outside-counsel.js'; // للشركات: المحامين الخارجيين
import * as contractsRoutes       from './routes/contracts.js';       // للشركات: سجل العقود
import * as legalRequestsRoutes   from './routes/legal-requests.js';  // للشركات: طلبات الإدارات
import * as legalOverviewRoutes   from './routes/legal-overview.js';  // للشركات: تقرير الإدارة القانونية
import * as realEstateRoutes      from './routes/real-estate.js';     // للشركات: حزمة العقارات
import * as holidaysRoutes        from './routes/holidays.js'; // عطلات المكتب
import * as calendarFeedRoutes    from './routes/calendar-feed.js'; // اشتراك التقويم (ICS)
import * as intakeRoutes          from './routes/intake.js'; // البداية في دقيقة: صورة/إكسل/تجربة
import * as documentsRoutes       from './routes/documents.js';
import * as generatedDocsRoutes   from './routes/generated-docs.js';
import * as lawsAdminRoutes       from './routes/laws-admin.js';
import * as reportsRoutes         from './routes/reports.js';
import * as toolsRoutes           from './routes/tools.js';
import * as accountsRoutes        from './routes/accounts.js';
import * as journalRoutes         from './routes/journal.js';
import * as branchesRoutes        from './routes/branches.js';
import * as expensesRoutes        from './routes/expenses.js';
import * as invoicesRoutes        from './routes/invoices.js';
import * as clientPortalRoutes    from './routes/client-portal.js';
import * as subscriptionRoutes    from './routes/subscription.js';
import * as paymentRequestsRoutes from './routes/payment-requests.js';
import * as paddleRoutes          from './routes/paddle.js'; // الدفع الأونلاين (كارت / Apple Pay) عن طريق Paddle
import * as notificationsRoutes   from './routes/notifications.js';
import * as calendarRoutes        from './routes/calendar.js';
import * as settingsRoutes        from './routes/settings.js';
import * as analyzeRoutes         from './routes/analyze.js';
import * as chatRoutes            from './routes/chat.js';  // ✅ جديد
import * as teamRoutes            from './routes/team.js';
import * as followupRoutes        from './routes/followup.js';
import * as devEvalRoutes         from './routes/dev-eval.js';
import * as libraryRoutes         from './routes/library.js';
import * as integrationsRoutes    from './routes/integrations.js'; // الربط مع Target / أنظمة تانية
import * as referralRoutes        from './routes/referral.js'; // «ادعُ واكسب»
import { getAccess, permissionFor, can, canAccessCase } from './lib/permissions.js';
import { loadSuperAdmin, saCan, saPermFor, denied } from './lib/sa-permissions.js';
import * as saTeamRoutes          from './routes/sa-team.js';
import * as saClientsRoutes       from './routes/sa-clients.js';
import * as saSalesRoutes         from './routes/sa-sales.js';
import * as saSubscriptionsRoutes from './routes/sa-subscriptions.js';
import { isAiRequest, checkAiQuota, recordAiUse } from './lib/ai-quota.js';
import { ensureFinanceRepaired } from './services/finance-repair.js';

const REQUESTER_PATHS = /^\/api\/(legal-requests(\/[\w/-]*)?|team\/me|notifications(\/[\w/-]*)?|auth\/(me|password|logout-all))$/;

const PUBLIC_ROUTES = [
  ...authRoutes.publicRoutes,
  ...signupRoutes.publicRoutes,
  ...superadminRoutes.publicRoutes,
  ...clientPortalRoutes.publicRoutes,
  ...subscriptionRoutes.publicRoutes,
  ...paymentRequestsRoutes.publicRoutes,
  ...paddleRoutes.publicRoutes,       // إعدادات الدفع + استقبال إشعارات Paddle (موقّعة)
  ...calendarFeedRoutes.publicRoutes,  // رابط التقويم السري (ICS) — بصمة التوكن بس متخزنة
  ...integrationsRoutes.publicRoutes,  // رابط تصدير الموكلين السري + استقبال إشعارات Target (موقّعة)
  ...referralRoutes.publicRoutes,     // «ادعُ واكسب»: هل كود الدعوة صالح (صفحة التسجيل)
  ...devEvalRoutes.publicRoutes,      // اختبار جودة الذكاء الاصطناعي — 404 في الإنتاج (محتاج AI_EVAL_KEY)
];

const SUPERADMIN_ROUTES = [
  ...superadminRoutes.protectedRoutes,
  ...lawsAdminRoutes.routes,
  ...paymentRequestsRoutes.superadminRoutes,
  ...followupRoutes.superadminRoutes,
  ...saSubscriptionsRoutes.routes, // الاشتراكات: حالة كل مكتب + تفعيل/مد/إيقاف
  ...saTeamRoutes.routes,   // فريق المبيعات: الحسابات والصلاحيات وتوزيع الشغل والمتابعة
  ...saSalesRoutes.routes,     // هدف اليوم وسكريبت المكالمة ومتابعة الفريق
  ...saClientsRoutes.routes,   // كل العملاء (مكاتب + محتملين) وكارت العميل
  ...referralRoutes.superadminRoutes, // «ادعُ واكسب»: الإعدادات والدعوات
];

const CLIENT_PORTAL_ROUTES = [
  ...clientPortalRoutes.protectedRoutes,
];

const OFFICE_ROUTES = [
  ...authRoutes.protectedRoutes,
  ...referralRoutes.routes,
  ...officeRoutes.routes,
  ...clientsRoutes.routes,
  ...casesRoutes.routes,
  ...lawyersRoutes.routes,
  ...feesRoutes.routes,
  ...paymentsRoutes.routes,
  ...sessionsRoutes.routes,
  ...tasksRoutes.routes,
  ...judgmentsRoutes.routes,
  ...limitationsRoutes.routes,
  ...papersRoutes.routes,
  ...outsideCounselRoutes.routes,
  ...contractsRoutes.routes,
  ...legalRequestsRoutes.routes,
  ...legalOverviewRoutes.routes,
  ...realEstateRoutes.routes,
  ...holidaysRoutes.routes,
  ...calendarFeedRoutes.routes,
  ...intakeRoutes.routes,
  ...generatedDocsRoutes.routes,
  ...documentsRoutes.routes,
  ...reportsRoutes.routes,
  ...toolsRoutes.routes,
  ...accountsRoutes.routes,
  ...journalRoutes.routes,
  ...branchesRoutes.routes,
  ...expensesRoutes.routes,
  ...invoicesRoutes.routes,
  ...subscriptionRoutes.routes,
  ...paymentRequestsRoutes.officeRoutes,
  ...paddleRoutes.officeRoutes,
  ...notificationsRoutes.routes,
  ...calendarRoutes.routes,
  ...settingsRoutes.routes,
  ...analyzeRoutes.routes,
  ...chatRoutes.routes,  // ✅ جديد
  ...teamRoutes.routes,
  ...libraryRoutes.routes,  // المكتبة القانونية
  ...integrationsRoutes.routes,
];

async function handleFetch(request, env) {
  if (request.method === 'OPTIONS') {
    return preflight(env, request);
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  try {
    if (path === '/' && method === 'GET') {
      return cors(json({ status: 'ok', service: 'mowakkil-api', version: 2 }), env, request);
    }

    const pubHit = matchRoute(PUBLIC_ROUTES, method, path);
    if (pubHit) {
      return await pubHit.route.handler({
        request, env, url, path, method, params: pubHit.params,
      });
    }

    if (path.startsWith('/api/client-portal/')) {
      const hit = matchRoute(CLIENT_PORTAL_ROUTES, method, path);
      if (!hit) return fail(env, 'not found', 404, {}, request);
      return await hit.route.handler({
        request, env, url, path, method, params: hit.params,
      });
    }

    if (path.startsWith('/api/superadmin/')) {
      const token = await getAuthUser(request, env);
      if (!token || !token.super) return fail(env, 'غير مصرح', 403, {}, request);
      // الدور والصلاحيات من القاعدة مش من التوكن (الإيقاف/تغيير الصلاحيات بيسري فوراً تقريباً)
      const sa = await loadSuperAdmin(env, token);
      if (!sa) return fail(env, 'الحساب موقوف أو مش موجود', 401, {}, request);
      const hit = matchRoute(SUPERADMIN_ROUTES, method, path);
      if (hit && !saCan(sa, saPermFor(method, path))) return denied(env, request);
      if (hit) {
        return await hit.route.handler({
          request, env, url, path, method, params: hit.params, superAdmin: sa,
        });
      }
      return fail(env, 'not found', 404, {}, request);
    }

    const authUser = await getAuthUser(request, env);
    if (!authUser || authUser.super) return fail(env, 'محتاج تسجيل دخول', 401, {}, request);

    const officeId = authUser.office_id;

    // المكتب المقفول (تجربة/اشتراك خلص) لازم يقدر يشوف اشتراكه ويبعت طلب دفع عشان يجدّد
    const RENEWAL_PATHS = /^\/api\/(payment-requests(\/my)?|paddle\/checkout|subscription\/(me|usage)|notifications(\/count)?)$/;
    if (!RENEWAL_PATHS.test(path)) {
      const subFail = await checkSubscription(env, officeId);
      if (subFail) return subFail;
    }

    const hit = matchRoute(OFFICE_ROUTES, method, path);
    if (!hit) return fail(env, 'not found', 404, {}, request);

    // الصلاحيات: كل طلب ليه صلاحية مطلوبة حسب القسم والإجراء (lib/permissions.js)
    const access = await getAccess(env, authUser);
    // «موظف من الإدارات» (حسابات الشركات): طلباته وحسابه وإشعاراته بس — أي مسار تاني مقفول
    if (access.role === 'requester' && !REQUESTER_PATHS.test(path)) {
      return fail(env, 'الحساب ده للطلبات القانونية بس', 403, { code: 'PERMISSION_DENIED' }, request);
    }
    const perm = permissionFor(method, path);
    if (perm && !can(access, perm)) {
      return fail(env, 'مش عندك صلاحية للإجراء ده — كلّم مالك المكتب', 403,
        { code: 'PERMISSION_DENIED', permission: perm }, request);
    }
    if (!perm && hit.route.adminOnly && access.role !== 'admin') {
      return fail(env, 'غير مصرح — لمالك المكتب فقط', 403, { code: 'PERMISSION_DENIED' }, request);
    }
    // "القضايا المكلّف بيها بس": أي طلب على قضية معيّنة (في المسار أو ?case_id=) لازم تكون من قضاياه
    // وضع الشركة: نفس الفحص للقضايا السرية (لغير مالك الحساب)
    if (access.scope === 'assigned' || (access.orgType === 'company' && access.role !== 'admin')) {
      const caseId = Number((path.match(/^\/api\/cases\/(\d+)/) || [])[1] || url.searchParams.get('case_id') || 0);
      if (caseId && !(await canAccessCase(env, access, authUser, caseId))) {
        return fail(env, 'القضية مش موجودة', 404, {}, request);
      }
    }

    // تصليح البيانات المالية القديمة (مرة واحدة لكل مكتب، أول ما يفتح أي شاشة مالية)
    if (/^\/api\/(fees|payments|invoices|expenses|journal|accounts|reports|dashboard)/.test(path)) {
      await ensureFinanceRepaired(env, officeId);
    }

    // رصيد الذكاء الاصطناعي: نتحقق قبل الطلب، ونعدّ بعده لو نجح بس
    const aiReq = isAiRequest(method, path);
    if (aiReq) {
      const quota = await checkAiQuota(env, officeId);
      if (quota) return cors(quota, env, request);
    }

    const res = await hit.route.handler({
      request, env, url, path, method,
      params: hit.params,
      authUser,
      access,
      userId: authUser.user_id,
      officeId,
    });
    if (aiReq && res && res.status < 400) await recordAiUse(env, officeId);
    return res;
  } catch (err) {
    console.error('unhandled error', err);
    // تنبيه صاحب النظام لو قاعدة البيانات وقفت أو الأخطاء زادت (lib/monitor.js)
    try { const { noteError } = await import('./lib/monitor.js'); await noteError(env, err, `${request.method} ${new URL(request.url).pathname}`); } catch {}
    return fail(env, 'حصل خطأ في السيرفر، جرب تاني', 500, {}, request);
  }
}

export default {
  async fetch(request, env, ctx) {
    // الإشعارات اللي بتتعمل أثناء الطلب بتتبعت على الأجهزة بعده على طول (lib/push-queue.js)
    const res = await withPushQueue(env, ctx, () => handleFetch(request, env));
    // CORS على كل رد حسب الـ Origin اللي طلب (من القايمة المسموحة بس) — كتير من الـ handlers بينادوا ok()/fail()
    // من غير request، فكانوا بيرجعوا أول origin في القايمة (تطبيق المكاتب) والمتصفح بيرفض الرد للوحة الإدارة
    if (!request.headers.get('origin') || !res) return res;
    try { return cors(res, env, request); }
    catch { return cors(new Response(res.body, res), env, request); } // headers مقفولة (رد جاي من fetch)
  },
  async scheduled(event, env, ctx) {
    // الفحص الدوري (كل نص ساعة): قاعدة البيانات بترد؟ — من غير شغل اليوم التقيل
    if (event.cron === '*/30 * * * *') {
      const { healthCheck } = await import('./lib/monitor.js');
      ctx.waitUntil(healthCheck(env));
      // الإشعارات الجديدة على أجهزة المستخدمين (Web Push) — حتى لو التطبيق مقفول
      const { pushDigest } = await import('./services/push-digest.js');
      ctx.waitUntil(pushDigest(env));
      return;
    }
    const { runTrialExpiry } = await import('../cron/trial-expiry.js');
    const { runNotificationJobs } = await import('./services/notification-jobs.js');
    // الاشتراكات: تذكير العميل قبل نهاية التجربة/الاشتراك + ملخص يومي لصاحب النظام
    const { runSubscriptionJobs } = await import('./services/subscription-control.js');
    ctx.waitUntil(runSubscriptionJobs(env).catch(e => console.warn('subscription jobs failed', e.message)));

    const { refreshModels } = await import('./services/model-discovery.js');

    ctx.waitUntil(runTrialExpiry(env));
    ctx.waitUntil(runNotificationJobs(env));
    // سجل إشعارات Target اللي وصلت (لمنع التكرار) — أكتر من 30 يوم مالوش لازمة
    ctx.waitUntil(env.DB.prepare(`DELETE FROM integration_deliveries WHERE created_at < datetime('now', '-30 days')`).run().catch(() => {}));
    // سجل الحركات: محاولات الدخول وتسجيلاته بس بتتشال بعد 180 يوم (دفعة صغيرة كل يوم، على فهرس التاريخ).
    // باقي الحركات (الفلوس والبيانات) بتفضل زي ما هي.
    ctx.waitUntil(env.DB.prepare(
      `DELETE FROM audit_log WHERE id IN (SELECT id FROM audit_log WHERE created_at < datetime('now', '-180 days') AND action IN ('login', 'login_failed', 'login_2fa_failed') LIMIT 2000)`
    ).run().catch(() => {}));
    // المصاريف المتكررة (إيجار، اشتراكات…) بتتسجل لوحدها في ميعادها
    const { generateRecurring } = await import('./services/finance-advanced.js');
    ctx.waitUntil(generateRecurring(env).catch(e => console.warn('recurring expenses failed', e.message)));
    // رادار التشريعات: قوانين/قرارات/إصدارات أحكام جديدة على موقع النقابة → تنبيه لصاحب النظام
    const { runLegalRadar } = await import('./services/legal-radar.js');
    ctx.waitUntil(runLegalRadar(env).catch(e => console.warn('legal radar failed', e.message)));
    // اكتشاف النماذج المجانية المتاحة النهارده (أسماؤها بتتغير من وقت للتاني)
    ctx.waitUntil(refreshModels(env).catch(e => console.warn('model discovery failed', e.message)));
  },
};
