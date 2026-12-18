// @ts-check
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadConfig, resolveDataPaths } = require('../../server/config');
const { pruneBackups, parseCliArgs, backupDatabase } = require('../../scripts/backup-db');
const { openDatabase } = require('../../server/db/connection');
const { migrate } = require('../../server/db/migrate');

const ROOT = path.resolve(__dirname, '..', '..');

test('этап F: ротация резервных копий (--keep), защита ручных/текущей копии и строгий CLI backup-db', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trener-stage-f-'));
  try {
    const files = [
      'trener-2026-01-01-00-00-00.sqlite',
      'trener-2026-01-02-00-00-00.sqlite',
      'trener-2026-01-03-00-00-00.sqlite',
      'trener-2026-01-04-00-00-00.sqlite',
    ];
    for (let i = 0; i < files.length; i++) {
      const file = path.join(dir, files[i]);
      fs.writeFileSync(file, `copy-${i}`);
      const time = new Date(Date.now() - (10 - i) * 1000);
      fs.utimesSync(file, time, time);
    }
    fs.writeFileSync(path.join(dir, 'other.sqlite'), 'keep-me');
    fs.writeFileSync(path.join(dir, 'trener-manual.sqlite'), 'manual');
    fs.writeFileSync(path.join(dir, 'trener-before-update.sqlite'), 'before-update');
    fs.mkdirSync(path.join(dir, 'trener-2026-01-05-00-00-00.sqlite')); // каталог с похожим именем не должен ломать prune

    assert.equal(pruneBackups(dir, 2), 2);
    assert.ok(!fs.existsSync(path.join(dir, files[0])));
    assert.ok(!fs.existsSync(path.join(dir, files[1])));
    assert.ok(fs.existsSync(path.join(dir, files[2])));
    assert.ok(fs.existsSync(path.join(dir, files[3])));
    assert.ok(fs.existsSync(path.join(dir, 'other.sqlite')));
    assert.ok(fs.existsSync(path.join(dir, 'trener-manual.sqlite')));
    assert.ok(fs.existsSync(path.join(dir, 'trener-before-update.sqlite')));
    assert.throws(() => pruneBackups(dir, 0), /keep/);

    // Защищаемая (только что созданная) копия не удаляется, даже если её mtime старее.
    const protectedFile = path.join(dir, 'trener-2025-12-31-00-00-00.sqlite');
    fs.writeFileSync(protectedFile, 'protected');
    const oldTime = new Date(Date.now() - 3600 * 1000);
    fs.utimesSync(protectedFile, oldTime, oldTime);
    pruneBackups(dir, 1, protectedFile);
    assert.ok(fs.existsSync(protectedFile));
    assert.ok(!fs.existsSync(path.join(dir, files[2])));
    assert.ok(!fs.existsSync(path.join(dir, files[3])));

    assert.deepEqual(parseCliArgs(['dest.sqlite', '--force', '--keep', '5']), {
      dest: 'dest.sqlite',
      force: true,
      keep: 5,
    });
    assert.deepEqual(parseCliArgs(['--keep=3', '--force']), { dest: null, force: true, keep: 3 });
    assert.throws(() => parseCliArgs(['--keep', '0']), /keep/);
    assert.throws(() => parseCliArgs(['--keep=01']), /keep/);
    assert.throws(() => parseCliArgs(['--keep=abc']), /keep/);
    assert.throws(() => parseCliArgs(['--keep', '2', '--keep', '3']), /повторно/);
    assert.throws(() => parseCliArgs(['--unknown']), /Неизвестный/);
    assert.throws(() => parseCliArgs(['-force']), /Неизвестный/);
    assert.throws(() => parseCliArgs(['']), /Пустой/);
    assert.throws(() => parseCliArgs(['a.sqlite', 'b.sqlite']), /Лишний/);

    // Реальный CLI backup-db.js: --keep, ошибки без создания файла.
    const dbPath = path.join(dir, 'source.sqlite');
    const db = openDatabase(dbPath);
    try {
      migrate(db);
    } finally {
      db.close();
    }
    const cliEnv = {
      ...process.env,
      TRENER_SKIP_DOTENV: '1',
      DATA_DIR: dir,
      DATABASE_PATH: dbPath,
    };
    const backupScript = path.join(ROOT, 'scripts', 'backup-db.js');
    const runCli = (args) =>
      spawnSync(process.execPath, [backupScript, ...args], {
        env: cliEnv,
        cwd: dir,
        encoding: 'utf8',
        windowsHide: true,
      });
    const b1 = path.join(dir, 'trener-2026-02-01-00-00-00.sqlite');
    const b2 = path.join(dir, 'trener-2026-02-02-00-00-00.sqlite');
    const cli1 = runCli([b1, '--keep', '1']);
    assert.equal(cli1.status, 0, cli1.stderr);
    assert.ok(fs.existsSync(b1));
    await new Promise((r) => setTimeout(r, 20));
    const cli2 = runCli([b2, '--keep', '1']);
    assert.equal(cli2.status, 0, cli2.stderr);
    assert.ok(fs.existsSync(b2));
    assert.ok(!fs.existsSync(b1));
    const existing = runCli([b2]);
    assert.notEqual(existing.status, 0);
    const badArg = runCli([path.join(dir, 'bad.sqlite'), '--unknown']);
    assert.notEqual(badArg.status, 0);
    assert.ok(!fs.existsSync(path.join(dir, 'bad.sqlite')));
    const badKeep = runCli([path.join(dir, 'bad2.sqlite'), '--keep', '0']);
    assert.notEqual(badKeep.status, 0);
    assert.ok(!fs.existsSync(path.join(dir, 'bad2.sqlite')));

    const backupDir = path.join(dir, 'backups');
    const bb1 = path.join(backupDir, 'trener-2026-01-01-00-00-00.sqlite');
    const bb2 = path.join(backupDir, 'trener-2026-01-02-00-00-00.sqlite');
    await backupDatabase(dbPath, bb1, { siteDir: path.join(ROOT, 'site') });
    await new Promise((r) => setTimeout(r, 20));
    await backupDatabase(dbPath, bb2, { siteDir: path.join(ROOT, 'site') });
    assert.equal(pruneBackups(backupDir, 1), 1);
    assert.ok(fs.existsSync(bb2));
    assert.ok(!fs.existsSync(bb1));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('этап F: production-шаблон .env и runbook содержат обязательные разделы', () => {
  const template = fs.readFileSync(path.join(ROOT, '.env.production.example'), 'utf8');
  for (const line of [
    'NODE_ENV=production',
    'HOST=127.0.0.1',
    'COOKIE_SECURE=true',
    'PUBLIC_ORIGIN=https://',
    'PRIVATE_DATA_KEY=',
    'TRUST_PROXY=127.0.0.1,::1',
    'LEGACY_API=0',
  ]) {
    assert.ok(template.includes(line), `в шаблоне нет ${line}`);
  }
  assert.throws(() => loadConfig({ NODE_ENV: 'production', COOKIE_SECURE: 'true', PUBLIC_ORIGIN: 'https://x.example', PRIVATE_DATA_KEY: 'ЗАМЕНИТЕ' }), /PRIVATE_DATA_KEY/);
  const key = Buffer.alloc(32, 3).toString('base64');
  const cfg = loadConfig({
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: '3000',
    PUBLIC_ORIGIN: 'https://trener.example.com',
    COOKIE_SECURE: 'true',
    TRUST_PROXY: '127.0.0.1,::1',
    PRIVATE_DATA_KEY: key,
    LEGACY_API: '0',
  });
  assert.equal(cfg.isProduction, true);
  assert.equal(cfg.legacyApi, false);
  assert.equal(cfg.cookieSecure, true);

  assert.throws(() => resolveDataPaths({ DATABASE_PATH: '   ' }), /DATABASE_PATH/);
  assert.throws(() => resolveDataPaths({ DATA_DIR: '' }), /DATA_DIR/);
  assert.match(
    fs.readFileSync(path.join(ROOT, 'docs', 'runbook-laptop.md'), 'utf8'),
    /chown 1000:1000 \/data \/data\/trener\.sqlite/
  );

  const runbook = fs.readFileSync(path.join(ROOT, 'docs', 'runbook-laptop.md'), 'utf8');
  for (const section of [
    'PRIVATE_DATA_KEY',
    'install-autostart.ps1',
    'install-backup-task.ps1',
    'install-health-task.ps1',
    'node scripts/retention.js',
    'восстановление',
    'Переезд на VPS',
    'powercfg',
    'consent.html',
  ]) {
    assert.ok(runbook.includes(section), `в runbook нет раздела/строки: ${section}`);
  }
});

test('этап F: PowerShell-скрипты автоматизации корректны синтаксически и без секретов', () => {
  const scriptsDir = path.join(ROOT, 'scripts', 'windows');
  const names = [
    'install-autostart.ps1',
    'install-backup-task.ps1',
    'install-health-task.ps1',
    'run-server.ps1',
    'run-backup.ps1',
    'health-check.ps1',
    'start-public-tunnel.ps1',
    'run-public-tunnel.ps1',
    'run-app-server.ps1',
    'run-tuna-tunnel.ps1',
    'install-public-tunnel-task.ps1',
    'uninstall-tasks.ps1',
  ];
  const texts = {};
  for (const name of names) {
    const file = path.join(scriptsDir, name);
    assert.ok(fs.existsSync(file), `нет ${name}`);
    const text = fs.readFileSync(file, 'utf8');
    texts[name] = text;
    assert.ok(!/ghp_|sk-|PRIVATE KEY|password\s*=/i.test(text), `${name}: похоже на секрет`);
  }
  assert.match(texts['install-autostart.ps1'], /server\/server\.js|run-server\.ps1/);
  assert.match(texts['install-autostart.ps1'], /Register-ScheduledTask/);
  assert.match(texts['install-autostart.ps1'], /NODE_ENV/);
  assert.match(texts['run-server.ps1'], /server\\server\.js/);
  assert.match(texts['run-server.ps1'], /server\.log/);
  assert.match(texts['install-backup-task.ps1'], /BackupDir/);
  assert.match(texts['run-backup.ps1'], /backup-db\.js/);
  assert.match(texts['run-backup.ps1'], /--keep/);
  assert.match(texts['run-backup.ps1'], /ErrorActionPreference = 'Continue'/);
  assert.match(texts['health-check.ps1'], /\/api\/v1\/ready/);
  assert.match(texts['health-check.ps1'], /Stop-ScheduledTask/);
  assert.match(texts['health-check.ps1'], /Start-ScheduledTask/);
  assert.match(texts['start-public-tunnel.ps1'], /serveousercontent/);
  assert.match(texts['start-public-tunnel.ps1'], /PUBLIC_ORIGIN/);
  assert.match(texts['start-public-tunnel.ps1'], /public-url\.txt/);
  assert.match(texts['start-public-tunnel.ps1'], /server\/server\.js/);
  assert.match(texts['run-public-tunnel.ps1'], /serveousercontent/);
  assert.match(texts['run-public-tunnel.ps1'], /PUBLIC_ORIGIN/);
  assert.match(texts['run-public-tunnel.ps1'], /public-url\.txt/);
  assert.match(texts['run-public-tunnel.ps1'], /Wait-Process/);
  assert.match(texts['run-public-tunnel.ps1'], /server\/server\.js/);
  assert.match(texts['run-app-server.ps1'], /server\\server\.js/);
  assert.match(texts['run-tuna-tunnel.ps1'], /tuna/);
  assert.match(texts['run-tuna-tunnel.ps1'], /a\.tuna\.free/);
  assert.match(texts['run-tuna-tunnel.ps1'], /public-url\.txt/);
  assert.match(texts['run-tuna-tunnel.ps1'], /--inspect=false/);
  assert.match(texts['install-public-tunnel-task.ps1'], /Register-ScheduledTask/);
  assert.match(texts['install-public-tunnel-task.ps1'], /run-public-tunnel\.ps1|run-tuna-tunnel\.ps1/);
  assert.match(texts['install-public-tunnel-task.ps1'], /run-app-server\.ps1/);
  assert.match(texts['install-public-tunnel-task.ps1'], /a\.tuna\.free/);
  assert.match(texts['uninstall-tasks.ps1'], /Stop-ScheduledTask/);

  assert.match(texts['run-server.ps1'], /logs/);
  assert.ok(texts['install-backup-task.ps1'].includes('NodePath'));
  assert.match(texts['install-autostart.ps1'], /Get-Content .*Encoding UTF8/);
  assert.match(texts['install-autostart.ps1'], /COOKIE_SECURE/);
  assert.match(texts['install-autostart.ps1'], /FromBase64String/);

  if (process.platform === 'win32') {
    for (const name of names) {
      const file = path.join(scriptsDir, name).replace(/'/g, "''");
      const cmd = `$errs = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${file}', [ref]$null, [ref]$errs); if ($errs -and $errs.Count -gt 0) { $errs | ForEach-Object { Write-Error $_.Message }; exit 1 }`;
      const res = spawnSync('powershell.exe', ['-NoProfile', '-Command', cmd], { encoding: 'utf8', windowsHide: true });
      if (res.error && res.error.code === 'ENOENT') continue;
      assert.equal(res.status, 0, `${name}: ${res.stderr || res.stdout}`);
    }
  }
});
