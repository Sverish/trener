// @ts-check
'use strict';

const crypto = require('node:crypto');
const { generateSessionToken, hashToken } = require('../security/keys');
const { withTransaction } = require('../db/connection');

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_SESSIONS_PER_USER = 10;

/** @param {{ cookieSecure?: boolean }} config */
function sessionCookieName(config) {
  return config.cookieSecure ? '__Host-trener_sid' : 'trener_sid';
}

/**
 * @param {number} createdAtMs
 * @param {number} nowMs
 * @param {{ sessionIdleDays: number, sessionAbsoluteDays: number }} config
 */
function computeExpiresAt(createdAtMs, nowMs, config) {
  const idle = nowMs + config.sessionIdleDays * DAY_MS;
  const absolute = createdAtMs + config.sessionAbsoluteDays * DAY_MS;
  return new Date(Math.min(idle, absolute));
}

/**
 * Создаёт серверную сессию; возвращает сырой токен (в БД хранится только SHA-256).
 * @param {any} db
 * @param {any} config
 * @param {string} userId
 * @param {Date} now
 */
function createSession(db, config, userId, now) {
  const token = generateSessionToken();
  const tokenHash = hashToken(token);
  const createdAt = now.toISOString();
  const expiresAt = computeExpiresAt(now.getTime(), now.getTime(), config).toISOString();
  withTransaction(db, () => {
    db.prepare(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)'
    ).run(tokenHash, userId, createdAt, expiresAt, createdAt);
    // Ограничиваем число активных сессий пользователя (удаляем самые старые).
    db.prepare(
      `DELETE FROM sessions
        WHERE user_id = ?
          AND token_hash NOT IN (
            SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY rowid DESC LIMIT ?
          )`
    ).run(userId, userId, MAX_SESSIONS_PER_USER);
  });
  return { token, tokenHash, expiresAt };
}

/**
 * Проверяет сессию по сырому токену; возвращает запись или null.
 * @param {any} db
 * @param {any} config
 * @param {string} token
 * @param {Date} now
 */
function findValidSession(db, config, token, now) {
  if (!token || typeof token !== 'string' || token.length > 256) return null;
  const tokenHash = hashToken(token);
  const row = db
    .prepare(
      `SELECT s.token_hash, s.created_at AS s_created_at, s.expires_at, s.last_seen_at,
              u.id, u.login, u.display_name, u.role, u.password_hash, u.created_at, u.disabled_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?`
    )
    .get(tokenHash);
  if (!row) return null;
  const nowIso = now.toISOString();
  const nowMs = now.getTime();
  const createdMs = Date.parse(row.s_created_at);
  const absoluteDeadline = createdMs + config.sessionAbsoluteDays * DAY_MS;
  if (row.disabled_at || row.expires_at <= nowIso || !Number.isFinite(createdMs) || nowMs >= absoluteDeadline) {
    // Отключённый пользователь и истёкшие сессии не должны оживать после повторного включения.
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  return {
    tokenHash,
    user: {
      id: row.id,
      login: row.login,
      displayName: row.display_name,
      role: row.role,
      passwordHash: row.password_hash,
      createdAt: row.created_at,
      disabledAt: row.disabled_at,
    },
  };
}

/**
 * Продлевает сессию (скользящий срок, ограниченный абсолютным).
 * @param {any} db
 * @param {any} config
 * @param {string} tokenHash
 * @param {Date} now
 */
function touchSession(db, config, tokenHash, now) {
  const row = db.prepare('SELECT created_at FROM sessions WHERE token_hash = ?').get(tokenHash);
  if (!row) return null;
  const createdMs = Date.parse(row.created_at);
  const expiresAt = computeExpiresAt(createdMs, now.getTime(), config).toISOString();
  db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?').run(
    now.toISOString(),
    expiresAt,
    tokenHash
  );
  return expiresAt;
}

/**
 * @param {any} reply
 * @param {any} config
 * @param {string} token
 * @param {string} expiresAtIso
 * @param {Date} now
 */
function setSessionCookie(reply, config, token, expiresAtIso, now) {
  const maxAge = Math.max(1, Math.floor((Date.parse(expiresAtIso) - now.getTime()) / 1000));
  reply.setCookie(sessionCookieName(config), token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(config.cookieSecure),
    maxAge,
  });
}

/**
 * @param {any} reply
 * @param {any} config
 */
function clearSessionCookie(reply, config) {
  reply.clearCookie(sessionCookieName(config), {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(config.cookieSecure),
  });
}

function newUserId() {
  return crypto.randomUUID();
}

module.exports = {
  sessionCookieName,
  computeExpiresAt,
  MAX_SESSIONS_PER_USER,
  createSession,
  findValidSession,
  touchSession,
  setSessionCookie,
  clearSessionCookie,
  newUserId,
  DAY_MS,
};
