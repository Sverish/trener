// @ts-check
'use strict';

const { apiError } = require('../errors');
const {
  sessionCookieName,
  findValidSession,
  touchSession,
  setSessionCookie,
} = require('./sessions');

/**
 * preHandler: требует валидную сессионную cookie. Кладёт request.user.
 * @param {any} request
 * @param {any} reply
 */
async function requireAuth(request, reply) {
  const app = request.server;
  const cookies = request.cookies || {};
  const token = cookies[sessionCookieName(app.config)];
  if (!token) throw apiError(401, 'UNAUTHENTICATED', 'Требуется вход');
  const now = app.now();
  const row = findValidSession(app.db, app.config, token, now);
  if (!row) throw apiError(401, 'UNAUTHENTICATED', 'Сессия недействительна или истекла');
  const expiresAt = touchSession(app.db, app.config, row.tokenHash, now);
  if (!expiresAt) throw apiError(401, 'UNAUTHENTICATED', 'Сессия недействительна или истекла');
  setSessionCookie(reply, app.config, token, expiresAt, now);
  request.user = row.user;
  request.sessionTokenHash = row.tokenHash;
}

/**
 * @param {...string} roles
 */
function requireRole(...roles) {
  return async function roleGuard(request) {
    const user = request.user;
    if (!user) throw apiError(401, 'UNAUTHENTICATED', 'Требуется вход');
    if (!roles.includes(user.role)) {
      throw apiError(403, 'FORBIDDEN', 'Недостаточно прав');
    }
  };
}

module.exports = { requireAuth, requireRole };
