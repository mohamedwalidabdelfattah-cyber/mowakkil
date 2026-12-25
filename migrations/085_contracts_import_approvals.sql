-- 085: المؤجل من سجل العقود (حسابات الشركات) — أعمدة جديدة بس، والقيم الافتراضية بتسيب كل حاجة زي ما هي.
-- contract_approval_chain: مستويات الاعتماد (JSON) — فاضي = اعتماد واحد من المالك أو الشريك (زي دلوقتي)
ALTER TABLE office_settings ADD COLUMN contract_approval_chain TEXT;
-- approval_step: عدد مستويات الاعتماد اللي العقد عدّاها وهو في «مراجعة قانونية»
ALTER TABLE contracts ADD COLUMN approval_step INTEGER NOT NULL DEFAULT 0;
-- import_batch: رقم دفعة الاستيراد من إكسل (عشان التراجع عن الدفعة كلها)
ALTER TABLE contracts ADD COLUMN import_batch TEXT;
CREATE INDEX IF NOT EXISTS idx_contracts_batch ON contracts(office_id, import_batch);
