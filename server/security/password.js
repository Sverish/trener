// @ts-check
'use strict';

const crypto = require('node:crypto');
const { HttpError } = require('../errors');

const SCRYPT_N = 131072;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 256 * 1024 * 1024;
const MAX_CONCURRENT_SCRYPT = 2;
const DEFAULT_SCRYPT_QUEUE_TIMEOUT_MS = 3000;

function scryptQueueTimeoutMs() {
  const raw = Number(process.env.SCRYPT_QUEUE_TIMEOUT_MS);
  if (Number.isFinite(raw) && raw >= 1 && raw <= 60000) return raw;
  return DEFAULT_SCRYPT_QUEUE_TIMEOUT_MS;
}

let activeScrypt = 0;
/** @type {Array<{ resolve: () => void, timer: NodeJS.Timeout }>} */
const scryptWaiters = [];

function scryptBusyError() {
  const err = new HttpError(503, 'PASSWORD_BUSY', 'Сервер занят проверкой пароля. Попробуйте позже.');
  /** @type {any} */ (err).retryAfter = 1;
  return err;
}

/**
 * @returns {Promise<void>}
 */
function acquireScryptSlot() {
  if (activeScrypt < MAX_CONCURRENT_SCRYPT) {
    activeScrypt += 1;
    return Promise.resolve(undefined);
  }
  return new Promise((resolve, reject) => {
    /** @type {{ resolve: () => void, timer: NodeJS.Timeout }} */
    const waiter = {
      resolve: () => resolve(undefined),
      timer: /** @type {any} */ (null),
    };
    waiter.timer = setTimeout(() => {
      const idx = scryptWaiters.indexOf(waiter);
      if (idx !== -1) scryptWaiters.splice(idx, 1);
      reject(scryptBusyError());
    }, scryptQueueTimeoutMs());
    if (typeof waiter.timer.unref === 'function') waiter.timer.unref();
    scryptWaiters.push(waiter);
  });
}

function releaseScryptSlot() {
  const next = scryptWaiters.shift();
  if (next) {
    clearTimeout(next.timer);
    next.resolve();
  } else {
    activeScrypt = Math.max(0, activeScrypt - 1);
  }
}

function assertPassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
    throw new Error('Пароль должен быть строкой от 12 до 128 символов');
  }
}

/**
 * @param {string} password
 * @param {Buffer} salt
 * @param {number} N
 * @param {number} r
 * @param {number} p
 * @param {number} [keylen]
 * @param {number} [maxmem]
 * @returns {Promise<Buffer>}
 */
async function derive(password, salt, N, r, p, keylen = SCRYPT_KEYLEN, maxmem = SCRYPT_MAXMEM) {
  await acquireScryptSlot();
  try {
    return await new Promise((resolve, reject) => {
      crypto.scrypt(password, salt, keylen, { N, r, p, maxmem }, (err, key) => {
        if (err) reject(err);
        else resolve(/** @type {Buffer} */ (key));
      });
    });
  } finally {
    releaseScryptSlot();
  }
}

async function hashPassword(password) {
  assertPassword(password);
  const salt = crypto.randomBytes(16);
  const key = await derive(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P);
  return `scrypt$v=1$N=${SCRYPT_N}$r=${SCRYPT_R}$p=${SCRYPT_P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 7 || parts[0] !== 'scrypt' || parts[1] !== 'v=1') return false;
  const n = /^N=(\d+)$/.exec(parts[2]);
  const r = /^r=(\d+)$/.exec(parts[3]);
  const p = /^p=(\d+)$/.exec(parts[4]);
  if (!n || !r || !p) return false;
  const N = Number(n[1]);
  const R = Number(r[1]);
  const P = Number(p[1]);
  if (!Number.isInteger(N) || !Number.isInteger(R) || !Number.isInteger(P) || N < 16384 || N > 262144 || R < 1 || R > 32 || P < 1 || P > 16) return false;
  const salt = Buffer.from(parts[5], 'base64');
  const expected = Buffer.from(parts[6], 'base64');
  if (salt.length < 16 || salt.length > 64 || expected.length < 32 || expected.length > 128) return false;
  try {
    const actual = await derive(password, salt, N, R, P, expected.length, SCRYPT_MAXMEM);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch (err) {
    // Перегрузка очереди scrypt (503 PASSWORD_BUSY) должна дойти до клиента, а не превращаться в «неверный пароль».
    if (err instanceof HttpError) throw err;
    return false;
  }
}

let dummyHashPromise = null;

/**
 * Выполняет scrypt для несуществующего пользователя, чтобы выровнять время ответа.
 * @param {string} password
 */
async function verifyPasswordDummy(password) {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword(`dummy-${crypto.randomBytes(16).toString('hex')}`).catch((err) => {
      dummyHashPromise = null;
      throw err;
    });
  }
  const dummyHash = await dummyHashPromise;
  await verifyPassword(typeof password === 'string' ? password : '', dummyHash);
  return false;
}

/**
 * Устарели ли параметры scrypt у сохранённого хеша (нужно перехешировать при входе).
 * @param {string} stored
 */
function passwordNeedsRehash(stored) {
  if (typeof stored !== 'string') return true;
  const parts = stored.split('$');
  if (parts.length !== 7 || parts[0] !== 'scrypt' || parts[1] !== 'v=1') return false;
  return (
    parts[2] !== `N=${SCRYPT_N}` ||
    parts[3] !== `r=${SCRYPT_R}` ||
    parts[4] !== `p=${SCRYPT_P}`
  );
}

module.exports = {
  hashPassword,
  verifyPassword,
  verifyPasswordDummy,
  passwordNeedsRehash,
  SCRYPT_N,
  SCRYPT_R,
  SCRYPT_P,
};
