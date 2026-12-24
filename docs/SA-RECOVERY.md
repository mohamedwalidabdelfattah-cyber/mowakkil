# استرجاع حساب لوحة الإدارة (mowakkil-admin)

## لو عضو في الفريق ضيّع موبايل التحقق بخطوتين
- يدخل بواحد من أكواد الاسترجاع العشرة.
- لو الأكواد ضاعت كمان: المالك يفتح «الفريق»، ويحط له كلمة سر جديدة. ده بيشيل التحقق بخطوتين من حسابه، ويفعّله تاني بنفسه.

## لو المالك نفسه (محمد) نسي الباسورد أو ضيّع الموبايل والأكواد
- مفيش «نسيت كلمة السر» للوحة، عن قصد.
- الاسترجاع بيتعمل من حساب Cloudflare بتاع موكّل (الإيميل اللي عليه mowakkil-2026)، من جهاز عليه wrangler داخل على الحساب ده.

1. **إيقاف التحقق بخطوتين** (الباسورد بيفضل زي ما هو):
   ```
   npx wrangler d1 execute mowakkil-db-v2 --remote --command "UPDATE super_admins SET totp_secret = NULL, totp_enabled_at = NULL WHERE email = 'EMAIL'; DELETE FROM sa_recovery_codes WHERE admin_id = (SELECT id FROM super_admins WHERE email = 'EMAIL')"
   ```
2. **باسورد جديد:**
   - اعمل الـ hash محلياً بـ `worker/lib/crypto.js` (hashPassword)، وماتكتبش الباسورد في أي ملف أو لوج.
   - بعدين: `UPDATE super_admins SET password_hash = '…', salt = '…' WHERE email = 'EMAIL'`.
   - تغيير الـ salt بيخرّج كل الأجهزة القديمة.
3. **نصيحة:** اعمل حساب مالك تاني (role = owner) باسم شريك أو بإيميل تاني، واحفظ أكواد الاسترجاع في مكان بعيد عن الموبايل.

## ملاحظات
- أسرار التحقق بخطوتين متشفّرة بمفتاح طالع من `TOTP_KEY` لو موجود، وإلا من `JWT_SECRET`.
- لو `JWT_SECRET` اتغير من غير `TOTP_KEY`، كل اللي مفعّلين التحقق بخطوتين هيدخلوا بأكواد الاسترجاع، أو يتعمل لهم الخطوة 1.
