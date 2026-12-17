'use strict';

/**
 * Запускает E2E-сценарий в браузере (Playwright) на изолированном сервере:
 * временная БД в temp, случайный порт, владелец создаётся скриптом create-user.js,
 * legacy API выключен, Telegram выключен.
 *
 * Запуск: npm run test:e2e (нужен playwright и установленный Chromium).
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { ROOT, getFreePort, request } = require('./helpers');

const OWNER_LOGIN = 'e2eowner';
const OWNER_PASSWORD = `E2E-${crypto.randomBytes(12).toString('base64url')}-2026`;
const PRIVATE_KEY = crypto.randomBytes(32).toString('base64');

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  await new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      resolve();
    };
    const timer = setTimeout(done, 3000);
    const killTimer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      setTimeout(done, 1000);
    }, 2000);
    child.once('exit', done);
    child.kill();
  });
}

async function removeDirWithRetry(dir) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      await delay(200);
    }
  }
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trener-e2e-'));
  let child = null;
  try {
    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const env = {
      ...process.env,
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: String(port),
      PUBLIC_ORIGIN: baseUrl,
      DATA_DIR: dir,
      DATABASE_PATH: path.join(dir, 'trener.sqlite'),
      PRIVATE_DATA_KEY: PRIVATE_KEY,
      TRENER_SKIP_DOTENV: '1',
      TELEGRAM_NOTIFICATIONS_ENABLED: '0',
      RATE_LIMIT_LOGIN_IP_LOGIN: '100',
      RATE_LIMIT_LOGIN_IP: '200',
      RATE_LIMIT_ANSWER_USER: '1000',
      RATE_LIMIT_GUEST_IP: '1000',
    };
    delete env.LEGACY_API;
    delete env.TELEGRAM_BOT_TOKEN;
    delete env.TELEGRAM_ADMIN_CHAT_ID;
    delete env.COOKIE_SECURE;
    delete env.ALLOW_INSECURE_COOKIE_FOR_LOCAL_PROD_TEST;
    delete env.TRUST_PROXY;
    delete env.TRENER_TEST_KEY;
    delete env.BASE_URL;
    delete env.E2E_OWNER_LOGIN;
    delete env.E2E_OWNER_PASSWORD;
    for (const key of Object.keys(env)) {
      if (key.startsWith('RATE_LIMIT_') && !['RATE_LIMIT_LOGIN_IP_LOGIN', 'RATE_LIMIT_LOGIN_IP', 'RATE_LIMIT_ANSWER_USER', 'RATE_LIMIT_GUEST_IP'].includes(key)) {
        delete env[key];
      }
      if (key.startsWith('RETENTION_')) delete env[key];
    }

    const created = spawnSync(
      process.execPath,
      [
        path.join(ROOT, 'scripts', 'create-user.js'),
        '--role',
        'admin',
        '--login',
        OWNER_LOGIN,
        '--name',
        'E2E Владелец',
        '--password',
        OWNER_PASSWORD,
      ],
      { env, cwd: ROOT, encoding: 'utf8', windowsHide: true, timeout: 30000 }
    );
    if (created.error) throw new Error(`Не удалось запустить create-user.js: ${created.error.message}`);
    if (created.status !== 0) {
      throw new Error(`Не удалось создать тестового владельца: ${created.stderr || created.stdout}`);
    }

    child = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], {
      env,
      cwd: ROOT,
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

    const deadline = Date.now() + 10000;
    let up = false;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`Сервер завершился раньше времени: ${output}`);
      try {
        const res = await request(port, 'GET', '/api/v1/health');
        if (res.status === 200 && res.json && res.json.ok) {
          up = true;
          break;
        }
      } catch {
        // ещё стартует
      }
      await delay(100);
    }
    if (!up) throw new Error(`Сервер не поднялся на порту ${port}: ${output}`);

    const run = spawnSync(process.execPath, [path.join(ROOT, 'tests', 'qa', 'browser-scenario.playwright.js')], {
      env: {
        ...env,
        BASE_URL: baseUrl,
        E2E_OWNER_LOGIN: OWNER_LOGIN,
        E2E_OWNER_PASSWORD: OWNER_PASSWORD,
        REQUIRE_PLAYWRIGHT: '1',
      },
      cwd: ROOT,
      stdio: 'inherit',
      windowsHide: true,
      timeout: 180000,
    });
    if (run.error) throw new Error(`E2E-сценарий не запустился/завис: ${run.error.message}`);
    if (run.status !== 0) {
      throw new Error(`E2E-сценарий завершился с кодом ${run.status}`);
    }
  } finally {
    await stopChild(child);
    await removeDirWithRetry(dir);
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
