#!/usr/bin/env node
// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync, backup } = require('node:sqlite');
const { resolveDataPaths } = require('../server/config');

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

const AUTO_BACKUP_RE = /^trener-\d{4}-\d{2}-\d{2}[-T]\d{2}[-:]\d{2}[-:]\d{2}(?:[-.]\d+)?Z?\.sqlite$/;

/**
 * Оставляет в каталоге только keep самых свежих автоматических копий trener-<timestamp>.sqlite.
 * Ручные копии (trener-manual.sqlite, trener-before-update.sqlite) не трогаются.
 * Защищаемый файл (только что созданная копия) никогда не удаляется и считается среди keep.
 * @param {string} dir
 * @param {number} keep
 * @param {string | null} [protectPath]
 */
function pruneBackups(dir, keep, protectPath = null) {
  if (!Number.isInteger(keep) || keep < 1) throw new Error('--keep: ожидается целое число ≥ 1');
  if (!fs.existsSync(dir)) return 0;
  const protectNorm = protectPath ? normalizePathForCompare(protectPath) : null;
  const entries = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && AUTO_BACKUP_RE.test(entry.name))
    .map((entry) => {
      const full = path.join(dir, entry.name);
      return { name: entry.name, full, mtime: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime || b.name.localeCompare(a.name));
  if (protectNorm) {
    const idx = entries.findIndex((entry) => normalizePathForCompare(entry.full) === protectNorm);
    if (idx > 0) {
      const [protectedEntry] = entries.splice(idx, 1);
      entries.unshift(protectedEntry);
    }
  }
  const remove = entries.slice(keep);
  for (const entry of remove) {
    fs.rmSync(entry.full, { force: true });
  }
  return remove.length;
}

function parseCliArgs(argv) {
  let dest = null;
  let force = false;
  let keep = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--force') {
      if (force) throw new Error('--force указан повторно');
      force = true;
    } else if (arg === '--keep' || arg.startsWith('--keep=')) {
      if (keep !== null) throw new Error('--keep указан повторно');
      const raw = arg === '--keep' ? argv[++i] : arg.slice('--keep='.length);
      if (raw === undefined || !/^[1-9]\d*$/.test(String(raw))) {
        throw new Error('--keep: ожидается целое число ≥ 1');
      }
      keep = Number(raw);
    } else if (arg.startsWith('-')) {
      throw new Error(`Неизвестный аргумент: ${arg}`);
    } else if (arg === '') {
      throw new Error('Пустой путь назначения');
    } else if (dest === null) {
      dest = arg;
    } else {
      throw new Error(`Лишний аргумент: ${arg}`);
    }
  }
  return { dest, force, keep };
}

async function main() {
  loadEnv();
  // Для резервной копии достаточно путей к данным: не требуем полной production-валидации конфига.
  const paths = resolveDataPaths(process.env);
  const { dest: arg, force, keep } = parseCliArgs(process.argv.slice(2));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = arg
    ? path.resolve(arg)
    : path.join(paths.rootDir, 'backups', `trener-${stamp}.sqlite`);
  const out = await backupDatabase(paths.databasePath, dest, { siteDir: paths.siteDir, force });
  console.log(`Резервная копия создана: ${out}`);
  if (keep !== null) {
    const removed = pruneBackups(path.dirname(out), keep, out);
    console.log(`Ротация копий: оставлено ${keep}, удалено старых ${removed}.`);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Ошибка резервного копирования:', err.message);
    process.exit(1);
  });
}

module.exports = { backupDatabase, pruneBackups, parseCliArgs };
