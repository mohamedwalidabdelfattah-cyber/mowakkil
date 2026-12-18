// إعداد الاختبارات الأوتوماتيكية: بتشغّل الـ worker جوه نسخة محلية من Cloudflare (workerd)
// بقاعدة بيانات D1 فاضية في الذاكرة — مفيش أي اتصال بقاعدة البيانات الحقيقية أو أي خدمة خارجية.
import fs from 'node:fs';
import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';

export default defineWorkersConfig({
  test: {
    include: ['tests/**/*.test.js'],
    setupFiles: ['./tests/apply-schema.js'],
    poolOptions: {
      workers: {
        main: './worker/index.js',
        singleWorker: true,
        isolatedStorage: true,
        // عمدًا مش بنقرا wrangler.toml: فيه AI و Vectorize وبيكلموا Cloudflare الحقيقي
        miniflare: {
          compatibilityDate: '2024-10-01',
          compatibilityFlags: ['nodejs_compat'],
          d1Databases: ['DB'],
          kvNamespaces: ['RATE_LIMIT_KV'],
          bindings: {
            JWT_SECRET: 'test-jwt-secret',
            SETUP_KEY: 'test-setup-key',
            ALLOWED_ORIGINS: 'https://x',
            // Paddle (وضع تجربة وهمي — مش مفاتيح حقيقية) — tests/paddle.test.js
            PADDLE_ENV: 'sandbox',
            PADDLE_CLIENT_TOKEN: 'test_clienttoken123',
            PADDLE_PRICES: JSON.stringify({ starter: 'pri_starter01', pro: 'pri_pro01', lifetime_pro: 'pri_lifepro01' }),
            PADDLE_WEBHOOK_SECRET: 'pdl_ntfset_test_secret',
            // تحويل بنكي دولي — بيانات وهمية للاختبار بس (tests/bank-transfer.test.js)
            BANK_TRANSFER_NAME: 'Test Beneficiary',
            BANK_TRANSFER_BANK: 'Test Bank',
            BANK_TRANSFER_IBAN: 'EG00 0000 0000 0000 0000 0000 0000 0',
            BANK_TRANSFER_SWIFT: 'testegcx',
            // مفاتيح VAPID للاختبارات بس (مولّدة عشوائي، مش مفاتيح الحقيقي) — tests/web-push.test.js
            VAPID_PUBLIC_KEY: 'BLPUa1uGRgaQaVsq3Sh7DiwPGLbkcdlgSzA0cmFY6LD57BcNYRRLNeCUYSCr-0krF2fvLRFmxMUK7ORisJxC4h8',
            VAPID_PRIVATE_KEY: 'hk_0nur7cS1ZJUdgstD903uEERY9ohX9hOolwfssYYk',
            // نسخة من شكل قاعدة البيانات (جداول بس، من غير بيانات) — حدّثها لما تضيف migration
            TEST_SCHEMA: fs.readFileSync('./tests/schema.sql', 'utf8'),
          },
        },
      },
    },
  },
});
