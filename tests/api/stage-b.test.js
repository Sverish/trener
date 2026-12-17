// @ts-check
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadConfig } = require('../../server/config');
const { loadContent } = require('../../server/content');
const { buildApp } = require('../../server/app');
const { openDatabase } = require('../../server/db/connection');
const { migrate } = require('../../server/db/migrate');
const crypto = require('node:crypto');
const { hashPassword, verifyPassword, passwordNeedsRehash } = require('../../server/security/password');
const {
  generateAccessKey,
  normalizeAccessKey,
  hashAccessKey,
  generateStudentLogin,
  generateSessionToken,
  hashToken,
  generateId,
  generateAdminPassword,
} = require('../../server/security/keys');
const { encryptPrivateName, decryptPrivateName, parseKey } = require('../../server/security/private-data');
const { normalizeLogin, parseLogin, normalizeDisplayName } = require('../../server/auth/login');
const { backupDatabase } = require('../../scripts/backup-db');

const ROOT = path.resolve(__dirname, '..', '..');
const SITE_DIR = path.join(ROOT, 'site');
const content = loadContent({ siteDir: SITE_DIR });
const ORIGIN = 'http://127.0.0.1:3000';
const STUDENT_KEY = 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ23';
const ADMIN_PASSWORD = 'Admin-Str0ng-Pass!2026';

let cachedAdminHash = null;
async function adminHash() {
  if (!cachedAdminHash) cachedAdminHash = await hashPassword(ADMIN_PASSWORD);
  return cachedAdminHash;
}

function makeTempDir(prefix = 'trener-stage-b-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function baseEnv(dir, extra = {}) {
  return {
    NODE_ENV: 'test',
    PORT: '3000',
    HOST: '127.0.0.1',
    PUBLIC_ORIGIN: ORIGIN,
    DATA_DIR: dir,
    TRENER_SKIP_DOTENV: '1',
    ...extra,
  };
}

async function makeAppAt(dir, extraEnv = {}, now, buildOpts = {}) {
  const config = loadConfig(baseEnv(dir, extraEnv));
  const app = await buildApp({
    config,
    content,
    appOptions: { logger: false },
    now,
    ...buildOpts,
  });
  return { app, config, dir };
}

async function makeApp(extraEnv = {}, now, dirGiven) {
  const dir = dirGiven || makeTempDir();
  const made = await makeAppAt(dir, extraEnv, now);
  return {
    ...made,
    cleanup: async () => {
      await made.app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function headers(origin = ORIGIN, extra = {}) {
  return { origin, ...extra };
}

function cookieFrom(res, cookieName = 'trener_sid') {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const found = list.find((c) => c.startsWith(`${cookieName}=`));
  return found ? found.split(';')[0] : null;
}

function setCookieHeader(res, cookieName = 'trener_sid') {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.find((c) => c.startsWith(`${cookieName}=`)) || '';
}

function insertStudent(app, opts = {}) {
  const key = opts.key || STUDENT_KEY;
  return app.repos.users.create({
    id: generateId(),
    login: opts.login || 'u-test0001',
    displayName: opts.displayName || 'Ученик',
    role: 'student',
    passwordHash: hashAccessKey(key),
    createdAt: (opts.createdAt || new Date()).toISOString(),
    disabledAt: opts.disabledAt || null,
  });
}

async function insertAdmin(app, opts = {}) {
  return app.repos.users.create({
    id: generateId(),
    login: opts.login || 'owner',
    displayName: opts.displayName || 'Владелец',
    role: 'admin',
    passwordHash: opts.passwordHash || (await adminHash()),
    createdAt: (opts.createdAt || new Date()).toISOString(),
    disabledAt: opts.disabledAt || null,
  });
}

test('этап B: юнит-проверки ключей, паролей, приватных имён и логинов', async () => {
  const key1 = generateAccessKey();
  const key2 = generateAccessKey();
  assert.match(key1, /^[0-9A-Z]{4}(-[0-9A-Z]{4}){5}$/);
  assert.notEqual(key1, key2);
  assert.equal(normalizeAccessKey(key1.toLowerCase().replace(/-/g, ' ')), normalizeAccessKey(key1));
  assert.match(hashAccessKey(key1), /^key:[0-9a-f]{64}$/);
  assert.equal(hashAccessKey(key1), hashAccessKey(key1));
  assert.notEqual(hashAccessKey(key1), hashAccessKey(key2));
  assert.match(generateStudentLogin(), /^u-[a-z0-9]{8}$/);
  const token = generateSessionToken();
  assert.ok(token.length >= 43);
  assert.notEqual(token, generateSessionToken());
  assert.match(hashToken(token), /^[0-9a-f]{64}$/);
  assert.ok(generateId().length >= 32);
  assert.ok(generateAdminPassword().length >= 16);

  const hash = await hashPassword('correct-horse-battery');
  assert.match(hash, /^scrypt\$v=1\$N=131072\$r=8\$p=1\$/);
  assert.equal(await verifyPassword('correct-horse-battery', hash), true);
  assert.equal(await verifyPassword('wrong-password-123', hash), false);
  assert.equal(await verifyPassword('correct-horse-battery', hash.replace(/\$[^$]+$/, '$AAAA')), false);
  assert.equal(await verifyPassword('correct-horse-battery', 'not-a-hash'), false);
  assert.equal(passwordNeedsRehash(hash), false);
  assert.equal(passwordNeedsRehash(hash.replace('N=131072', 'N=65536')), true);
  assert.equal(passwordNeedsRehash('key:abc'), false);
  await assert.rejects(() => hashPassword('short'), /12 до 128/);
  await assert.rejects(() => hashPassword('x'.repeat(129)), /12 до 128/);

  const privateKey = Buffer.alloc(32, 9).toString('base64');
  const enc1 = encryptPrivateName('Иван Иванович', privateKey);
  const enc2 = encryptPrivateName('Иван Иванович', privateKey);
  assert.notEqual(enc1, enc2);
  assert.ok(!enc1.includes('Иван'));
  assert.equal(decryptPrivateName(enc1, privateKey), 'Иван Иванович');
  assert.throws(() => decryptPrivateName(enc1, Buffer.alloc(32, 8).toString('base64')));
  const encAad = encryptPrivateName('Иван Иванович', privateKey, 'student-1');
  assert.equal(decryptPrivateName(encAad, privateKey, 'student-1'), 'Иван Иванович');
  assert.throws(() => decryptPrivateName(encAad, privateKey, 'student-2'));
  assert.throws(() => decryptPrivateName(encAad, privateKey));
  const parts = enc1.split(':');
  parts[3] = Buffer.from('tampered').toString('base64');
  assert.throws(() => decryptPrivateName(parts.join(':'), privateKey));
  assert.throws(() => parseKey(Buffer.alloc(16).toString('base64')));
  assert.throws(() => parseKey(`${privateKey}!!!`));
  assert.throws(() => parseKey(privateKey.replace(/=+$/, '')));

  assert.equal(normalizeLogin('  UsEr_1  '), 'user_1');
  assert.equal(parseLogin('User.Name-1'), 'user.name-1');
  assert.equal(parseLogin('Иван'), null);
  assert.equal(parseLogin('ab'), null);
  assert.equal(parseLogin('a'.repeat(33)), null);
  assert.equal(normalizeDisplayName('  Иван   Петров '), 'Иван Петров');
  assert.equal(normalizeDisplayName('<script>'), null);
  assert.equal(normalizeDisplayName('x'.repeat(65)), null);
});

test('этап B: перегрузка scrypt возвращает PASSWORD_BUSY (503), а не «неверный пароль»', async () => {
  const hash = await hashPassword('Busy-Test-Pass-123');
  const prevTimeout = process.env.SCRYPT_QUEUE_TIMEOUT_MS;
  process.env.SCRYPT_QUEUE_TIMEOUT_MS = '50';
  try {
    const jobs = [];
    for (let i = 0; i < 22; i++) {
      jobs.push(verifyPassword('wrong-password-123', hash));
    }
    const results = await Promise.allSettled(jobs);
    const rejected = results.filter((r) => r.status === 'rejected');
    const fulfilledFalse = results.filter((r) => r.status === 'fulfilled' && r.value === false);
    assert.ok(rejected.length > 0, 'часть запросов при перегрузке должна получить 503');
    assert.equal(rejected.length + fulfilledFalse.length, results.length);
    for (const r of rejected) {
      assert.equal(r.reason.statusCode, 503);
      assert.equal(r.reason.code, 'PASSWORD_BUSY');
      assert.equal(r.reason.retryAfter, 1);
    }
  } finally {
    if (prevTimeout === undefined) delete process.env.SCRYPT_QUEUE_TIMEOUT_MS;
    else process.env.SCRYPT_QUEUE_TIMEOUT_MS = prevTimeout;
  }
});

test('этап B: миграции с нуля и идемпотентность, каскады и PRAGMA', () => {
  const dir = makeTempDir();
  try {
    const dbPath = path.join(dir, 'nested', 'test.sqlite');
    const db = openDatabase(dbPath);
    try {
      assert.deepEqual(migrate(db), [1, 2]);
      assert.deepEqual(migrate(db), []);
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all()
        .map((r) => r.name);
      for (const name of ['users', 'student_private', 'sessions', 'attempts', 'tutor_students', 'invite_codes', 'notifications', 'schema_migrations']) {
        assert.ok(tables.includes(name), `нет таблицы ${name}`);
      }
      assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
      assert.equal(db.prepare('PRAGMA secure_delete').get().secure_delete, 1);
      assert.equal(String(db.prepare('PRAGMA journal_mode').get().journal_mode).toLowerCase(), 'wal');

      const now = new Date().toISOString();
      db.prepare(
        'INSERT INTO users (id, login, display_name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run('u1', 'u-cascade', 'Тест', 'student', 'key:abc', now);
      db.prepare(
        'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)'
      ).run('h1', 'u1', now, now, now);
      db.prepare('INSERT INTO student_private (student_id, real_name_enc, updated_at) VALUES (?, ?, ?)').run('u1', 'enc', now);
      db.prepare(
        'INSERT INTO attempts (user_id, subtopic_id, task_id, answer, correct, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run('u1', 'topic', 'task', '3', 1, now);
      db.prepare('DELETE FROM users WHERE id = ?').run('u1');
      assert.equal(db.prepare('SELECT COUNT(*) AS c FROM sessions').get().c, 0);
      assert.equal(db.prepare('SELECT COUNT(*) AS c FROM student_private').get().c, 0);
      assert.equal(db.prepare('SELECT COUNT(*) AS c FROM attempts').get().c, 0);
    } finally {
      db.close();
    }
    const db2 = openDatabase(dbPath);
    try {
      assert.deepEqual(migrate(db2), []);
    } finally {
      db2.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('этап B: вход ученика по ключу, /me, PATCH, logout, cookie', async () => {
  const { app, cleanup, dir } = await makeApp();
  try {
    const student = insertStudent(app);

    const noOrigin = await app.inject({ method: 'POST', url: '/api/v1/auth/key', payload: { key: STUDENT_KEY } });
    assert.equal(noOrigin.statusCode, 403);
    assert.equal(noOrigin.json().error.code, 'FORBIDDEN_ORIGIN');

    const nullOrigin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: STUDENT_KEY },
      headers: { origin: 'null' },
    });
    assert.equal(nullOrigin.statusCode, 403);

    const badType = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: JSON.stringify({ key: STUDENT_KEY }),
      headers: { origin: ORIGIN, 'content-type': 'text/plain' },
    });
    assert.equal(badType.statusCode, 415);

    const wrong = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: 'ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ' },
      headers: headers(),
    });
    assert.equal(wrong.statusCode, 401);
    assert.equal(wrong.json().error.code, 'INVALID_CREDENTIALS');
    assert.equal(cookieFrom(wrong), null);
    assert.ok(!wrong.body.includes('ZZZZ'));

    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: STUDENT_KEY.toLowerCase().replace(/-/g, ' ') },
      headers: headers(),
    });
    assert.equal(ok.statusCode, 200);
    const body = ok.json();
    assert.deepEqual(Object.keys(body.user).sort(), ['displayName', 'id', 'login', 'role']);
    assert.equal(body.user.id, student.id);
    assert.equal(body.user.login, 'u-test0001');
    assert.equal(body.user.role, 'student');
    assert.ok(!ok.body.includes('passwordHash'));
    assert.ok(!ok.body.includes('realName'));
    assert.match(String(ok.headers['cache-control']), /no-store/);
    assert.match(String(ok.headers.vary), /Cookie/i);

    const cookieHeader = setCookieHeader(ok);
    assert.match(cookieHeader, /^trener_sid=/);
    assert.match(cookieHeader, /HttpOnly/i);
    assert.match(cookieHeader, /SameSite=Lax/i);
    assert.match(cookieHeader, /Path=\//i);
    assert.match(cookieHeader, /Max-Age=\d+/i);
    assert.doesNotMatch(cookieHeader, /;\s*Secure/i);
    const cookie = cookieFrom(ok);
    const token = cookie.split('=')[1];
    assert.ok(token && token.length >= 43);
    // В БД хранится только SHA-256 токена, сырого токена нет.
    const sessionRow = app.db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(hashToken(token));
    assert.ok(sessionRow);
    assert.equal(app.db.prepare('SELECT token_hash FROM sessions').get().token_hash, hashToken(token));
    const dbBytes = fs.readFileSync(path.join(dir, 'trener.sqlite'));
    assert.ok(!dbBytes.includes(Buffer.from(token)));
    assert.ok(!dbBytes.includes(Buffer.from(STUDENT_KEY)));

    const anonMe = await app.inject({ method: 'GET', url: '/api/v1/me' });
    assert.equal(anonMe.statusCode, 401);
    assert.equal(anonMe.json().error.code, 'UNAUTHENTICATED');

    const me = await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie } });
    assert.equal(me.statusCode, 200);
    assert.equal(me.json().login, 'u-test0001');
    assert.match(String(me.headers['cache-control']), /no-store/);
    assert.match(String(me.headers.vary), /Cookie/i);

    const xss = await app.inject({
      method: 'PATCH',
      url: '/api/v1/me',
      payload: { displayName: '<b>Ваня</b>' },
      headers: headers(ORIGIN, { cookie }),
    });
    assert.equal(xss.statusCode, 400);
    assert.equal(xss.json().error.code, 'VALIDATION_ERROR');

    const patch = await app.inject({
      method: 'PATCH',
      url: '/api/v1/me',
      payload: { displayName: '  Ваня   Петров  ' },
      headers: headers(ORIGIN, { cookie }),
    });
    assert.equal(patch.statusCode, 200);
    assert.equal(patch.json().displayName, 'Ваня Петров');
    assert.equal(app.repos.users.findById(student.id).displayName, 'Ваня Петров');

    const logout = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      payload: {},
      headers: headers(ORIGIN, { cookie }),
    });
    assert.equal(logout.statusCode, 204);
    assert.ok(setCookieHeader(logout).length > 0);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(student.id).c, 0);

    const afterLogout = await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie } });
    assert.equal(afterLogout.statusCode, 401);

    const logoutAnon = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      payload: {},
      headers: headers(),
    });
    assert.equal(logoutAnon.statusCode, 204);
  } finally {
    await cleanup();
  }
});

test('этап B: вход владельца (scrypt), смена пароля, удаление аккаунта', async () => {
  const { app, cleanup } = await makeApp();
  try {
    const admin = await insertAdmin(app);
    const student = insertStudent(app);

    const wrong = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin',
      payload: { login: 'owner', password: 'Wrong-Password-123' },
      headers: headers(),
    });
    assert.equal(wrong.statusCode, 401);
    assert.equal(wrong.json().error.code, 'INVALID_CREDENTIALS');
    const wrongMessage = wrong.json().error.message;

    const missing = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin',
      payload: { login: 'nobody', password: 'Wrong-Password-123' },
      headers: headers(),
    });
    assert.equal(missing.statusCode, 401);
    assert.equal(missing.json().error.message, wrongMessage);

    // Ученик не может войти как админ; ключ ученика не принимается в /auth/admin и /auth/key как чужой.
    const studentAsAdmin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin',
      payload: { login: 'u-test0001', password: STUDENT_KEY },
      headers: headers(),
    });
    assert.equal(studentAsAdmin.statusCode, 401);
    assert.equal(studentAsAdmin.json().error.message, wrongMessage);

    const login1 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin',
      payload: { login: 'OWNER', password: ADMIN_PASSWORD },
      headers: headers(),
    });
    assert.equal(login1.statusCode, 200);
    assert.deepEqual(Object.keys(login1.json().user).sort(), ['displayName', 'id', 'login', 'role']);
    assert.equal(login1.json().user.role, 'admin');
    const cookie1 = cookieFrom(login1);
    assert.ok(cookie1);

    const login2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin',
      payload: { login: 'owner', password: ADMIN_PASSWORD },
      headers: headers(),
    });
    assert.equal(login2.statusCode, 200);
    const cookie2 = cookieFrom(login2);
    assert.notEqual(cookie1, cookie2);

    // Ученик не может сменить пароль (у него ключ).
    const keyLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: STUDENT_KEY },
      headers: headers(),
    });
    assert.equal(keyLogin.statusCode, 200);
    const studentCookie = cookieFrom(keyLogin);
    const studentPassword = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password',
      payload: { currentPassword: 'whatever-123', newPassword: 'New-Password-123' },
      headers: headers(ORIGIN, { cookie: studentCookie }),
    });
    assert.equal(studentPassword.statusCode, 400);
    assert.equal(studentPassword.json().error.code, 'PASSWORD_NOT_SUPPORTED');

    const badCurrent = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password',
      payload: { currentPassword: 'Wrong-Current-1', newPassword: 'New-Password-123' },
      headers: headers(ORIGIN, { cookie: cookie1 }),
    });
    assert.equal(badCurrent.statusCode, 401);
    assert.equal(badCurrent.json().error.code, 'INVALID_CURRENT_PASSWORD');

    const reuse = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password',
      payload: { currentPassword: ADMIN_PASSWORD, newPassword: ADMIN_PASSWORD },
      headers: headers(ORIGIN, { cookie: cookie1 }),
    });
    assert.equal(reuse.statusCode, 400);
    assert.equal(reuse.json().error.code, 'PASSWORD_REUSE');

    const newPassword = 'New-Admin-Str0ng!2026';
    const changed = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password',
      payload: { currentPassword: ADMIN_PASSWORD, newPassword },
      headers: headers(ORIGIN, { cookie: cookie1 }),
    });
    assert.equal(changed.statusCode, 200);
    assert.equal(changed.json().ok, true);

    // Текущая сессия жива, вторая сессия инвалидирована.
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: cookie1 } })).statusCode, 200);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: cookie2 } })).statusCode, 401);

    // Старый пароль не работает, новый — работает.
    const oldPass = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin',
      payload: { login: 'owner', password: ADMIN_PASSWORD },
      headers: headers(),
    });
    assert.equal(oldPass.statusCode, 401);
    const newPass = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin',
      payload: { login: 'owner', password: newPassword },
      headers: headers(),
    });
    assert.equal(newPass.statusCode, 200);

    // Удаление аккаунта: без подтверждения нельзя, с паролем — каскадно всё удаляется.
    const attempt = app.db.prepare(
      'INSERT INTO attempts (user_id, subtopic_id, task_id, answer, correct, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    attempt.run(admin.id, 'topic', 'task', '3', 1, new Date().toISOString());
    const noBody = await app.inject({
      method: 'DELETE',
      url: '/api/v1/me',
      payload: {},
      headers: headers(ORIGIN, { cookie: cookie1, 'content-type': 'application/json' }),
    });
    assert.equal(noBody.statusCode, 401);
    assert.equal(noBody.json().error.code, 'INVALID_CONFIRMATION');

    const deleteWrong = await app.inject({
      method: 'DELETE',
      url: '/api/v1/me',
      payload: { password: 'not-the-password' },
      headers: headers(ORIGIN, { cookie: cookie1, 'content-type': 'application/json' }),
    });
    assert.equal(deleteWrong.statusCode, 401);

    const lastAdmin = await app.inject({
      method: 'DELETE',
      url: '/api/v1/me',
      payload: { password: newPassword },
      headers: headers(ORIGIN, { cookie: cookie1, 'content-type': 'application/json' }),
    });
    assert.equal(lastAdmin.statusCode, 409);
    assert.equal(lastAdmin.json().error.code, 'LAST_ADMIN');
    assert.ok(app.repos.users.findById(admin.id));

    await insertAdmin(app, { login: 'owner2' });
    const deleted = await app.inject({
      method: 'DELETE',
      url: '/api/v1/me',
      payload: { password: newPassword },
      headers: headers(ORIGIN, { cookie: cookie1, 'content-type': 'application/json' }),
    });
    assert.equal(deleted.statusCode, 204);
    assert.equal(app.repos.users.findById(admin.id), null);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(admin.id).c, 0);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM attempts WHERE user_id = ?').get(admin.id).c, 0);
    assert.equal(
      (await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: cookie1 } })).statusCode,
      401
    );

    // Удаление ученика по ключу.
    const delStudent = await app.inject({
      method: 'DELETE',
      url: '/api/v1/me',
      payload: { key: STUDENT_KEY },
      headers: headers(ORIGIN, { cookie: studentCookie, 'content-type': 'application/json' }),
    });
    assert.equal(delStudent.statusCode, 204);
    assert.equal(app.repos.users.findById(student.id), null);
  } finally {
    await cleanup();
  }
});

test('этап B: отключённый пользователь и истечение сессий (idle + absolute)', async () => {
  let now = new Date('2026-12-17T10:00:00.000Z');
  const clock = () => new Date(now.getTime());
  const { app, cleanup } = await makeApp(
    { SESSION_IDLE_DAYS: '1', SESSION_ABSOLUTE_DAYS: '2' },
    clock
  );
  try {
    const disabled = insertStudent(app, { key: 'ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZ1', login: 'u-disabled', disabledAt: now.toISOString() });
    const loginDisabled = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: 'ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZ1' },
      headers: headers(),
    });
    assert.equal(loginDisabled.statusCode, 401);

    const student = insertStudent(app);
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: STUDENT_KEY },
      headers: headers(),
    });
    assert.equal(login.statusCode, 200);
    const cookie = cookieFrom(login);

    // Сессия активна; отключаем и сразу включаем без промежуточных запросов —
    // сессии должны быть отозваны проактивно, старая cookie не оживает.
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie } })).statusCode, 200);
    app.repos.users.setDisabledAt(student.id, now.toISOString());
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(student.id).c, 0);
    app.repos.users.setDisabledAt(student.id, null);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie } })).statusCode, 401);
    assert.ok(disabled);

    // Idle-истечение: 25 часов без активности → 401.
    now = new Date(now.getTime() + 25 * 60 * 60 * 1000);
    const idleExpired = await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie } });
    assert.equal(idleExpired.statusCode, 401);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM sessions').get().c, 0);

    // Новая сессия, продление по активности, но абсолютный срок 2 суток.
    now = new Date('2026-12-17T10:00:00.000Z');
    const login2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: STUDENT_KEY },
      headers: headers(),
    });
    assert.equal(login2.statusCode, 200);
    const cookie2 = cookieFrom(login2);
    now = new Date(now.getTime() + 20 * 60 * 60 * 1000);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: cookie2 } })).statusCode, 200);
    now = new Date(now.getTime() + 20 * 60 * 60 * 1000);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: cookie2 } })).statusCode, 200);
    // 40ч + 12ч = 52ч от создания > 48ч абсолютного срока.
    now = new Date(now.getTime() + 12 * 60 * 60 * 1000);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: cookie2 } })).statusCode, 401);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM sessions').get().c, 0);
  } finally {
    await cleanup();
  }
});

test('этап B: число активных сессий пользователя ограничено, старые вытесняются', async () => {
  const { app, cleanup } = await makeApp({ RATE_LIMIT_LOGIN_IP_LOGIN: '100', RATE_LIMIT_LOGIN_IP: '200' });
  try {
    const student = insertStudent(app);
    let lastCookie = null;
    let firstCookie = null;
    for (let i = 0; i < 13; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/key',
        payload: { key: STUDENT_KEY },
        headers: headers(),
      });
      assert.equal(res.statusCode, 200, res.body);
      const cookie = cookieFrom(res);
      if (i === 0) firstCookie = cookie;
      lastCookie = cookie;
    }
    const count = app.db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(student.id).c;
    assert.ok(count <= 10, `сессий не больше 10, получено ${count}`);
    const newest = await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: lastCookie } });
    assert.equal(newest.statusCode, 200);
    const oldest = await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: firstCookie } });
    assert.equal(oldest.statusCode, 401);
  } finally {
    await cleanup();
  }
});

test('этап B: production-cookie (__Host-, Secure), строгий конфиг origin/PRIVATE_DATA_KEY/legacy', async () => {
  const key = Buffer.alloc(32, 5).toString('base64');
  assert.throws(
    () => loadConfig({ NODE_ENV: 'production', COOKIE_SECURE: 'true', PRIVATE_DATA_KEY: 'too-short', PUBLIC_ORIGIN: 'https://x.example' }),
    /PRIVATE_DATA_KEY/
  );
  assert.throws(
    () => loadConfig({ NODE_ENV: 'production', COOKIE_SECURE: 'true', PRIVATE_DATA_KEY: key, PUBLIC_ORIGIN: 'http://x.example' }),
    /https/
  );
  for (const bad of [
    'javascript:alert(1)',
    'file:///C:/tmp',
    'data:text/html,hi',
    'https://user:pass@x.example',
    'https://x.example/path',
    'https://x.example/?q=1',
    'https://x.example/#h',
  ]) {
    assert.throws(() => loadConfig({ NODE_ENV: 'test', PUBLIC_ORIGIN: bad }), /PUBLIC_ORIGIN|конфигурац/i, bad);
  }

  // Флаг локального prod-теста не отменяет PRIVATE_DATA_KEY и допустим только на loopback.
  assert.throws(
    () =>
      loadConfig({
        NODE_ENV: 'production',
        ALLOW_INSECURE_COOKIE_FOR_LOCAL_PROD_TEST: '1',
        COOKIE_SECURE: 'false',
        PUBLIC_ORIGIN: 'http://localhost:3000',
      }),
    /PRIVATE_DATA_KEY/
  );
  assert.throws(
    () =>
      loadConfig({
        NODE_ENV: 'production',
        ALLOW_INSECURE_COOKIE_FOR_LOCAL_PROD_TEST: '1',
        COOKIE_SECURE: 'false',
        PRIVATE_DATA_KEY: key,
        PUBLIC_ORIGIN: 'http://192.168.1.5:3000',
      }),
    /ALLOW_INSECURE_COOKIE_FOR_LOCAL_PROD_TEST/
  );
  const localProd = loadConfig({
    NODE_ENV: 'production',
    ALLOW_INSECURE_COOKIE_FOR_LOCAL_PROD_TEST: '1',
    COOKIE_SECURE: 'false',
    PRIVATE_DATA_KEY: key,
    HOST: '127.0.0.1',
    PUBLIC_ORIGIN: 'http://localhost:3000',
  });
  assert.equal(localProd.insecureLocalProd, true);
  assert.equal(localProd.cookieSecure, false);
  assert.equal(localProd.legacyApi, false);

  // Legacy API (ответы/решения/reset) выключен по умолчанию и запрещён вне loopback в dev/test.
  assert.equal(loadConfig({ NODE_ENV: 'development' }).legacyApi, false);
  assert.equal(loadConfig({ NODE_ENV: 'test', HOST: '127.0.0.1', PUBLIC_ORIGIN: 'http://127.0.0.1:3000' }).legacyApi, false);
  assert.throws(() => loadConfig({ NODE_ENV: 'development', LEGACY_API: '1', HOST: '0.0.0.0' }), /legacy API/);
  assert.throws(
    () => loadConfig({ NODE_ENV: 'development', LEGACY_API: '1', PUBLIC_ORIGIN: 'https://trener.example' }),
    /legacy API/
  );
  assert.equal(
    loadConfig({ NODE_ENV: 'test', LEGACY_API: '1', HOST: '127.0.0.1', PUBLIC_ORIGIN: 'http://127.0.0.1:3000' }).legacyApi,
    true
  );

  const dir = makeTempDir();
  const { app, cleanup } = await makeApp(
    {
      NODE_ENV: 'production',
      COOKIE_SECURE: 'true',
      PRIVATE_DATA_KEY: key,
      PUBLIC_ORIGIN: 'https://trener.example',
    },
    undefined,
    dir
  );
  try {
    insertStudent(app);
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: STUDENT_KEY },
      headers: headers('https://trener.example'),
    });
    assert.equal(login.statusCode, 200);
    const header = setCookieHeader(login, '__Host-trener_sid');
    assert.match(header, /^__Host-trener_sid=/);
    assert.match(header, /Secure/i);
    assert.match(header, /HttpOnly/i);
    assert.match(header, /SameSite=Lax/i);
    assert.match(header, /Path=\//i);
    assert.doesNotMatch(header, /Domain=/i);
    const cookie = cookieFrom(login, '__Host-trener_sid');
    assert.ok(cookie);

    // Cookie с непрефиксованным именем не принимается.
    const wrongName = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: cookie.replace('__Host-trener_sid=', 'trener_sid=') },
    });
    assert.equal(wrongName.statusCode, 401);

    const me = await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie } });
    assert.equal(me.statusCode, 200);
  } finally {
    await cleanup();
  }
});

test('этап B: rate limit входа, Retry-After, X-Forwarded-For и trustProxy', async () => {
  let nowMs = Date.parse('2026-12-17T10:00:00.000Z');
  const clock = () => new Date(nowMs);
  const env = { RATE_LIMIT_LOGIN_IP_LOGIN: '1', RATE_LIMIT_LOGIN_IP: '100' };
  const WRONG_KEY = 'QQQQ-QQQQ-QQQQ-QQQQ-QQQQ-QQQQ';
  const first = await makeApp(env, clock);
  try {
    const { app } = first;
    insertStudent(app, { key: STUDENT_KEY });
    insertStudent(app, { key: 'WXYZ-WXYZ-WXYZ-WXYZ-WXYZ-WXYZ', login: 'u-second' });

    const tryKey = (key, extra = {}) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/key',
        payload: { key },
        headers: headers(ORIGIN, extra),
      });

    const a1 = await tryKey(STUDENT_KEY);
    assert.equal(a1.statusCode, 200);
    const a2 = await tryKey(STUDENT_KEY);
    assert.equal(a2.statusCode, 429);
    assert.equal(a2.json().error.code, 'RATE_LIMITED');
    assert.equal(typeof a2.json().requestId, 'string');
    assert.match(String(a2.headers['retry-after']), /^\d+$/);
    assert.ok(!a2.body.includes(STUDENT_KEY));

    // Другой ключ не заблокирован жёстким лимитом IP+ключ.
    const other = await tryKey('WXYZ-WXYZ-WXYZ-WXYZ-WXYZ-WXYZ');
    assert.equal(other.statusCode, 200);

    // Через окно 15 минут лимит сбрасывается.
    nowMs += 15 * 60 * 1000 + 1;
    const a3 = await tryKey(WRONG_KEY);
    assert.equal(a3.statusCode, 401);
    assert.ok(!a3.body.includes(WRONG_KEY));
    const a4 = await tryKey(WRONG_KEY);
    assert.equal(a4.statusCode, 429);
  } finally {
    await first.cleanup();
  }

  // TRUST_PROXY=0: поддельный X-Forwarded-For не обходит лимит.
  const noProxy = await makeApp(env, clock);
  try {
    insertStudent(noProxy.app);
    const r1 = await noProxy.app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: WRONG_KEY },
      headers: headers(ORIGIN, { 'x-forwarded-for': '203.0.113.1' }),
    });
    assert.equal(r1.statusCode, 401);
    nowMs += 15 * 60 * 1000 + 1;
    const r2 = await noProxy.app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: WRONG_KEY },
      headers: headers(ORIGIN, { 'x-forwarded-for': '203.0.113.2' }),
    });
    assert.equal(r2.statusCode, 401);
    const r3 = await noProxy.app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: WRONG_KEY },
      headers: headers(ORIGIN, { 'x-forwarded-for': '203.0.113.3' }),
    });
    assert.equal(r3.statusCode, 429);
  } finally {
    await noProxy.cleanup();
  }

  // Числовые хопы >0 запрещены (Fastify fail-closed); нужен явный CIDR/loopback.
  assert.throws(() => loadConfig(baseEnv(makeTempDir(), { TRUST_PROXY: '1' })), /TRUST_PROXY/);

  // TRUST_PROXY=127.0.0.1: IP берётся из X-Forwarded-For за доверенным локальным прокси.
  const proxied = await makeApp({ ...env, TRUST_PROXY: '127.0.0.1' }, clock);
  try {
    insertStudent(proxied.app);
    const p1 = await proxied.app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: WRONG_KEY },
      headers: headers(ORIGIN, { 'x-forwarded-for': '203.0.113.1' }),
    });
    assert.equal(p1.statusCode, 401);
    const p2 = await proxied.app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: WRONG_KEY },
      headers: headers(ORIGIN, { 'x-forwarded-for': '203.0.113.1' }),
    });
    assert.equal(p2.statusCode, 429);
    const p3 = await proxied.app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: WRONG_KEY },
      headers: headers(ORIGIN, { 'x-forwarded-for': '203.0.113.2' }),
    });
    assert.equal(p3.statusCode, 401);
  } finally {
    await proxied.cleanup();
  }
});

test('этап B: ready проверяет БД и возвращает 503 при недоступной БД', async () => {
  const { app, cleanup } = await makeApp();
  try {
    const ready = await app.inject({ method: 'GET', url: '/api/v1/ready' });
    assert.equal(ready.statusCode, 200);
    assert.equal(ready.json().ok, true);
    app.db.close();
    const notReady = await app.inject({ method: 'GET', url: '/api/v1/ready' });
    assert.equal(notReady.statusCode, 503);
    assert.equal(notReady.json().error.code, 'NOT_READY');
  } finally {
    await cleanup();
  }
});

test('этап B: перехеширование устаревших параметров scrypt при входе', async () => {
  const salt = crypto.randomBytes(16);
  const legacyKey = crypto.scryptSync('Legacy-Pass-123', salt, 64, {
    N: 16384,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
  const legacyHash = `scrypt$v=1$N=16384$r=8$p=1$${salt.toString('base64')}$${legacyKey.toString('base64')}`;
  const { app, cleanup } = await makeApp();
  try {
    const admin = await insertAdmin(app, { login: 'legacy', passwordHash: legacyHash });
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin',
      payload: { login: 'legacy', password: 'Legacy-Pass-123' },
      headers: headers(),
    });
    assert.equal(res.statusCode, 200);
    const updated = app.repos.users.findById(admin.id).passwordHash;
    assert.match(updated, /^scrypt\$v=1\$N=131072\$r=8\$p=1\$/);
    assert.equal(await verifyPassword('Legacy-Pass-123', updated), true);
  } finally {
    await cleanup();
  }
});

test('этап B: cross-origin запросы с валидной cookie отклоняются (CSRF) и не меняют состояние', async () => {
  const { app, cleanup } = await makeApp();
  try {
    const student = insertStudent(app);
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: STUDENT_KEY },
      headers: headers(),
    });
    const cookie = cookieFrom(login);
    const evil = { origin: 'https://evil.example', cookie, 'content-type': 'application/json' };

    const before = app.repos.users.findById(student.id).displayName;
    const patch = await app.inject({
      method: 'PATCH',
      url: '/api/v1/me',
      payload: { displayName: 'Хакер' },
      headers: evil,
    });
    assert.equal(patch.statusCode, 403);
    assert.equal(app.repos.users.findById(student.id).displayName, before);

    const del = await app.inject({
      method: 'DELETE',
      url: '/api/v1/me',
      payload: { key: STUDENT_KEY },
      headers: evil,
    });
    assert.equal(del.statusCode, 403);
    assert.ok(app.repos.users.findById(student.id));

    const logout = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      payload: {},
      headers: evil,
    });
    assert.equal(logout.statusCode, 403);
    assert.equal(
      (await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie } })).statusCode,
      200
    );

    const pwd = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password',
      payload: { currentPassword: 'whatever-1', newPassword: 'VeryStrongPass1' },
      headers: evil,
    });
    assert.equal(pwd.statusCode, 403);

    const noOrigin = await app.inject({
      method: 'PATCH',
      url: '/api/v1/me',
      payload: { displayName: 'Хакер' },
      headers: { cookie, 'content-type': 'application/json' },
    });
    assert.equal(noOrigin.statusCode, 403);
    assert.equal(app.repos.users.findById(student.id).displayName, before);
  } finally {
    await cleanup();
  }
});

test('этап B: логи не содержат секретов (redaction cookie/authorization/set-cookie)', async () => {
  const chunks = [];
  const stream = {
    write(chunk) {
      chunks.push(String(chunk));
    },
  };
  const dir = makeTempDir();
  const made = await makeAppAt(dir, {}, undefined, { loggerStream: stream, appOptions: {} });
  try {
    const { app } = made;
    insertStudent(app);
    await insertAdmin(app);
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: STUDENT_KEY },
      headers: headers(),
    });
    const cookie = cookieFrom(login);
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin',
      payload: { login: 'owner', password: 'Wrong-Password-1' },
      headers: headers(),
    });
    const logs = chunks.join('\n');
    assert.ok(logs.length > 0);
    assert.ok(logs.includes('login_ok'));
    assert.ok(logs.includes('login_fail'));
    assert.ok(!logs.includes(STUDENT_KEY));
    assert.ok(!logs.includes(cookie.split('=')[1]));
    assert.ok(!logs.includes('Wrong-Password-1'));
    assert.ok(!logs.includes('owner'));
  } finally {
    await made.app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('этап B: скрипты create-user/reset-password и backup/restore', async () => {
  const dir = makeTempDir();
  const dbPath = path.join(dir, 'trener.sqlite');
  const childEnv = {
    ...process.env,
    NODE_ENV: 'test',
    DATA_DIR: dir,
    DATABASE_PATH: dbPath,
    TRENER_SKIP_DOTENV: '1',
    PUBLIC_ORIGIN: ORIGIN,
  };
  const runScript = (script, args = []) =>
    spawnSync(process.execPath, [path.join(ROOT, 'scripts', script), ...args], {
      env: childEnv,
      encoding: 'utf8',
      cwd: ROOT,
      windowsHide: true,
    });
  const passwordFrom = (stdout) => {
    const line = stdout.split(/\r?\n/).find((l) => l.includes('показывается один раз'));
    return line ? line.split(': ').pop().trim() : '';
  };

  let made = null;
  try {
    const created = runScript('create-user.js', [
      '--role', 'admin', '--login', 'owner', '--name', 'Владелец', '--password', 'Owner-Pass-2026!',
    ]);
    assert.equal(created.status, 0, created.stderr);
    assert.match(created.stdout, /role=admin/);
    assert.ok(!created.stdout.includes('Owner-Pass-2026!'), 'явно заданный пароль не выводится');
    const dup = runScript('create-user.js', ['--role', 'admin', '--login', 'owner']);
    assert.notEqual(dup.status, 0);
    const badRole = runScript('create-user.js', ['--role', 'student', '--login', 'pupil']);
    assert.notEqual(badRole.status, 0);

    made = await makeApp({}, undefined, dir);
    const { app } = made;
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin',
      payload: { login: 'owner', password: 'Owner-Pass-2026!' },
      headers: headers(),
    });
    assert.equal(login.statusCode, 200);
    const oldCookie = cookieFrom(login);
    assert.ok(oldCookie);

    const reset = runScript('reset-password.js', ['owner']);
    assert.equal(reset.status, 0, reset.stderr);
    const newPassword = passwordFrom(reset.stdout);
    assert.ok(newPassword.length >= 16);

    // Старая сессия инвалидирована, старый пароль не работает, новый — работает.
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: oldCookie } })).statusCode, 401);
    const oldLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin',
      payload: { login: 'owner', password: 'Owner-Pass-2026!' },
      headers: headers(),
    });
    assert.equal(oldLogin.statusCode, 401);
    const newLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin',
      payload: { login: 'owner', password: newPassword },
      headers: headers(),
    });
    assert.equal(newLogin.statusCode, 200);
    const sessionCookie = cookieFrom(newLogin);

    const backupPath = path.join(dir, 'backups', 'copy.sqlite');
    const forbiddenSiteBackup = path.join(SITE_DIR, 'forbidden-backup.sqlite');
    await assert.rejects(
      () => backupDatabase(dbPath, forbiddenSiteBackup, { siteDir: SITE_DIR }),
      /web-root/
    );
    assert.ok(!fs.existsSync(forbiddenSiteBackup));
    await backupDatabase(dbPath, backupPath, { siteDir: SITE_DIR });
    assert.ok(fs.existsSync(backupPath));
    await assert.rejects(() => backupDatabase(dbPath, backupPath, { siteDir: SITE_DIR }), /уже существует/);
    await backupDatabase(dbPath, backupPath, { siteDir: SITE_DIR, force: true });
    if (process.platform === 'win32') {
      // На Windows регистр пути не должен позволять «бэкапу» удалить живую БД при --force.
      await assert.rejects(
        () => backupDatabase(dbPath, dbPath.toUpperCase(), { siteDir: SITE_DIR, force: true }),
        /совпадает с файлом БД/
      );
    }
    assert.ok(fs.existsSync(dbPath), 'исходная БД на месте');
    assert.equal(
      fs.readdirSync(path.dirname(backupPath)).filter((f) => f.includes('.tmp-') || f.includes('.old-')).length,
      0,
      'временные файлы бэкапа убраны'
    );
    const backupBytes = fs.readFileSync(backupPath);
    assert.ok(!backupBytes.includes(Buffer.from(newPassword)));
    assert.ok(!backupBytes.includes(Buffer.from(sessionCookie.split('=')[1])));

    const restoredPath = path.join(dir, 'restored.sqlite');
    fs.copyFileSync(backupPath, restoredPath);
    const restored = openDatabase(restoredPath);
    try {
      migrate(restored);
      const row = restored.prepare("SELECT login, role FROM users WHERE login = 'owner'").get();
      assert.equal(row.login, 'owner');
      assert.equal(row.role, 'admin');
      assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    } finally {
      restored.close();
    }

    const missing = runScript('reset-password.js', ['nobody']);
    assert.notEqual(missing.status, 0);
  } finally {
    if (made) await made.app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
