// @ts-check
'use strict';

const { checkRootsAnswer } = require('../checker');
const { publicTask } = require('../dto');
const { computeProgress, computeLastAnswers } = require('../progress');
const { createLegacyStore } = require('../legacy-store');
const { apiError } = require('../errors');

/**
 * Временный старый API (JSON-прогресс, один профиль default).
 * Работает только при config.legacyApi === true (dev/test); в production не регистрируется.
 */
async function legacyRoutes(app) {
  const config = app.config;
  const store = createLegacyStore(config.dataDir);

  function getBankOrThrow(subtopicId) {
    const bank = app.content.banks.get(subtopicId);
    if (!bank) throw apiError(404, 'TOPIC_NOT_FOUND', 'Тема не найдена или банк заданий ещё не наполнен');
    return bank;
  }

  app.get('/api/health', async () => ({
    ok: true,
    service: 'trener',
    time: new Date().toISOString(),
  }));

  app.get('/api/catalog', async () => app.content.catalog);

  app.get('/api/topics/:subtopicId', async (request) => {
    const subtopicId = String(request.params.subtopicId || '');
    const bank = getBankOrThrow(subtopicId);
    const progress = store.loadProgress();
    const attempts = store.getAttempts(progress, subtopicId);
    const { stats, progress: byTask } = computeProgress(bank.tasks, attempts);
    return {
      topic: bank.meta,
      stats,
      progress: byTask,
      tasks: bank.tasks.map(publicTask),
    };
  });

  app.get('/api/last-answers/:subtopicId', async (request) => {
    const subtopicId = String(request.params.subtopicId || '');
    const bank = getBankOrThrow(subtopicId);
    const progress = store.loadProgress();
    const attempts = store.getAttempts(progress, subtopicId);
    return { lastAnswers: computeLastAnswers(bank.tasks, attempts) };
  });

  app.post('/api/answer', async (request, reply) => {
    const body = request.body && typeof request.body === 'object' ? request.body : {};
    const subtopicId = String(body.subtopicId || '').trim();
    const taskId = String(body.taskId || '').trim();
    const answer = typeof body.answer === 'string' ? body.answer : '';
    if (!subtopicId || !taskId) {
      throw apiError(400, 'VALIDATION_ERROR', 'Нужны subtopicId и taskId');
    }
    const bank = getBankOrThrow(subtopicId);
    const task = bank.tasks.find((t) => t.id === taskId);
    if (!task) throw apiError(404, 'TASK_NOT_FOUND', 'Задание не найдено');

    let check;
    try {
      check = checkRootsAnswer(answer, task.answer);
    } catch (err) {
      request.log.error({ err }, 'Ошибка проверки ответа (legacy)');
      throw apiError(500, 'INTERNAL_ERROR', 'Внутренняя ошибка сервера');
    }

    const progress = store.loadProgress();
    if (!progress.students.default) progress.students.default = { attempts: [] };
    if (!Array.isArray(progress.students.default.attempts)) progress.students.default.attempts = [];
    progress.students.default.attempts.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      subtopicId,
      taskId,
      answer: String(answer).slice(0, 300),
      correct: Boolean(check.correct),
      at: new Date().toISOString(),
    });
    store.saveProgress(progress);

    const attempts = store.getAttempts(progress, subtopicId);
    const { stats, progress: byTask } = computeProgress(bank.tasks, attempts);
    reply.code(200);
    return {
      taskId,
      correct: Boolean(check.correct),
      reason: check.reason || null,
      correctAnswer: task.answer_display,
      solution: task.solution,
      hint: task.hint || '',
      stats,
      progress: byTask,
    };
  });

  app.post('/api/reset', async (request) => {
    const body = request.body && typeof request.body === 'object' ? request.body : {};
    const subtopicId = String(body.subtopicId || '').trim();
    if (!subtopicId) throw apiError(400, 'VALIDATION_ERROR', 'Нужен subtopicId');
    const bank = getBankOrThrow(subtopicId);
    const progress = store.loadProgress();
    if (progress.students.default && Array.isArray(progress.students.default.attempts)) {
      progress.students.default.attempts = progress.students.default.attempts.filter(
        (a) => a.subtopicId !== subtopicId
      );
      store.saveProgress(progress);
    }
    const { stats, progress: byTask } = computeProgress(bank.tasks, []);
    return { ok: true, stats, progress: byTask };
  });

  // Неподдерживаемые методы для существующих маршрутов — 405 в старом формате ошибок.
  app.route({
    method: ['GET', 'PUT', 'PATCH', 'DELETE'],
    url: '/api/answer',
    handler: async () => {
      throw apiError(405, 'METHOD_NOT_ALLOWED', 'Метод не поддерживается');
    },
  });
  app.route({
    method: ['GET', 'PUT', 'PATCH', 'DELETE'],
    url: '/api/reset',
    handler: async () => {
      throw apiError(405, 'METHOD_NOT_ALLOWED', 'Метод не поддерживается');
    },
  });
}

module.exports = { legacyRoutes };
