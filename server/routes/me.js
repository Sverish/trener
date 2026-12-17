// @ts-check
'use strict';

const crypto = require('node:crypto');
const { z } = require('zod');
const { apiError } = require('../errors');
const { publicUser } = require('../dto');
const { normalizeDisplayName } = require('../auth/login');
const { withTransaction } = require('../db/connection');
const { normalizeAccessKey, hashAccessKey } = require('../security/keys');
const { verifyPassword, verifyPasswordDummy } = require('../security/password');
const { requireAuth } = require('../auth/guards');
const { clearSessionCookie } = require('../auth/sessions');

async function meRoutes(app) {
  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('Cache-Control', 'private, no-store');
    reply.header('Vary', 'Cookie');
    return payload;
  });

  app.get('/api/v1/me', { preHandler: requireAuth }, async (request) => publicUser(request.user));

  app.patch(
    '/api/v1/me',
    {
      preHandler: requireAuth,
      schema: {
        body: z.object({ displayName: z.string().min(1).max(128) }).strict(),
      },
    },
    async (request) => {
      const displayName = normalizeDisplayName(request.body.displayName);
      if (!displayName) throw apiError(400, 'VALIDATION_ERROR', 'Некорректный псевдоним (1–64 символа)');
      app.repos.users.updateDisplayName(request.user.id, displayName);
      request.user.displayName = displayName;
      return publicUser(request.user);
    }
  );

  app.delete(
    '/api/v1/me',
    {
      preHandler: requireAuth,
      schema: {
        body: z
          .object({
            password: z.string().max(128).optional(),
            key: z.string().max(256).optional(),
          })
          .strict(),
      },
    },
    async (request, reply) => {
      const user = request.user;
      const limits = app.config.rateLimits;
      app.rateLimiter.check(
        `delete:user:${user.id}`,
        limits.loginIpLogin,
        15 * 60 * 1000,
        'Слишком много попыток. Попробуйте позже.'
      );

      const isKeyUser = String(user.passwordHash).startsWith('key:');
      let ok = false;
      if (isKeyUser) {
        if (typeof request.body.key === 'string' && request.body.key) {
          const provided = Buffer.from(hashAccessKey(request.body.key), 'utf8');
          const expected = Buffer.from(String(user.passwordHash), 'utf8');
          ok = provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
        }
      } else if (typeof request.body.password === 'string' && request.body.password) {
        ok = await verifyPassword(request.body.password, user.passwordHash);
      } else {
        ok = await verifyPasswordDummy('');
      }
      if (!ok) throw apiError(401, 'INVALID_CONFIRMATION', 'Неверное подтверждение удаления');

      if (user.role === 'admin' && app.repos.users.countActiveAdmins() <= 1) {
        throw apiError(
          409,
          'LAST_ADMIN',
          'Нельзя удалить последнего администратора; создайте второго администратора скриптом scripts/create-user.js'
        );
      }

      withTransaction(app.db, () => {
        app.repos.notifications.cancelPendingForStudent(user.id);
        app.repos.users.deleteById(user.id);
      });
      // Затираем удалённые страницы в WAL, чтобы данные не оставались на диске.
      try {
        app.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } catch {
        // ignore
      }
      clearSessionCookie(reply, app.config);
      request.log.info({ event: 'account_deleted', userId: user.id }, 'Аккаунт удалён');
      return reply.code(204).send();
    }
  );
}

module.exports = { meRoutes };
