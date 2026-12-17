#!/usr/bin/env node
// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { resolveDataPaths } = require('../server/config');
const { openDatabase } = require('../server/db/connection');
const { migrate } = require('../server/db/migrate');

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_NOTIFICATION_DAYS = 90;

function loadEnv() {
  if (process.env.TRENER_SKIP_DOTENV === '1') return;
  const envFile = path.join(__dirname, '..', '.env');
  if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envFile);
  }
}

function parsePositiveInt(value, name) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw new Error(`${name}: ожидается целое число ≥ 1`);
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new Error(`${name}: ожидается целое число ≥ 1`);
  }
  return n;
}

/**
 * Применяет правила хранения данных в одной транзакции:
 * - удаляет истёкшие сессии и неиспользованные истёкшие инвайты;
 * - удаляет отправленные/ошибочные уведомления старше notificationDays;
 * - при явном inactiveStudentDays удаляет учеников без активности дольше срока
 *   (вместе с их уведомлениями и каскадом данных).
 * Запускать лучше при остановленном сервере (один писатель SQLite).
 * @param {any} db
 * @param {{ now?: Date, notificationDays?: number, inactiveStudentDays?: number }} [opts]
 */
function runRetention(db, opts = {}) {
  const now = opts.now || new Date();
  const nowIso = now.toISOString();

  let notificationDays = DEFAULT_NOTIFICATION_DAYS;
  if (opts.notificationDays !== undefined) {
    if (!Number.isInteger(opts.notificationDays) || opts.notificationDays < 1) {
      throw new Error('notificationDays: ожидается целое число ≥ 1');
    }
    notificationDays = opts.notificationDays;
  }
  let inactiveDays = null;
  if (opts.inactiveStudentDays !== undefined) {
    if (!Number.isInteger(opts.inactiveStudentDays) || opts.inactiveStudentDays < 1) {
      throw new Error('inactiveStudentDays: ожидается целое число ≥ 1');
    }
    inactiveDays = opts.inactiveStudentDays;
  }
  const notificationCutoff = new Date(now.getTime() - notificationDays * DAY_MS).toISOString();

  let sessionsDeleted = 0;
  let invitesDeleted = 0;
  let notificationsDeleted = 0;
  let inactiveStudentsDeleted = 0;

  db.exec('BEGIN IMMEDIATE');
  try {
    sessionsDeleted = db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso).changes;
    invitesDeleted = db
      .prepare('DELETE FROM invite_codes WHERE used_by IS NULL AND expires_at <= ?')
      .run(nowIso).changes;
    notificationsDeleted = db
      .prepare("DELETE FROM notifications WHERE status IN ('sent', 'failed') AND created_at <= ?")
      .run(notificationCutoff).changes;

    if (inactiveDays !== null) {
      const cutoff = new Date(now.getTime() - inactiveDays * DAY_MS).toISOString();
      const inactive = db
        .prepare(
          `SELECT u.id FROM users u
            WHERE u.role = 'student'
              AND COALESCE((SELECT MAX(created_at) FROM attempts a WHERE a.user_id = u.id), u.created_at) <= ?
              AND COALESCE((SELECT MAX(last_seen_at) FROM sessions s WHERE s.user_id = u.id), '') <= ?`
        )
        .all(cutoff, cutoff);
      const deleteNotifications = db.prepare('DELETE FROM notifications WHERE student_id = ?');
      const deleteUser = db.prepare('DELETE FROM users WHERE id = ?');
      for (const row of inactive) {
        deleteNotifications.run(row.id);
        deleteUser.run(row.id);
        inactiveStudentsDeleted += 1;
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch {
    // checkpoint не должен валить успешную очистку
  }

  return {
    sessionsDeleted: sessionsDeleted || 0,
    invitesDeleted: invitesDeleted || 0,
    notificationsDeleted: notificationsDeleted || 0,
    inactiveStudentsDeleted,
  };
}

function parseArgs(argv) {
  /** @type {Record<string, string>} */
  const out = {};
  const allowed = new Set(['notifications-days', 'inactive-students-days']);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new Error(`Неизвестный аргумент: ${arg}`);
    const eq = arg.indexOf('=');
    let key;
    let value;
    if (eq !== -1) {
      key = arg.slice(2, eq);
      value = arg.slice(eq + 1);
    } else {
      key = arg.slice(2);
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) {
        throw new Error(`Аргумент --${key} требует значения`);
      }
      value = argv[i + 1];
      i += 1;
    }
    if (!allowed.has(key)) throw new Error(`Неизвестный аргумент: --${key}`);
    out[key] = value;
  }
  return out;
}

function readOptionsFromArgsAndEnv(args, env) {
  const notificationDaysRaw =
    args['notifications-days'] !== undefined
      ? args['notifications-days']
      : env.RETENTION_NOTIFICATIONS_DAYS !== undefined && env.RETENTION_NOTIFICATIONS_DAYS !== ''
        ? env.RETENTION_NOTIFICATIONS_DAYS
        : undefined;
  const notificationDays =
    notificationDaysRaw !== undefined
      ? parsePositiveInt(String(notificationDaysRaw), 'notifications-days')
      : DEFAULT_NOTIFICATION_DAYS;
  const inactiveStudentDays =
    args['inactive-students-days'] !== undefined
      ? parsePositiveInt(args['inactive-students-days'], 'inactive-students-days')
      : undefined;
  return { notificationDays, inactiveStudentDays };
}

async function main() {
  loadEnv();
  const args = parseArgs(process.argv.slice(2));
  const { notificationDays, inactiveStudentDays } = readOptionsFromArgsAndEnv(args, process.env);
  const paths = resolveDataPaths(process.env);
  const db = openDatabase(paths.databasePath);
  try {
    migrate(db);
    const result = runRetention(db, { notificationDays, inactiveStudentDays });
    console.log(
      `Retention: сессий удалено ${result.sessionsDeleted}, инвайтов ${result.invitesDeleted}, ` +
        `уведомлений ${result.notificationsDeleted}, неактивных учеников ${result.inactiveStudentsDeleted}.`
    );
  } finally {
    db.close();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Ошибка retention:', err.message);
    process.exit(1);
  });
}

module.exports = { runRetention, parseArgs, readOptionsFromArgsAndEnv, DEFAULT_NOTIFICATION_DAYS };
