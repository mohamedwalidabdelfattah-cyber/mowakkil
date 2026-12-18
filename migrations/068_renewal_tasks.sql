-- سجل مهام التجديد التلقائية: كل مرحلة بتتولّد مرة واحدة لكل مكتب لكل تاريخ نهاية
CREATE TABLE IF NOT EXISTS sa_renewal_log (
  office_id INTEGER NOT NULL,
  step TEXT NOT NULL,
  end_date TEXT NOT NULL,
  task_id INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (office_id, step, end_date)
);
