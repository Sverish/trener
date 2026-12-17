// @ts-check
'use strict';

const path = require('node:path');
const Fastify = require('fastify');
const fastifyStatic = require('@fastify/static');
const fastifyHelmet = require('@fastify/helmet');
const fastifyCookie = require('@fastify/cookie');
const { serializerCompiler, validatorCompiler, hasZodFastifySchemaValidationErrors } = require('fastify-type-provider-zod');
const { loadConfig } = require('./config');
const { loadContent } = require('./content');
const { HttpError } = require('./errors');
const { v1Routes } = require('./routes/v1');
const { legacyRoutes } = require('./routes/legacy');

function isApiV1(url) {
  return url === '/api/v1' || String(url).startsWith('/api/v1/') || String(url).startsWith('/api/v1?');
}

function legacyError(reply, status, message, requestId) {
  return reply.code(status).send({ error: message, ...(requestId ? { requestId } : {}) });
}

function v1Error(reply, status, code, message, requestId, details) {
  return reply.code(status).send({
    error: { code, message, ...(details !== undefined ? { details } : {}) },
    requestId,
  });
}

function checkOriginAndJson(request, config) {
  if (!String(request.url).startsWith('/api/')) return;
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;

  const methodHasBody = ['POST', 'PUT', 'PATCH'].includes(request.method);
  if (methodHasBody) {
    const contentType = String(request.headers['content-type'] || '');
    if (!/^application\/json\b/i.test(contentType)) {
      throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Требуется Content-Type: application/json');
    }
  }

  const originHeader = request.headers.origin;
  let origin = '';
  if (typeof originHeader === 'string' && originHeader) {
    origin = originHeader;
  } else {
    const referer = request.headers.referer;
    if (typeof referer === 'string' && referer) {
      try {
        origin = new URL(referer).origin;
      } catch {
        origin = '';
      }
    }
  }
  const allowed = Array.isArray(config.allowedOrigins) && config.allowedOrigins.length
    ? config.allowedOrigins
    : [config.publicOrigin];
  if (!origin || !allowed.includes(origin)) {
    throw new HttpError(403, 'FORBIDDEN_ORIGIN', 'Запрос с недопустимого источника');
  }
}

/**
 * Собирает приложение Fastify, не начиная слушать порт.
 */
async function buildApp(opts = {}) {
  const config = opts.config || loadConfig(process.env);
  const content = opts.content || loadContent({ siteDir: config.siteDir });
  const appOptions = opts.appOptions || {};

  const logger =
    appOptions.logger !== undefined
      ? appOptions.logger
      : config.nodeEnv === 'test'
        ? false
        : {
            level: config.logLevel,
            redact: {
              paths: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
              censor: '[redacted]',
            },
          };

  const app = Fastify({
    logger,
    trustProxy: config.trustProxy,
    bodyLimit: 16 * 1024,
    ...(appOptions.fastify || {}),
  });

  app.decorate('config', config);
  app.decorate('content', content);
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.setErrorHandler((error, request, reply) => {
    const err = /** @type {any} */ (error);
    const requestId = request.id;
    const isV1 = isApiV1(request.url);

    let status = Number(err.statusCode) || 500;
    let code = typeof err.code === 'string' && err.code.startsWith('FST_') ? 'BAD_REQUEST' : err.code;
    let message = err.message || 'Внутренняя ошибка сервера';
    let details;

    if (hasZodFastifySchemaValidationErrors(err) || err.validation || (err.name === 'ZodError')) {
      status = 400;
      code = 'VALIDATION_ERROR';
      message = 'Некорректные данные запроса';
      if (err.validation) {
        details = err.validation.map((v) => ({ path: v.instancePath || v.params?.missingProperty || '', message: v.message }));
      } else if (Array.isArray(err.issues)) {
        details = err.issues.map((i) => ({ path: (i.path || []).join('.'), message: i.message }));
      }
    } else if (status === 413 || err.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      status = 413;
      code = 'PAYLOAD_TOO_LARGE';
      message = 'Слишком большой запрос';
    } else if (status === 415 || err.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') {
      status = 415;
      code = 'UNSUPPORTED_MEDIA_TYPE';
      message = 'Неподдерживаемый тип содержимого';
    } else if (status === 400) {
      code = code || 'BAD_REQUEST';
    } else if (status >= 500) {
      request.log.error({ err }, 'Необработанная ошибка запроса');
      status = 500;
      code = 'INTERNAL_ERROR';
      message = 'Внутренняя ошибка сервера';
      details = undefined;
    }

    if (isV1) {
      return v1Error(reply, status, String(code || 'ERROR'), message, requestId, details);
    }
    // Старый API/статика: плоский формат { error: string } до этапа C.
    if (status >= 500) request.log.error({ err }, 'Ошибка запроса');
    return legacyError(reply, status, status >= 500 ? 'Внутренняя ошибка сервера' : message, requestId);
  });

  app.setNotFoundHandler((request, reply) => {
    if (isApiV1(request.url)) {
      return v1Error(reply, 404, 'NOT_FOUND', 'Маршрут не найден', request.id);
    }
    if (String(request.url).startsWith('/api/')) {
      return legacyError(reply, 404, 'Неизвестный API-маршрут', request.id);
    }
    return reply.code(404).type('text/plain; charset=utf-8').send('Not found');
  });

  await app.register(fastifyHelmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        objectSrc: ["'none'"],
        upgradeInsecureRequests: config.isProduction ? [] : null,
      },
    },
  });
  await app.register(fastifyCookie);

  app.addHook('preHandler', async (request) => {
    checkOriginAndJson(request, config);
  });

  await app.register(v1Routes);
  if (config.legacyApi) {
    await app.register(legacyRoutes);
  }

  // Статика сайта; каталог site/data/** наружу не раздаётся (только через API).
  await app.register(fastifyStatic, {
    root: config.siteDir,
    prefix: '/',
    index: ['index.html'],
    setHeaders: (reply, filePath) => {
      if (/\.m?js$/i.test(filePath)) reply.header('Content-Type', 'text/javascript; charset=utf-8');
    },
    allowedPath: (pathName) => {
      const normalized = String(pathName).replace(/\\/g, '/').replace(/\/+/g, '/');
      let decoded;
      try {
        decoded = decodeURIComponent(normalized);
      } catch {
        return false;
      }
      const clean = path.posix.normalize(decoded).toLowerCase();
      if (clean === '/data' || clean.startsWith('/data/') || clean.startsWith('data/') || clean === 'data') {
        return false;
      }
      return true;
    },
  });

  return app;
}

module.exports = { buildApp };
