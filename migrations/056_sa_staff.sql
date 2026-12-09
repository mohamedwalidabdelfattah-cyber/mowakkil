-- 056: فريق المبيعات/التليسيلز في لوحة الإدارة (mowakkil-admin)
-- role: owner (صاحب النظام — كل الصلاحيات، والحسابات الموجودة كلها) / staff (موظف بصلاحيات بيحددها المالك)
-- permissions: JSON array بمفاتيح worker/lib/sa-permissions.js (للموظف بس)
-- التكلفة: جداول صغيرة (~150 مكتب) → بضع مئات كتابة مرة واحدة
ALTER TABLE super_admins ADD COLUMN role TEXT DEFAULT 'owner';
ALTER TABLE super_admins ADD COLUMN permissions TEXT;
ALTER TABLE super_admins ADD COLUMN phone TEXT;
ALTER TABLE super_admins ADD COLUMN job_title TEXT;
ALTER TABLE super_admins ADD COLUMN created_by INTEGER;

-- مين من الفريق بعت رسالة المتابعة (super_admins.id)
ALTER TABLE followup_log ADD COLUMN sent_by INTEGER;
CREATE INDEX IF NOT EXISTS idx_followup_log_sent_by ON followup_log(sent_by, sent_at);

-- العميل متوزّع على مين + ميعاد المتابعة الجاية + آخر نتيجة تواصل
ALTER TABLE office_followup ADD COLUMN assigned_to INTEGER;
ALTER TABLE office_followup ADD COLUMN next_followup_at TEXT;
ALTER TABLE office_followup ADD COLUMN last_outcome TEXT;
ALTER TABLE office_followup ADD COLUMN last_contact_at TEXT;
CREATE INDEX IF NOT EXISTS idx_office_followup_assigned ON office_followup(assigned_to);

-- الشغل الموزّع (مكالمة / واتساب / متابعة) لكل موظف
CREATE TABLE IF NOT EXISTS sa_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  assigned_to INTEGER NOT NULL,
  created_by INTEGER,
  kind TEXT NOT NULL DEFAULT 'call',          -- call | whatsapp | followup
  note TEXT,
  due_at TEXT NOT NULL,                       -- YYYY-MM-DD
  status TEXT NOT NULL DEFAULT 'open',        -- open | done | cancelled
  outcome TEXT,
  done_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sa_tasks_agent ON sa_tasks(assigned_to, status, due_at);
CREATE INDEX IF NOT EXISTS idx_sa_tasks_office ON sa_tasks(office_id, status);

-- سجل التواصل: كل مكالمة/رسالة ونتيجتها
CREATE TABLE IF NOT EXISTS sa_contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  agent_id INTEGER NOT NULL,
  task_id INTEGER,
  channel TEXT NOT NULL DEFAULT 'call',       -- call | whatsapp | meeting
  outcome TEXT NOT NULL,                      -- answered | no_answer | interested | not_interested | callback | subscribed | wrong_number | sent
  note TEXT,
  next_followup_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sa_contacts_office ON sa_contacts(office_id, id);
CREATE INDEX IF NOT EXISTS idx_sa_contacts_agent ON sa_contacts(agent_id, created_at);
