// @ts-check
'use strict';

const crypto = require('node:crypto');

const SCRYPT_N = 131072;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 256 * 1024 * 1024;

function assertPassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw new Error('Пароль должен быть строкой от 8 до 128 символов');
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
function derive(password, salt, N, r, p, keylen = SCRYPT_KEYLEN, maxmem = SCRYPT_MAXMEM) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, { N, r, p, maxmem }, (err, key) => {
      if (err) reject(err);
      else resolve(/** @type {Buffer} */ (key));
    });
  });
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
  if (!Number.isInteger(N) || !Number.isInteger(R) || !Number.isInteger(P) || N < 16384 || N > 1048576 || R < 1 || R > 32 || P < 1 || P > 16) return false;
  const salt = Buffer.from(parts[5], 'base64');
  const expected = Buffer.from(parts[6], 'base64');
  if (salt.length < 16 || salt.length > 64 || expected.length < 32 || expected.length > 128) return false;
  try {
    const actual = await derive(password, salt, N, R, P, expected.length, 256 * 1024 * 1024);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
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
    dummyHashPromise = hashPassword(`dummy-${crypto.randomBytes(16).toString('hex')}`);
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
