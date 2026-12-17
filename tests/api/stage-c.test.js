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
const { hashAccessKey, generateId } = require('../../server/security/keys');

const ROOT = path.resolve(__dirname, '..', '..');
const SITE_DIR = path.join(ROOT, 'site');
const content = loadContent({ siteDir: SITE_DIR });
const ORIGIN = 'http://127.0.0.1:3000';
const SUBTOPIC_ID = 'math-8-uravneniya-i-sistemy-t01-s01';
const KEY_A = 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ23';
const KEY_B = 'WXYZ-WXYZ-WXYZ-WXYZ-WXYZ-WXYZ';
const bank = content.banks.get(SUBTOPIC_ID);

function makeTempDir(prefix = 'trener-stage-c-') {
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

async function makeApp(extraEnv = {}, now) {
  const dir = makeTempDir();
  const config = loadConfig(baseEnv(dir, extraEnv));
  const app = await buildApp({
    config,
    content,
    appOptions: { logger: false },
    now,
  });
  return {
    app,
    config,
    dir,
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
  const found = list.find((c) => c.startsWith('trener_sid='));
  return found ? found.split(';')[0] : null;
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

async function loginKey(app, key) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/key',
    payload: { key },
    headers: { origin: ORIGIN },
  });
  assert.equal(res.statusCode, 200, res.body);
  return cookieFrom(res);
}

function correctAnswerFor(task) {
  const roots = task.answer;
  if (!roots || roots.length === 0) return 'нет корней';
  return roots.join('; ');
}

test('этап C: персональный ответ, прогресс, изоляция и отсутствие ответов/решений в API', async () => {
  const { app, cleanup } = await makeApp();
  try {
    const userA = insertStudent(app, KEY_A, 'u-alpha001');
    insertStudent(app, KEY_B, 'u-beta0002');
    const cookieA = await loginKey(app, KEY_A);
    const cookieB = await loginKey(app, KEY_B);
    assert.ok(cookieA && cookieB);

    const guestSession = await app.inject({ method: 'GET', url: '/api/v1/auth/session' });
    assert.equal(guestSession.statusCode, 200);
    assert.deepEqual(guestSession.json(), { user: null });
    const sessionA = await app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { cookie: cookieA } });
    assert.equal(sessionA.statusCode, 200);
    assert.equal(sessionA.json().user.login, 'u-alpha001');
    assert.ok(!('realName' in sessionA.json().user));
    const badSession = await app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { cookie: 'trener_sid=bogus' } });
    assert.equal(badSession.statusCode, 200);
    assert.deepEqual(badSession.json(), { user: null });

    const anon = await app.inject({
      method: 'POST',
      url: '/api/v1/answer',
      payload: { subtopicId: SUBTOPIC_ID, taskId: bank.tasks[0].id, answer: '1' },
      headers: { origin: ORIGIN },
    });
    assert.equal(anon.statusCode, 401);
    const anonMe = await app.inject({ method: 'GET', url: `/api/v1/me/topics/${SUBTOPIC_ID}` });
    assert.equal(anonMe.statusCode, 401);

    const task1 = bank.tasks[0];
    const task2 = bank.tasks[1];
    const right = correctAnswerFor(task1);
    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/answer',
      payload: { subtopicId: SUBTOPIC_ID, taskId: task1.id, answer: right },
      headers: headers(cookieA),
    });
    assert.equal(first.statusCode, 200, first.body);
    const body = first.json();
    assert.deepEqual(Object.keys(body).sort(), ['correct', 'progress', 'reason', 'stats', 'taskId']);
    assert.equal(body.taskId, task1.id);
    assert.equal(body.correct, true);
    assert.equal(body.reason, null);
    assert.equal(body.stats.score, 100);
    assert.equal(body.stats.totalAttempts, 1);
    assert.equal(body.stats.correctAttempts, 1);
    assert.equal(body.stats.tasksSolved, 1);
    assert.equal(body.stats.tasksInBank, 15);
    assert.equal(Object.keys(body.progress).length, 15);
    assert.deepEqual(body.progress[task1.id], { attempts: 1, correct: 1, lastCorrect: true });
    assert.ok(!first.body.includes('"solution"'));
    assert.ok(!first.body.includes('"answer"'));
    assert.ok(!first.body.includes('answer_display'));
    for (const task of bank.tasks) {
      assert.ok(!first.body.includes(task.solution), 'решение не утекает в ответе');
    }
    assert.match(String(first.headers['cache-control']), /no-store/);
    assert.match(String(first.headers.vary), /Cookie/i);

    const wrong = await app.inject({
      method: 'POST',
      url: '/api/v1/answer',
      payload: { subtopicId: SUBTOPIC_ID, taskId: task1.id, answer: '999' },
      headers: headers(cookieA),
    });
    assert.equal(wrong.statusCode, 200);
    assert.equal(wrong.json().correct, false);
    assert.equal(wrong.json().reason, 'wrong');
    assert.equal(wrong.json().stats.totalAttempts, 2);
    assert.equal(wrong.json().stats.correctAttempts, 1);
    assert.equal(wrong.json().stats.score, 50);
    assert.equal(wrong.json().progress[task1.id].lastCorrect, false);

    const unparseable = await app.inject({
      method: 'POST',
      url: '/api/v1/answer',
      payload: { subtopicId: SUBTOPIC_ID, taskId: task1.id, answer: 'abc' },
      headers: headers(cookieA),
    });
    assert.equal(unparseable.json().reason, 'unparseable');

    const empty = await app.inject({
      method: 'POST',
      url: '/api/v1/answer',
      payload: { subtopicId: SUBTOPIC_ID, taskId: task1.id, answer: '   ' },
      headers: headers(cookieA),
    });
    assert.equal(empty.json().reason, 'empty');

    const topicMe = await app.inject({
      method: 'GET',
      url: `/api/v1/me/topics/${SUBTOPIC_ID}`,
      headers: { cookie: cookieA },
    });
    assert.equal(topicMe.statusCode, 200);
    assert.deepEqual(Object.keys(topicMe.json()).sort(), ['lastAnswers', 'progress', 'stats']);
    assert.equal(topicMe.json().stats.totalAttempts, 4);
    assert.equal(topicMe.json().lastAnswers[task1.id], '   ');
    assert.match(String(topicMe.headers['cache-control']), /no-store/);
    assert.match(String(topicMe.headers.vary), /Cookie/i);

    // Второй ученик не видит прогресс первого.
    const other = await app.inject({
      method: 'GET',
      url: `/api/v1/me/topics/${SUBTOPIC_ID}`,
      headers: { cookie: cookieB },
    });
    assert.equal(other.statusCode, 200);
    assert.equal(other.json().stats.totalAttempts, 0);
    assert.equal(other.json().stats.tasksSolved, 0);
    assert.deepEqual(other.json().lastAnswers, {});

    const answerB = await app.inject({
      method: 'POST',
      url: '/api/v1/answer',
      payload: { subtopicId: SUBTOPIC_ID, taskId: task2.id, answer: correctAnswerFor(task2) },
      headers: headers(cookieB),
    });
    assert.equal(answerB.statusCode, 200);
    assert.equal(answerB.json().stats.totalAttempts, 1);
    const stillA = await app.inject({
      method: 'GET',
      url: `/api/v1/me/topics/${SUBTOPIC_ID}`,
      headers: { cookie: cookieA },
    });
    assert.equal(stillA.json().stats.totalAttempts, 4);

    // Неизвестные task_id из старых попыток не раздувают статистику.
    app.db
      .prepare(
        'INSERT INTO attempts (user_id, subtopic_id, task_id, answer, correct, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(userA.id, SUBTOPIC_ID, 'old-removed-task', '1', 1, new Date().toISOString());
    const filtered = await app.inject({
      method: 'GET',
      url: `/api/v1/me/topics/${SUBTOPIC_ID}`,
      headers: { cookie: cookieA },
    });
    assert.equal(filtered.json().stats.totalAttempts, 4);
    assert.equal(filtered.json().stats.tasksSolved, 1);
    assert.equal(Object.keys(filtered.json().progress).length, 15);

    // Валидация и ошибки.
    const extra = await app.inject({
      method: 'POST',
      url: '/api/v1/answer',
      payload: { subtopicId: SUBTOPIC_ID, taskId: task1.id, answer: '1', extra: true },
      headers: headers(cookieA),
    });
    assert.equal(extra.statusCode, 400);
    assert.equal(extra.json().error.code, 'VALIDATION_ERROR');

    const tooLongAnswer = await app.inject({
      method: 'POST',
      url: '/api/v1/answer',
      payload: { subtopicId: SUBTOPIC_ID, taskId: task1.id, answer: '1'.repeat(301) },
      headers: headers(cookieA),
    });
    assert.equal(tooLongAnswer.statusCode, 400);

    const bigBody = await app.inject({
      method: 'POST',
      url: '/api/v1/answer',
      payload: { subtopicId: SUBTOPIC_ID, taskId: task1.id, answer: '1'.repeat(300), pad: 'x'.repeat(3000) },
      headers: headers(cookieA),
    });
    assert.equal(bigBody.statusCode, 413);
    assert.equal(bigBody.json().error.code, 'PAYLOAD_TOO_LARGE');

    const noTopic = await app.inject({
      method: 'POST',
      url: '/api/v1/answer',
      payload: { subtopicId: 'nope', taskId: task1.id, answer: '1' },
      headers: headers(cookieA),
    });
    assert.equal(noTopic.statusCode, 404);
    assert.equal(noTopic.json().error.code, 'TOPIC_NOT_FOUND');

    const noTask = await app.inject({
      method: 'POST',
      url: '/api/v1/answer',
      payload: { subtopicId: SUBTOPIC_ID, taskId: 'nope', answer: '1' },
      headers: headers(cookieA),
    });
    assert.equal(noTask.statusCode, 404);
    assert.equal(noTask.json().error.code, 'TASK_NOT_FOUND');

    // Контент темы по-прежнему без прогресса/ответов.
    const topic = await app.inject({ method: 'GET', url: `/api/v1/topics/${SUBTOPIC_ID}` });
    assert.equal(topic.statusCode, 200);
    assert.deepEqual(Object.keys(topic.json()).sort(), ['tasks', 'topic']);
    assert.ok(!topic.body.includes('"answer"'));
    assert.ok(!topic.body.includes('"solution"'));
  } finally {
    await cleanup();
  }
});

test('этап C: гость — проверка без БД и без утечек, rate limit по IP', async () => {
  let nowMs = Date.parse('2026-12-18T10:00:00.000Z');
  const clock = () => new Date(nowMs);
  const { app, cleanup } = await makeApp({ RATE_LIMIT_GUEST_IP: '2' }, clock);
  try {
    const task1 = bank.tasks[0];
    const guest = (payload, extra = {}) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/guest/answer',
        payload,
        headers: { origin: ORIGIN, ...extra },
      });

    const ok = await guest({ subtopicId: SUBTOPIC_ID, taskId: task1.id, answer: correctAnswerFor(task1) });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.deepEqual(Object.keys(ok.json()).sort(), ['correct', 'reason', 'taskId']);
    assert.equal(ok.json().correct, true);
    assert.equal(ok.json().reason, null);
    assert.ok(!ok.body.includes('"answer"'));
    assert.ok(!ok.body.includes('"solution"'));
    assert.ok(!ok.body.includes('stats'));
    assert.ok(!ok.body.includes('progress'));

    const wrong = await guest({ subtopicId: SUBTOPIC_ID, taskId: task1.id, answer: '0' });
    assert.equal(wrong.statusCode, 200);
    assert.equal(wrong.json().correct, false);
    assert.equal(wrong.json().reason, 'wrong');

    const limited = await guest({ subtopicId: SUBTOPIC_ID, taskId: task1.id, answer: '0' });
    assert.equal(limited.statusCode, 429);
    assert.equal(limited.json().error.code, 'RATE_LIMITED');
    assert.match(String(limited.headers['retry-after']), /^\d+$/);
    assert.ok(!limited.body.includes('solution'));

    nowMs += 60 * 1000 + 1;
    const unparseable = await guest({ subtopicId: SUBTOPIC_ID, taskId: task1.id, answer: 'abc' });
    assert.equal(unparseable.statusCode, 200);
    assert.equal(unparseable.json().reason, 'unparseable');

    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM attempts').get().c, 0);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM notifications').get().c, 0);

    const noOrigin = await app.inject({
      method: 'POST',
      url: '/api/v1/guest/answer',
      payload: { subtopicId: SUBTOPIC_ID, taskId: task1.id, answer: '1' },
    });
    assert.equal(noOrigin.statusCode, 403);

    const bad = await guest({ subtopicId: SUBTOPIC_ID, taskId: task1.id, answer: '1', role: 'admin' });
    assert.equal(bad.statusCode, 400);
  } finally {
    await cleanup();
  }
});

test('этап C: /api/v1/auth/session — гость, невалидная cookie, disabled и expired', async () => {
  let now = new Date('2026-12-18T10:00:00.000Z');
  const clock = () => new Date(now.getTime());
  const { app, cleanup } = await makeApp({ SESSION_IDLE_DAYS: '1', SESSION_ABSOLUTE_DAYS: '2' }, clock);
  try {
    const student = insertStudent(app, KEY_A, 'u-session1');
    const guest = await app.inject({ method: 'GET', url: '/api/v1/auth/session' });
    assert.equal(guest.statusCode, 200);
    assert.deepEqual(guest.json(), { user: null });
    assert.equal(guest.headers['set-cookie'], undefined);
    assert.match(String(guest.headers['cache-control']), /no-store/);
    assert.match(String(guest.headers.vary), /Cookie/i);

    const bad = await app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { cookie: 'trener_sid=bogus' } });
    assert.equal(bad.statusCode, 200);
    assert.deepEqual(bad.json(), { user: null });
    const badCookie = Array.isArray(bad.headers['set-cookie']) ? bad.headers['set-cookie'][0] : bad.headers['set-cookie'];
    assert.match(String(badCookie), /^trener_sid=;/);
    assert.match(String(bad.headers['cache-control']), /no-store/);
    assert.match(String(bad.headers.vary), /Cookie/i);

    const cookie = await loginKey(app, KEY_A);
    const ok = await app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { cookie } });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().user.login, 'u-session1');
    assert.deepEqual(Object.keys(ok.json().user).sort(), ['displayName', 'id', 'login', 'role']);
    assert.ok(ok.headers['set-cookie'], 'активная сессия продлевается cookie');

    // Отключение проактивно удаляет сессии: session сразу возвращает null.
    app.repos.users.setDisabledAt(student.id, now.toISOString());
    const afterDisable = await app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { cookie } });
    assert.equal(afterDisable.statusCode, 200);
    assert.deepEqual(afterDisable.json(), { user: null });
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM sessions').get().c, 0);

    // Истечение idle-срока: cookie очищается, сессия удаляется.
    app.repos.users.setDisabledAt(student.id, null);
    const cookie2 = await loginKey(app, KEY_A);
    now = new Date(now.getTime() + 25 * 60 * 60 * 1000);
    const expired = await app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { cookie: cookie2 } });
    assert.equal(expired.statusCode, 200);
    assert.deepEqual(expired.json(), { user: null });
    assert.ok(expired.headers['set-cookie']);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM sessions').get().c, 0);
  } finally {
    await cleanup();
  }
});

test('этап C: outbox запрещает приватные имена в payload и повторное событие темы', async () => {
  const { app, cleanup } = await makeApp();
  try {
    const nowIso = new Date().toISOString();
    for (const payload of [
      { realName: 'Иван' },
      { nested: { realName: 'Иван' } },
      { Real_Name: 'Иван' },
      { fullName: 'Иван' },
      { data: [{ FULLNAME: 'Иван' }] },
    ]) {
      assert.throws(
        () => app.repos.notifications.enqueue({ type: 'topic_completed', studentId: null, payload, createdAt: nowIso }),
        /приватное имя/
      );
    }
    const id = app.repos.notifications.enqueue({
      type: 'topic_completed',
      studentId: null,
      payload: { login: 'u-ok', subtopicId: SUBTOPIC_ID },
      createdAt: nowIso,
    });
    assert.ok(id > 0);
    assert.equal(app.repos.notifications.hasTopicCompleted('u-none', SUBTOPIC_ID), false);
    app.repos.users.create({
      id: 'u-1',
      login: 'u-outbox01',
      displayName: 'u-outbox01',
      role: 'student',
      passwordHash: 'key:test-outbox',
      createdAt: nowIso,
    });
    app.repos.notifications.enqueue({
      type: 'topic_completed',
      studentId: 'u-1',
      payload: { login: 'u-outbox01', subtopicId: SUBTOPIC_ID },
      createdAt: nowIso,
    });
    assert.equal(app.repos.notifications.hasTopicCompleted('u-1', SUBTOPIC_ID), true);
    assert.equal(app.repos.notifications.hasTopicCompleted('u-1', 'other-topic'), false);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM notifications').get().c, 2);
  } finally {
    await cleanup();
  }
});

test('этап C: гостевой rate limit не обходится XFF при TRUST_PROXY=0 и расходуется до валидации', async () => {
  const payload = { subtopicId: SUBTOPIC_ID, taskId: bank.tasks[0].id, answer: '1' };
  const plain = await makeApp({ RATE_LIMIT_GUEST_IP: '1', TRUST_PROXY: '0' });
  try {
    const send = (body, xff) =>
      plain.app.inject({
        method: 'POST',
        url: '/api/v1/guest/answer',
        payload: body,
        headers: { origin: ORIGIN, 'x-forwarded-for': xff },
      });
    const r1 = await send(payload, '203.0.113.1');
    assert.equal(r1.statusCode, 200);
    const r2 = await send(payload, '203.0.113.2');
    assert.equal(r2.statusCode, 429);
    assert.equal(r2.json().error.code, 'RATE_LIMITED');
  } finally {
    await plain.cleanup();
  }

  const proxied = await makeApp({ RATE_LIMIT_GUEST_IP: '1', TRUST_PROXY: '127.0.0.1' });
  try {
    const send = (body, xff) =>
      proxied.app.inject({
        method: 'POST',
        url: '/api/v1/guest/answer',
        payload: body,
        headers: { origin: ORIGIN, 'x-forwarded-for': xff },
      });
    assert.equal((await send(payload, '203.0.113.1')).statusCode, 200);
    assert.equal((await send(payload, '203.0.113.1')).statusCode, 429);
    assert.equal((await send(payload, '203.0.113.2')).statusCode, 200);
  } finally {
    await proxied.cleanup();
  }

  const invalidCounts = await makeApp({ RATE_LIMIT_GUEST_IP: '1' });
  try {
    const bad = await invalidCounts.app.inject({
      method: 'POST',
      url: '/api/v1/guest/answer',
      payload: { subtopicId: '', taskId: '', answer: 'x' },
      headers: { origin: ORIGIN },
    });
    assert.equal(bad.statusCode, 400);
    const next = await invalidCounts.app.inject({
      method: 'POST',
      url: '/api/v1/guest/answer',
      payload,
      headers: { origin: ORIGIN },
    });
    assert.equal(next.statusCode, 429);
  } finally {
    await invalidCounts.cleanup();
  }
});

test('этап C: rate limit ответов ученика и завершение темы создаёт одно уведомление в outbox', async () => {
  const { app, cleanup } = await makeApp({ RATE_LIMIT_ANSWER_USER: '100' });
  try {
    const student = insertStudent(app, KEY_A, 'u-finisher1');
    const cookie = await loginKey(app, KEY_A);
    for (let i = 0; i < bank.tasks.length; i++) {
      const task = bank.tasks[i];
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/answer',
        payload: { subtopicId: SUBTOPIC_ID, taskId: task.id, answer: correctAnswerFor(task) },
        headers: headers(cookie),
      });
      assert.equal(res.statusCode, 200, `task ${i + 1}: ${res.body}`);
    }
    const rows = app.db.prepare('SELECT * FROM notifications').all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].type, 'topic_completed');
    assert.equal(rows[0].status, 'pending');
    assert.equal(rows[0].student_id, student.id);
    const payload = JSON.parse(rows[0].payload_json);
    assert.deepEqual(Object.keys(payload).sort(), [
      'correctAttempts',
      'login',
      'score',
      'studentId',
      'subtopicId',
      'totalAttempts',
    ]);
    assert.equal(payload.login, 'u-finisher1');
    assert.equal(payload.score, 100);
    assert.equal(payload.totalAttempts, 15);
    assert.ok(!rows[0].payload_json.includes('realName'));

    // Дополнительный ответ после завершения не создаёт второе уведомление.
    const extra = await app.inject({
      method: 'POST',
      url: '/api/v1/answer',
      payload: { subtopicId: SUBTOPIC_ID, taskId: bank.tasks[0].id, answer: '999' },
      headers: headers(cookie),
    });
    assert.equal(extra.statusCode, 200);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM notifications').get().c, 1);

    // Самоудаление ученика отменяет его pending-уведомления.
    const delSelf = await app.inject({
      method: 'DELETE',
      url: '/api/v1/me',
      payload: { key: KEY_A },
      headers: headers(cookie),
    });
    assert.equal(delSelf.statusCode, 204);
    const cancelled = app.db.prepare('SELECT status, last_error FROM notifications').get();
    assert.equal(cancelled.status, 'failed');
    assert.equal(cancelled.last_error, 'student_deleted');
  } finally {
    await cleanup();
  }

  const limited = await makeApp({ RATE_LIMIT_ANSWER_USER: '1' });
  try {
    insertStudent(limited.app, KEY_A, 'u-limiter01');
    const cookie = await loginKey(limited.app, KEY_A);
    const payload = { subtopicId: SUBTOPIC_ID, taskId: bank.tasks[0].id, answer: '1' };
    const r1 = await limited.app.inject({ method: 'POST', url: '/api/v1/answer', payload, headers: headers(cookie) });
    assert.equal(r1.statusCode, 200);
    const r2 = await limited.app.inject({ method: 'POST', url: '/api/v1/answer', payload, headers: headers(cookie) });
    assert.equal(r2.statusCode, 429);
    assert.equal(r2.json().error.code, 'RATE_LIMITED');
    assert.match(String(r2.headers['retry-after']), /^\d+$/);
  } finally {
    await limited.cleanup();
  }
});
