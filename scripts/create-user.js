#!/usr/bin/env node
// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { loadConfig } = require('../server/config');
const { openDatabase } = require('../server/db/connection');
const { migrate } = require('../server/db/migrate');
const { createUsersRepo } = require('../server/db/repositories/users');
const { parseLogin, normalizeDisplayName } = require('../server/auth/login');
const { hashPassword } = require('../server/security/password');
const { generateAdminPassword, generateId } = require('../server/security/keys');

function loadEnv() {
  if (process.env.TRENER_SKIP_DOTENV === '1') return;
  const envFile = path.join(__dirname, '..', '.env');
  if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envFile);
  }
}

function parseArgs(argv) {
  /** @type {Record<string, string>} */
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      out[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else {
      const key = arg.slice(2);
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        out[key] = 'true';
      } else {
        out[key] = value;
        i += 1;
      }
    }
  }
  return out;
}

async function main() {
  loadEnv();
  const args = parseArgs(process.argv.slice(2));
  const role = args.role;
  if (role !== 'admin' && role !== 'tutor') {
    throw new Error('Укажите --role admin|tutor (ученики создаются владельцем через админку)');
  }
  const login = parseLogin(args.login);
  if (!login) {
    throw new Error('Укажите --login (3–32 символа: a-z, 0-9, _ . -; без кириллицы и пробелов)');
  }
  const displayName = normalizeDisplayName(args.name || login);
  if (!displayName) {
    throw new Error('Некорректное --name (1–64 символа, без управляющих символов и < >)');
  }
  const cliPassword = args.password && args.password !== 'true' ? args.password : null;
  if (cliPassword) {
    console.error('Предупреждение: пароль в аргументах командной строки может остаться в истории; лучше без --password (генерация) или задать TRENER_USER_PASSWORD.');
  }
  const explicitPassword = cliPassword || process.env.TRENER_USER_PASSWORD || null;
  if (explicitPassword && explicitPassword.length < 12) {
    throw new Error('Пароль администратора/репетитора должен быть не короче 12 символов');
  }
  const password = explicitPassword || generateAdminPassword();

  const config = loadConfig(process.env);
  const db = openDatabase(config.databasePath);
  try {
    migrate(db);
    const users = createUsersRepo(db);
    if (users.findByLogin(login)) throw new Error(`Пользователь с логином ${login} уже существует`);
    const passwordHash = await hashPassword(password);
    const user = users.create({
      id: generateId(),
      login,
      displayName,
      role,
      passwordHash,
      createdAt: new Date().toISOString(),
    });
    console.log(`Создан пользователь: id=${user.id} login=${user.login} role=${user.role}`);
    if (explicitPassword) {
      console.log('Пароль задан пользователем/из окружения и не выводится.');
    } else {
      console.log(`Пароль (показывается один раз, сохраните его): ${password}`);
    }
  } finally {
    db.close();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Ошибка:', err.message);
    process.exit(1);
  });
}

module.exports = { main, parseArgs };
