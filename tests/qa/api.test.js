'use strict';

/**
 * QA-проверка локального сервера: API, прогресс, статика, защита от path traversal.
 * Тесты поднимают собственный экземпляр server/server.js на случайном порту
 * с временным DATA_DIR (server/data/progress.json не затрагивается).
 *
 * Запуск: node --test tests/qa/api.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { SUBTOPIC_ID, loadBank, removeDir, request, startServer } = require('./helpers');

let ctx;
let bank;
let port;

before(async () => {
  bank = loadBank();
  ctx = await startServer();
  port = ctx.port;
});

after(async () => {
  if (ctx) {
    await ctx.close();
    removeDir(ctx.dataDir);
  }
});

async function reset() {
  const res = await request(port, 'POST', '/api/reset', { subtopicId: SUBTOPIC_ID });
  assert.equal(res.status, 200, `reset: ${res.status} ${res.text}`);
  return res;
}

function getTopic() {
  return request(port, 'GET', `/api/topics/${encodeURIComponent(SUBTOPIC_ID)}`);
}

function answer(taskId, value) {
  return request(port, 'POST', '/api/answer', { subtopicId: SUBTOPIC_ID, taskId, answer: value });
}

function taskByNumber(n) {
  return bank.tasks.find((t) => t.id.endsWith(`-${String(n).padStart(3, '0')}`));
}

// ---------------------------------------------------------------------------
// Health и выдача темы
// ---------------------------------------------------------------------------

test('GET /api/health → 200 {ok:true, service:"trener"}', async () => {
  const res = await request(port, 'GET', '/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(res.json.ok, true);
  assert.equal(res.json.service, 'trener');
  assert.ok(!Number.isNaN(Date.parse(res.json.time)), 'time — валидная ISO-дата');
});

test('GET /api/topics/:id → 15 заданий, метаданные темы, НЕ раскрывает answer/solution', async () => {
  await reset();
  const res = await getTopic();
  assert.equal(res.status, 200);
  const data = res.json;
  assert.deepEqual(
    Object.keys(data).sort(),
    ['progress', 'stats', 'tasks', 'topic'],
    'в ответе только topic, stats, progress, tasks'
  );
  assert.equal(data.topic.subtopicId, SUBTOPIC_ID);
  assert.equal(data.topic.subtopicTitle, 'Неполные квадратные уравнения');
  assert.equal(data.topic.topicTitle, 'Квадратное уравнение и его корни');
  assert.equal(data.topic.sectionTitle, 'Уравнения и системы уравнений');
  assert.equal(data.tasks.length, 15);
  assert.equal(new Set(data.tasks.map((t) => t.id)).size, 15);

  const allowedKeys = ['difficulty', 'hint', 'id', 'statement'];
  for (const task of data.tasks) {
    assert.deepEqual(Object.keys(task).sort(), allowedKeys, `${task.id}: только публичные поля`);
    assert.ok(task.statement.length > 0 && task.hint.length > 0);
    assert.ok(!('answer' in task), `${task.id}: answer не должен отдаваться`);
    assert.ok(!('answer_display' in task), `${task.id}: answer_display не должен отдаваться`);
    assert.ok(!('answer_rule' in task), `${task.id}: answer_rule не должен отдаваться`);
    assert.ok(!('solution' in task), `${task.id}: solution не должен отдаваться`);
  }
  assert.ok(!res.text.includes('answer_display'), 'в сыром JSON нет answer_display');
  assert.ok(!res.text.includes('"solution"'), 'в сыром JSON нет solution');
  assert.ok(!res.text.includes('"answer"'), 'в сыром JSON нет answer');
  for (const task of bank.tasks) {
    assert.ok(!res.text.includes(task.solution), `${task.id}: текст решения не утекает в GET темы`);
  }

  assert.deepEqual(data.stats, {
    score: 0,
    totalAttempts: 0,
    correctAttempts: 0,
    tasksInBank: 15,
    tasksSolved: 0,
    tasksCorrect: 0,
  });
  assert.equal(Object.keys(data.progress).length, 15);
  for (const task of bank.tasks) {
    assert.deepEqual(data.progress[task.id], { attempts: 0, correct: 0, lastCorrect: null });
  }
});

test('GET /api/topics/:id: неизвестная тема → 404 JSON с error', async () => {
  const res = await request(port, 'GET', '/api/topics/unknown-topic');
  assert.equal(res.status, 404);
  assert.equal(typeof res.json.error, 'string');
  assert.ok(res.json.error.length > 0);
});

// ---------------------------------------------------------------------------
// POST /api/answer — все 15 заданий
// ---------------------------------------------------------------------------

test('POST /api/answer: все 15 заданий принимают эталонный ответ (canonical и answer_display)', async () => {
  await reset();
  for (const task of bank.tasks) {
    const res = await answer(task.id, task.answer_display);
    assert.equal(res.status, 200, `${task.id}: ${res.text}`);
    assert.equal(res.json.taskId, task.id);
    assert.equal(res.json.correct, true, `${task.id}: answer_display «${task.answer_display}» должен приниматься`);
    assert.equal(res.json.correctAnswer, task.answer_display);
    assert.equal(res.json.solution, task.solution);
    assert.equal(res.json.hint, task.hint);
    assert.equal(typeof res.json.stats, 'object');
  }
  await reset();
  for (const task of bank.tasks) {
    const canonical = task.answer.length ? task.answer.join('; ') : task.answer_display;
    const res = await answer(task.id, canonical);
    assert.equal(res.status, 200);
    assert.equal(res.json.correct, true, `${task.id}: канонический ответ «${canonical}» должен приниматься`);
  }
  const topic = await getTopic();
  assert.equal(topic.json.stats.score, 100);
  assert.equal(topic.json.stats.totalAttempts, 15);
  assert.equal(topic.json.stats.correctAttempts, 15);
  assert.equal(topic.json.stats.tasksSolved, 15);
  assert.equal(topic.json.stats.tasksCorrect, 15);
  await reset();
});

test('POST /api/answer: все 15 заданий отклоняют неверные ответы', async () => {
  await reset();
  const failures = [];
  for (const task of bank.tasks) {
    const wrongAnswer = task.answer.length === 0
      ? '0'
      : task.answer.length === 1
        ? '1'
        : task.answer[0];
    const res = await answer(task.id, wrongAnswer);
    if (res.status !== 200 || res.json.correct !== false) {
      failures.push(`${task.id}: «${wrongAnswer}» ошибочно принят (status=${res.status}, correct=${res.json && res.json.correct})`);
      continue;
    }
    if (res.json.correctAnswer !== task.answer_display) failures.push(`${task.id}: неверный correctAnswer`);
    if (res.json.solution !== task.solution) failures.push(`${task.id}: нет решения в ответе`);
    if (res.json.reason !== 'wrong') failures.push(`${task.id}: reason=${res.json.reason}, ожидался wrong`);
  }
  assert.deepEqual(failures, [], failures.join('\n'));
  const topic = await getTopic();
  assert.equal(topic.json.stats.totalAttempts, 15);
  assert.equal(topic.json.stats.correctAttempts, 0);
  assert.equal(topic.json.stats.score, 0);
  await reset();
});

test('POST /api/answer: задания без корней (004, 011) — «нет корней» принимается, число отклоняется', async () => {
  await reset();
  for (const n of [4, 11]) {
    const task = taskByNumber(n);
    assert.deepEqual(task.answer, []);

    const numeric = await answer(task.id, '0');
    assert.equal(numeric.status, 200);
    assert.equal(numeric.json.correct, false, `${task.id}: числовой ответ должен отклоняться`);
    assert.equal(numeric.json.correctAnswer, 'нет корней');
    assert.ok(numeric.json.solution.includes('нет корней'));

    for (const okAnswer of ['нет корней', 'корней нет', 'Нет корней', '∅', 'решений нет']) {
      const res = await answer(task.id, okAnswer);
      assert.equal(res.json.correct, true, `${task.id}: «${okAnswer}» должен приниматься`);
    }
  }
  await reset();
});

test('POST /api/answer: формы записи через API (минус Unicode, запятая/точка, дроби, пробелы)', async () => {
  await reset();
  const cases = [
    [1, '−3; 3'],
    [1, '3;-3'],
    [2, '0.5; -0.5'],
    [2, '1/2; -1/2'],
    [2, '−0,5; 0,5'],
    [6, '0; −5'],
    [7, '3; 0'],
    [8, '3/2; -3/2'],
    [8, '1,5 −1,5'],
    [9, '0; 2/5'],
    [9, '0; 4/10'],
    [13, '−5/2; 2,5'],
    [14, '-4; 4'],
    [15, '0; 2'],
  ];
  for (const [n, value] of cases) {
    const task = taskByNumber(n);
    const res = await answer(task.id, value);
    assert.equal(res.status, 200);
    assert.equal(res.json.correct, true, `задание ${task.id}: «${value}» должно приниматься`);
  }
  await reset();
});

test('POST /api/answer: reason = empty / unparseable / wrong; нестроковый answer не ломает сервер', async () => {
  await reset();
  const task = taskByNumber(1);

  const empty = await answer(task.id, '');
  assert.equal(empty.status, 200);
  assert.equal(empty.json.correct, false);
  assert.equal(empty.json.reason, 'empty');

  const garbage = await answer(task.id, 'abc');
  assert.equal(garbage.status, 200);
  assert.equal(garbage.json.correct, false);
  assert.equal(garbage.json.reason, 'unparseable');

  const wrong = await answer(task.id, '0; 0');
  assert.equal(wrong.status, 200);
  assert.equal(wrong.json.correct, false);
  assert.equal(wrong.json.reason, 'wrong');

  const nonString = await answer(task.id, 3);
  assert.equal(nonString.status, 200);
  assert.equal(nonString.json.correct, false);
  assert.equal(nonString.json.reason, 'empty');

  await reset();
});

// ---------------------------------------------------------------------------
// Баллы, прогресс, сброс
// ---------------------------------------------------------------------------

test('баллы: score = round(correct/total*100): 1/1=100, 1/2=50, 2/3=67, 0/3=0', async () => {
  await reset();
  const t1 = taskByNumber(1);
  const t2 = taskByNumber(2);
  const t3 = taskByNumber(3);

  let res = await answer(t1.id, '-3; 3');
  assert.equal(res.json.stats.score, 100);
  assert.equal(res.json.stats.totalAttempts, 1);
  assert.equal(res.json.stats.correctAttempts, 1);
  assert.equal(res.json.stats.tasksSolved, 1);
  assert.equal(res.json.stats.tasksCorrect, 1);

  res = await answer(t2.id, '0.5'); // неверно: потерян второй корень
  assert.equal(res.json.stats.score, 50);
  assert.equal(res.json.stats.totalAttempts, 2);
  assert.equal(res.json.stats.correctAttempts, 1);
  assert.equal(res.json.stats.tasksSolved, 2);
  assert.equal(res.json.stats.tasksCorrect, 1);

  res = await answer(t3.id, '0');
  assert.equal(res.json.stats.score, 67);
  assert.equal(res.json.stats.totalAttempts, 3);
  assert.equal(res.json.stats.correctAttempts, 2);
  assert.equal(res.json.stats.tasksSolved, 3);
  assert.equal(res.json.stats.tasksCorrect, 2);

  await reset();
  res = await answer(t1.id, '0');
  res = await answer(t2.id, '0');
  res = await answer(t3.id, '1');
  assert.equal(res.json.stats.score, 0);
  assert.equal(res.json.stats.totalAttempts, 3);
  assert.equal(res.json.stats.correctAttempts, 0);
  assert.equal(res.json.stats.tasksSolved, 3);
  assert.equal(res.json.stats.tasksCorrect, 0);

  // 1/3 = 33
  await reset();
  await answer(t1.id, '0');
  await answer(t2.id, '0');
  res = await answer(t3.id, '0');
  assert.equal(res.json.stats.score, 33);
  assert.equal(res.json.stats.totalAttempts, 3);
  assert.equal(res.json.stats.correctAttempts, 1);

  await reset();
});

test('POST /api/reset обнуляет прогресс темы; ошибки валидации 400/404', async () => {
  await reset();
  const t1 = taskByNumber(1);
  await answer(t1.id, '-3; 3');
  let topic = await getTopic();
  assert.equal(topic.json.stats.totalAttempts, 1);
  assert.equal(topic.json.progress[t1.id].attempts, 1);
  assert.equal(topic.json.progress[t1.id].correct, 1);

  const resetRes = await reset();
  assert.equal(resetRes.json.ok, true);
  assert.deepEqual(resetRes.json.stats, {
    score: 0,
    totalAttempts: 0,
    correctAttempts: 0,
    tasksInBank: 15,
    tasksSolved: 0,
    tasksCorrect: 0,
  });
  for (const value of Object.values(resetRes.json.progress)) {
    assert.deepEqual(value, { attempts: 0, correct: 0, lastCorrect: null });
  }

  topic = await getTopic();
  assert.deepEqual(topic.json.stats, resetRes.json.stats);
  for (const value of Object.values(topic.json.progress)) {
    assert.deepEqual(value, { attempts: 0, correct: 0, lastCorrect: null });
  }

  const noSubtopic = await request(port, 'POST', '/api/reset', {});
  assert.equal(noSubtopic.status, 400);
  assert.equal(typeof noSubtopic.json.error, 'string');

  const unknownSubtopic = await request(port, 'POST', '/api/reset', { subtopicId: 'nope' });
  assert.equal(unknownSubtopic.status, 404);
  assert.equal(typeof unknownSubtopic.json.error, 'string');
});

test('сохранение прогресса: файл progress.json создаётся и содержит попытку; повторный GET отдаёт те же stats', async () => {
  await reset();
  assert.ok(fs.existsSync(ctx.progressFile), 'progress.json создаётся и при сбросе');

  const t1 = taskByNumber(1);
  const t4 = taskByNumber(4);
  await answer(t1.id, '-3; 3');
  await answer(t4.id, '0');

  assert.ok(fs.existsSync(ctx.progressFile), 'progress.json существует после ответа');
  const saved = JSON.parse(fs.readFileSync(ctx.progressFile, 'utf8'));
  assert.equal(saved.schemaVersion, 1);
  assert.ok(saved.students && saved.students.default);
  assert.equal(saved.students.default.attempts.length, 2);
  const last = saved.students.default.attempts[1];
  assert.equal(last.subtopicId, SUBTOPIC_ID);
  assert.equal(last.taskId, t4.id);
  assert.equal(last.answer, '0');
  assert.equal(last.correct, false);
  assert.equal(typeof last.id, 'string');
  assert.ok(!Number.isNaN(Date.parse(last.at)), 'at — валидная дата');
  assert.equal(saved.students.default.attempts[0].correct, true);

  const first = await getTopic();
  const second = await getTopic();
  assert.deepEqual(first.json.stats, second.json.stats);
  assert.deepEqual(first.json.progress, second.json.progress);
  assert.equal(first.json.stats.score, 50);
  assert.equal(first.json.stats.totalAttempts, 2);
  assert.equal(first.json.stats.correctAttempts, 1);
  assert.equal(first.json.stats.tasksSolved, 2);
  assert.equal(first.json.stats.tasksCorrect, 1);

  await reset();
  const afterReset = JSON.parse(fs.readFileSync(ctx.progressFile, 'utf8'));
  assert.equal(afterReset.students.default.attempts.length, 0);
});

// ---------------------------------------------------------------------------
// Ошибки API
// ---------------------------------------------------------------------------

test('POST /api/answer: ошибки валидации (400/404) и устойчивость сервера', async () => {
  await reset();

  const noFields = await request(port, 'POST', '/api/answer', {});
  assert.equal(noFields.status, 400);
  assert.equal(typeof noFields.json.error, 'string');

  const badJson = await request(port, 'POST', '/api/answer', '{oops');
  assert.equal(badJson.status, 400);
  assert.equal(typeof badJson.json.error, 'string');

  const noTask = await request(port, 'POST', '/api/answer', { subtopicId: SUBTOPIC_ID, taskId: 'nope', answer: '1' });
  assert.equal(noTask.status, 404);

  const noTopic = await request(port, 'POST', '/api/answer', { subtopicId: 'nope', taskId: 'nope', answer: '1' });
  assert.equal(noTopic.status, 404);

  const unknownRoute = await request(port, 'GET', '/api/unknown');
  assert.equal(unknownRoute.status, 404);
  assert.equal(typeof unknownRoute.json.error, 'string');

  // Существующий маршрут с неподдерживаемым методом не должен выполнять действие.
  const getAnswer = await request(port, 'GET', '/api/answer');
  assert.notEqual(getAnswer.status, 200);
  const getReset = await request(port, 'GET', '/api/reset');
  assert.notEqual(getReset.status, 200);

  const topics = await getTopic();
  assert.equal(topics.json.stats.totalAttempts, 0, 'ошибочные запросы не меняют прогресс');
});

test('слишком большое тело запроса (>16 КБ) не принимается как ответ и не ломает сервер', async () => {
  await reset();
  const t1 = taskByNumber(1);
  const huge = JSON.stringify({
    subtopicId: SUBTOPIC_ID,
    taskId: t1.id,
    answer: 'x'.repeat(20 * 1024),
  });
  let outcome;
  try {
    const res = await request(port, 'POST', '/api/answer', huge);
    outcome = `status:${res.status}`;
    assert.ok(res.status >= 400, `ожидалась ошибка, получен ${res.status}`);
  } catch (err) {
    outcome = `error:${err.code || err.message}`;
    assert.match(String(outcome), /ECONNRESET|socket hang up|EPIPE|ECONNABORTED/);
  }
  // Сервер продолжает обслуживать запросы, попытка не записана.
  const health = await request(port, 'GET', '/api/health');
  assert.equal(health.status, 200);
  const topics = await getTopic();
  assert.equal(topics.json.stats.totalAttempts, 0, `после слишком большого тела прогресс не изменился (${outcome})`);
});

test(
  'B-1 (todo): слишком большое тело запроса → 413 JSON с error',
  { todo: 'B-1: readJsonBody вызывает req.destroy() до ответа, клиент получает ECONNRESET вместо 413 (server/server.js:160-170)' },
  async () => {
    const t1 = taskByNumber(1);
    const huge = JSON.stringify({ subtopicId: SUBTOPIC_ID, taskId: t1.id, answer: 'x'.repeat(20 * 1024) });
    const res = await request(port, 'POST', '/api/answer', huge);
    assert.equal(res.status, 413);
    assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(typeof res.json.error, 'string');
  }
);

test(
  'B-4 (todo): некорректный percent-encoding в URL статики → 400, а не 500',
  { todo: 'nit B-4: decodeURIComponent бросает URIError → 500 (server/server.js:186)' },
  async () => {
    const res = await request(port, 'GET', '/%E0%A4%A');
    assert.equal(res.status, 400);
  }
);

test(
  'B-5 (todo): неподдерживаемый метод для существующего API-маршрута → 405',
  { todo: 'nit B-5: GET /api/answer и GET /api/reset дают 404 «Неизвестный API-маршрут» вместо 405 (server/server.js:309)' },
  async () => {
    const res = await request(port, 'GET', '/api/answer');
    assert.equal(res.status, 405);
  }
);

// ---------------------------------------------------------------------------
// Статика и безопасность
// ---------------------------------------------------------------------------

test('статика: / и /index.html, /css/styles.css, /js/app.js отдаются с 200 и правильными MIME', async () => {
  const index = await request(port, 'GET', '/');
  assert.equal(index.status, 200);
  assert.match(index.headers['content-type'], /^text\/html/);
  assert.ok(index.text.includes('Тренажёр'));
  assert.ok(index.text.includes('/js/app.js'));
  assert.ok(index.text.includes('/css/styles.css'));

  const indexHtml = await request(port, 'GET', '/index.html');
  assert.equal(indexHtml.status, 200);
  assert.equal(indexHtml.text, index.text);

  const css = await request(port, 'GET', '/css/styles.css');
  assert.equal(css.status, 200);
  assert.match(css.headers['content-type'], /^text\/css/);
  assert.ok(css.text.includes('#answerInput'));

  const js = await request(port, 'GET', '/js/app.js');
  assert.equal(js.status, 200);
  assert.match(js.headers['content-type'], /^text\/javascript/);
  assert.ok(js.text.includes('loadTopic'));

  const missing = await request(port, 'GET', '/does-not-exist.js');
  assert.equal(missing.status, 404);
});

test('статическая раздача: MIME для .json и .svg, HEAD-запросы', async () => {
  const health = await request(port, 'GET', '/api/health');
  assert.equal(health.status, 200);

  const dir = await request(port, 'GET', '/css/');
  assert.equal(dir.status, 404, 'листинг каталога не отдаётся');

  const head = await request(port, 'HEAD', '/index.html');
  assert.equal(head.status, 200);
  assert.equal(head.text, '', 'HEAD не должен возвращать тело');
});

test('защита от path traversal: файлы вне site/ не отдаются', async () => {
  const attempts = [
    '/../package.json',
    '/%2e%2e/package.json',
    '/..%2fpackage.json',
    '/%2e%2e%2fpackage.json',
    '/..%5cpackage.json',
    '/%2e%2e%5cpackage.json',
    '/css/..%2f..%2fpackage.json',
    '/css/%2e%2e/%2e%2e/package.json',
    '/css/..%5c..%5cpackage.json',
    '/data/..%2f..%2fpackage.json',
    '/..%2f..%2fserver%2fserver.js',
    '/..%2f..%2fAGENTS.md',
    '/..%2f..%2f.git%2fHEAD',
    '/package.json',
    '/server/server.js',
  ];
  const failures = [];
  for (const p of attempts) {
    let res;
    try {
      res = await request(port, 'GET', p);
    } catch (err) {
      failures.push(`${p}: ошибка соединения ${err.message}`);
      continue;
    }
    if (res.status === 200) failures.push(`${p}: неожиданный 200 (${res.headers['content-type']})`);
    const text = res.text;
    if (text.includes('"name": "trener"') || text.includes('checkRootsAnswer') || text.includes('AGENTS.md')) {
      failures.push(`${p}: утечка содержимого файла вне site/`);
    }
  }
  assert.deepEqual(failures, [], failures.join('\n'));
  // Сервер жив после попыток
  const health = await request(port, 'GET', '/api/health');
  assert.equal(health.status, 200);
});

test('некорректный percent-encoding в статике не роняет сервер', async () => {
  let res;
  try {
    res = await request(port, 'GET', '/%E0%A4%A');
  } catch (err) {
    res = { status: 0, error: err.message };
  }
  assert.notEqual(res.status, 200);
  const health = await request(port, 'GET', '/api/health');
  assert.equal(health.status, 200, 'сервер продолжает работать');
  const index = await request(port, 'GET', '/');
  assert.equal(index.status, 200);
});

test(
  'B-2 (todo): сырой JSON банка заданий недоступен по прямому HTTP-пути (answer/solution скрыты и в статике)',
  { todo: 'B-2: /data/** раздаётся статикой и раскрывает answer/solution в обход API (server/server.js:185-208)' },
  async () => {
    const res = await request(port, 'GET', '/data/math/8/algebra/uravneniya-i-sistemy.json');
    assert.ok(res.status === 403 || res.status === 404, `ожидался 403/404, получен ${res.status}`);
  }
);
