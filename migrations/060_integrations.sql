-- 060: الربط مع Target (CRM المبيعات) أو أي سيستم تاني — صف واحد لكل مكتب
--   export_token   : رابط سري للقراية بس بقايمة الموكلين (CSV/JSON) — المالك يقدر يغيّره أو يقفله
--   target_key_enc : مفتاح Target (tgt_...) متشفّر AES-GCM — بيظهر آخر 4 حروف بس
--   webhook_token  : جزء من رابط الاستقبال اللي بيتحط في Target (بيحدد المكتب)
--   webhook_secret_enc : مفتاح التوقيع (whsec_...) متشفّر — بنتأكد بيه إن الطلب جاي من Target فعلاً
CREATE TABLE IF NOT EXISTS office_integrations (
  office_id INTEGER PRIMARY KEY,
  export_token TEXT,
  export_enabled INTEGER NOT NULL DEFAULT 0,
  export_last_at TEXT,
  target_key_enc TEXT,
  target_key_last4 TEXT,
  target_org_name TEXT,
  push_clients INTEGER NOT NULL DEFAULT 0,
  last_push_at TEXT,
  last_push_error TEXT,
  webhook_token TEXT,
  webhook_secret_enc TEXT,
  webhook_enabled INTEGER NOT NULL DEFAULT 0,
  webhook_events TEXT NOT NULL DEFAULT 'lead.won',
  last_webhook_at TEXT,
  last_webhook_error TEXT,
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_office_integrations_export ON office_integrations(export_token);
CREATE UNIQUE INDEX IF NOT EXISTS idx_office_integrations_webhook ON office_integrations(webhook_token);

-- كل إشعار وصل من Target بيتسجل برقمه (X-Target-Delivery) عشان لو اتبعت تاني ما يتكررش الموكل
CREATE TABLE IF NOT EXISTS integration_deliveries (
  delivery_id TEXT PRIMARY KEY,
  office_id INTEGER NOT NULL,
  event TEXT,
  client_id INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_integration_deliveries_created ON integration_deliveries(created_at);
