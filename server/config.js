// @ts-check
'use strict';

const path = require('node:path');
const { z } = require('zod');
const { parseKey } = require('./security/private-data');

const ROOT_DIR = path.resolve(__dirname, '..');

function boolFromEnv(defaultValue) {
  return z.preprocess((value) => {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value === 'boolean') return value;
    const text = String(value).trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(text)) return true;
    if (['0', 'false', 'no', 'off'].includes(text)) return false;
    return value;
  }, z.boolean().default(defaultValue));
}

function intFromEnv(defaultValue, min, max) {
  return z.preprocess((value) => {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value === 'number') return value;
    const n = Number(value);
    return Number.isFinite(n) ? n : value;
  }, z.number().int().min(min).max(max).default(defaultValue));
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: intFromEnv(3000, 1, 65535),
  HOST: z.string().min(1).default('127.0.0.1'),
  DATA_DIR: z.string().min(1).optional(),
  DATABASE_PATH: z.string().min(1).optional(),
  PRIVATE_DATA_KEY: z.string().optional(),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_ADMIN_CHAT_ID: z.string().optional(),
  TELEGRAM_NOTIFICATIONS_ENABLED: boolFromEnv(false),
  PUBLIC_ORIGIN: z.string().url().optional(),
  COOKIE_SECURE: boolFromEnv(false),
  ALLOW_INSECURE_COOKIE_FOR_LOCAL_PROD_TEST: boolFromEnv(false),
  LEGACY_API: boolFromEnv(false),
  TRUST_PROXY: z.string().trim().default('0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SESSION_IDLE_DAYS: intFromEnv(30, 1, 365),
  SESSION_ABSOLUTE_DAYS: intFromEnv(90, 1, 730),
  RATE_LIMIT_LOGIN_IP_LOGIN: intFromEnv(10, 1, 10000),
  RATE_LIMIT_LOGIN_IP: intFromEnv(20, 1, 100000),
  RATE_LIMIT_REGISTER_IP: intFromEnv(10, 1, 10000),
  RATE_LIMIT_ANSWER_USER: intFromEnv(120, 1, 100000),
  RATE_LIMIT_INVITES_USER: intFromEnv(10, 1, 10000),
  RATE_LIMIT_GUEST_IP: intFromEnv(60, 1, 100000),
}).passthrough();

/**
 * Вычисляет пути к данным без строгой production-валидации (для backup/retention).
 * @param {Record<string, any>} [env]
 * @param {string} [rootDir]
 */
function resolveDataPaths(env = process.env, rootDir = ROOT_DIR) {
  if (env.DATA_DIR !== undefined && String(env.DATA_DIR).trim() === '') {
    throw new Error('Некорректная конфигурация: DATA_DIR не может быть пустым');
  }
  if (env.DATABASE_PATH !== undefined && String(env.DATABASE_PATH).trim() === '') {
    throw new Error('Некорректная конфигурация: DATABASE_PATH не может быть пустым');
  }
  const resolveFromRoot = (/** @type {string} */ value) =>
    path.isAbsolute(value) ? path.resolve(value) : path.resolve(rootDir, value);
  const dataDir = env.DATA_DIR ? resolveFromRoot(String(env.DATA_DIR)) : path.join(rootDir, 'server', 'data');
  const databasePath = env.DATABASE_PATH
    ? resolveFromRoot(String(env.DATABASE_PATH))
    : path.join(dataDir, 'trener.sqlite');
  return { rootDir, siteDir: path.join(rootDir, 'site'), dataDir, databasePath };
}

/**
 * Читает и валидирует конфигурацию из переменных окружения.
 * @param {Record<string, string | undefined>} [env]
 */
function loadConfig(env = process.env) {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Некорректная конфигурация окружения: ${details}`);
  }
  const e = parsed.data;
  const nodeEnv = e.NODE_ENV;
  const port = e.PORT;
  const isLoopbackHost = (/** @type {string} */ value) =>
    ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(String(value).toLowerCase());

  let publicUrl;
  try {
    publicUrl = new URL(e.PUBLIC_ORIGIN || `http://localhost:${port}`);
  } catch {
    throw new Error('Некорректная конфигурация: PUBLIC_ORIGIN не является URL');
  }
  if (
    !['http:', 'https:'].includes(publicUrl.protocol) ||
    publicUrl.origin === 'null' ||
    publicUrl.username ||
    publicUrl.password
  ) {
    throw new Error('Некорректная конфигурация: PUBLIC_ORIGIN должен быть http(s)-origin без логина/пароля');
  }
  if (publicUrl.pathname !== '/' || publicUrl.search || publicUrl.hash) {
    throw new Error('Некорректная конфигурация: PUBLIC_ORIGIN должен быть origin без пути, query и hash');
  }
  const publicOrigin = publicUrl.origin;
  const insecureLocalProd = Boolean(e.ALLOW_INSECURE_COOKIE_FOR_LOCAL_PROD_TEST);
  const allowedOrigins = new Set([publicOrigin]);
  if (
    (nodeEnv !== 'production' || insecureLocalProd) &&
    publicUrl.protocol === 'http:' &&
    isLoopbackHost(publicUrl.hostname)
  ) {
    // Локальная разработка/локальный prod-тест: localhost и 127.0.0.1 — один и тот же компьютер.
    const effectivePort = publicUrl.port || String(port);
    allowedOrigins.add(`http://localhost:${effectivePort}`);
    allowedOrigins.add(`http://127.0.0.1:${effectivePort}`);
  }

  if (insecureLocalProd) {
    if (!isLoopbackHost(e.HOST) || !isLoopbackHost(publicUrl.hostname)) {
      throw new Error(
        'Некорректная конфигурация: ALLOW_INSECURE_COOKIE_FOR_LOCAL_PROD_TEST допустим только для loopback (HOST=localhost/127.0.0.1 и PUBLIC_ORIGIN=http://localhost|127.0.0.1)'
      );
    }
  }

  if (nodeEnv === 'production' && !e.COOKIE_SECURE && !insecureLocalProd) {
    throw new Error('Некорректная конфигурация: в production требуется COOKIE_SECURE=true');
  }
  if (nodeEnv === 'production' && !e.PRIVATE_DATA_KEY) {
    throw new Error('Некорректная конфигурация: в production требуется PRIVATE_DATA_KEY');
  }
  if (e.PRIVATE_DATA_KEY) {
    try {
      parseKey(e.PRIVATE_DATA_KEY);
    } catch (err) {
      throw new Error(`Некорректная конфигурация: PRIVATE_DATA_KEY — ${err.message}`);
    }
  }
  if (nodeEnv === 'production' && publicUrl.protocol !== 'https:' && !insecureLocalProd) {
    throw new Error('Некорректная конфигурация: в production PUBLIC_ORIGIN должен быть https://');
  }

  const trustProxyRaw = e.TRUST_PROXY;
  const trustProxyLower = trustProxyRaw.toLowerCase();
  if (trustProxyLower === 'true') {
    throw new Error('Некорректная конфигурация: TRUST_PROXY=true запрещён; укажите 0 или CIDR/loopback прокси');
  }
  /** @type {boolean | string} */
  let trustProxy = false;
  if (!['0', '', 'false', 'off', 'no'].includes(trustProxyLower)) {
    if (/^\d+$/.test(trustProxyRaw)) {
      // Fastify 5.x намеренно fail-closed для числовых хопов: доверять можно только явному CIDR/loopback.
      throw new Error(
        'Некорректная конфигурация: TRUST_PROXY числом хопов >0 не поддерживается; укажите 0 или CIDR/loopback (например 127.0.0.1,::1)'
      );
    }
    if (/(^|,)\s*(\*|0\.0\.0\.0\/0|::\/0|0\.0\.0\.0|::)\s*(,|$)/.test(trustProxyRaw)) {
      throw new Error('Некорректная конфигурация: TRUST_PROXY не должен доверять всем адресам; укажите конкретный CIDR/loopback');
    }
    trustProxy = trustProxyRaw;
  }

  const dataPaths = resolveDataPaths(e, ROOT_DIR);
  const resolvedDataDir = dataPaths.dataDir;

  // Старый API (JSON-прогресс с ответами/решениями и /api/reset) — только явный opt-in в dev/test на loopback.
  let legacyApi = false;
  if (e.LEGACY_API) {
    if (nodeEnv === 'production') {
      throw new Error('Некорректная конфигурация: LEGACY_API запрещён в production');
    }
    if (!isLoopbackHost(e.HOST) || publicUrl.protocol !== 'http:' || !isLoopbackHost(publicUrl.hostname)) {
      throw new Error(
        'Некорректная конфигурация: legacy API (LEGACY_API=1) разрешён только на loopback с http://localhost|127.0.0.1'
      );
    }
    legacyApi = true;
  }

  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    isTest: nodeEnv === 'test',
    port,
    host: e.HOST,
    rootDir: ROOT_DIR,
    siteDir: dataPaths.siteDir,
    dataDir: resolvedDataDir,
    databasePath: dataPaths.databasePath,
    privateDataKey: e.PRIVATE_DATA_KEY || null,
    telegram: {
      botToken: e.TELEGRAM_BOT_TOKEN || null,
      adminChatId: e.TELEGRAM_ADMIN_CHAT_ID || null,
      enabled: Boolean(e.TELEGRAM_NOTIFICATIONS_ENABLED && e.TELEGRAM_BOT_TOKEN && e.TELEGRAM_ADMIN_CHAT_ID),
    },
    publicOrigin,
    allowedOrigins: [...allowedOrigins],
    cookieSecure: Boolean(e.COOKIE_SECURE),
    trustProxy,
    logLevel: e.LOG_LEVEL,
    sessionIdleDays: e.SESSION_IDLE_DAYS,
    sessionAbsoluteDays: e.SESSION_ABSOLUTE_DAYS,
    rateLimits: {
      loginIpLogin: e.RATE_LIMIT_LOGIN_IP_LOGIN,
      loginIp: e.RATE_LIMIT_LOGIN_IP,
      registerIp: e.RATE_LIMIT_REGISTER_IP,
      answerUser: e.RATE_LIMIT_ANSWER_USER,
      invitesUser: e.RATE_LIMIT_INVITES_USER,
      guestIp: e.RATE_LIMIT_GUEST_IP,
    },
    legacyApi,
    insecureLocalProd,
  };
}

module.exports = { loadConfig, resolveDataPaths, ROOT_DIR };
