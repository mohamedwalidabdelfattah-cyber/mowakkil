-- 062_payment_currency.sql — عملة طلب الدفع: الجنيه (فودافون كاش/إنستاباي) أو الريال (تحويل بنكي دولي من السعودية)
-- العمود amount_egp فضل بنفس الاسم عشان الكود القديم، والعملة الحقيقية في currency
ALTER TABLE payment_requests ADD COLUMN currency TEXT NOT NULL DEFAULT 'EGP';
