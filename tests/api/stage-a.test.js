// @ts-check
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig } = require('../../server/config');
const { loadContent } = require('../../server/content');
const { bankSchema, catalogSchema } = require('../../server/content/schemas');
const { buildApp } = require('../../server/app');

const ROOT = path.resolve(__dirname, '..', '..');
const SITE_DIR = path.join(ROOT, 'site');
const SUBTOPIC_ID = 'math-8-uravneniya-i-sistemy-t01-s01';

function testEnv(extra = {}) {
  const env = {
    NODE_ENV: 'test',
    PORT: '3000',
    HOST: '127.0.0.1',
    PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
    DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'trener-stage-a-')),
    ...extra,
  };
  // Legacy API теперь только явный opt-in в dev/test.
  if (env.NODE_ENV !== 'production' && env.LEGACY_API === undefined) env.LEGACY_API = '1';
  return env;
}

async function makeApp(env = testEnv(), content) {
  const config = loadConfig(env);
  const app = await buildApp({
    config,
    content: content || loadContent({ siteDir: config.siteDir }),
    appOptions: { logger: false },
  });
  return { app, config };
}

test('v1: health, ready, catalog, topic content (allowlist DTO)', async () => {
  const env = testEnv();
  const { app } = await makeApp(env);
  try {
    const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
    assert.equal(health.statusCode, 200);
    assert.equal(health.json().ok, true);
    assert.equal(health.json().service, 'trener');

    const ready = await app.inject({ method: 'GET', url: '/api/v1/ready' });
    assert.equal(ready.statusCode, 200);
    assert.equal(ready.json().ok, true);

    const catalog = await app.inject({ method: 'GET', url: '/api/v1/catalog' });
    assert.equal(catalog.statusCode, 200);
    const cat = catalog.json();
    assert.ok(Array.isArray(cat.subjects) && cat.subjects.length >= 3);
    const math = cat.subjects.find((s) => s.id === 'math');
    const algebra8 = math.courses
      .filter((c) => c.id === 'algebra')
      .flatMap((c) => c.grades)
      .find((g) => g.grade === 8);
    const live = algebra8.sections.flatMap((s) => s.topics).flatMap((t) => t.subtopics).find((s) => s.id === SUBTOPIC_ID);
    assert.equal(live.taskCount, 15);

    const topic = await app.inject({ method: 'GET', url: `/api/v1/topics/${SUBTOPIC_ID}` });
    assert.equal(topic.statusCode, 200);
    const body = topic.json();
    assert.deepEqual(Object.keys(body).sort(), ['tasks', 'topic']);
    assert.equal(body.topic.subtopicId, SUBTOPIC_ID);
    assert.equal(body.tasks.length, 15);
    for (const task of body.tasks) {
      assert.deepEqual(Object.keys(task).sort(), ['difficulty', 'hint', 'id', 'statement']);
    }
    assert.ok(!topic.body.includes('answer_display'));
    assert.ok(!topic.body.includes('solution'));
    assert.ok(!topic.body.includes('"answer"'));

    const fixed = await app.inject({ method: 'GET', url: '/api/v1/topics/unknown-topic' });
    assert.equal(fixed.statusCode, 404);
    assert.equal(fixed.json().error.code, 'TOPIC_NOT_FOUND');
    assert.equal(typeof fixed.json().requestId, 'string');

    // Слишком длинный path-параметр не матчится (maxParamLength=100) → 404 в конверте v1.
    const tooLong = await app.inject({ method: 'GET', url: `/api/v1/topics/${'a'.repeat(150)}` });
    assert.ok([400, 404].includes(tooLong.statusCode));
    assert.equal(tooLong.json().error.code, tooLong.statusCode === 400 ? 'VALIDATION_ERROR' : 'NOT_FOUND');
    assert.equal(typeof tooLong.json().requestId, 'string');
  } finally {
    await app.close();
    fs.rmSync(env.DATA_DIR, { recursive: true, force: true });
  }
});

test('безопасность: CSP, статика, запрет /data/**, Origin и Content-Type', async () => {
  const env = testEnv();
  const { app } = await makeApp(env);
  try {
    const index = await app.inject({ method: 'GET', url: '/' });
    assert.equal(index.statusCode, 200);
    const csp = String(index.headers['content-security-policy'] || '');
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /style-src 'self'/);
    assert.match(csp, /img-src 'self' data:/);
    assert.doesNotMatch(csp, /unsafe-inline/);
    assert.equal(index.headers['x-content-type-options'], 'nosniff');
    assert.equal(index.headers['x-powered-by'], undefined);
    assert.ok(!index.body.includes('style="--score'));

    const js = await app.inject({ method: 'GET', url: '/js/app.js' });
    assert.equal(js.statusCode, 200);
    assert.match(js.headers['content-type'], /^text\/javascript/);

    for (const blocked of ['/data/catalog.json', '/data/math/8/algebra/uravneniya-i-sistemy.json', '/data/']) {
      const res = await app.inject({ method: 'GET', url: blocked });
      assert.equal(res.statusCode, 404, blocked);
      assert.ok(!res.body.includes('"answer"'), blocked);
    }
    for (const trav of ['/..%2fpackage.json', '/%2e%2e/package.json', '/..%5cpackage.json', '/css/..%2f..%2fpackage.json']) {
      const res = await app.inject({ method: 'GET', url: trav });
      assert.notEqual(res.statusCode, 200, trav);
      assert.ok(!res.body.includes('"name": "trener"'), trav);
    }

    const payload = { subtopicId: SUBTOPIC_ID, taskId: 'math-8-uravneniya-i-sistemy-001', answer: '-3; 3' };
    const noOrigin = await app.inject({ method: 'POST', url: '/api/answer', payload });
    assert.equal(noOrigin.statusCode, 403);
    assert.equal(typeof noOrigin.json().error, 'string');

    const badOrigin = await app.inject({
      method: 'POST', url: '/api/answer', payload, headers: { origin: 'https://evil.example' },
    });
    assert.equal(badOrigin.statusCode, 403);

    const refBad = await app.inject({
      method: 'POST', url: '/api/answer', payload, headers: { referer: 'https://evil.example/page' },
    });
    assert.equal(refBad.statusCode, 403);

    const badType = await app.inject({
      method: 'POST',
      url: '/api/answer',
      payload: JSON.stringify(payload),
      headers: { origin: env.PUBLIC_ORIGIN, 'content-type': 'text/plain' },
    });
    assert.equal(badType.statusCode, 415);

    const ok = await app.inject({
      method: 'POST',
      url: '/api/answer',
      payload,
      headers: { origin: env.PUBLIC_ORIGIN },
    });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().correct, true);
  } finally {
    await app.close();
    fs.rmSync(env.DATA_DIR, { recursive: true, force: true });
  }
});

test('production-режим: нет legacy API и /api/reset; строгий конфиг', async () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  assert.throws(() => loadConfig({ NODE_ENV: 'production', COOKIE_SECURE: 'false' }), /COOKIE_SECURE=true/);
  assert.throws(() => loadConfig({ NODE_ENV: 'production', COOKIE_SECURE: 'true', TRUST_PROXY: 'true' }), /PRIVATE_DATA_KEY/);
  assert.throws(
    () =>
      loadConfig({
        NODE_ENV: 'production',
        COOKIE_SECURE: 'true',
        PRIVATE_DATA_KEY: key,
        PUBLIC_ORIGIN: 'https://trener.example',
        TRUST_PROXY: 'true',
      }),
    /TRUST_PROXY=true/
  );
  for (const broad of ['*', '0.0.0.0/0', '::/0', '10.0.0.0/8, 0.0.0.0/0', '0.0.0.0', '::']) {
    assert.throws(() => loadConfig({ NODE_ENV: 'test', TRUST_PROXY: broad }), /TRUST_PROXY/, broad);
  }
  assert.equal(loadConfig({ NODE_ENV: 'test', TRUST_PROXY: 'false' }).trustProxy, false);
  assert.equal(loadConfig({ NODE_ENV: 'test', TRUST_PROXY: 'off' }).trustProxy, false);
  assert.equal(loadConfig({ NODE_ENV: 'test', TRUST_PROXY: '127.0.0.1,::1' }).trustProxy, '127.0.0.1,::1');

  // Legacy API выключен по умолчанию и запрещён в production; включается только явно на loopback.
  assert.equal(loadConfig({ NODE_ENV: 'development' }).legacyApi, false);
  assert.equal(loadConfig({ NODE_ENV: 'test' }).legacyApi, false);
  assert.equal(loadConfig({ NODE_ENV: 'test', LEGACY_API: '1' }).legacyApi, true);
  assert.throws(
    () => loadConfig({ NODE_ENV: 'development', LEGACY_API: '1', HOST: '0.0.0.0' }),
    /legacy API/
  );
  assert.throws(
    () => loadConfig({ NODE_ENV: 'development', LEGACY_API: '1', PUBLIC_ORIGIN: 'https://trener.example' }),
    /legacy API/
  );
  assert.throws(
    () =>
      loadConfig({
        NODE_ENV: 'production',
        COOKIE_SECURE: 'true',
        PRIVATE_DATA_KEY: key,
        PUBLIC_ORIGIN: 'https://trener.example',
        LEGACY_API: '1',
      }),
    /LEGACY_API запрещён/
  );

  const env = testEnv({
    NODE_ENV: 'production',
    COOKIE_SECURE: 'true',
    PRIVATE_DATA_KEY: key,
    PUBLIC_ORIGIN: 'https://trener.example',
  });
  const { app } = await makeApp(env);
  try {
    const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
    assert.equal(health.statusCode, 200);

    for (const [method, url] of [
      ['POST', '/api/reset'],
      ['POST', '/api/answer'],
      ['GET', '/api/catalog'],
      ['GET', `/api/topics/${SUBTOPIC_ID}`],
    ]) {
      const res = await app.inject({
        method,
        url,
        payload: method === 'POST' ? { subtopicId: SUBTOPIC_ID } : undefined,
        headers: { origin: 'https://trener.example' },
      });
      assert.equal(res.statusCode, 404, `${method} ${url} must not exist in production`);
      assert.ok(res.json().error, `${method} ${url}: должен быть JSON error`);
    }

    const index = await app.inject({ method: 'GET', url: '/' });
    assert.equal(index.statusCode, 200);
    const csp = String(index.headers['content-security-policy'] || '');
    assert.match(csp, /upgrade-insecure-requests/);
  } finally {
    await app.close();
    fs.rmSync(env.DATA_DIR, { recursive: true, force: true });
  }
});

test('контент: Zod-схемы отклоняют лишние/некорректные поля', () => {
  const bank = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'site', 'data', 'math', '8', 'algebra', 'uravneniya-i-sistemy.json'), 'utf8')
  );
  assert.equal(bankSchema.safeParse(bank).success, true);
  const bad = structuredClone(bank);
  bad.tasks[0].difficulty = 'super-hard';
  assert.equal(bankSchema.safeParse(bad).success, false);
  const extra = structuredClone(bank);
  extra.unexpectedField = true;
  assert.equal(bankSchema.safeParse(extra).success, false);
  const catalog = JSON.parse(fs.readFileSync(path.join(SITE_DIR, 'data', 'catalog.json'), 'utf8'));
  assert.equal(catalogSchema.safeParse(catalog).success, true);
});

test('контент: loadContent падает при ошибке в банке (fail fast)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trener-content-'));
  const siteCopy = path.join(tmp, 'site');
  const dataDir = path.join(siteCopy, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.copyFileSync(path.join(SITE_DIR, 'data', 'catalog.json'), path.join(dataDir, 'catalog.json'));
  const bankPath = path.join(dataDir, 'math', '8', 'algebra', 'uravneniya-i-sistemy.json');
  fs.mkdirSync(path.dirname(bankPath), { recursive: true });
  const bank = JSON.parse(fs.readFileSync(path.join(SITE_DIR, 'data', 'math', '8', 'algebra', 'uravneniya-i-sistemy.json'), 'utf8'));
  bank.tasks[0].answer = ['not-a-number'];
  fs.writeFileSync(bankPath, JSON.stringify(bank), 'utf8');
  assert.throws(() => loadContent({ siteDir: siteCopy }), /Ошибки валидации контента|не парсится чекером/);
  fs.rmSync(tmp, { recursive: true, force: true });
});
