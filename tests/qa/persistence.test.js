'use strict';

/**
 * QA-проверка сохранения прогресса между перезапусками сервера.
 * Запуск: node --test tests/qa/persistence.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {
  SUBTOPIC_ID,
  loadBank,
  removeDir,
  request,
  startServer,
  getFreePort,
  spawnServer,
} = require('./helpers');

const bank = loadBank();
const taskId = (n) => bank.tasks.find((t) => t.id.endsWith(`-${String(n).padStart(3, '0')}`)).id;

function getTopic(port) {
  return request(port, 'GET', `/api/topics/${encodeURIComponent(SUBTOPIC_ID)}`);
}

test('прогресс сохраняется в progress.json и переживает перезапуск сервера; reset обнуляет и его', async () => {
  const ctx = await startServer();
  let child = null;
  try {
    // 1) Пишем две попытки в первом процессе сервера.
    const reset = await request(ctx.port, 'POST', '/api/reset', { subtopicId: SUBTOPIC_ID });
    assert.equal(reset.status, 200);

    let res = await request(ctx.port, 'POST', '/api/answer', {
      subtopicId: SUBTOPIC_ID,
      taskId: taskId(1),
      answer: '-3; 3',
    });
    assert.equal(res.json.correct, true);
    res = await request(ctx.port, 'POST', '/api/answer', {
      subtopicId: SUBTOPIC_ID,
      taskId: taskId(2),
      answer: '0.5',
    });
    assert.equal(res.json.correct, false);
    assert.equal(res.json.stats.score, 50);

    const beforeRestart = await getTopic(ctx.port);
    assert.deepEqual(beforeRestart.json.stats, {
      score: 50,
      totalAttempts: 2,
      correctAttempts: 1,
      tasksInBank: 15,
      tasksSolved: 2,
      tasksCorrect: 1,
    });
    assert.deepEqual(beforeRestart.json.progress[taskId(1)], { attempts: 1, correct: 1, lastCorrect: true });
    assert.deepEqual(beforeRestart.json.progress[taskId(2)], { attempts: 1, correct: 0, lastCorrect: false });

    // 2) Файл прогресса на диске.
    assert.ok(fs.existsSync(ctx.progressFile), 'progress.json создан');
    const onDisk = JSON.parse(fs.readFileSync(ctx.progressFile, 'utf8'));
    assert.equal(onDisk.schemaVersion, 1);
    assert.equal(onDisk.students.default.attempts.length, 2);

    // 3) Перезапуск: закрываем встроенный сервер и поднимаем отдельный процесс с тем же DATA_DIR.
    await ctx.close();
    const port2 = await getFreePort();
    child = await spawnServer({ dataDir: ctx.dataDir, port: port2 });

    const afterRestart = await getTopic(port2);
    assert.equal(afterRestart.status, 200);
    assert.equal(afterRestart.json.tasks.length, 15);
    assert.deepEqual(afterRestart.json.stats, beforeRestart.json.stats, 'stats совпадают после перезапуска');
    assert.deepEqual(afterRestart.json.progress, beforeRestart.json.progress, 'progress совпадает после перезапуска');
    assert.ok(!afterRestart.json.tasks.some((t) => 'answer' in t || 'solution' in t), 'ответы не раскрываются и после перезапуска');

    // 4) Новый ответ в перезапущенном процессе продолжает серию.
    res = await request(port2, 'POST', '/api/answer', {
      subtopicId: SUBTOPIC_ID,
      taskId: taskId(3),
      answer: '0',
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.correct, true);
    assert.deepEqual(res.json.stats, {
      score: 67,
      totalAttempts: 3,
      correctAttempts: 2,
      tasksInBank: 15,
      tasksSolved: 3,
      tasksCorrect: 2,
    });

    // 5) Ещё один перезапуск — данные третьей попытки тоже на месте.
    await child.stop();
    child = null;
    const port3 = await getFreePort();
    child = await spawnServer({ dataDir: ctx.dataDir, port: port3 });
    const afterSecondRestart = await getTopic(port3);
    assert.deepEqual(afterSecondRestart.json.stats, {
      score: 67,
      totalAttempts: 3,
      correctAttempts: 2,
      tasksInBank: 15,
      tasksSolved: 3,
      tasksCorrect: 2,
    });
    assert.deepEqual(afterSecondRestart.json.progress[taskId(3)], { attempts: 1, correct: 1, lastCorrect: true });

    // 6) Сброс прогресса в перезапущенном сервере обнуляет и файл, и GET.
    const resetRes = await request(port3, 'POST', '/api/reset', { subtopicId: SUBTOPIC_ID });
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.json.stats.totalAttempts, 0);
    assert.equal(resetRes.json.stats.score, 0);
    const afterReset = await getTopic(port3);
    assert.equal(afterReset.json.stats.totalAttempts, 0);
    assert.equal(afterReset.json.stats.correctAttempts, 0);
    assert.equal(afterReset.json.stats.score, 0);
    for (const value of Object.values(afterReset.json.progress)) {
      assert.deepEqual(value, { attempts: 0, correct: 0, lastCorrect: null });
    }
    const diskAfterReset = JSON.parse(fs.readFileSync(ctx.progressFile, 'utf8'));
    assert.equal(diskAfterReset.students.default.attempts.length, 0);
  } finally {
    if (child) await child.stop();
    if (ctx.server.listening) await ctx.close();
    removeDir(ctx.dataDir);
  }
});

test('повреждённый progress.json не роняет сервер: прогресс начинается с чистого', async () => {
  const ctx = await startServer();
  try {
    fs.mkdirSync(ctx.dataDir, { recursive: true });
    fs.writeFileSync(ctx.progressFile, '{broken json', 'utf8');
    const res = await getTopic(ctx.port);
    assert.equal(res.status, 200);
    assert.equal(res.json.tasks.length, 15);
    assert.deepEqual(res.json.stats, {
      score: 0,
      totalAttempts: 0,
      correctAttempts: 0,
      tasksInBank: 15,
      tasksSolved: 0,
      tasksCorrect: 0,
    });
    // После ответа файл перезаписывается корректным JSON.
    const ans = await request(ctx.port, 'POST', '/api/answer', {
      subtopicId: SUBTOPIC_ID,
      taskId: taskId(1),
      answer: '-3; 3',
    });
    assert.equal(ans.status, 200);
    assert.equal(ans.json.correct, true);
    const saved = JSON.parse(fs.readFileSync(ctx.progressFile, 'utf8'));
    assert.equal(saved.students.default.attempts.length, 1);
  } finally {
    if (ctx.server.listening) await ctx.close();
    removeDir(ctx.dataDir);
  }
});
