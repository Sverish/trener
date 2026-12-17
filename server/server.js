// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { loadConfig } = require('./config');
const { loadContent } = require('./content');
const { buildApp } = require('./app');

async function main() {
  const envFile = path.join(__dirname, '..', '.env');
  if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile(envFile);
    } catch (err) {
      console.error(`Не удалось загрузить .env: ${err.message}`);
    }
  }

  const config = loadConfig(process.env);
  if (config.insecureLocalProd) {
    console.warn('ВНИМАНИЕ: ALLOW_INSECURE_COOKIE_FOR_LOCAL_PROD_TEST=1 — cookie без Secure/__Host-; только для локального теста на loopback!');
  }
  const content = loadContent({ siteDir: config.siteDir });
  const app = await buildApp({ config, content });

  let closing = false;
  async function shutdown(signal) {
    if (closing) return;
    closing = true;
    try {
      app.log.info({ signal }, 'Останавливаем сервер');
    } catch {
      // ignore
    }
    try {
      await app.close();
    } finally {
      process.exit(0);
    }
  }
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  await app.listen({ port: config.port, host: config.host });
  const shownHost = config.host === '0.0.0.0' ? 'localhost' : config.host;
  console.log(`Тренажёр запущен: http://${shownHost}:${config.port} (${config.host}:${config.port})`);
  console.log(`Контент: ${content.banks.size} тем(ы) с заданиями; API: /api/v1`);
}

main().catch((err) => {
  console.error('Ошибка запуска сервера:', err.message);
  process.exit(1);
});
