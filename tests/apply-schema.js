// بيتشغّل قبل كل ملف اختبار (setupFiles): يبني الجداول في قاعدة بيانات الاختبار لو مش موجودة.
import { env } from 'cloudflare:test';
import { beforeAll } from 'vitest';

beforeAll(async () => {
  const exists = await env.DB.prepare(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='offices'"
  ).first();
  if (exists) return;
  const stmts = env.TEST_SCHEMA.split(/;\s*\n/).map(s => s.trim()).filter(Boolean);
  await env.DB.batch(stmts.map(s => env.DB.prepare(s)));
});
