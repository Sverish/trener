// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { loadConfig } = require('./config');
const { loadContent } = require('./content');
const { buildApp } = require('./app');

async function main() {
  const envFile = path.join(__dirname, '..', '.env');
  if (process.env.TRENER_SKIP_DOTENV !== '1' && fs.existsSync(envFile)) {
    if (typeof process.loadEnvFile !== 'function') {
      console.error('Не удалось загрузить .env: process.loadEnvFile недоступен (нужен Node.js 26.x)');
      process.exit(1);
    }
    try {
      process.loadEnvFile(envFile);
    } catch (err) {
      // Fail-fast: при существующем .env ошибка загрузки не должна приводить к запуску с небезопасными дефолтами.
      console.error(`Не удалось загрузить .env: ${err.message}`);
      process.exit(1);
    }
  }

  const config = loadConfig(process.env);
  if (config.insecureLocalProd) {
    console.warn('ВНИМАНИЕ: ALLOW_INSECURE_COOKIE_FOR_LOCAL_PROD_TEST=1 — cookie без Secure/__Host-; только для локального теста на loopback!');
  }
  console.log(
    `Режим: NODE_ENV=${config.nodeEnv}, production=${config.isProduction}, legacyApi=${config.legacyApi}, telegram=${config.telegram.enabled}`
  );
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
    const forceTimer = setTimeout(() => {
      console.error('Принудительное завершение: сервер не остановился за 10 секунд');
      process.exit(1);
    }, 10000);
    if (typeof forceTimer.unref === 'function') forceTimer.unref();
    let code = 0;
    try {
      await app.close();
    } catch (err) {
      console.error('Ошибка остановки сервера:', err.message);
      code = 1;
    } finally {
      clearTimeout(forceTimer);
    }
    process.exit(code);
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
