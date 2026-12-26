CREATE TABLE accounting_settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  setting_key TEXT NOT NULL,
  setting_value TEXT,
  updated_at TEXT DEFAULT (datetime('now')),
  UNIQUE(office_id, setting_key)
);

CREATE TABLE accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  code TEXT NOT NULL,                    -- 1000, 2000, 4000, 5000...
  name TEXT NOT NULL,                    -- نقدية، بنك، أتعاب قضايا...
  name_en TEXT,                          -- Cash, Bank...
  type TEXT NOT NULL,                    -- asset | liability | equity | revenue | expense
  category TEXT,                         -- current_asset, fixed_asset, current_liability...
  parent_id INTEGER REFERENCES accounts(id),
  is_active INTEGER DEFAULT 1,
  is_system INTEGER DEFAULT 0,           -- 1 = حساب أساسي مش بيتحذف
  opening_balance REAL DEFAULT 0,
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(office_id, code)
);

CREATE TABLE agenda_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  user_id INTEGER,                    -- اللي ضافه
  kind TEXT NOT NULL DEFAULT 'other', -- meeting | consultation | deadline | procedure | reminder | personal | other
  title TEXT NOT NULL,
  start_date TEXT NOT NULL,           -- YYYY-MM-DD
  start_time TEXT,                    -- HH:MM (فاضي = طول اليوم)
  end_time TEXT,                      -- HH:MM
  location TEXT,
  notes TEXT,
  case_id INTEGER REFERENCES cases(id),
  client_id INTEGER REFERENCES clients(id),
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE ai_usage (
  office_id INTEGER NOT NULL,
  day TEXT NOT NULL,            -- YYYY-MM-DD (توقيت القاهرة)
  used INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (office_id, day)
);

CREATE TABLE analyses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  title TEXT,
  input_text TEXT NOT NULL,
  result_json TEXT,
  file_name TEXT,
  created_at TEXT DEFAULT (datetime('now')), case_id INTEGER,
  FOREIGN KEY (office_id) REFERENCES offices(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER,
  user_id INTEGER,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id INTEGER,
  metadata TEXT,
  ip TEXT,
  user_agent TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE branches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE case_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  case_id INTEGER NOT NULL REFERENCES cases(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(case_id, user_id)
);

CREATE TABLE cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  client_id INTEGER REFERENCES clients(id),
  case_number TEXT,
  court TEXT,
  degree TEXT,
  case_type TEXT,
  status TEXT DEFAULT 'مفتوحة',
  created_at TEXT DEFAULT (datetime('now'))
, deleted_at TEXT, branch_id INTEGER REFERENCES branches(id), opponent_name TEXT, client_role TEXT, subject TEXT, claim_amount REAL);

CREATE TABLE chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  role TEXT NOT NULL,           -- 'user' | 'assistant'
  content TEXT NOT NULL,
  tool_calls TEXT,              -- JSON (اختياري)
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
);

CREATE TABLE chat_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  title TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
, case_id INTEGER);

CREATE TABLE client_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  client_id INTEGER NOT NULL REFERENCES clients(id),
  email TEXT,
  phone TEXT,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  full_name TEXT,
  active INTEGER DEFAULT 1,
  last_login_at TEXT,
  invite_code TEXT,
  invite_expires_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  name TEXT NOT NULL,
  phone TEXT,
  national_id TEXT,
  created_at TEXT DEFAULT (datetime('now'))
, deleted_at TEXT, email TEXT, address TEXT, notes TEXT);

CREATE TABLE cron_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job TEXT NOT NULL,
  started_at TEXT DEFAULT (datetime('now')),
  finished_at TEXT,
  processed INTEGER DEFAULT 0,
  failed INTEGER DEFAULT 0,
  details TEXT
);

CREATE TABLE documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  case_id INTEGER REFERENCES cases(id),
  task_id INTEGER REFERENCES tasks(id),
  doc_type TEXT,
  file_name TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  uploaded_by INTEGER REFERENCES users(id),
  created_at TEXT DEFAULT (datetime('now'))
, deleted_at TEXT, file_data TEXT, file_size INTEGER, mime_type TEXT, extracted_text TEXT, notes TEXT, storage TEXT DEFAULT 'cloud', device_label TEXT);

CREATE TABLE expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  expense_date TEXT NOT NULL,
  description TEXT NOT NULL,
  account_id INTEGER REFERENCES accounts(id),
  amount REAL NOT NULL DEFAULT 0,
  tax_amount REAL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  payment_method TEXT,
  vendor TEXT,
  reference_number TEXT,
  case_id INTEGER REFERENCES cases(id),
  client_id INTEGER REFERENCES clients(id),
  is_reimbursable INTEGER DEFAULT 0,
  is_recurring INTEGER DEFAULT 0,
  recurring_frequency TEXT,
  receipt_url TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT DEFAULT (datetime('now'))
, paid_from_trust INTEGER NOT NULL DEFAULT 0, recurring_parent_id INTEGER, recurring_last TEXT, branch_id INTEGER REFERENCES branches(id), approval_status TEXT NOT NULL DEFAULT 'approved', approved_by INTEGER, approved_at TEXT);

CREATE TABLE fees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  case_id INTEGER REFERENCES cases(id),
  client_id INTEGER REFERENCES clients(id),
  amount_due REAL NOT NULL DEFAULT 0,
  amount_paid REAL NOT NULL DEFAULT 0,
  due_date TEXT,
  status TEXT DEFAULT 'مستحق',
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE followup_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  template_key TEXT NOT NULL,
  sent_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE followup_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  segments TEXT NOT NULL DEFAULT 'any',   -- any | not_started,stalled,active,ending,expired (مفصولة بفاصلة)
  min_day INTEGER NOT NULL DEFAULT 0,     -- بعد كام يوم من التسجيل
  body TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE generated_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  case_id INTEGER,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'ai',   -- template | ai
  template_id TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT
);

CREATE TABLE invoice_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  quantity REAL DEFAULT 1,
  rate REAL NOT NULL DEFAULT 0,
  amount REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  invoice_number TEXT NOT NULL,
  client_id INTEGER REFERENCES clients(id),
  case_id INTEGER REFERENCES cases(id),
  issue_date TEXT NOT NULL,
  due_date TEXT,
  subtotal REAL NOT NULL DEFAULT 0,
  tax_rate REAL DEFAULT 0,
  tax_amount REAL DEFAULT 0,
  discount REAL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  paid_amount REAL DEFAULT 0,
  status TEXT DEFAULT 'مسودة',
  notes TEXT,
  terms TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT DEFAULT (datetime('now')), fee_id INTEGER REFERENCES fees(id),
  UNIQUE(office_id, invoice_number)
);

CREATE TABLE journal_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  entry_number TEXT NOT NULL,            -- JE-20261005-0001
  entry_date TEXT NOT NULL,
  description TEXT,
  reference_type TEXT,                   -- payment | expense | invoice | manual
  reference_id INTEGER,                  -- id من الجدول المرتبط
  total_debit REAL NOT NULL DEFAULT 0,
  total_credit REAL NOT NULL DEFAULT 0,
  is_posted INTEGER DEFAULT 1,           -- 1 = مرحّل، 0 = مسودة
  created_by INTEGER REFERENCES users(id),
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(office_id, entry_number)
);

CREATE TABLE journal_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  debit REAL NOT NULL DEFAULT 0,
  credit REAL NOT NULL DEFAULT 0,
  description TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE law_articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  law_name TEXT NOT NULL,
  law_number TEXT,
  article_number TEXT NOT NULL,
  article_text TEXT NOT NULL,
  source_url TEXT,
  added_at TEXT DEFAULT (datetime('now'))
, country TEXT NOT NULL DEFAULT 'EG', status TEXT NOT NULL DEFAULT 'active', status_note TEXT, verified_at TEXT, official_source TEXT);

CREATE TABLE lawyers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  name TEXT NOT NULL,
  grade TEXT,
  salary REAL,
  phone TEXT,
  active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
, user_id INTEGER);

CREATE TABLE notification_reads (
  notification_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  read_at TEXT,
  hidden INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (notification_id, user_id)
);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  user_id INTEGER REFERENCES users(id),           -- لو NULL → لكل المستخدمين
  type TEXT NOT NULL,                              -- 'session', 'task', 'fee', 'invoice', 'system'
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,                                        -- رابط للانتقال
  icon TEXT,                                        -- إيموجي
  priority TEXT DEFAULT 'normal',                  -- 'low', 'normal', 'high', 'urgent'
  is_read INTEGER DEFAULT 0,
  read_at TEXT,
  reference_type TEXT,                             -- 'case', 'session', 'task', 'fee', 'invoice'
  reference_id INTEGER,
  due_at TEXT,                                     -- وقت الحدث
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE office_followup (
  office_id INTEGER PRIMARY KEY,
  stopped INTEGER NOT NULL DEFAULT 0,     -- طلب ميتبعتلوش تاني / مش مهتم
  note TEXT,
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE office_roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  name TEXT NOT NULL,
  permissions TEXT NOT NULL DEFAULT '[]',   -- JSON: ["cases.view","cases.create",...]
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE office_settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL UNIQUE,

  office_name_ar TEXT,
  office_name_en TEXT,
  logo TEXT,
  address TEXT,
  phone TEXT,
  email TEXT,
  website TEXT,
  tax_number TEXT,
  commercial_register TEXT,

  currency TEXT DEFAULT 'EGP',
  vat_rate REAL DEFAULT 0,
  invoice_prefix TEXT DEFAULT '',
  invoice_terms TEXT,
  fiscal_year_start INTEGER DEFAULT 1,

  notif_sessions INTEGER DEFAULT 1,
  notif_tasks INTEGER DEFAULT 1,
  notif_fees INTEGER DEFAULT 1,
  notif_payments INTEGER DEFAULT 1,
  notif_cases INTEGER DEFAULT 1,
  notif_clients INTEGER DEFAULT 1,
  session_reminder_days INTEGER DEFAULT 1,

  theme TEXT DEFAULT 'light',
  primary_color TEXT DEFAULT '#6366F1',
  font_size TEXT DEFAULT 'medium',
  language TEXT DEFAULT 'ar',

  date_format TEXT DEFAULT 'YYYY-MM-DD',
  timezone TEXT DEFAULT 'Africa/Cairo',

  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')), ai_privacy TEXT DEFAULT 'balanced', ai_privacy_accepted_at TEXT, ai_privacy_accepted_by INTEGER, doc_storage_default TEXT DEFAULT 'cloud', wa_templates TEXT, notif_events INTEGER DEFAULT 1, finance_repair_v1 TEXT, lock_before TEXT, expense_approval_limit REAL, country TEXT NOT NULL DEFAULT 'EG',

  FOREIGN KEY (office_id) REFERENCES offices(id)
);

CREATE TABLE offices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_ar TEXT,
  logo TEXT,
  status TEXT DEFAULT 'trial',
  trial_ends_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
, onboarding_step INTEGER DEFAULT 0, timezone TEXT DEFAULT 'Africa/Cairo', suspended_reason TEXT, last_trial_warning_at TEXT, last_expired_notice_at TEXT, signup_source TEXT, signup_medium TEXT, signup_campaign TEXT, signup_content TEXT, signup_referrer TEXT, signup_landing TEXT);

CREATE TABLE password_reset_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  office_id INTEGER,
  identifier TEXT,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | done | dismissed
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  handled_at TEXT
);

CREATE TABLE payment_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  plan TEXT NOT NULL,
  amount_egp REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'EGP', -- 'EGP' أو 'SAR' (التحويل البنكي الدولي)
  period TEXT NOT NULL DEFAULT 'monthly', -- 'monthly' أو 'yearly'
  method TEXT NOT NULL,              -- 'vodafone_cash', 'instapay', 'bank_transfer'
  sender_phone TEXT,                 -- رقم اللي حوّل
  sender_name TEXT,                  -- اسم اللي حوّل
  transfer_ref TEXT,                 -- رقم العملية (اختياري)
  receipt_url TEXT,                  -- رابط صورة الإيصال (اختياري)
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'pending',  -- 'pending', 'approved', 'rejected'
  reviewed_by INTEGER,               -- super_admin id
  reviewed_at TEXT,
  rejection_reason TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (office_id) REFERENCES offices(id) ON DELETE CASCADE
);

CREATE TABLE payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  fee_id INTEGER REFERENCES fees(id),
  client_id INTEGER REFERENCES clients(id),
  case_id INTEGER REFERENCES cases(id),
  amount REAL NOT NULL DEFAULT 0,
  method TEXT,
  payment_date TEXT NOT NULL,
  receipt_number TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT DEFAULT (datetime('now'))
, invoice_id INTEGER REFERENCES invoices(id));

CREATE TABLE plan_features (
  plan TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  display_name_en TEXT,
  price_egp REAL DEFAULT 0,
  features TEXT NOT NULL,
  limits TEXT NOT NULL,
  sort_order INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1
, billing_type TEXT DEFAULT 'monthly', price_sar REAL, price_egp_year REAL, price_sar_year REAL);

CREATE TABLE push_subscriptions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL,
  office_id  INTEGER NOT NULL,
  endpoint   TEXT    NOT NULL UNIQUE,
  p256dh     TEXT    NOT NULL,
  auth       TEXT    NOT NULL,
  user_agent TEXT,
  created_at TEXT    DEFAULT (datetime('now')),
  last_ok_at TEXT
);

CREATE TABLE schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE session_expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES sessions(id),
  description TEXT,
  amount REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
, billable INTEGER NOT NULL DEFAULT 0);

CREATE TABLE sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id INTEGER NOT NULL REFERENCES cases(id),
  session_date TEXT NOT NULL,
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now'))
, session_time TEXT);

CREATE TABLE subscription_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  old_plan TEXT,
  new_plan TEXT NOT NULL,
  old_status TEXT,
  new_status TEXT NOT NULL,
  changed_by INTEGER,
  reason TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL UNIQUE,
  plan TEXT NOT NULL DEFAULT 'free',
  status TEXT NOT NULL DEFAULT 'trial',
  started_at TEXT DEFAULT (datetime('now')),
  trial_ends_at TEXT,
  expires_at TEXT,
  payment_method TEXT,
  payment_ref TEXT,
  amount_paid REAL DEFAULT 0,
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  billing_period TEXT, -- 'monthly' / 'yearly' / 'lifetime'
  FOREIGN KEY (office_id) REFERENCES offices(id) ON DELETE CASCADE
);

CREATE TABLE super_admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  full_name TEXT,
  active INTEGER DEFAULT 1,
  last_login_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE task_expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  description TEXT,
  amount REAL NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT DEFAULT (datetime('now'))
, billable INTEGER NOT NULL DEFAULT 0);

CREATE TABLE tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  lawyer_id INTEGER REFERENCES lawyers(id),
  case_id INTEGER REFERENCES cases(id),
  title TEXT NOT NULL,
  due_date TEXT,
  status TEXT DEFAULT 'مفتوحة',
  created_at TEXT DEFAULT (datetime('now'))
, notes TEXT);

CREATE TABLE trust_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  client_id INTEGER NOT NULL REFERENCES clients(id),
  case_id INTEGER REFERENCES cases(id),
  kind TEXT NOT NULL,              -- deposit | refund
  amount REAL NOT NULL,
  method TEXT,
  tx_date TEXT NOT NULL,
  description TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE user_notif_prefs (
  user_id      INTEGER PRIMARY KEY,
  office_id    INTEGER NOT NULL,
  muted        TEXT    NOT NULL DEFAULT '',
  quiet_hours  INTEGER NOT NULL DEFAULT 1,
  last_push_id INTEGER NOT NULL DEFAULT 0,
  updated_at   TEXT    DEFAULT (datetime('now')),
  quiet_from   INTEGER NOT NULL DEFAULT 22,
  quiet_to     INTEGER NOT NULL DEFAULT 7,
  remind_hour  INTEGER NOT NULL DEFAULT 7,
  last_remind_id INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE "users" (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  email TEXT,
  phone TEXT,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  full_name TEXT,
  role TEXT DEFAULT 'lawyer',
  created_at TEXT DEFAULT (datetime('now')),
  active INTEGER DEFAULT 1,
  last_login_at TEXT,
  failed_logins INTEGER DEFAULT 0,
  locked_until TEXT
, scope TEXT DEFAULT 'all', custom_role_id INTEGER, totp_secret TEXT, totp_enabled_at TEXT);
CREATE TABLE IF NOT EXISTS user_recovery_codes (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, code_hash TEXT NOT NULL, used_at TEXT, created_at TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_recovery_user ON user_recovery_codes(user_id);

CREATE INDEX idx_acc_settings_office ON accounting_settings(office_id);

CREATE INDEX idx_accounts_office ON accounts(office_id);

CREATE INDEX idx_accounts_parent ON accounts(parent_id);

CREATE INDEX idx_accounts_type ON accounts(office_id, type);

CREATE INDEX idx_agenda_events_office_date ON agenda_events(office_id, start_date);

CREATE INDEX idx_analyses_case ON analyses(office_id, case_id);

CREATE INDEX idx_analyses_office ON analyses(office_id);

CREATE INDEX idx_analyses_type ON analyses(type);

CREATE INDEX idx_audit_created ON audit_log(created_at);

CREATE INDEX idx_audit_office ON audit_log(office_id);

CREATE INDEX idx_audit_user ON audit_log(user_id);

CREATE INDEX idx_branches_office ON branches(office_id);

CREATE INDEX idx_case_members_user ON case_members(user_id);

CREATE INDEX idx_cases_client ON cases(client_id);

CREATE INDEX idx_cases_deleted ON cases(deleted_at);

CREATE INDEX idx_cases_office ON cases(office_id);

CREATE INDEX idx_chat_messages_session
  ON chat_messages(session_id, id);

CREATE INDEX idx_chat_sessions_office
  ON chat_sessions(office_id, updated_at DESC);

CREATE INDEX idx_client_users_client ON client_users(client_id);

CREATE INDEX idx_client_users_email ON client_users(email);

CREATE INDEX idx_client_users_invite ON client_users(invite_code);

CREATE INDEX idx_client_users_office ON client_users(office_id);

CREATE INDEX idx_client_users_phone ON client_users(phone);

CREATE INDEX idx_clients_deleted ON clients(deleted_at);

CREATE INDEX idx_clients_office ON clients(office_id);

CREATE INDEX idx_documents_case ON documents(case_id);

CREATE INDEX idx_documents_office ON documents(office_id);

CREATE INDEX idx_documents_task ON documents(office_id, task_id, deleted_at);

CREATE INDEX idx_expenses_account ON expenses(account_id);

CREATE INDEX idx_expenses_case ON expenses(case_id);

CREATE INDEX idx_expenses_client ON expenses(client_id);

CREATE INDEX idx_expenses_date ON expenses(expense_date);

CREATE INDEX idx_expenses_office ON expenses(office_id);

CREATE INDEX idx_fees_client ON fees(client_id, office_id);

CREATE INDEX idx_fees_office ON fees(office_id);

CREATE INDEX idx_followup_log_office ON followup_log(office_id);

CREATE INDEX idx_gendocs_case ON generated_documents(office_id, case_id);

CREATE INDEX idx_gendocs_office ON generated_documents(office_id, id);

CREATE INDEX idx_invoice_lines_invoice ON invoice_lines(invoice_id);

CREATE INDEX idx_invoices_case ON invoices(case_id);

CREATE INDEX idx_invoices_client ON invoices(client_id);

CREATE INDEX idx_invoices_date ON invoices(issue_date);

CREATE INDEX idx_invoices_fee ON invoices(fee_id);

CREATE INDEX idx_invoices_office ON invoices(office_id);

CREATE INDEX idx_invoices_status ON invoices(office_id, status);

CREATE INDEX idx_journal_date ON journal_entries(entry_date);

CREATE INDEX idx_journal_lines_account ON journal_lines(account_id);

CREATE INDEX idx_journal_lines_entry ON journal_lines(entry_id);

CREATE INDEX idx_journal_office ON journal_entries(office_id);

CREATE INDEX idx_journal_ref ON journal_entries(reference_type, reference_id);

CREATE INDEX idx_law_articles_country ON law_articles(country);

CREATE INDEX idx_law_articles_name_num ON law_articles(law_name, article_number);

CREATE INDEX idx_law_articles_status ON law_articles(country, status);

CREATE INDEX idx_law_text ON law_articles(article_text);

CREATE INDEX idx_notification_reads_user ON notification_reads(user_id);

CREATE INDEX idx_notifications_created ON notifications(created_at DESC);

CREATE INDEX idx_notifications_office ON notifications(office_id);

CREATE INDEX idx_notifications_office_created ON notifications(office_id, created_at);

CREATE INDEX idx_notifications_unread ON notifications(office_id, is_read);

CREATE INDEX idx_notifications_user ON notifications(user_id);

CREATE INDEX idx_office_roles_office ON office_roles(office_id);

CREATE INDEX idx_offices_signup_source ON offices(signup_source);

CREATE INDEX idx_offices_status_trial
  ON offices(status, trial_ends_at);

CREATE INDEX idx_payment_requests_created ON payment_requests(created_at DESC);

CREATE INDEX idx_payment_requests_office ON payment_requests(office_id);

CREATE INDEX idx_payment_requests_status ON payment_requests(status);

CREATE INDEX idx_payments_client ON payments(client_id);

CREATE INDEX idx_payments_date ON payments(payment_date);

CREATE INDEX idx_payments_fee ON payments(fee_id);

CREATE INDEX idx_payments_invoice ON payments(invoice_id);

CREATE INDEX idx_payments_office ON payments(office_id);

CREATE INDEX idx_push_subs_user ON push_subscriptions(user_id);
CREATE INDEX idx_push_subs_office ON push_subscriptions(office_id);
CREATE INDEX idx_user_notif_prefs_last ON user_notif_prefs(last_push_id);

CREATE INDEX idx_pwreq_status ON password_reset_requests(status, created_at);

CREATE INDEX idx_pwreq_user ON password_reset_requests(user_id, status);

CREATE INDEX idx_sessions_case ON sessions(case_id);

CREATE INDEX idx_sessions_date ON sessions(session_date);

CREATE INDEX idx_settings_office ON office_settings(office_id);

CREATE INDEX idx_sub_history_office ON subscription_history(office_id);

CREATE INDEX idx_subscriptions_office ON subscriptions(office_id);

CREATE INDEX idx_subscriptions_status ON subscriptions(status);

CREATE INDEX idx_task_expenses_office ON task_expenses(office_id);

CREATE INDEX idx_task_expenses_task ON task_expenses(task_id);

CREATE INDEX idx_tasks_office ON tasks(office_id);

CREATE INDEX idx_trust_client ON trust_transactions(office_id, client_id);

CREATE INDEX idx_users_email ON users(email);

CREATE INDEX idx_users_office ON users(office_id);

-- migrations/056_sa_staff.sql (فريق الإدارة) + 059 (رسايل التجديد)
ALTER TABLE super_admins ADD COLUMN role TEXT DEFAULT 'owner';
ALTER TABLE super_admins ADD COLUMN permissions TEXT;
ALTER TABLE super_admins ADD COLUMN phone TEXT;
ALTER TABLE super_admins ADD COLUMN job_title TEXT;
ALTER TABLE super_admins ADD COLUMN created_by INTEGER;
ALTER TABLE super_admins ADD COLUMN totp_secret TEXT;
ALTER TABLE super_admins ADD COLUMN totp_enabled_at TEXT;
CREATE TABLE IF NOT EXISTS sa_recovery_codes (id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER NOT NULL, code_hash TEXT NOT NULL, used_at TEXT, created_at TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_sa_recovery_admin ON sa_recovery_codes(admin_id);
ALTER TABLE followup_log ADD COLUMN sent_by INTEGER;
CREATE INDEX IF NOT EXISTS idx_followup_log_sent_by ON followup_log(sent_by, sent_at);
ALTER TABLE office_followup ADD COLUMN assigned_to INTEGER;
ALTER TABLE office_followup ADD COLUMN next_followup_at TEXT;
ALTER TABLE office_followup ADD COLUMN last_outcome TEXT;
ALTER TABLE office_followup ADD COLUMN last_contact_at TEXT;
CREATE INDEX IF NOT EXISTS idx_office_followup_assigned ON office_followup(assigned_to);
CREATE TABLE IF NOT EXISTS sa_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  assigned_to INTEGER NOT NULL,
  created_by INTEGER,
  kind TEXT NOT NULL DEFAULT 'call',
  note TEXT,
  due_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  outcome TEXT,
  done_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sa_tasks_agent ON sa_tasks(assigned_to, status, due_at);
CREATE INDEX IF NOT EXISTS idx_sa_tasks_office ON sa_tasks(office_id, status);
CREATE TABLE IF NOT EXISTS sa_contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  agent_id INTEGER NOT NULL,
  task_id INTEGER,
  channel TEXT NOT NULL DEFAULT 'call',
  outcome TEXT NOT NULL,
  note TEXT,
  next_followup_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sa_contacts_office ON sa_contacts(office_id, id);
CREATE INDEX IF NOT EXISTS idx_sa_contacts_agent ON sa_contacts(agent_id, created_at);
INSERT OR IGNORE INTO followup_templates (key, title, segments, min_day, sort, body) VALUES
('renew_soon', 'تجديد: الاشتراك بيخلص', 'renew_soon', 0, 900,
'أهلاً أ/ {الاسم} 👋
اشتراك {المكتب} في مُوكِّل (الباقة {الباقة}) بيخلص يوم {تاريخ_النهاية}.
تقدر تجدّد من صفحة «الاشتراك» في البرنامج — التجديد بيبدأ من آخر يوم في اشتراكك الحالي، فمش هتخسر ولا يوم.
شكراً لثقتك 🙏'),
('renew_lapsed', 'تجديد: الاشتراك خلص', 'renew_lapsed', 0, 910,
'أهلاً أ/ {الاسم} 👋
اشتراك {المكتب} في مُوكِّل خلص يوم {تاريخ_النهاية}، وبياناتك كلها محفوظة.
جدّد من صفحة «الاشتراك» عشان الحساب ما يتقفلش، ولو فيه أي مشكلة في الدفع كلّمني هنا وأنا أساعدك.');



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

CREATE TABLE IF NOT EXISTS integration_deliveries (
  delivery_id TEXT PRIMARY KEY,
  office_id INTEGER NOT NULL,
  event TEXT,
  client_id INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_integration_deliveries_created ON integration_deliveries(created_at);
CREATE TABLE IF NOT EXISTS paddle_events (
  event_id       TEXT PRIMARY KEY,
  event_type     TEXT NOT NULL,
  transaction_id TEXT,
  subscription_id TEXT,
  office_id      INTEGER,
  plan           TEXT,
  amount         REAL,
  currency       TEXT,
  result         TEXT,
  created_at     TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_paddle_events_office ON paddle_events(office_id, created_at DESC);
CREATE TABLE IF NOT EXISTS platform_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_by INTEGER,
  updated_at TEXT DEFAULT (datetime('now'))
);

-- شات فريق الإدارة: غرفة الفريق كله + مجموعات + رسايل خاصة
CREATE TABLE IF NOT EXISTS sa_chat_rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                 -- 'team' (الفريق كله) | 'group' | 'dm'
  name TEXT,
  dm_key TEXT UNIQUE,                 -- 'all' للفريق، و'صغير:كبير' للخاص (يمنع تكرار الغرفة)
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sa_chat_members (
  room_id INTEGER NOT NULL,
  admin_id INTEGER NOT NULL,
  last_read_id INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (room_id, admin_id)
);
CREATE INDEX IF NOT EXISTS idx_sa_chat_members_admin ON sa_chat_members(admin_id);
CREATE TABLE IF NOT EXISTS sa_chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL,
  sender_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sa_chat_messages_room ON sa_chat_messages(room_id, id);
CREATE TABLE IF NOT EXISTS sa_chat_presence (
  admin_id INTEGER PRIMARY KEY,
  seen_at TEXT NOT NULL
);

-- عملاء محتملين (مستوردين من Excel): بيتوزعوا على فريق المبيعات ويتتابعوا زي المكاتب
CREATE TABLE IF NOT EXISTS sa_lead_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  filename TEXT,
  total INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sa_leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER,
  name TEXT,
  phone TEXT,                 -- بعد التوحيد (01… أو +966…)
  email TEXT,                 -- حروف صغيرة
  company TEXT,
  city TEXT,
  country TEXT NOT NULL DEFAULT 'EG',
  source TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'new',   -- new | contacted | interested | callback | not_interested | wrong_number | won
  assigned_to INTEGER,
  next_followup_at TEXT,      -- YYYY-MM-DD
  last_outcome TEXT,
  last_contact_at TEXT,
  contacts_count INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sa_leads_phone ON sa_leads(phone);
CREATE INDEX IF NOT EXISTS idx_sa_leads_email ON sa_leads(email);
CREATE INDEX IF NOT EXISTS idx_sa_leads_assigned ON sa_leads(assigned_to, status);
CREATE INDEX IF NOT EXISTS idx_sa_leads_batch ON sa_leads(batch_id);
CREATE TABLE IF NOT EXISTS sa_lead_activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL,
  agent_id INTEGER NOT NULL,
  channel TEXT NOT NULL DEFAULT 'call',
  outcome TEXT NOT NULL,
  note TEXT,
  next_followup_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sa_lead_activities_lead ON sa_lead_activities(lead_id, id);

-- سجل مهام التجديد التلقائية: كل مرحلة بتتولّد مرة واحدة لكل مكتب لكل تاريخ نهاية
CREATE TABLE IF NOT EXISTS sa_renewal_log (
  office_id INTEGER NOT NULL,
  step TEXT NOT NULL,
  end_date TEXT NOT NULL,
  task_id INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (office_id, step, end_date)
);

-- إشعارات أجهزة الفريق (Web Push للوحة الإدارة) + سجل لمنع تكرار الملخص اليومي
CREATE TABLE IF NOT EXISTS sa_push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  last_ok_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sa_push_admin ON sa_push_subscriptions(admin_id);
CREATE TABLE IF NOT EXISTS sa_push_log (
  admin_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  PRIMARY KEY (admin_id, day)
);

CREATE TABLE judgments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  case_id INTEGER NOT NULL REFERENCES cases(id),
  judgment_date TEXT NOT NULL,
  served_date TEXT,
  start_basis TEXT DEFAULT 'judgment',
  court TEXT,
  summary TEXT,
  outcome TEXT,
  appeal_type TEXT NOT NULL,
  days INTEGER NOT NULL,
  distance_km INTEGER DEFAULT 0,
  distance_zone TEXT,
  holidays TEXT,
  deadline TEXT NOT NULL,
  status TEXT DEFAULT 'open',
  task_id INTEGER,
  notes TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT,
  deleted_at TEXT
);
CREATE INDEX idx_judgments_office_deadline ON judgments(office_id, status, deadline);
CREATE INDEX idx_judgments_case ON judgments(case_id);
CREATE TABLE IF NOT EXISTS limitations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  case_id INTEGER REFERENCES cases(id),
  client_id INTEGER REFERENCES clients(id),
  title TEXT NOT NULL,
  lim_type TEXT NOT NULL,
  months INTEGER NOT NULL,
  start_date TEXT NOT NULL,
  long_date TEXT,
  deed INTEGER DEFAULT 0,
  suspensions TEXT,
  interruptions TEXT,
  deadline TEXT,
  state TEXT DEFAULT 'running',
  status TEXT DEFAULT 'open',
  task_id INTEGER,
  notes TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_limitations_office_deadline ON limitations(office_id, status, deadline);
CREATE INDEX IF NOT EXISTS idx_limitations_case ON limitations(case_id);
CREATE TABLE IF NOT EXISTS office_holidays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  date TEXT NOT NULL,
  label TEXT NOT NULL,
  kind TEXT DEFAULT 'official',
  approx INTEGER DEFAULT 0,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE (office_id, date)
);
CREATE INDEX IF NOT EXISTS idx_office_holidays_office ON office_holidays(office_id, date);
ALTER TABLE office_settings ADD COLUMN weekend_days TEXT DEFAULT '5';
CREATE TABLE IF NOT EXISTS calendar_feeds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  hide_clients INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_calendar_feeds_user ON calendar_feeds(user_id, revoked_at);

CREATE TABLE IF NOT EXISTS demo_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  entity TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_demo_items_office ON demo_items(office_id, entity);

ALTER TABLE cases ADD COLUMN stage TEXT;
CREATE INDEX IF NOT EXISTS idx_fees_case ON fees(case_id);

CREATE TABLE IF NOT EXISTS poas (id INTEGER PRIMARY KEY AUTOINCREMENT, office_id INTEGER NOT NULL, client_id INTEGER NOT NULL, poa_number TEXT, notary_office TEXT, poa_type TEXT NOT NULL DEFAULT 'cases', issue_date TEXT, expiry_date TEXT, revoked_at TEXT, notes TEXT, created_by INTEGER, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT, deleted_at TEXT, rights TEXT);
CREATE INDEX IF NOT EXISTS idx_poas_client ON poas(office_id, client_id);
CREATE INDEX IF NOT EXISTS idx_poas_expiry ON poas(expiry_date);
CREATE TABLE IF NOT EXISTS poa_cases (poa_id INTEGER NOT NULL, case_id INTEGER NOT NULL, office_id INTEGER NOT NULL, created_by INTEGER, created_at TEXT DEFAULT (datetime('now')), PRIMARY KEY (poa_id, case_id));
CREATE INDEX IF NOT EXISTS idx_poa_cases_case ON poa_cases(office_id, case_id);
CREATE TABLE IF NOT EXISTS executions (id INTEGER PRIMARY KEY AUTOINCREMENT, office_id INTEGER NOT NULL, case_id INTEGER NOT NULL, exec_number TEXT, exec_office TEXT, stage TEXT NOT NULL DEFAULT 'opened', amount REAL, opened_date TEXT, next_date TEXT, notes TEXT, created_by INTEGER, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT, deleted_at TEXT);
CREATE INDEX IF NOT EXISTS idx_executions_case ON executions(office_id, case_id);
CREATE TABLE IF NOT EXISTS service_papers (id INTEGER PRIMARY KEY AUTOINCREMENT, office_id INTEGER NOT NULL, case_id INTEGER NOT NULL, paper_type TEXT NOT NULL DEFAULT 'petition', recipient TEXT, bailiff_office TEXT, sent_date TEXT, status TEXT NOT NULL DEFAULT 'sent', served_date TEXT, return_reason TEXT, notes TEXT, created_by INTEGER, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT, deleted_at TEXT);
CREATE INDEX IF NOT EXISTS idx_service_papers_case ON service_papers(office_id, case_id);

ALTER TABLE sessions ADD COLUMN decision_type TEXT;
ALTER TABLE sessions ADD COLUMN decided_at TEXT;

ALTER TABLE offices ADD COLUMN referral_code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_offices_referral_code ON offices(referral_code) WHERE referral_code IS NOT NULL;
CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referrer_office_id INTEGER NOT NULL,
  invitee_office_id INTEGER NOT NULL UNIQUE,        -- مكافأة واحدة بس لكل مكتب جديد
  status TEXT NOT NULL DEFAULT 'signed',            -- signed | review | rewarded | rejected | revoked | capped
  note TEXT,
  invitee_bonus_days INTEGER DEFAULT 0,             -- الأيام الزيادة في تجربة المكتب الجديد
  reward_days INTEGER DEFAULT 0,                    -- الأيام اللي اتضافت لصاحب الدعوة
  created_at TEXT DEFAULT (datetime('now')),
  paid_at TEXT,
  rewarded_at TEXT,
  decided_by INTEGER
);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON referrals(referrer_office_id, status);

CREATE INDEX IF NOT EXISTS idx_sessions_case_date ON sessions(case_id, session_date);
ALTER TABLE sessions ADD COLUMN internal_note TEXT;
ALTER TABLE office_settings ADD COLUMN org_type TEXT NOT NULL DEFAULT 'firm';
ALTER TABLE office_settings ADD COLUMN org_size TEXT;
ALTER TABLE office_settings ADD COLUMN sector TEXT;

ALTER TABLE clients ADD COLUMN entity_type TEXT;
ALTER TABLE clients ADD COLUMN parent_id INTEGER;

ALTER TABLE cases ADD COLUMN confidential INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cases ADD COLUMN outside_counsel_id INTEGER;
ALTER TABLE cases ADD COLUMN outside_budget REAL;

CREATE TABLE IF NOT EXISTS outside_counsel (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  contact_name TEXT,
  phone TEXT,
  email TEXT,
  specialty TEXT,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_outside_counsel_office ON outside_counsel(office_id, active);
CREATE TABLE IF NOT EXISTS contracts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  contract_type TEXT,
  client_id INTEGER,
  counterparty TEXT,
  value REAL,
  currency TEXT,
  start_date TEXT,
  end_date TEXT,
  auto_renew INTEGER NOT NULL DEFAULT 0,
  renewal_months INTEGER,
  notice_days INTEGER,
  notice_date TEXT,
  owner_user_id INTEGER,
  status TEXT NOT NULL DEFAULT 'draft',
  confidential INTEGER NOT NULL DEFAULT 0,
  case_id INTEGER,
  notes TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_contracts_office ON contracts(office_id, status, end_date);
CREATE INDEX IF NOT EXISTS idx_contracts_end ON contracts(end_date);
CREATE INDEX IF NOT EXISTS idx_contracts_notice ON contracts(notice_date);
CREATE INDEX IF NOT EXISTS idx_contracts_client ON contracts(office_id, client_id);
CREATE TABLE IF NOT EXISTS contract_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  contract_id INTEGER NOT NULL,
  version_no INTEGER NOT NULL,
  label TEXT,
  note TEXT,
  document_id INTEGER,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_contract_versions ON contract_versions(contract_id);
CREATE TABLE IF NOT EXISTS contract_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  contract_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  note TEXT,
  user_id INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_contract_events ON contract_events(contract_id);
ALTER TABLE office_settings ADD COLUMN contract_approval_chain TEXT;
ALTER TABLE contracts ADD COLUMN approval_step INTEGER NOT NULL DEFAULT 0;
ALTER TABLE contracts ADD COLUMN import_batch TEXT;
CREATE INDEX IF NOT EXISTS idx_contracts_batch ON contracts(office_id, import_batch);
CREATE TABLE IF NOT EXISTS legal_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  ref_no TEXT,
  title TEXT NOT NULL,
  request_type TEXT NOT NULL DEFAULT 'other',
  department TEXT,
  requester_name TEXT,
  client_id INTEGER,
  priority TEXT NOT NULL DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'new',
  description TEXT,
  due_date TEXT,
  assigned_to INTEGER,
  contract_id INTEGER,
  case_id INTEGER,
  confidential INTEGER NOT NULL DEFAULT 0,
  resolution TEXT,
  requested_by INTEGER,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  first_response_at TEXT,
  closed_at TEXT,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_lreq_office ON legal_requests(office_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_lreq_requester ON legal_requests(office_id, requested_by);
CREATE INDEX IF NOT EXISTS idx_lreq_assignee ON legal_requests(office_id, assigned_to);
CREATE TABLE IF NOT EXISTS legal_request_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  request_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  note TEXT,
  internal INTEGER NOT NULL DEFAULT 0,
  user_id INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_lreq_events ON legal_request_events(request_id);
CREATE TABLE IF NOT EXISTS legal_request_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  request_id INTEGER NOT NULL,
  document_id INTEGER NOT NULL,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_lreq_files ON legal_request_files(request_id);
CREATE INDEX IF NOT EXISTS idx_lreq_files_doc ON legal_request_files(document_id);
ALTER TABLE users ADD COLUMN department TEXT;

-- 088
ALTER TABLE cases ADD COLUMN risk_level TEXT;
ALTER TABLE cases ADD COLUMN provision REAL;
-- 087: حزمة العقارات (حسابات الشركات): المشروعات والوحدات والمشترين، والأقساط والشيكات، وربط الشيك المرتد بقضية.
-- جداول جديدة بس — مفيش أي تعديل على جداول موجودة.
CREATE TABLE IF NOT EXISTS re_projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  location TEXT,
  client_id INTEGER,
  license_no TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_re_projects_office ON re_projects(office_id, status);
CREATE TABLE IF NOT EXISTS re_units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  project_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  building TEXT,
  floor TEXT,
  unit_type TEXT NOT NULL DEFAULT 'apartment',
  area REAL,
  price REAL,
  status TEXT NOT NULL DEFAULT 'available',
  buyer_name TEXT,
  buyer_national_id TEXT,
  buyer_phone TEXT,
  buyer_address TEXT,
  contract_date TEXT,
  contract_id INTEGER,
  delivery_date TEXT,
  notes TEXT,
  import_batch TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_re_units_project ON re_units(office_id, project_id, status);
CREATE INDEX IF NOT EXISTS idx_re_units_batch ON re_units(office_id, import_batch);
CREATE TABLE IF NOT EXISTS re_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL,
  project_id INTEGER NOT NULL,
  unit_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'cheque',
  amount REAL NOT NULL,
  due_date TEXT NOT NULL,
  cheque_no TEXT,
  bank TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  paid_at TEXT,
  bounced_at TEXT,
  bounce_reason TEXT,
  notice_at TEXT,
  case_id INTEGER,
  notes TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_re_pay_office ON re_payments(office_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_re_pay_unit ON re_payments(unit_id);
CREATE INDEX IF NOT EXISTS idx_re_pay_project ON re_payments(office_id, project_id, status);
CREATE INDEX IF NOT EXISTS idx_re_pay_case ON re_payments(case_id);
