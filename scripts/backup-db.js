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

/** Нормализует путь для сравнения (Windows — без учёта регистра, с учётом symlink/8.3). */
function normalizePathForCompare(filePath) {
  let resolved = path.resolve(filePath);
  try {
    resolved = fs.realpathSync.native(resolved);
  } catch {
    // файла ещё нет — сравниваем нормализованный путь
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function verifyIntegrity(filePath) {
  const check = new DatabaseSync(filePath);
  try {
    const row = check.prepare('PRAGMA integrity_check').get();
    const result = row ? Object.values(row)[0] : null;
    if (result !== 'ok') throw new Error('Проверка целостности резервной копии не прошла');
  } finally {
    check.close();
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
  const destNorm = normalizePathForCompare(dest);
  for (const candidate of [source, `${source}-wal`, `${source}-shm`]) {
    if (normalizePathForCompare(candidate) === destNorm) {
      throw new Error('Путь назначения совпадает с файлом БД (или его WAL/SHM)');
    }
  }
  if (opts.siteDir) {
    const siteDir = path.resolve(opts.siteDir);
    const rel = path.relative(siteDir, dest);
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
      throw new Error('Резервная копия не может находиться внутри site/ (web-root)');
    }
  }
  if (fs.existsSync(dest) && !opts.force) {
    throw new Error('Файл назначения уже существует (используйте --force для перезаписи)');
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });

  const stamp = `${process.pid}-${Date.now()}`;
  const tmp = `${dest}.tmp-${stamp}`;
  const old = `${dest}.old-${stamp}`;
  // Пишем во временный файл с правами 0600 и заменяем цель только после проверки целостности.
  const fd = fs.openSync(tmp, 'wx', 0o600);
  fs.closeSync(fd);
  try {
    const db = new DatabaseSync(source);
    try {
      db.exec('PRAGMA busy_timeout = 5000;');
      await backup(db, tmp);
    } finally {
      db.close();
    }
    try {
      fs.chmodSync(tmp, 0o600);
    } catch {
      // На Windows chmod может быть ограничен — не критично для работы скрипта.
    }
    verifyIntegrity(tmp);
    if (fs.existsSync(dest)) {
      fs.renameSync(dest, old);
      try {
        fs.renameSync(tmp, dest);
      } catch (err) {
        try {
          fs.renameSync(old, dest);
        } catch {
          // ignore
        }
        throw err;
      }
      fs.rmSync(old, { force: true });
    } else {
      fs.renameSync(tmp, dest);
    }
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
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
