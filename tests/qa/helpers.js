'use strict';

/**
 * Общие помощники QA-тестов (не тестовый файл, подключается через require).
 * Тесты поднимают собственный экземпляр сервера на случайном порту с временным
 * DATA_DIR, чтобы не затрагивать рабочий server/data/progress.json.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const ROOT = path.resolve(__dirname, '..', '..');
const SUBTOPIC_ID = 'math-8-uravneniya-i-sistemy-t01-s01';
const BANK_PATH = path.join(ROOT, 'site', 'data', 'math', '8', 'algebra', 'uravneniya-i-sistemy.json');
const SERVER_PATH = path.join(ROOT, 'server', 'server.js');

function loadBank() {
  return JSON.parse(fs.readFileSync(BANK_PATH, 'utf8'));
}

function makeTempDir(prefix = 'trener-qa-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function removeDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

/**
 * Простой HTTP-запрос без keep-alive.
 * @param {number} port
 * @param {string} method
 * @param {string} reqPath
 * @param {any} [body] объект (JSON) или строка (как есть)
 * @param {{ headers?: Record<string, string> }} [opts]
 */
function request(port, method, reqPath, body, opts = {}) {
  return new Promise((resolve, reject) => {
    let payload = null;
    const headers = { ...(opts.headers || {}) };
    const methodUpper = String(method || 'GET').toUpperCase();
    if (body !== undefined && body !== null) {
      payload = typeof body === 'string' ? body : JSON.stringify(body);
      if (!headers['Content-Type'] && !headers['content-type']) headers['Content-Type'] = 'application/json';
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(methodUpper)) {
      const hasOrigin = headers.Origin || headers.origin || headers.Referer || headers.referer;
      if (!hasOrigin) headers.Origin = `http://127.0.0.1:${port}`;
    }
    if (payload !== null) headers['Content-Length'] = Buffer.byteLength(payload);

    const req = http.request(
      { host: '127.0.0.1', port, path: reqPath, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          const text = buffer.toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // не JSON — оставляем null
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json, buffer });
        });
      }
    );
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

/**
 * Поднимает server/server.js в текущем процессе на случайном порту с временным DATA_DIR.
 * Можно вызывать несколько раз в одном процессе: модуль перезагружается,
 * чтобы каждый экземпляр получил свой PROGRESS_DIR.
 */
async function startServer(dataDirGiven) {
  const dataDir = dataDirGiven || makeTempDir();
  const port = await getFreePort();
  process.env.DATA_DIR = dataDir;
  process.env.NODE_ENV = 'test';
  process.env.PUBLIC_ORIGIN = `http://127.0.0.1:${port}`;
  process.env.PORT = String(port);
  process.env.HOST = '127.0.0.1';
  process.env.LEGACY_API = '1';
  process.env.DATABASE_PATH = path.join(dataDir, 'trener.sqlite');
  process.env.TRENER_SKIP_DOTENV = '1';
  delete process.env.COOKIE_SECURE;

  const { loadConfig } = require(path.join(ROOT, 'server', 'config.js'));
  const { loadContent } = require(path.join(ROOT, 'server', 'content', 'index.js'));
  const { buildApp } = require(path.join(ROOT, 'server', 'app.js'));
  const config = loadConfig(process.env);
  const content = loadContent({ siteDir: config.siteDir });
  const app = await buildApp({ config, content });
  await app.listen({ port, host: '127.0.0.1' });
  return {
    app,
    server: app.server,
    port,
    dataDir,
    progressFile: path.join(dataDir, 'progress.json'),
    close: async () => {
      await app.close();
    },
  };
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** Запускает server/server.js отдельным процессом (для проверки перезапуска). */
async function spawnServer({ dataDir, port }) {
  const child = spawn(process.execPath, [SERVER_PATH], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: String(port),
      DATA_DIR: dataDir,
      DATABASE_PATH: path.join(dataDir, 'trener.sqlite'),
      TRENER_SKIP_DOTENV: '1',
      PUBLIC_ORIGIN: `http://127.0.0.1:${port}`,
      COOKIE_SECURE: 'false',
      LEGACY_API: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let output = '';
  child.stdout.on('data', (c) => {
    output += c.toString('utf8');
  });
  child.stderr.on('data', (c) => {
    output += c.toString('utf8');
  });

  const deadline = Date.now() + 8000;
  let lastErr = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Дочерний сервер завершился с кодом ${child.exitCode}: ${output}`);
    }
    try {
      const res = await request(port, 'GET', '/api/v1/health');
      if (res.status === 200 && res.json && res.json.ok) {
        return {
          child,
          port,
          getOutput: () => output,
          stop: async () => {
            if (child.exitCode !== null) return;
            await new Promise((resolve) => {
              const timer = setTimeout(() => {
                try {
                  child.kill('SIGKILL');
                } catch {
                  // ignore
                }
                resolve();
              }, 3000);
              child.once('exit', () => {
                clearTimeout(timer);
                resolve();
              });
              child.kill();
            });
          },
        };
      }
    } catch (err) {
      lastErr = err;
    }
    await delay(120);
  }
  try {
    child.kill('SIGKILL');
  } catch {
    // ignore
  }
  throw new Error(`Сервер не поднялся на порту ${port}: ${lastErr && lastErr.message}\n${output}`);
}

function shortTaskId(n) {
  return `math-8-uravneniya-i-sistemy-${String(n).padStart(3, '0')}`;
}

module.exports = {
  ROOT,
  SUBTOPIC_ID,
  BANK_PATH,
  SERVER_PATH,
  loadBank,
  makeTempDir,
  removeDir,
  request,
  startServer,
  getFreePort,
  spawnServer,
  shortTaskId,
};
