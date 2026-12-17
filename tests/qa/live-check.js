'use strict';

/**
 * Проверка уже запущенного сервера (по умолчанию http://127.0.0.1:3000).
 * Не входит в `node --test tests/qa/*.test.js` — запускается вручную:
 *   node tests/qa/live-check.js
 * или с другим адресом:
 *   set PORT=3001 && node tests/qa/live-check.js
 *
 * В конце обязательно сбрасывает прогресс темы, чтобы ученик начинал с чистого состояния.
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

  const health = await request(PORT, 'GET', '/api/health');
  check(health.status === 200 && health.json && health.json.ok === true, 'GET /api/health');
  console.log('  OK  GET /api/health');

  const index = await request(PORT, 'GET', '/');
  check(index.status === 200 && index.text.includes('Тренажёр'), 'GET /');
  const css = await request(PORT, 'GET', '/css/styles.css');
  check(css.status === 200 && /text\/css/.test(css.headers['content-type']), 'GET /css/styles.css');
  const js = await request(PORT, 'GET', '/js/app.js');
  check(js.status === 200 && /javascript/.test(js.headers['content-type']), 'GET /js/app.js');
  console.log('  OK  статика: /, /css/styles.css, /js/app.js');

  const traversal = await request(PORT, 'GET', '/..%2fpackage.json');
  check(traversal.status !== 200 && !traversal.text.includes('"name": "trener"'), 'path traversal /..%2fpackage.json');
  console.log(`  OK  path traversal заблокирован (${traversal.status})`);

  await request(PORT, 'POST', '/api/reset', { subtopicId: SUBTOPIC_ID });

  const topic = await request(PORT, 'GET', `/api/topics/${encodeURIComponent(SUBTOPIC_ID)}`);
  check(topic.status === 200, 'GET /api/topics/:id');
  check(topic.json.tasks.length === 15, `ожидалось 15 заданий, получено ${topic.json.tasks.length}`);
  check(topic.json.stats.totalAttempts === 0 && topic.json.stats.score === 0, 'прогресс после reset обнулён');
  check(
    topic.json.tasks.every((t) => !('answer' in t) && !('solution' in t) && !('answer_display' in t)),
    'GET темы не раскрывает answer/solution'
  );
  console.log('  OK  GET /api/topics/:id — 15 заданий, ответы скрыты, прогресс 0');

  const first = bank.tasks[0];
  const correct = await request(PORT, 'POST', '/api/answer', {
    subtopicId: SUBTOPIC_ID,
    taskId: first.id,
    answer: first.answer_display,
  });
  check(correct.status === 200 && correct.json.correct === true, 'верный ответ принят');
  check(correct.json.stats.score === 100 && correct.json.stats.totalAttempts === 1, 'stats после верного ответа');
  check(correct.json.correctAnswer === first.answer_display && correct.json.solution === first.solution, 'correctAnswer/solution');

  const noRoots = bank.tasks.find((t) => t.answer.length === 0);
  const wrong = await request(PORT, 'POST', '/api/answer', {
    subtopicId: SUBTOPIC_ID,
    taskId: noRoots.id,
    answer: '0',
  });
  check(wrong.json.correct === false && wrong.json.stats.score === 50, 'неверный ответ отклонён, score 50');
  console.log('  OK  POST /api/answer — верно/неверно, score 100 → 50');

  const reset = await request(PORT, 'POST', '/api/reset', { subtopicId: SUBTOPIC_ID });
  check(reset.status === 200 && reset.json.ok === true && reset.json.stats.totalAttempts === 0, 'POST /api/reset');
  const after = await request(PORT, 'GET', `/api/topics/${encodeURIComponent(SUBTOPIC_ID)}`);
  check(after.json.stats.totalAttempts === 0 && after.json.stats.score === 0, 'прогресс обнулён после reset');
  console.log('  OK  POST /api/reset — прогресс обнулён');
  console.log('Все проверки живого сервера пройдены.');
}

main().catch(async (err) => {
  console.error(err.message || err);
  // Пытаемся хотя бы сбросить прогресс, чтобы не оставлять мусор.
  try {
    await request(PORT, 'POST', '/api/reset', { subtopicId: SUBTOPIC_ID });
  } catch {
    // сервер недоступен
  }
  process.exitCode = 1;
});
