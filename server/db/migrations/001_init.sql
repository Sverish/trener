CREATE TABLE users (
  id TEXT PRIMARY KEY,
  login TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 64),
  role TEXT NOT NULL CHECK (role IN ('student', 'tutor', 'admin')),
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  disabled_at TEXT NULL,
  CHECK (login = lower(login))
);

CREATE UNIQUE INDEX users_password_hash_idx ON users(password_hash);

CREATE TABLE student_private (
  student_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  real_name_enc TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions(user_id);
CREATE INDEX sessions_expires_idx ON sessions(expires_at);

CREATE TABLE attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subtopic_id TEXT NOT NULL CHECK (length(subtopic_id) BETWEEN 1 AND 100),
  task_id TEXT NOT NULL CHECK (length(task_id) BETWEEN 1 AND 100),
  answer TEXT NOT NULL CHECK (length(answer) <= 300),
  correct INTEGER NOT NULL CHECK (correct IN (0, 1)),
  created_at TEXT NOT NULL
);
CREATE INDEX attempts_user_topic_idx ON attempts(user_id, subtopic_id, created_at);
CREATE INDEX attempts_user_topic_task_idx ON attempts(user_id, subtopic_id, task_id, id);

CREATE TABLE tutor_students (
  tutor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tutor_id, student_id),
  CHECK (tutor_id <> student_id)
);
CREATE INDEX tutor_students_student_idx ON tutor_students(student_id);

CREATE TABLE invite_codes (
  id TEXT PRIMARY KEY,
  code_hash TEXT UNIQUE NOT NULL,
  tutor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_by TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  used_at TEXT NULL
);
CREATE INDEX invite_codes_tutor_idx ON invite_codes(tutor_id);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  student_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  sent_at TEXT NULL,
  last_error TEXT NULL
);
CREATE INDEX notifications_pending_idx ON notifications(status, id);
