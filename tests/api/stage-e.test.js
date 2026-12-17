// @ts-check
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig } = require('../../server/config');
const { loadContent } = require('../../server/content');
const { buildApp } = require('../../server/app');
const { openDatabase } = require('../../server/db/connection');
const { migrate } = require('../../server/db/migrate');
const { runRetention, parseArgs, readOptionsFromArgsAndEnv } = require('../../scripts/retention');
const { hashAccessKey, generateId } = require('../../server/security/keys');

const ROOT = path.resolve(__dirname, '..', '..');
const SITE_DIR = path.join(ROOT, 'site');
const content = loadContent({ siteDir: SITE_DIR });
const ORIGIN = 'http://127.0.0.1:3000';

test('этап E: retention удаляет истёкшие сессии/инвайты, старые уведомления и неактивных учеников', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trener-retention-'));
  const db = openDatabase(path.join(dir, 'test.sqlite'));
  try {
    migrate(db);
    const now = new Date('2026-12-18T12:00:00.000Z');
    const oldIso = new Date(now.getTime() - 400 * 24 * 60 * 60 * 1000).toISOString();
    const recentIso = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000).toISOString();
    const expiredIso = new Date(now.getTime() - 60 * 1000).toISOString();
    const futureIso = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();

    const insertUser = db.prepare(
      'INSERT INTO users (id, login, display_name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    insertUser.run('u-active', 'u-active01', 'u-active01', 'student', 'key:a', recentIso);
    insertUser.run('u-inactive', 'u-inactive1', 'u-inactive1', 'student', 'key:b', oldIso);
    insertUser.run('u-old-attempt-fresh-session', 'u-fresh001', 'u-fresh001', 'student', 'key:c', oldIso);
    insertUser.run('u-new-empty', 'u-new00001', 'u-new00001', 'student', 'key:d', recentIso);
    insertUser.run('u-disabled-old', 'u-disabled', 'u-disabled', 'student', 'key:e', oldIso);
    db.prepare('UPDATE users SET disabled_at = ? WHERE id = ?').run(oldIso, 'u-disabled-old');
    insertUser.run('u-owner', 'owner', 'owner', 'admin', 'scrypt$x', oldIso);

    const insertSession = db.prepare(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)'
    );
    insertSession.run('h-expired', 'u-active', recentIso, expiredIso, expiredIso);
    insertSession.run('h-active', 'u-active', recentIso, futureIso, recentIso);
    insertSession.run('h-old-attempt-fresh', 'u-old-attempt-fresh-session', recentIso, futureIso, recentIso);

    const insertInvite = db.prepare(
      'INSERT INTO invite_codes (id, code_hash, tutor_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
    );
    insertInvite.run('inv-expired', 'c1', 'u-owner', oldIso, expiredIso);
    insertInvite.run('inv-active', 'c2', 'u-owner', recentIso, futureIso);

    const insertNotification = db.prepare(
      "INSERT INTO notifications (type, student_id, payload_json, status, attempts, created_at, last_error) VALUES ('topic_completed', ?, ?, ?, 0, ?, ?)"
    );
    insertNotification.run('u-active', '{"login":"u-active01"}', 'sent', oldIso, null);
    insertNotification.run('u-active', '{"login":"u-active01"}', 'failed', oldIso, 'x');
    insertNotification.run('u-active', '{"login":"u-active01"}', 'pending', oldIso, null);
    insertNotification.run('u-active', '{"login":"u-active01"}', 'sent', recentIso, null);
    insertNotification.run('u-inactive', '{"login":"u-inactive1"}', 'pending', oldIso, null);

    const insertAttempt = db.prepare(
      'INSERT INTO attempts (user_id, subtopic_id, task_id, answer, correct, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    insertAttempt.run('u-inactive', 'topic', 'task', '1', 1, oldIso);
    insertAttempt.run('u-old-attempt-fresh-session', 'topic', 'task', '1', 1, oldIso);
    insertAttempt.run('u-disabled-old', 'topic', 'task', '1', 1, oldIso);
    insertAttempt.run('u-active', 'topic', 'task', '1', 1, recentIso);

    // Строгий разбор аргументов/env: отрицательные/битые значения отклоняются fail-closed.
    assert.deepEqual(parseArgs(['--notifications-days=30', '--inactive-students-days', '365']), {
      'notifications-days': '30',
      'inactive-students-days': '365',
    });
    assert.throws(() => parseArgs(['--unknown=1']), /Неизвестный аргумент/);
    assert.throws(() => parseArgs(['--notifications-days']), /требует значения/);
    assert.throws(() => parseArgs(['positional']), /Неизвестный аргумент/);
    assert.throws(() => readOptionsFromArgsAndEnv({ 'notifications-days': '-1' }, {}), /целое число/);
    assert.throws(() => readOptionsFromArgsAndEnv({ 'notifications-days': '0' }, {}), /целое число/);
    assert.throws(() => readOptionsFromArgsAndEnv({ 'notifications-days': 'abc' }, {}), /целое число/);
    assert.throws(() => readOptionsFromArgsAndEnv({ 'inactive-students-days': '0' }, {}), /целое число/);
    assert.throws(() => readOptionsFromArgsAndEnv({}, { RETENTION_NOTIFICATIONS_DAYS: '0' }), /целое число/);
    assert.deepEqual(readOptionsFromArgsAndEnv({}, { RETENTION_NOTIFICATIONS_DAYS: '30' }), {
      notificationDays: 30,
      inactiveStudentDays: undefined,
    });
    assert.throws(() => runRetention(db, { now, notificationDays: 0 }), /notificationDays/);
    assert.throws(() => runRetention(db, { now, inactiveStudentDays: -5 }), /inactiveStudentDays/);

    // Без флага inactiveStudentDays ученики не удаляются.
    const safe = runRetention(db, { now, notificationDays: 90 });
    assert.equal(safe.sessionsDeleted, 1);
    assert.equal(safe.invitesDeleted, 1);
    assert.equal(safe.notificationsDeleted, 2);
    assert.equal(safe.inactiveStudentsDeleted, 0);
    assert.ok(db.prepare("SELECT id FROM users WHERE id = 'u-inactive'").get());
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM notifications WHERE status = 'pending'").get().c, 2);

    // С флагом удаляются только неактивные ученики (старые попытки + старая сессия/нет активности).
    const full = runRetention(db, { now, notificationDays: 90, inactiveStudentDays: 365 });
    assert.equal(full.inactiveStudentsDeleted, 2);
    assert.equal(db.prepare("SELECT id FROM users WHERE id = 'u-inactive'").get(), undefined);
    assert.equal(db.prepare("SELECT id FROM users WHERE id = 'u-disabled-old'").get(), undefined);
    assert.equal(db.prepare("SELECT id FROM users WHERE id = 'u-active'").get().id, 'u-active');
    assert.equal(db.prepare("SELECT id FROM users WHERE id = 'u-owner'").get().id, 'u-owner');
    // Свежая сессия/создание защищают от удаления даже при старых попытках.
    assert.ok(db.prepare("SELECT id FROM users WHERE id = 'u-old-attempt-fresh-session'").get());
    assert.ok(db.prepare("SELECT id FROM users WHERE id = 'u-new-empty'").get());
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM attempts WHERE user_id = 'u-inactive'").get().c, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM attempts WHERE user_id = 'u-active'").get().c, 1);
    // Уведомления удалённых учеников (включая payload) удалены; остались только активного ученика.
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM notifications WHERE student_id = 'u-inactive'").get().c, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM notifications WHERE payload_json LIKE '%u-inactive1%'").get().c, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM notifications WHERE status = 'pending'").get().c, 1);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('этап E: страницы политики и согласия доступны, без внешних ресурсов и inline-стилей/скриптов', async () => {
  const privacy = fs.readFileSync(path.join(SITE_DIR, 'privacy.html'), 'utf8');
  const consent = fs.readFileSync(path.join(SITE_DIR, 'consent.html'), 'utf8');
  for (const [name, html] of [
    ['privacy.html', privacy],
    ['consent.html', consent],
  ]) {
    assert.ok(!/<script\b/i.test(html), `${name}: нет скриптов`);
    assert.ok(!/\sstyle\s*=/i.test(html), `${name}: нет inline style`);
    assert.ok(!/https?:\/\//i.test(html), `${name}: нет внешних URL`);
    assert.match(html, /href="\/css\/styles\.css"/, `${name}: только локальный CSS`);
    assert.match(html, /href="\/"/, `${name}: ссылка на главную`);
  }
  assert.match(privacy, /Политика обработки персональных данных/);
  assert.match(privacy, /AES-256-GCM/);
  assert.match(privacy, /Удалить аккаунт/);
  assert.match(consent, /Согласие на обработку персональных данных несовершеннолетнего/);

  const index = fs.readFileSync(path.join(SITE_DIR, 'index.html'), 'utf8');
  assert.match(index, /href="\/privacy\.html"/);
  assert.match(index, /href="\/consent\.html"/);
  assert.match(index, /id="deleteAccountBtn"/);
  assert.match(index, /<form id="deleteAccountForm"[^>]*method="post"/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trener-stage-e-'));
  const config = loadConfig({
    NODE_ENV: 'test',
    PORT: '3000',
    HOST: '127.0.0.1',
    PUBLIC_ORIGIN: ORIGIN,
    DATA_DIR: dir,
    TRENER_SKIP_DOTENV: '1',
  });
  const app = await buildApp({ config, content, appOptions: { logger: false } });
  try {
    for (const url of ['/privacy.html', '/consent.html']) {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 200, url);
      assert.match(String(res.headers['content-type']), /text\/html/);
      assert.match(String(res.headers['content-security-policy'] || ''), /default-src 'self'/);
    }
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('этап E: строгая валидация контента — schemaVersion, лишние/неизвестные файлы, привязка к каталогу', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trener-content-e-'));
  const siteCopy = path.join(tmp, 'site');
  const dataDir = path.join(siteCopy, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.copyFileSync(path.join(SITE_DIR, 'data', 'catalog.json'), path.join(dataDir, 'catalog.json'));
  const bankPath = path.join(dataDir, 'math', '8', 'algebra', 'uravneniya-i-sistemy.json');
  fs.mkdirSync(path.dirname(bankPath), { recursive: true });
  const originalBank = JSON.parse(
    fs.readFileSync(path.join(SITE_DIR, 'data', 'math', '8', 'algebra', 'uravneniya-i-sistemy.json'), 'utf8')
  );
  fs.writeFileSync(bankPath, JSON.stringify(originalBank), 'utf8');
  try {
    assert.doesNotThrow(() => loadContent({ siteDir: siteCopy }));

    const extraJson = path.join(dataDir, 'stray.json');
    fs.writeFileSync(extraJson, JSON.stringify({ hello: 'world' }), 'utf8');
    assert.throws(() => loadContent({ siteDir: siteCopy }), /неизвестный JSON-файл/);
    fs.rmSync(extraJson);

    const badVersion = structuredClone(originalBank);
    badVersion.schemaVersion = '2.0';
    fs.writeFileSync(bankPath, JSON.stringify(badVersion), 'utf8');
    assert.throws(() => loadContent({ siteDir: siteCopy }), /schemaVersion/);

    const badParent = structuredClone(originalBank);
    badParent.topicId = 'other-topic';
    fs.writeFileSync(bankPath, JSON.stringify(badParent), 'utf8');
    assert.throws(() => loadContent({ siteDir: siteCopy }), /sectionId\/topicId/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
