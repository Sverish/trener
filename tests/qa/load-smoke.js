'use strict';

/**
 * Нагрузочный smoke: N учеников (по умолчанию 50) входят по ключу и отвечают на все 15 заданий темы.
 * Запуск: node tests/qa/load-smoke.js   (или npm run test:load)
 * Использует временную БД и не требует реального порта (fastify.inject).
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig } = require('../../server/config');
const { loadContent } = require('../../server/content');
const { buildApp } = require('../../server/app');
const { generateAccessKey, hashAccessKey, generateId } = require('../../server/security/keys');

const ROOT = path.resolve(__dirname, '..', '..');
const SUBTOPIC_ID = 'math-8-uravneniya-i-sistemy-t01-s01';
const ORIGIN = 'http://127.0.0.1:3000';

function correctAnswerFor(task) {
  return task.answer && task.answer.length ? task.answer.join('; ') : 'нет корней';
}

async function main() {
  const count = Math.max(1, Number(process.env.LOAD_STUDENTS) || 50);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trener-load-'));
  const content = loadContent({ siteDir: path.join(ROOT, 'site') });
  const bank = content.banks.get(SUBTOPIC_ID);
  const config = loadConfig({
    NODE_ENV: 'test',
    PORT: '3000',
    HOST: '127.0.0.1',
    PUBLIC_ORIGIN: ORIGIN,
    DATA_DIR: dir,
    RATE_LIMIT_LOGIN_IP_LOGIN: String(count + 10),
    RATE_LIMIT_LOGIN_IP: String(count + 10),
    RATE_LIMIT_ANSWER_USER: '1000',
    TRENER_SKIP_DOTENV: '1',
  });
  let app = null;
  const started = Date.now();
  try {
    app = await buildApp({ config, content, appOptions: { logger: false } });
    const keys = [];
    for (let i = 0; i < count; i++) {
      const key = generateAccessKey();
      const login = `u-load${String(i + 1).padStart(4, '0')}`;
      app.repos.users.create({
        id: generateId(),
        login,
        displayName: login,
        role: 'student',
        passwordHash: hashAccessKey(key),
        createdAt: new Date().toISOString(),
      });
      keys.push(key);
    }

    let answers = 0;
    let failures = 0;
    for (let i = 0; i < count; i++) {
      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/key',
        payload: { key: keys[i] },
        headers: { origin: ORIGIN },
      });
      if (loginRes.statusCode !== 200) {
        failures += 1;
        continue;
      }
      const raw = loginRes.headers['set-cookie'];
      const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
      const cookie = list[0].split(';')[0];
      for (let j = 0; j < bank.tasks.length; j++) {
        const task = bank.tasks[j];
        const answer = j % 5 === 0 ? '0' : correctAnswerFor(task);
        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/answer',
          payload: { subtopicId: SUBTOPIC_ID, taskId: task.id, answer },
          headers: { origin: ORIGIN, cookie },
        });
        answers += 1;
        if (res.statusCode !== 200) failures += 1;
      }
    }
    const elapsedMs = Date.now() - started;
    const attempts = app.db.prepare('SELECT COUNT(*) AS c FROM attempts').get().c;
    const notifications = app.db.prepare('SELECT COUNT(*) AS c FROM notifications').get().c;
    const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    console.log(
      `Load smoke: учеников ${count}, ответов ${answers}, ошибок ${failures}, ` +
        `попыток в БД ${attempts}, уведомлений ${notifications}, время ${elapsedMs} мс, RSS ${rssMb} МБ.`
    );
    if (failures > 0 || attempts !== count * bank.tasks.length || notifications !== count) {
      throw new Error('Нагрузочный smoke выявил ошибки');
    }
  } finally {
    if (app) await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
