# تفعيل الدفع الأونلاين (Paddle) في موكل

الكود جاهز ومتجرّب بالاختبارات، بس **مقفول** لحد ما تحط الإعدادات. طول ما الإعدادات فاضية، المكتب السعودي هيشوف زرار الواتساب زي ما هو.

## اللي اتعمل في الكود
- `worker/routes/paddle.js`: فيه 3 مسارات.
  - `GET /api/paddle/config`: بيقول للواجهة إذا كان الدفع الأونلاين متفعّل.
  - `POST /api/paddle/checkout`: المكتب بيطلب يدفع، فبنرجّع له رقم السعر وبيانات المكتب. المكتب المقفول يقدر يوصل للمسار ده عشان يجدّد.
  - `POST /api/paddle/webhook`: هنا بيوصل إشعار Paddle، وبنتأكد من التوقيع وبعدين نفعّل الباقة تلقائي. الإشعار المكرر ما بيمدّش الباقة مرتين. والباقة بتتحدد من رقم السعر، مش من كلام العميل.
- `migrations/061_paddle.sql`: فيه جدول `paddle_events`، وده سجل بكل إشعار وصل.
- `web/js/pay.js`: زرار «ادفع الآن (بطاقة / Apple Pay)» للمكتب السعودي، والواتساب فضل كاختيار تاني.
- `tests/paddle.test.js`: فيه 8 اختبارات، وكل اختبارات المشروع (43) ناجحة.

## خطوات التفعيل (وضع التجربة الأول)
1. اعمل حساب Sandbox من [sandbox-login.paddle.com/signup](https://sandbox-login.paddle.com/signup). ده مجاني ومش محتاج توثيق.
2. من **Catalog → Products** اعمل منتج «موكل»، وضيف له الأسعار بالدولار.
   - الباقات الشهرية (`starter` و`pro` و`plus`) تكون **recurring monthly**.
   - باقات مدى الحياة (`lifetime_basic` و`lifetime_pro`) تكون **one-time**.
3. من **Developer tools → Authentication** طلّع **Client-side token**، وهيبدأ بـ `test_`.
4. من **Developer tools → Notifications** اعمل destination على الرابط ده:
   `https://mowakkil-api.mohamed-walid-abdelfattah.workers.dev/api/paddle/webhook`
   واختار الأحداث دي: `transaction.completed` و`subscription.canceled` و`subscription.past_due`. انسخ **secret key**.
5. في `wrangler.toml` تحت `[vars]` ضيف:
   ```toml
   PADDLE_ENV = "sandbox"
   PADDLE_CLIENT_TOKEN = "test_..."
   PADDLE_PRICES = '{"starter":"pri_...","pro":"pri_...","plus":"pri_...","lifetime_basic":"pri_...","lifetime_pro":"pri_..."}'
   ```
   والسر بالأمر ده، ومايتكتبش في الملف:
   ```powershell
   npx wrangler secret put PADDLE_WEBHOOK_SECRET
   ```
6. طبّق الجدول على قاعدة البيانات:
   ```powershell
   npx wrangler d1 execute mowakkil-db-v2 --remote --file migrations/061_paddle.sql
   ```
7. انشر الـ worker والواجهة. جرّب الدفع بكارت التجربة `4242 4242 4242 4242`، بأي تاريخ في المستقبل وأي CVC.

## قبل ما تحوّل لـ Production
Paddle بيراجع الموقع قبل ما يسمح بالدفع الحقيقي. المصدر: [Domain Review](https://www.paddle.com/help/start/account-verification/what-is-domain-verification).
- لازم يبقى فيه صفحات **الشروط والأحكام** و**سياسة الاسترجاع** و**سياسة الخصوصية**، وتكون ظاهرة في قايمة الموقع. **دول مش موجودين دلوقتي في موكل.**
- لازم اسمك القانوني (أو اسم البراند بتاعك كفرد) يبقى مكتوب في الشروط.
- لازم يبقى فيه صفحة أسعار، ووصف واضح للمنتج، والموقع يكون شغال على HTTPS.
- لو هتستخدم دومين خاص (مش pages.dev)، لازم يتضاف ويتراجع هو كمان.
- بعد ما يوافقوا: غيّر `PADDLE_ENV = "production"`، وحط توكن `live_` وأسعار الحساب الحقيقي وسر الإشعارات الحقيقي.

## حاجات لازم تعرفها
- Paddle **مش بيدعم الريال**، فالعميل السعودي هيدفع بالدولار. ضريبة السعودية Paddle بيحسبها ويدفعها بنفسه، والسعر بيبقى شامل الضريبة.
- **مدى الصرف وSTC Pay مش موجودين** في Paddle. الموجود: الكروت (ومنها كروت مدى اللي عليها فيزا أو ماستر)، وApple Pay، وGoogle Pay.
- الرسوم 5% + 50 سنت على كل عملية.
- الفلوس بتتحوّل **مرة في الشهر**، بحد أدنى 100 دولار، يا إما تحويل بنكي (wire) يا إما Payoneer.
