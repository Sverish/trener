// @ts-check
'use strict';

const path = require('node:path');
const { z } = require('zod');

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
  PUBLIC_ORIGIN: z.string().url().optional(),
  COOKIE_SECURE: boolFromEnv(false),
  ALLOW_INSECURE_COOKIE_FOR_LOCAL_PROD_TEST: boolFromEnv(false),
  TRUST_PROXY: z.string().trim().default('0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SESSION_IDLE_DAYS: intFromEnv(30, 1, 365),
  SESSION_ABSOLUTE_DAYS: intFromEnv(90, 1, 730),
  RATE_LIMIT_LOGIN_IP_LOGIN: intFromEnv(10, 1, 10000),
  RATE_LIMIT_LOGIN_IP: intFromEnv(50, 1, 100000),
  RATE_LIMIT_REGISTER_IP: intFromEnv(10, 1, 10000),
  RATE_LIMIT_ANSWER_USER: intFromEnv(120, 1, 100000),
  RATE_LIMIT_INVITES_USER: intFromEnv(10, 1, 10000),
}).passthrough();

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
  const publicOrigin = new URL(e.PUBLIC_ORIGIN || `http://localhost:${port}`).origin;
  const allowedOrigins = new Set([publicOrigin]);
  if (!e.PUBLIC_ORIGIN && nodeEnv !== 'production') {
    // Локальная разработка: localhost и 127.0.0.1 — один и тот же компьютер.
    allowedOrigins.add(`http://localhost:${port}`);
    allowedOrigins.add(`http://127.0.0.1:${port}`);
  }

  if (nodeEnv === 'production' && !e.COOKIE_SECURE && !e.ALLOW_INSECURE_COOKIE_FOR_LOCAL_PROD_TEST) {
    throw new Error('Некорректная конфигурация: в production требуется COOKIE_SECURE=true');
  }

  const trustProxyRaw = e.TRUST_PROXY;
  if (trustProxyRaw.toLowerCase() === 'true') {
    throw new Error('Некорректная конфигурация: TRUST_PROXY=true запрещён; укажите число хопов или CIDR');
  }
  const trustProxy = /^\d+$/.test(trustProxyRaw) ? Number(trustProxyRaw) : trustProxyRaw;

  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    isTest: nodeEnv === 'test',
    port,
    host: e.HOST,
    rootDir: ROOT_DIR,
    siteDir: path.join(ROOT_DIR, 'site'),
    dataDir: e.DATA_DIR ? path.resolve(e.DATA_DIR) : path.join(ROOT_DIR, 'server', 'data'),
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
    },
    // Старый API (JSON-прогресс) живёт только в dev/test до этапа C.
    legacyApi: nodeEnv !== 'production',
  };
}

module.exports = { loadConfig, ROOT_DIR };
