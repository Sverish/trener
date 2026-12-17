#!/usr/bin/env node
// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync, backup } = require('node:sqlite');
const { loadConfig } = require('../server/config');

function loadEnv() {
  if (process.env.TRENER_SKIP_DOTENV === '1') return;
  const envFile = path.join(__dirname, '..', '.env');
  if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envFile);
  }
}

/**
 * Делает консистентную резервную копию SQLite через штатный backup API.
 * @param {string} sourcePath
 * @param {string} destPath
 * @param {{ siteDir?: string, force?: boolean }} [opts]
 */
async function backupDatabase(sourcePath, destPath, opts = {}) {
  const source = path.resolve(sourcePath);
  const dest = path.resolve(destPath);
  if (!fs.existsSync(source)) throw new Error(`Файл БД не найден: ${source}`);
  if (source === dest) throw new Error('Путь назначения совпадает с файлом БД');
  if (opts.siteDir) {
    const siteDir = path.resolve(opts.siteDir);
    const rel = path.relative(siteDir, dest);
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
      throw new Error('Резервная копия не может находиться внутри site/ (web-root)');
    }
  }
  if (fs.existsSync(dest)) {
    if (!opts.force) throw new Error('Файл назначения уже существует (используйте --force для перезаписи)');
    fs.rmSync(dest, { force: true });
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  // Создаём файл сразу с правами 0600, чтобы копия не была доступна другим пользователям.
  const fd = fs.openSync(dest, 'wx', 0o600);
  fs.closeSync(fd);

  const db = new DatabaseSync(source);
  try {
    db.exec('PRAGMA busy_timeout = 5000;');
    await backup(db, dest);
  } finally {
    db.close();
  }
  try {
    fs.chmodSync(dest, 0o600);
  } catch {
    // На Windows chmod может быть ограничен — не критично для работы скрипта.
  }
  const check = new DatabaseSync(dest);
  try {
    const row = check.prepare('PRAGMA integrity_check').get();
    const result = row ? Object.values(row)[0] : null;
    if (result !== 'ok') throw new Error('Проверка целостности резервной копии не прошла');
  } finally {
    check.close();
  }
  return dest;
}

async function main() {
  loadEnv();
  const config = loadConfig(process.env);
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const arg = args.find((a) => a !== '--force');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = arg
    ? path.resolve(arg)
    : path.join(config.rootDir, 'backups', `trener-${stamp}.sqlite`);
  const out = await backupDatabase(config.databasePath, dest, { siteDir: config.siteDir, force });
  console.log(`Резервная копия создана: ${out}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Ошибка резервного копирования:', err.message);
    process.exit(1);
  });
}

module.exports = { backupDatabase };
