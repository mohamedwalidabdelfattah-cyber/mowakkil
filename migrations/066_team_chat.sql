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
