// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MIGRATIONS = [
  { version: 1, name: 'init', file: '001_init.sql' },
  { version: 2, name: 'notifications_index', file: '002_notifications_index.sql' },
];

function migrate(db, migrationsDir = path.join(__dirname, 'migrations')) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
  const applied = db.prepare('SELECT version FROM schema_migrations').all().map((r) => Number(r.version));
  const appliedSet = new Set(applied);
  const newlyApplied = [];

  for (const migration of MIGRATIONS) {
    if (appliedSet.has(migration.version)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, migration.file), 'utf8');
    db.exec('BEGIN IMMEDIATE');
    try {
      const already = db.prepare('SELECT version FROM schema_migrations WHERE version = ?').get(migration.version);
      if (!already) {
        db.exec(sql);
        db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(migration.version, migration.name, new Date().toISOString());
        newlyApplied.push(migration.version);
      }
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }
  return newlyApplied;
}

module.exports = { migrate, MIGRATIONS };
