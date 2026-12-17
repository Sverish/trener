// @ts-check
'use strict';

const { z } = require('zod');
const { publicTask } = require('../dto');
const { apiError } = require('../errors');

/**
 * Публичное API v1 (этап A): health, ready, каталог, тема (только контент).
 * Аккаунты и персональный прогресс добавляются на этапе B/C.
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
}

module.exports = { v1Routes };
