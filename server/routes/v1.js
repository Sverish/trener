// @ts-check
'use strict';

const { z } = require('zod');
const { publicTask } = require('../dto');
const { apiError } = require('../errors');
const { authRoutes } = require('./auth');
const { meRoutes } = require('./me');
const { answerRoutes } = require('./answers');
const { adminRoutes } = require('./admin');

/**
 * Публичное API v1: health, ready, каталог, тема (только контент) + аккаунты/сессии.
 * Персональный прогресс и админка добавляются на этапах C/D.
 */
async function v1Routes(app) {
  app.get('/api/v1/health', async () => ({
    ok: true,
    service: 'trener',
    time: new Date().toISOString(),
  }));

  app.get('/api/v1/ready', async () => {
    if (!app.content || !app.content.catalog) {
      throw apiError(503, 'NOT_READY', 'Сервис не готов');
    }
    try {
      app.db.prepare('SELECT 1 AS ok').get();
    } catch {
      app.log.error('База данных недоступна');
      throw apiError(503, 'NOT_READY', 'Сервис не готов');
    }
    return { ok: true, service: 'trener', time: new Date().toISOString() };
  });

  app.get('/api/v1/catalog', async () => app.content.catalog);

  app.get(
    '/api/v1/topics/:subtopicId',
    { schema: { params: z.object({ subtopicId: z.string().min(1).max(100) }) } },
    async (request) => {
      const { subtopicId } = request.params;
      const bank = app.content.banks.get(subtopicId);
      if (!bank) throw apiError(404, 'TOPIC_NOT_FOUND', 'Тема не найдена');
      return {
        topic: bank.meta,
        tasks: bank.tasks.map(publicTask),
      };
    }
  );

  await app.register(authRoutes);
  await app.register(meRoutes);
  await app.register(answerRoutes);
  await app.register(adminRoutes);
}

module.exports = { v1Routes };
