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
const { hashPassword } = require('../../server/security/password');
const { hashAccessKey, generateId } = require('../../server/security/keys');
const { decryptPrivateName } = require('../../server/security/private-data');

const ROOT = path.resolve(__dirname, '..', '..');
const SITE_DIR = path.join(ROOT, 'site');
const content = loadContent({ siteDir: SITE_DIR });
const ORIGIN = 'http://127.0.0.1:3000';
const SUBTOPIC_ID = 'math-8-uravneniya-i-sistemy-t01-s01';
const bank = content.banks.get(SUBTOPIC_ID);
const ADMIN_PASSWORD = 'Admin-StageD-Pass!2026';
const PRIVATE_KEY = Buffer.alloc(32, 13).toString('base64');

let cachedAdminHash = null;
async function adminHash() {
  if (!cachedAdminHash) cachedAdminHash = await hashPassword(ADMIN_PASSWORD);
  return cachedAdminHash;
}

function makeTempDir(prefix = 'trener-stage-d-') {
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

async function makeApp(extraEnv = {}, buildOpts = {}, now) {
  const dir = makeTempDir();
  const config = loadConfig(baseEnv(dir, extraEnv));
  const app = await buildApp({
    config,
    content,
    appOptions: { logger: false },
    now,
    ...buildOpts,
  });
  return {
    app,
    config,
    dir,
    dbPath: config.databasePath,
    cleanup: async () => {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function headers(cookie) {
  return cookie ? { origin: ORIGIN, cookie } : { origin: ORIGIN };
}

function cookieFrom(res) {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const found = list.find((c) => c.startsWith('trener_sid=') || c.startsWith('__Host-trener_sid='));
  return found ? found.split(';')[0] : null;
}

async function insertAdmin(app, login = 'owner') {
  return app.repos.users.create({
    id: generateId(),
    login,
    displayName: login,
    role: 'admin',
    passwordHash: await adminHash(),
    createdAt: new Date().toISOString(),
  });
}

async function loginAdmin(app, login = 'owner') {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/admin',
    payload: { login, password: ADMIN_PASSWORD },
    headers: { origin: ORIGIN },
  });
  assert.equal(res.statusCode, 200, res.body);
  return cookieFrom(res);
}

async function loginStudent(app, key) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/key',
    payload: { key },
    headers: { origin: ORIGIN },
  });
  assert.equal(res.statusCode, 200, res.body);
  return cookieFrom(res);
}

function insertStudent(app, key, login) {
  return app.repos.users.create({
    id: generateId(),
    login,
    displayName: login,
    role: 'student',
    passwordHash: hashAccessKey(key),
    createdAt: new Date().toISOString(),
  });
}

function correctAnswerFor(task) {
  return task.answer && task.answer.length ? task.answer.join('; ') : 'нет корней';
}

function dbBytesContain(dbPath, needle) {
  const target = Buffer.from(needle, 'utf8');
  for (const suffix of ['', '-wal', '-shm']) {
    const file = dbPath + suffix;
    if (fs.existsSync(file) && fs.readFileSync(file).includes(target)) return true;
  }
  return false;
}

test('этап D: админ-эндпоинты требуют роль admin и PRIVATE_DATA_KEY', async () => {
  // Без PRIVATE_DATA_KEY админ-функции с именами отключены.
  const noKey = await makeApp();
  try {
    await insertAdmin(noKey.app);
    const adminCookie = await loginAdmin(noKey.app);
    const create = await noKey.app.inject({
      method: 'POST',
      url: '/api/v1/admin/students',
      payload: { realName: 'Иван' },
      headers: headers(adminCookie),
    });
    assert.equal(create.statusCode, 503);
    assert.equal(create.json().error.code, 'PRIVATE_DATA_DISABLED');
    const list = await noKey.app.inject({
      method: 'GET',
      url: '/api/v1/admin/students',
      headers: { cookie: adminCookie },
    });
    assert.equal(list.statusCode, 503);
    const manual = insertStudent(noKey.app, 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ23', 'u-nokey001');
    const rename = await noKey.app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/students/${manual.id}`,
      payload: { realName: 'Иван' },
      headers: headers(adminCookie),
    });
    assert.equal(rename.statusCode, 503);
    assert.equal(rename.json().error.code, 'PRIVATE_DATA_DISABLED');
    const progress = await noKey.app.inject({
      method: 'GET',
      url: `/api/v1/admin/students/${manual.id}/progress?subtopicId=${SUBTOPIC_ID}`,
      headers: { cookie: adminCookie },
    });
    assert.equal(progress.statusCode, 503);
    // Блокировка без имени (без ключа шифрования) работает и отзывает сессии.
    const disable = await noKey.app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/students/${manual.id}`,
      payload: { disabled: true },
      headers: headers(adminCookie),
    });
    assert.equal(disable.statusCode, 200);
    assert.ok(disable.json().student.disabledAt);
  } finally {
    await noKey.cleanup();
  }

  const appRef = await makeApp({ PRIVATE_DATA_KEY: PRIVATE_KEY });
  try {
    const { app } = appRef;
    await insertAdmin(app);
    const admin = app.repos.users.findByLogin('owner');
    insertStudent(app, 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ23', 'u-student1');
    const studentCookie = await loginStudent(app, 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ23');

    const guestList = await app.inject({ method: 'GET', url: '/api/v1/admin/students' });
    assert.equal(guestList.statusCode, 401);
    const guestCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/students',
      payload: { realName: 'Иван' },
      headers: headers(),
    });
    assert.equal(guestCreate.statusCode, 401);

    for (const [method, url, payload] of [
      ['GET', '/api/v1/admin/students', undefined],
      ['POST', '/api/v1/admin/students', { realName: 'Иван' }],
      ['PATCH', `/api/v1/admin/students/${admin.id}`, { disabled: true }],
      ['POST', '/api/v1/admin/students/any/rotate-key', {}],
      ['DELETE', '/api/v1/admin/students/any', {}],
      ['GET', `/api/v1/admin/students/any/progress?subtopicId=${SUBTOPIC_ID}`, undefined],
    ]) {
      const res = await app.inject({
        method,
        url,
        payload,
        headers: headers(studentCookie),
      });
      assert.equal(res.statusCode, 403, `${method} ${url}`);
      assert.equal(res.json().error.code, 'FORBIDDEN');
    }

    // Админ-эндпоинт не трогает других админов/не-учеников.
    const adminCookie = await loginAdmin(app);
    const delAdmin = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/students/${admin.id}`,
      payload: {},
      headers: headers(adminCookie),
    });
    assert.equal(delAdmin.statusCode, 404);
    assert.equal(delAdmin.json().error.code, 'STUDENT_NOT_FOUND');
    assert.ok(app.repos.users.findById(admin.id));
  } finally {
    await appRef.cleanup();
  }
});

test('этап D: создание/список/имя/прогресс/блокировка/ротация/удаление ученика и приватность имени', async () => {
  const ref = await makeApp({ PRIVATE_DATA_KEY: PRIVATE_KEY });
  try {
    const { app, dbPath } = ref;
    const admin = await insertAdmin(app);
    const adminCookie = await loginAdmin(app);

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/students',
      payload: { realName: '  Иван   Иванович  ' },
      headers: headers(adminCookie),
    });
    assert.equal(created.statusCode, 201, created.body);
    assert.match(String(created.headers['cache-control']), /no-store/);
    assert.match(String(created.headers.vary), /Cookie/i);
    const createdBody = created.json();
    assert.deepEqual(Object.keys(createdBody).sort(), ['accessKey', 'student']);
    assert.match(createdBody.student.login, /^u-[a-z0-9]{8}$/);
    assert.equal(createdBody.student.realName, 'Иван Иванович');
    assert.equal(createdBody.student.role, 'student');
    assert.match(createdBody.accessKey, /^[0-9A-Z]{4}(-[0-9A-Z]{4}){5}$/);
    assert.ok(!created.body.includes('passwordHash'));

    const studentId = createdBody.student.id;
    const login = createdBody.student.login;
    const accessKey = createdBody.accessKey;

    const row = app.db.prepare('SELECT * FROM users WHERE id = ?').get(studentId);
    assert.equal(row.login, login);
    assert.equal(row.display_name, login);
    assert.equal(row.role, 'student');
    assert.match(row.password_hash, /^key:[0-9a-f]{64}$/);
    assert.ok(!String(row.password_hash).includes(accessKey));
    const privRow = app.db.prepare('SELECT * FROM student_private WHERE student_id = ?').get(studentId);
    assert.ok(privRow && privRow.real_name_enc);
    assert.ok(!privRow.real_name_enc.includes('Иван'));
    assert.equal(decryptPrivateName(privRow.real_name_enc, PRIVATE_KEY, studentId), 'Иван Иванович');
    assert.throws(() => decryptPrivateName(privRow.real_name_enc, PRIVATE_KEY, 'other-student'));
    assert.ok(!dbBytesContain(dbPath, 'Иван Иванович'), 'открытое имя не должно быть в файлах БД');
    assert.ok(!dbBytesContain(dbPath, accessKey), 'ключ доступа не должен быть в файлах БД');

    // Ученик видит только случайный логин, нигде нет realName.
    const studentCookie = await loginStudent(app, accessKey);
    const me = await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: studentCookie } });
    assert.equal(me.statusCode, 200);
    assert.equal(me.json().login, login);
    assert.equal(me.json().displayName, login);
    assert.ok(!me.body.includes('realName'));
    assert.ok(!me.body.includes('Иван'));
    const topic = await app.inject({ method: 'GET', url: `/api/v1/topics/${SUBTOPIC_ID}`, headers: { cookie: studentCookie } });
    assert.ok(!topic.body.includes('realName'));
    assert.ok(!topic.body.includes('Иван'));

    // Список учеников: имя только здесь, ключа и хешей нет.
    const list = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/students?limit=10&offset=0',
      headers: { cookie: adminCookie },
    });
    assert.equal(list.statusCode, 200);
    assert.match(String(list.headers['cache-control']), /no-store/);
    assert.equal(list.json().total, 1);
    const listed = list.json().students[0];
    assert.equal(listed.id, studentId);
    assert.equal(listed.login, login);
    assert.equal(listed.realName, 'Иван Иванович');
    assert.ok(listed.lastSeenAt);
    assert.deepEqual(Object.keys(listed.progressSummary).sort(), [
      'correctAttempts',
      'lastAttemptAt',
      'score',
      'topicsStarted',
      'totalAttempts',
    ]);
    assert.equal(listed.progressSummary.totalAttempts, 0);
    assert.ok(!list.body.includes('passwordHash'));
    assert.ok(!list.body.includes(accessKey));

    // Ответ ученика и прогресс для админа.
    const answer = await app.inject({
      method: 'POST',
      url: '/api/v1/answer',
      payload: { subtopicId: SUBTOPIC_ID, taskId: bank.tasks[0].id, answer: correctAnswerFor(bank.tasks[0]) },
      headers: headers(studentCookie),
    });
    assert.equal(answer.statusCode, 200);
    const prog = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/students/${studentId}/progress?subtopicId=${SUBTOPIC_ID}`,
      headers: { cookie: adminCookie },
    });
    assert.equal(prog.statusCode, 200);
    assert.match(String(prog.headers['cache-control']), /no-store/);
    const progBody = prog.json();
    assert.equal(progBody.realName, 'Иван Иванович');
    assert.equal(progBody.login, login);
    assert.equal(progBody.stats.totalAttempts, 1);
    assert.equal(progBody.stats.tasksSolved, 1);
    assert.equal(progBody.lastAnswers[bank.tasks[0].id], correctAnswerFor(bank.tasks[0]));

    // Переименование: шифротекст меняется, старые/новые имена не лежат открыто.
    const renamed = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/students/${studentId}`,
      payload: { realName: 'Пётр Петров' },
      headers: headers(adminCookie),
    });
    assert.equal(renamed.statusCode, 200, renamed.body);
    assert.equal(renamed.json().student.realName, 'Пётр Петров');
    const newEnc = app.db.prepare('SELECT real_name_enc FROM student_private WHERE student_id = ?').get(studentId).real_name_enc;
    assert.notEqual(newEnc, privRow.real_name_enc);
    assert.equal(decryptPrivateName(newEnc, PRIVATE_KEY, studentId), 'Пётр Петров');
    assert.ok(!dbBytesContain(dbPath, 'Пётр Петров'));
    assert.ok(!dbBytesContain(dbPath, 'Иван Иванович'));

    // Блокировка + переименование одной транзакцией: сессии отзываются, имя меняется.
    const disabled = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/students/${studentId}`,
      payload: { realName: 'Иван Блокированный', disabled: true },
      headers: headers(adminCookie),
    });
    assert.equal(disabled.statusCode, 200);
    assert.ok(disabled.json().student.disabledAt);
    assert.equal(disabled.json().student.realName, 'Иван Блокированный');
    const encBlocked = app.db.prepare('SELECT real_name_enc FROM student_private WHERE student_id = ?').get(studentId).real_name_enc;
    assert.equal(decryptPrivateName(encBlocked, PRIVATE_KEY, studentId), 'Иван Блокированный');
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: studentCookie } })).statusCode, 401);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(studentId).c, 0);
    const loginDisabled = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: accessKey },
      headers: headers(),
    });
    assert.equal(loginDisabled.statusCode, 401);
    const enabled = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/students/${studentId}`,
      payload: { disabled: false },
      headers: headers(adminCookie),
    });
    assert.equal(enabled.statusCode, 200);
    assert.equal(enabled.json().student.disabledAt, null);
    const cookie2 = await loginStudent(app, accessKey);

    // Ротация ключа: старый ключ и сессии не работают, новый показывается один раз.
    const rotated = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/students/${studentId}/rotate-key`,
      payload: {},
      headers: headers(adminCookie),
    });
    assert.equal(rotated.statusCode, 200, rotated.body);
    const newKey = rotated.json().accessKey;
    assert.notEqual(newKey, accessKey);
    assert.match(newKey, /^[0-9A-Z]{4}(-[0-9A-Z]{4}){5}$/);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: cookie2 } })).statusCode, 401);
    const oldKeyLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/key',
      payload: { key: accessKey },
      headers: headers(),
    });
    assert.equal(oldKeyLogin.statusCode, 401);
    const newKeyCookie = await loginStudent(app, newKey);
    assert.ok(newKeyCookie);

    // Ошибки валидации и 404.
    assert.equal(
      (await app.inject({ method: 'POST', url: '/api/v1/admin/students', payload: { realName: '   ' }, headers: headers(adminCookie) })).statusCode,
      400
    );
    assert.equal(
      (await app.inject({ method: 'POST', url: '/api/v1/admin/students', payload: { realName: 'Имя', extra: 1 }, headers: headers(adminCookie) })).statusCode,
      400
    );
    assert.equal(
      (await app.inject({ method: 'POST', url: '/api/v1/admin/students', payload: { realName: '<b>X</b>' }, headers: headers(adminCookie) })).statusCode,
      400
    );
    assert.equal(
      (await app.inject({ method: 'PATCH', url: `/api/v1/admin/students/${studentId}`, payload: {}, headers: headers(adminCookie) })).statusCode,
      400
    );
    assert.equal(
      (await app.inject({ method: 'PATCH', url: '/api/v1/admin/students/unknown', payload: { disabled: true }, headers: headers(adminCookie) })).statusCode,
      404
    );
    assert.equal(
      (await app.inject({ method: 'GET', url: `/api/v1/admin/students?limit=0`, headers: { cookie: adminCookie } })).statusCode,
      400
    );
    assert.equal(
      (await app.inject({ method: 'GET', url: `/api/v1/admin/students/${studentId}/progress`, headers: { cookie: adminCookie } })).statusCode,
      400
    );
    assert.equal(
      (await app.inject({ method: 'GET', url: `/api/v1/admin/students/${studentId}/progress?subtopicId=unknown`, headers: { cookie: adminCookie } })).statusCode,
      404
    );

    // Удаление ученика: pending-уведомления отменяются, каскад, имя и попытки исчезают.
    app.repos.notifications.enqueue({
      type: 'topic_completed',
      studentId,
      payload: {
        studentId,
        login,
        subtopicId: SUBTOPIC_ID,
        score: 0,
        correctAttempts: 0,
        totalAttempts: 1,
      },
      createdAt: new Date().toISOString(),
    });
    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/students/${studentId}`,
      payload: {},
      headers: headers(adminCookie),
    });
    assert.equal(deleted.statusCode, 204);
    assert.equal(app.repos.users.findById(studentId), null);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM student_private WHERE student_id = ?').get(studentId).c, 0);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM attempts WHERE user_id = ?').get(studentId).c, 0);
    const cancelled = app.db.prepare('SELECT * FROM notifications').get();
    assert.equal(cancelled.status, 'failed');
    assert.equal(cancelled.last_error, 'student_deleted');
    const listAfter = await app.inject({ method: 'GET', url: '/api/v1/admin/students', headers: { cookie: adminCookie } });
    assert.equal(listAfter.json().total, 0);
    const delAgain = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/students/${studentId}`,
      payload: {},
      headers: headers(adminCookie),
    });
    assert.equal(delAgain.statusCode, 404);
    assert.ok(app.repos.users.findById(admin.id));
  } finally {
    await ref.cleanup();
  }
});

test('этап D: Telegram-воркер отправляет имя только владельцу, ретраит и не светит секреты', async () => {
  const TOKEN = '123456:TEST-SECRET-TOKEN';
  const CHAT_ID = '777001';
  const logs = [];
  const stream = {
    write(chunk) {
      logs.push(String(chunk));
    },
  };
  const calls = [];
  let mode = 'ok';
  const stubFetch = async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    if (mode === 'ok') {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    return { ok: false, status: 500, json: async () => ({ ok: false, description: 'fail' }) };
  };

  const ref = await makeApp(
    {
      PRIVATE_DATA_KEY: PRIVATE_KEY,
      TELEGRAM_BOT_TOKEN: TOKEN,
      TELEGRAM_ADMIN_CHAT_ID: CHAT_ID,
      TELEGRAM_NOTIFICATIONS_ENABLED: '1',
    },
    { appOptions: {}, loggerStream: stream, telegramFetch: stubFetch }
  );
  try {
    const { app } = ref;
    assert.equal(app.telegramWorker.isEnabled, true);
    await insertAdmin(app);
    const adminCookie = await loginAdmin(app);
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/students',
      payload: { realName: 'Анна Ученица' },
      headers: headers(adminCookie),
    });
    assert.equal(created.statusCode, 201, created.body);
    const student = created.json().student;
    const accessKey = created.json().accessKey;
    const studentCookie = await loginStudent(app, accessKey);

    for (const task of bank.tasks) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/answer',
        payload: { subtopicId: SUBTOPIC_ID, taskId: task.id, answer: correctAnswerFor(task) },
        headers: headers(studentCookie),
      });
      assert.equal(res.statusCode, 200, res.body);
    }
    const pending = app.db.prepare("SELECT * FROM notifications WHERE status = 'pending'").all();
    assert.equal(pending.length, 1);
    assert.ok(!pending[0].payload_json.includes('Анна Ученица'));
    assert.ok(!pending[0].payload_json.includes('realName'));

    const sent = await app.telegramWorker.processPending();
    assert.deepEqual(sent, { processed: 1, sent: 1, failed: 0, disabled: false });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `https://api.telegram.org/bot${TOKEN}/sendMessage`);
    assert.equal(calls[0].options.method, 'POST');
    assert.equal(calls[0].body.chat_id, CHAT_ID);
    assert.ok(calls[0].body.text.includes('Анна Ученица'));
    assert.ok(calls[0].body.text.includes('Неполные квадратные уравнения'));
    assert.ok(calls[0].body.text.includes('100'));
    const row = app.db.prepare('SELECT * FROM notifications').get();
    assert.equal(row.status, 'sent');
    assert.ok(row.sent_at);
    assert.equal((await app.telegramWorker.processPending()).processed, 0);

    // Ретрай: ошибка Telegram не валит воркер, сохраняется код ошибки без токена/имени.
    const payload = {
      studentId: student.id,
      login: student.login,
      subtopicId: SUBTOPIC_ID,
      score: 50,
      correctAttempts: 1,
      totalAttempts: 2,
    };
    app.repos.notifications.enqueue({
      type: 'topic_completed',
      studentId: student.id,
      payload,
      createdAt: new Date().toISOString(),
    });
    mode = 'fail';
    const failedOnce = await app.telegramWorker.processPending();
    assert.deepEqual(failedOnce, { processed: 1, sent: 0, failed: 1, disabled: false });
    let retryRow = app.db.prepare("SELECT * FROM notifications WHERE status = 'pending'").get();
    assert.equal(retryRow.attempts, 1);
    assert.equal(retryRow.last_error, 'telegram_http_500');
    assert.ok(!retryRow.last_error.includes(TOKEN));
    assert.ok(!retryRow.last_error.includes('Анна'));

    mode = 'ok';
    const retried = await app.telegramWorker.processPending();
    assert.deepEqual(retried, { processed: 1, sent: 1, failed: 0, disabled: false });
    assert.equal(app.db.prepare("SELECT status FROM notifications WHERE id = ?").get(retryRow.id).status, 'sent');

    // Исчерпание попыток: после 5 ошибок статус failed, больше не отправляем.
    app.repos.notifications.enqueue({
      type: 'topic_completed',
      studentId: student.id,
      payload,
      createdAt: new Date().toISOString(),
    });
    mode = 'fail';
    for (let i = 0; i < 5; i++) {
      await app.telegramWorker.processPending();
    }
    const failedRow = app.db.prepare("SELECT * FROM notifications WHERE status = 'failed'").get();
    assert.ok(failedRow);
    assert.equal(failedRow.attempts, 5);
    assert.equal(failedRow.last_error, 'telegram_http_500');
    const callsBefore = calls.length;
    assert.equal((await app.telegramWorker.processPending()).processed, 0);
    assert.equal(calls.length, callsBefore);

    // Логи не содержат ключ, пароль, токен бота и настоящее имя.
    const allLogs = logs.join('\n');
    assert.ok(allLogs.length > 0);
    assert.ok(allLogs.includes('telegram_sent'));
    assert.ok(allLogs.includes('student_created'));
    assert.ok(!allLogs.includes(TOKEN));
    assert.ok(!allLogs.includes(accessKey));
    assert.ok(!allLogs.includes(ADMIN_PASSWORD));
    assert.ok(!allLogs.includes('Анна Ученица'));
  } finally {
    await ref.cleanup();
  }
});

test('этап D: Telegram-воркер — параллельный вызов, stop() с abort и сетевая ошибка', async () => {
  let calls = 0;
  let finishFetch = null;
  const hangingFetch = (url, options) =>
    new Promise((resolve, reject) => {
      calls += 1;
      finishFetch = resolve;
      options.signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
  const ref = await makeApp(
    {
      PRIVATE_DATA_KEY: PRIVATE_KEY,
      TELEGRAM_BOT_TOKEN: 'tok',
      TELEGRAM_ADMIN_CHAT_ID: '55',
      TELEGRAM_NOTIFICATIONS_ENABLED: '1',
    },
    { telegramFetch: hangingFetch }
  );
  try {
    const payload = { login: 'u-slow0001', subtopicId: SUBTOPIC_ID, score: 20, correctAttempts: 1, totalAttempts: 5 };
    ref.app.repos.notifications.enqueue({ type: 'topic_completed', studentId: null, payload, createdAt: new Date().toISOString() });
    const first = ref.app.telegramWorker.processPending();
    for (let i = 0; i < 50 && calls === 0; i++) await new Promise((r) => setImmediate(r));
    assert.equal(calls, 1);
    const second = await ref.app.telegramWorker.processPending();
    assert.deepEqual(second, { processed: 0, sent: 0, failed: 0, skipped: true });
    // stop() обрывает активный fetch и дожидается завершения до закрытия БД.
    await ref.app.telegramWorker.stop();
    const firstResult = await first;
    assert.deepEqual(firstResult, { processed: 1, sent: 0, failed: 1, disabled: false });
    const row = ref.app.db.prepare('SELECT * FROM notifications').get();
    assert.equal(row.status, 'pending');
    assert.equal(row.attempts, 1);
    assert.equal(row.last_error, 'telegram_network_error');
    assert.ok(typeof finishFetch === 'function');
  } finally {
    await ref.cleanup();
  }

  const netRef = await makeApp(
    {
      PRIVATE_DATA_KEY: PRIVATE_KEY,
      TELEGRAM_BOT_TOKEN: 'tok',
      TELEGRAM_ADMIN_CHAT_ID: '55',
      TELEGRAM_NOTIFICATIONS_ENABLED: '1',
    },
    {
      telegramFetch: async () => {
        throw new Error('network down');
      },
    }
  );
  try {
    const payload = { login: 'u-net00001', subtopicId: SUBTOPIC_ID, score: 20, correctAttempts: 1, totalAttempts: 5 };
    netRef.app.repos.notifications.enqueue({ type: 'topic_completed', studentId: null, payload, createdAt: new Date().toISOString() });
    const res = await netRef.app.telegramWorker.processPending();
    assert.deepEqual(res, { processed: 1, sent: 0, failed: 1, disabled: false });
    const row = netRef.app.db.prepare('SELECT * FROM notifications').get();
    assert.equal(row.last_error, 'telegram_network_error');
    assert.equal(row.attempts, 1);
    assert.ok(!row.last_error.includes('tok'));
  } finally {
    await netRef.cleanup();
  }
});

test('этап D: Telegram-воркер отключён без env и не падает без имени (fallback на логин)', async () => {
  let called = 0;
  const disabledRef = await makeApp(
    {},
    {
      telegramFetch: async () => {
        called += 1;
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    }
  );
  try {
    assert.equal(disabledRef.app.telegramWorker.isEnabled, false);
    const res = await disabledRef.app.telegramWorker.processPending();
    assert.equal(res.disabled, true);
    assert.equal(called, 0);
  } finally {
    await disabledRef.cleanup();
  }

  const calls = [];
  const ref = await makeApp(
    {
      PRIVATE_DATA_KEY: PRIVATE_KEY,
      TELEGRAM_BOT_TOKEN: 'tok',
      TELEGRAM_ADMIN_CHAT_ID: '42',
      TELEGRAM_NOTIFICATIONS_ENABLED: '1',
    },
    {
      telegramFetch: async (url, options) => {
        calls.push(JSON.parse(options.body));
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      },
    }
  );
  try {
    ref.app.repos.notifications.enqueue({
      type: 'topic_completed',
      studentId: null,
      payload: { login: 'u-ghost01', subtopicId: SUBTOPIC_ID, score: 10, correctAttempts: 1, totalAttempts: 10 },
      createdAt: new Date().toISOString(),
    });
    const res = await ref.app.telegramWorker.processPending();
    assert.equal(res.sent, 1);
    assert.equal(calls[0].chat_id, '42');
    assert.ok(calls[0].text.includes('u-ghost01'));
    assert.ok(!calls[0].text.includes('undefined'));
  } finally {
    await ref.cleanup();
  }
});
