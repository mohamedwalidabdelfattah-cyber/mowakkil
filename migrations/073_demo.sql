CREATE TABLE IF NOT EXISTS demo_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  entity TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_demo_items_office ON demo_items(office_id, entity);
