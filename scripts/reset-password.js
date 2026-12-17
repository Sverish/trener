#!/usr/bin/env node
// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { loadConfig } = require('../server/config');
const { openDatabase } = require('../server/db/connection');
const { migrate } = require('../server/db/migrate');
const { createUsersRepo } = require('../server/db/repositories/users');
const { createSessionsRepo } = require('../server/db/repositories/sessions');
const { parseLogin } = require('../server/auth/login');
const { hashPassword } = require('../server/security/password');
const { generateAdminPassword } = require('../server/security/keys');

function loadEnv() {
  if (process.env.TRENER_SKIP_DOTENV === '1') return;
  const envFile = path.join(__dirname, '..', '.env');
  if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envFile);
  }
}

function loginFromArgv(argv) {
  const args = argv.slice(2).filter((a) => a !== '--login');
  return parseLogin(args[0] || '');
}

async function main() {
  loadEnv();
  const login = loginFromArgv(process.argv);
  if (!login) {
    throw new Error('Использование: node scripts/reset-password.js <login>');
  }
  const config = loadConfig(process.env);
  const db = openDatabase(config.databasePath);
  try {
    migrate(db);
    const users = createUsersRepo(db);
    const sessions = createSessionsRepo(db);
    const user = users.findByLogin(login);
    if (!user) throw new Error('Пользователь не найден');
    if (user.role === 'student' || String(user.passwordHash).startsWith('key:')) {
      throw new Error('У ученика вход по ключу доступа; используйте ротацию ключа в админке');
    }
    const password = generateAdminPassword();
    const passwordHash = await hashPassword(password);
    db.exec('BEGIN IMMEDIATE');
    try {
      users.updatePasswordHash(user.id, passwordHash);
      sessions.deleteByUserId(user.id);
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
    console.log(`Пароль сброшен для login=${user.login}; все сессии инвалидированы.`);
    console.log(`Новый пароль (показывается один раз): ${password}`);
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

module.exports = { main };
