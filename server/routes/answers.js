// @ts-check
'use strict';

const { z } = require('zod');
const { apiError } = require('../errors');
const { checkRootsAnswer } = require('../checker');
const { computeProgress, computeLastAnswers } = require('../progress');
const { requireAuth } = require('../auth/guards');

const ANSWER_WINDOW_MS = 60 * 1000;
const answerBodySchema = z
  .object({
    subtopicId: z.string().min(1).max(100),
    taskId: z.string().min(1).max(100),
    answer: z.string().max(300),
  })
  .strict();

function reasonOf(check) {
  if (check.correct) return null;
  return check.reason || 'wrong';
}

function checkAnswerOrThrow(request, task, answer) {
  try {
    return checkRootsAnswer(answer, task.answer);
  } catch (err) {
    request.log.error({ err }, 'Ошибка проверки ответа');
    throw apiError(500, 'INTERNAL_ERROR', 'Внутренняя ошибка сервера');
  }
}

function findBankOrThrow(app, subtopicId) {
  const bank = app.content.banks.get(subtopicId);
  if (!bank) throw apiError(404, 'TOPIC_NOT_FOUND', 'Тема не найдена');
  return bank;
}

function findTaskOrThrow(bank, taskId) {
  const task = bank.tasks.find((t) => t.id === taskId);
  if (!task) throw apiError(404, 'TASK_NOT_FOUND', 'Задание не найдено');
  return task;
}

async function answerRoutes(app) {
  app.addHook('onSend', async (request, reply, payload) => {
    if (
      String(request.url).startsWith('/api/v1/answer') ||
      String(request.url).startsWith('/api/v1/me/') ||
      String(request.url).startsWith('/api/v1/guest/answer')
    ) {
      reply.header('Cache-Control', 'private, no-store');
      reply.header('Vary', 'Cookie');
    }
    return payload;
  });

  app.post(
    '/api/v1/answer',
    {
      preValidation: async (request, reply) => {
        await requireAuth(request, reply);
        app.rateLimiter.check(
          `answer:user:${request.user.id}`,
          app.config.rateLimits.answerUser,
          ANSWER_WINDOW_MS,
          'Слишком много ответов. Попробуйте через минуту.'
        );
      },
      bodyLimit: 2048,
      schema: { body: answerBodySchema },
    },
    async (request) => {
      const user = request.user;
      const { subtopicId, taskId, answer } = request.body;
      const bank = findBankOrThrow(app, subtopicId);
      const task = findTaskOrThrow(bank, taskId);
      const check = checkAnswerOrThrow(request, task, answer);
      const correct = Boolean(check.correct);
      const reason = reasonOf(check);
      const now = app.now();
      const nowIso = now.toISOString();

      let outcome;
      app.db.exec('BEGIN IMMEDIATE');
      try {
        const beforeAttempts = app.repos.attempts.listByUserTopic(user.id, subtopicId);
        const before = computeProgress(bank.tasks, beforeAttempts);
        app.repos.attempts.add({
          userId: user.id,
          subtopicId,
          taskId,
          answer,
          correct,
          createdAt: nowIso,
        });
        const afterAttempts = app.repos.attempts.listByUserTopic(user.id, subtopicId);
        const after = computeProgress(bank.tasks, afterAttempts);
        const totalTasks = bank.tasks.length;
        const justCompleted =
          user.role === 'student' &&
          totalTasks > 0 &&
          before.stats.tasksSolved < totalTasks &&
          after.stats.tasksSolved >= totalTasks &&
          !app.repos.notifications.hasTopicCompleted(user.id, subtopicId);
        if (justCompleted) {
          app.repos.notifications.enqueue({
            type: 'topic_completed',
            studentId: user.id,
            payload: {
              studentId: user.id,
              login: user.login,
              subtopicId,
              score: after.stats.score,
              correctAttempts: after.stats.correctAttempts,
              totalAttempts: after.stats.totalAttempts,
            },
            createdAt: nowIso,
          });
        }
        app.db.exec('COMMIT');
        outcome = {
          taskId,
          correct,
          reason,
          stats: after.stats,
          progress: after.progress,
        };
      } catch (err) {
        try {
          app.db.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }
      request.log.info(
        { event: 'answer_submitted', userId: user.id, subtopicId, taskId, correct },
        'Ответ принят'
      );
      return outcome;
    }
  );

  app.get(
    '/api/v1/me/topics/:subtopicId',
    {
      preHandler: requireAuth,
      schema: { params: z.object({ subtopicId: z.string().min(1).max(100) }) },
    },
    async (request) => {
      const { subtopicId } = request.params;
      const bank = findBankOrThrow(app, subtopicId);
      const attempts = app.repos.attempts.listByUserTopic(request.user.id, subtopicId);
      const { stats, progress } = computeProgress(bank.tasks, attempts);
      return {
        stats,
        progress,
        lastAnswers: computeLastAnswers(bank.tasks, attempts),
      };
    }
  );

  app.post(
    '/api/v1/guest/answer',
    {
      preValidation: async (request) => {
        app.rateLimiter.check(
          `guest:ip:${request.ip}`,
          app.config.rateLimits.guestIp,
          ANSWER_WINDOW_MS,
          'Слишком много ответов. Попробуйте через минуту.'
        );
      },
      bodyLimit: 2048,
      schema: { body: answerBodySchema },
    },
    async (request) => {
      const { subtopicId, taskId, answer } = request.body;
      const bank = findBankOrThrow(app, subtopicId);
      const task = findTaskOrThrow(bank, taskId);
      const check = checkAnswerOrThrow(request, task, answer);
      return {
        taskId,
        correct: Boolean(check.correct),
        reason: reasonOf(check),
      };
    }
  );
}

module.exports = { answerRoutes };
