// worker/lib/push-queue.js
// الإشعارات اللي اتعملت أثناء طلب (قضية جديدة، مهمة اتكلف بيها حد…) بتتبعت على الأجهزة فوراً
// بعد ما الرد يرجع للمستخدم (ctx.waitUntil) — بدل ما تستنى الفحص الدوري (كل نص ساعة).
// بنستخدم AsyncLocalStorage عشان createNotification ميحتاجش ياخد ctx من كل الـ routes.
// برّه طلب (الـ cron) مفيش store → الإشعار بيتبعت مع الفحص الدوري زي الأول.
import { AsyncLocalStorage } from 'node:async_hooks';

const als = new AsyncLocalStorage();

export function notePushOffice(officeId) {
  const store = als.getStore();
  if (store && officeId) store.offices.add(Number(officeId));
}

/** شغل يتعمل بعد ما الرد يرجع للمستخدم (زي بعت الموكل الجديد لـ Target) — برّه طلب بيتشغّل على طول */
export function afterResponse(fn) {
  const store = als.getStore();
  if (store) store.tasks.push(fn);
  else Promise.resolve().then(fn).catch(e => console.warn('background task failed', e.message));
}

/** بيشغّل الطلب، وبعده يبعت push لمكاتب اللي اتعملها إشعارات (لو فيه) */
export async function withPushQueue(env, ctx, fn) {
  const store = { offices: new Set(), tasks: [] };
  const res = await als.run(store, fn);
  for (const t of store.tasks) {
    const p = Promise.resolve().then(t).catch(e => console.warn('background task failed', e.message));
    if (ctx?.waitUntil) ctx.waitUntil(p);
  }
  if (store.offices.size && ctx?.waitUntil) {
    ctx.waitUntil((async () => {
      const { pushDigest } = await import('../services/push-digest.js');
      await pushDigest(env, { officeIds: [...store.offices] });
    })().catch(e => console.warn('instant push failed', e.message)));
  }
  return res;
}
