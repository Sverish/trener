// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function openDatabase(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;');
  try {
    fs.chmodSync(dbPath, 0o600);
  } catch {
    // На Windows/POSIX-ограничениях chmod может быть недоступен — не валим запуск.
  }
  return db;
}

/**
 * Выполняет синхронную функцию в транзакции BEGIN IMMEDIATE.
 * @template T
 * @param {any} db
 * @param {() => T} fn
 * @returns {T}
 */
function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
}

module.exports = { openDatabase, withTransaction };
