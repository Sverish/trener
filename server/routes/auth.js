// @ts-check
'use strict';

const crypto = require('node:crypto');
const { z } = require('zod');
const { apiError } = require('../errors');
const { publicUser } = require('../dto');
const { normalizeAccessKey, hashAccessKey, hashToken } = require('../security/keys');
const {
  verifyPassword,
  verifyPasswordDummy,
  hashPassword,
  passwordNeedsRehash,
} = require('../security/password');
const { parseLogin } = require('../auth/login');
const {
  createSession,
  findValidSession,
  touchSession,
  setSessionCookie,
  clearSessionCookie,
  sessionCookieName,
} = require('../auth/sessions');
const { requireAuth } = require('../auth/guards');

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MESSAGE = 'Слишком много попыток входа. Попробуйте позже.';

function fingerprint(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

/**
 * @param {any} app
 * @param {any} request
 * @param {string} identifier отпечаток логина/ключа (не секрет в открытом виде)
 */
function checkLoginLimits(app, request, identifier) {
  const limits = app.config.rateLimits;
  app.rateLimiter.check(`login:ip:${request.ip}`, limits.loginIp, LOGIN_WINDOW_MS, LOGIN_MESSAGE);
  app.rateLimiter.check(
    `login:ip+id:${request.ip}:${identifier}`,
    limits.loginIpLogin,
    LOGIN_WINDOW_MS,
    LOGIN_MESSAGE
  );
}

async function authRoutes(app) {
  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('Cache-Control', 'private, no-store');
    reply.header('Vary', 'Cookie');
    return payload;
  });

  app.post(
    '/api/v1/auth/key',
    {
      schema: {
        body: z.object({ key: z.string().min(1).max(256) }).strict(),
      },
    },
    async (request, reply) => {
      const rawKey = request.body.key;
      const normalized = normalizeAccessKey(rawKey);
      checkLoginLimits(app, request, fingerprint(normalized || rawKey));

      let user = null;
      if (normalized.length === 24) {
        user = app.repos.users.findByPasswordHash(hashAccessKey(rawKey));
      }
      if (!user || user.role !== 'student' || user.disabledAt) {
        request.log.info({ event: 'login_fail', method: 'key' }, 'Неудачный вход по ключу');
        throw apiError(401, 'INVALID_CREDENTIALS', 'Неверный ключ доступа');
      }

      const now = app.now();
      const session = createSession(app.db, app.config, user.id, now);
      setSessionCookie(reply, app.config, session.token, session.expiresAt, now);
      request.log.info({ event: 'login_ok', method: 'key', userId: user.id }, 'Вход по ключу выполнен');
      return { user: publicUser(user) };
    }
  );

  app.post(
    '/api/v1/auth/admin',
    {
      schema: {
        body: z
          .object({
            login: z.string().min(1).max(128),
            password: z.string().min(1).max(128),
          })
          .strict(),
      },
    },
    async (request, reply) => {
      const login = parseLogin(request.body.login);
      const password = request.body.password;
      checkLoginLimits(app, request, fingerprint(login || request.body.login));

      const user = login ? app.repos.users.findByLogin(login) : null;
      let ok = false;
      if (!user || !String(user.passwordHash).startsWith('scrypt$')) {
        ok = await verifyPasswordDummy(password);
      } else {
        ok = await verifyPassword(password, user.passwordHash);
      }
      if (!user || !ok || (user.role !== 'admin' && user.role !== 'tutor') || user.disabledAt) {
        request.log.info({ event: 'login_fail', method: 'admin' }, 'Неудачный вход по паролю');
        // Одинаковый ответ для несуществующего пользователя, неверного пароля и непревилегированной роли.
        throw apiError(401, 'INVALID_CREDENTIALS', 'Неверный логин или пароль');
      }

      if (passwordNeedsRehash(user.passwordHash)) {
        try {
          const freshHash = await hashPassword(password);
          app.repos.users.updatePasswordHash(user.id, freshHash);
        } catch {
          // Перехеширование не должно блокировать вход при валидном старом хеше.
        }
      }

      const now = app.now();
      const session = createSession(app.db, app.config, user.id, now);
      setSessionCookie(reply, app.config, session.token, session.expiresAt, now);
      request.log.info({ event: 'login_ok', method: 'password', userId: user.id, role: user.role }, 'Вход по паролю выполнен');
      return { user: publicUser(user) };
    }
  );

  app.get('/api/v1/auth/session', async (request, reply) => {
    const cookies = request.cookies || {};
    const token = cookies[sessionCookieName(app.config)];
    if (!token) return { user: null };
    const now = app.now();
    const row = findValidSession(app.db, app.config, token, now);
    if (!row) {
      clearSessionCookie(reply, app.config);
      return { user: null };
    }
    const expiresAt = touchSession(app.db, app.config, row.tokenHash, now);
    if (!expiresAt) {
      clearSessionCookie(reply, app.config);
      return { user: null };
    }
    setSessionCookie(reply, app.config, token, expiresAt, now);
    return { user: publicUser(row.user) };
  });

  app.post('/api/v1/auth/logout', async (request, reply) => {
    const cookies = request.cookies || {};
    const token = cookies[sessionCookieName(app.config)];
    if (typeof token === 'string' && token) {
      app.repos.sessions.deleteByTokenHash(hashToken(token));
      request.log.info({ event: 'logout' }, 'Выход выполнен');
    }
    clearSessionCookie(reply, app.config);
    return reply.code(204).send();
  });

  app.post(
    '/api/v1/auth/password',
    {
      preHandler: requireAuth,
      schema: {
        body: z
          .object({
            currentPassword: z.string().min(1).max(128),
            newPassword: z.string().min(12).max(128),
          })
          .strict(),
      },
    },
    async (request) => {
      const user = request.user;
      if (String(user.passwordHash).startsWith('key:')) {
        throw apiError(400, 'PASSWORD_NOT_SUPPORTED', 'Ученик входит по ключу доступа, пароль не используется');
      }
      const limits = app.config.rateLimits;
      app.rateLimiter.check(
        `password:user:${user.id}`,
        limits.loginIpLogin,
        LOGIN_WINDOW_MS,
        'Слишком много попыток смены пароля. Попробуйте позже.'
      );
      const ok = await verifyPassword(request.body.currentPassword, user.passwordHash);
      if (!ok) throw apiError(401, 'INVALID_CURRENT_PASSWORD', 'Неверный текущий пароль');
      if (request.body.newPassword === request.body.currentPassword) {
        throw apiError(400, 'PASSWORD_REUSE', 'Новый пароль должен отличаться от текущего');
      }
      const newHash = await hashPassword(request.body.newPassword);
      app.db.exec('BEGIN IMMEDIATE');
      try {
        app.repos.users.updatePasswordHash(user.id, newHash);
        app.repos.sessions.deleteByUserIdExcept(user.id, request.sessionTokenHash);
        app.db.exec('COMMIT');
      } catch (err) {
        try {
          app.db.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }
      request.log.info({ event: 'password_changed', userId: user.id }, 'Пароль изменён');
      return { ok: true };
    }
  );
}

module.exports = { authRoutes };
