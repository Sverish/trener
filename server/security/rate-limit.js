// @ts-check
'use strict';

const { HttpError } = require('../errors');

/**
 * Простой in-memory rate limiter (фиксированное окно) для одного инстанса.
 * Ключи не должны содержать секретов/паролей/ключей в открытом виде.
 * @param {{ now?: () => number }} [opts]
 */
function createRateLimiter(opts = {}) {
  const nowFn = opts.now || (() => Date.now());
  /** @type {Map<string, { count: number, resetAt: number }>} */
  const buckets = new Map();
  const MAX_BUCKETS = 20000;

  /**
   * @param {string} key
   * @param {number} limit
   * @param {number} windowMs
   * @param {string} [message]
   */
  function check(key, limit, windowMs, message) {
    const t = nowFn();
    let bucket = buckets.get(key);
    if (!bucket || t >= bucket.resetAt) {
      bucket = { count: 0, resetAt: t + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > limit) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - t) / 1000));
      const err = new HttpError(429, 'RATE_LIMITED', message || 'Слишком много запросов. Попробуйте позже.');
      /** @type {any} */ (err).retryAfter = retryAfter;
      throw err;
    }
    if (buckets.size > MAX_BUCKETS) cleanup(t);
  }

  /** @param {number} t */
  function cleanup(t) {
    for (const [key, bucket] of buckets) {
      if (t >= bucket.resetAt) buckets.delete(key);
    }
    // Если после очистки всё ещё переполнено — удаляем самые старые записи.
    if (buckets.size > MAX_BUCKETS) {
      const excess = buckets.size - MAX_BUCKETS;
      let i = 0;
      for (const key of buckets.keys()) {
        if (i++ >= excess) break;
        buckets.delete(key);
      }
    }
  }

  function reset() {
    buckets.clear();
  }

  return { check, cleanup, reset };
}

module.exports = { createRateLimiter };
