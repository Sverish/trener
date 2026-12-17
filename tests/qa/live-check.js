'use strict';

/**
 * Проверка уже запущенного сервера (по умолчанию http://127.0.0.1:3000) через публичный API v1.
 * Не входит в `node --test tests/qa/*.test.js` — запускается вручную:
 *   node tests/qa/live-check.js
 * или с другим портом:
 *   set PORT=3001 && node tests/qa/live-check.js
 *
 * Гостевые ответы не пишут в БД, поэтому скрипт не оставляет прогресс на сервере.
 */

const { SUBTOPIC_ID, loadBank, request } = require('./helpers');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';

function check(condition, message) {
  if (!condition) throw new Error(`ПРОВАЛ: ${message}`);
}

async function main() {
  const bank = loadBank();
  const base = `http://${HOST}:${PORT}`;
  console.log(`Проверка живого сервера: ${base}`);

  const health = await request(PORT, 'GET', '/api/v1/health');
  check(health.status === 200 && health.json && health.json.ok === true, 'GET /api/v1/health');
  console.log('  OK  GET /api/v1/health');

  const ready = await request(PORT, 'GET', '/api/v1/ready');
  check(ready.status === 200 && ready.json && ready.json.ok === true, 'GET /api/v1/ready');
  console.log('  OK  GET /api/v1/ready');

  const index = await request(PORT, 'GET', '/');
  check(index.status === 200 && index.text.includes('Тренажёр'), 'GET /');
  const css = await request(PORT, 'GET', '/css/styles.css');
  check(css.status === 200 && /text\/css/.test(css.headers['content-type']), 'GET /css/styles.css');
  const js = await request(PORT, 'GET', '/js/app.js');
  check(js.status === 200 && /javascript/.test(js.headers['content-type']), 'GET /js/app.js');
  console.log('  OK  статика: /, /css/styles.css, /js/app.js');

  for (const trav of ['/..%2fpackage.json', '/data/catalog.json', '/data/math/8/algebra/uravneniya-i-sistemy.json']) {
    const blocked = await request(PORT, 'GET', trav);
    check(blocked.status === 404 && !blocked.text.includes('"name": "trener"'), `доступ запрещён: ${trav}`);
  }
  console.log('  OK  path traversal и /data/** заблокированы (404)');

  const catalog = await request(PORT, 'GET', '/api/v1/catalog');
  check(catalog.status === 200 && Array.isArray(catalog.json.subjects), 'GET /api/v1/catalog');
  console.log('  OK  GET /api/v1/catalog');

  const topic = await request(PORT, 'GET', `/api/v1/topics/${encodeURIComponent(SUBTOPIC_ID)}`);
  check(topic.status === 200, 'GET /api/v1/topics/:id');
  check(topic.json.tasks.length === 15, `ожидалось 15 заданий, получено ${topic.json.tasks.length}`);
  check(
    topic.json.tasks.every((t) => !('answer' in t) && !('solution' in t) && !('answer_display' in t)),
    'GET темы не раскрывает answer/solution'
  );
  check(!('stats' in topic.json) && !('progress' in topic.json), 'публичная тема без персонального прогресса');
  console.log('  OK  GET /api/v1/topics/:id — 15 заданий, ответы скрыты, без прогресса');

  const session = await request(PORT, 'GET', '/api/v1/auth/session');
  check(session.status === 200 && session.json && session.json.user === null, 'GET /api/v1/auth/session (гость)');
  console.log('  OK  GET /api/v1/auth/session — гость');

  const first = bank.tasks[0];
  const right = await request(PORT, 'POST', '/api/v1/guest/answer', {
    subtopicId: SUBTOPIC_ID,
    taskId: first.id,
    answer: first.answer_display,
  });
  check(right.status === 200 && right.json.correct === true && right.json.taskId === first.id, 'гостевой верный ответ');
  check(
    deepKeys(right.json).sort().join(',') === 'correct,reason,taskId',
    'гостевой ответ содержит только taskId/correct/reason'
  );

  const noRoots = bank.tasks.find((t) => t.answer.length === 0) || first;
  const wrong = await request(PORT, 'POST', '/api/v1/guest/answer', {
    subtopicId: SUBTOPIC_ID,
    taskId: noRoots.id,
    answer: noRoots.answer.length ? '0' : '1',
  });
  check(wrong.status === 200 && wrong.json.correct === false, 'гостевой неверный ответ отклонён');
  check(!('correctAnswer' in right.json) && !('solution' in right.json), 'гостевой ответ без correctAnswer/solution');
  console.log('  OK  POST /api/v1/guest/answer — верно/неверно, без записи и без утечек');
  console.log('Все проверки живого сервера пройдены.');
}

function deepKeys(value) {
  return value && typeof value === 'object' ? Object.keys(value) : [];
}

main().catch((err) => {
  console.error(err.message || err);
  process.exitCode = 1;
});
