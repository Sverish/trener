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
    'start-public-stack.ps1',
    'restart-public-stack.ps1',
    'stop-public-stack.ps1',
    'public-stack-common.ps1',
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
  assert.match(texts['run-app-server.ps1'], /AbandonedMutexException/);
  assert.match(texts['run-tuna-tunnel.ps1'], /tuna/);
  assert.match(texts['run-tuna-tunnel.ps1'], /ValidatePattern/);
  assert.match(texts['run-tuna-tunnel.ps1'], /AbandonedMutexException/);
  assert.match(texts['run-tuna-tunnel.ps1'], /a\.tuna\.free/);
  assert.match(texts['run-tuna-tunnel.ps1'], /public-url\.txt/);
  assert.match(texts['run-tuna-tunnel.ps1'], /--inspect=false/);
  assert.match(texts['install-public-tunnel-task.ps1'], /Register-ScheduledTask/);
  assert.match(texts['install-public-tunnel-task.ps1'], /run-public-tunnel\.ps1|run-tuna-tunnel\.ps1/);
  assert.match(texts['install-public-tunnel-task.ps1'], /run-app-server\.ps1/);
  assert.match(texts['install-public-tunnel-task.ps1'], /a\.tuna\.free/);
  assert.match(texts['uninstall-tasks.ps1'], /Stop-ScheduledTask/);

  // Пользовательские скрипты запуска/перезапуска/остановки публичного стека.
  const startStack = texts['start-public-stack.ps1'];
  assert.ok(startStack.includes('$PSScriptRoot'), 'start-public-stack.ps1: нет $PSScriptRoot');
  assert.match(startStack, /\.\.\\\.\./, 'start-public-stack.ps1: корень проекта не через ..\\..');
  assert.match(startStack, /\/api\/v1\/ready/);
  assert.match(startStack, /\/api\/v1\/health/);
  assert.match(startStack, /tuna-skip-browser-warning/);
  assert.match(startStack, /a\.tuna\.free/);
  assert.match(startStack, /quick-hedgehog-5724/);
  assert.match(startStack, /explorer\.exe/);
  assert.match(startStack, /Trener App\.lnk/);
  assert.match(startStack, /Trener Tunnel\.lnk/);
  assert.match(startStack, /-NodePath/);
  assert.match(startStack, /-TunaPath/);
  assert.match(startStack, /-WindowStyle Hidden/);
  assert.match(startStack, /WindowStyle\s*=\s*7/);
  assert.match(startStack, /server\.log/);
  assert.match(startStack, /tuna-tunnel\.log/);
  assert.match(startStack, /public-stack-common\.ps1/);
  assert.match(startStack, /ValidatePattern/);
  assert.match(startStack, /PUBLIC_ORIGIN/);
  assert.match(startStack, /ConvertFrom-Json/);
  assert.match(startStack, /ok\s*-ne\s*\$true/);
  assert.match(startStack, /PublicReadyUrl/);
  assert.match(startStack, /Local\.Ok -and \$PublicReady\.Ok -and \$PublicHealth\.Ok/);
  assert.match(startStack, /TrenerStartPublicStack/);
  assert.match(startStack, /AbandonedMutexException/);
  assert.match(startStack, /LockHeld/);
  assert.match(startStack, /Get-PublicStackScheduledTasks/);
  assert.match(startStack, /Get-PublicStackTaskPlan/);
  assert.match(startStack, /Start-ScheduledTask/);
  assert.match(startStack, /ServerMode/);
  assert.match(startStack, /TunnelMode/);
  assert.match(startStack, /Trener App\.lnk/);
  assert.match(startStack, /Trener Tunnel\.lnk/);
  assert.match(startStack, /\[datetime\]\$Deadline/);
  assert.match(startStack, /return 0/);
  assert.match(startStack, /return 1/);
  assert.match(startStack, /exit \$ExitCode/);
  assert.ok(!/Start-Process[^\r\n]*powershell/i.test(startStack), 'start-public-stack.ps1: powershell должен запускаться через explorer/ярлык');

  const restartStack = texts['restart-public-stack.ps1'];
  assert.match(restartStack, /public-stack-common\.ps1/);
  assert.match(restartStack, /Stop-PublicStackProcesses/);
  assert.match(restartStack, /start-public-stack\.ps1/);
  assert.match(restartStack, /LockHeld/);
  assert.match(restartStack, /TrenerStartPublicStack/);
  assert.match(restartStack, /AbandonedMutexException/);
  assert.match(restartStack, /Test-LocalReadyAvailable/);
  assert.match(restartStack, /ValidatePattern/);
  assert.match(restartStack, /exit \$ExitCode/);

  const stopStack = texts['stop-public-stack.ps1'];
  assert.match(stopStack, /public-stack-common\.ps1/);
  assert.match(stopStack, /Stop-PublicStackProcesses/);
  assert.match(stopStack, /ValidatePattern/);
  assert.match(stopStack, /DisabledTasks/);
  assert.match(stopStack, /TrenerStartPublicStack/);
  assert.match(stopStack, /AbandonedMutexException/);
  assert.match(stopStack, /Test-LocalReadyAvailable/);
  assert.match(stopStack, /exit \$ExitCode/);

  const commonStack = texts['public-stack-common.ps1'];
  assert.match(commonStack, /run-app-server\.ps1/);
  assert.match(commonStack, /run-tuna-tunnel\.ps1/);
  assert.match(commonStack, /server\\server\.js/);
  assert.match(commonStack, /--subdomain=/);
  assert.match(commonStack, /Get-CimInstance Win32_Process/);
  assert.match(commonStack, /Stop-Process/);
  assert.match(commonStack, /Get-ScheduledTask/);
  assert.match(commonStack, /Stop-ScheduledTask/);
  assert.match(commonStack, /Disable-ScheduledTask/);
  assert.match(commonStack, /Get-PublicStackScheduledTasks/);
  assert.match(commonStack, /Get-PublicStackTaskPlan/);
  assert.match(commonStack, /Test-LocalReadyAvailable/);
  assert.match(commonStack, /ExactRoot/);
  assert.match(commonStack, /TrenerHealth/);
  assert.match(commonStack, /TrenerServer/);
  assert.match(commonStack, /TrenerApp/);
  assert.match(commonStack, /TrenerPublicTunnel/);
  assert.match(commonStack, /Parent.*Name.*node|node.*Parent/i);
  assert.match(commonStack, /AncestorIds/);
  assert.match(commonStack, /-file/);
  assert.match(commonStack, /AddSeconds\(4\.2\)/);

  // В новых скриптах есть кириллица в выводе: для Windows PowerShell 5.1 нужен UTF-8 BOM.
  for (const name of ['public-stack-common.ps1', 'start-public-stack.ps1', 'restart-public-stack.ps1', 'stop-public-stack.ps1']) {
    const buf = fs.readFileSync(path.join(scriptsDir, name));
    const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
    assert.ok(hasBom || buf.every((b) => b < 0x80), `${name}: нужен UTF-8 BOM для кириллицы в PowerShell 5.1`);
  }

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

test('публичный стек: helper распознаёт дерево процессов, относительные обёртки, QA и задачи планировщика', () => {
  if (process.platform !== 'win32') return;
  const rootPs = ROOT.replace(/'/g, "''");
  const ps = String.raw`[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
. '${rootPs}\scripts\windows\public-stack-common.ps1'
$root = '${rootPs}'

function Assert-True {
  param([bool]$Condition, [string]$Message)
  if (-not $Condition) { throw "ASSERT FAILED: $Message" }
}

$serverScript = Join-Path $root 'server\server.js'
$appScript = Join-Path $root 'scripts\windows\run-app-server.ps1'
$qaRunner = Join-Path $root 'tests\qa\e2e-runner.js'
$parserCommandLine = '"powershell.exe" -NoLogo -NoProfile -NonInteractive -Command "$errs = $null; [void][Parser]::ParseFile(''{0}'', [ref]$null, [ref]$errs)"' -f $appScript

# Моделируем: относительную обёртку сервера (100 -> node 101), парсер тестов (102),
# QA node->node (103 -> 104), относительную обёртку туннеля (105 -> cmd 106 -> tuna 107),
# чужой tuna (108), чужой проект (109 -> 110), conhost (111), консоль без имени скрипта (120 -> node 121),
# чужую относительную копию без нашего worker (130), чужую относительную копию со своим worker (131 -> 132).
$script:MockProcs = @(
  [pscustomobject]@{ ProcessId = 100; ParentProcessId = 1; Name = 'powershell.exe'; CommandLine = '"powershell.exe" -NoProfile -File scripts\windows\run-app-server.ps1 -NodePath "C:\node\node.exe"' },
  [pscustomobject]@{ ProcessId = 101; ParentProcessId = 100; Name = 'node.exe'; CommandLine = ('"C:\node\node.exe" "' + $serverScript + '"') },
  [pscustomobject]@{ ProcessId = 102; ParentProcessId = 1; Name = 'powershell.exe'; CommandLine = $parserCommandLine },
  [pscustomobject]@{ ProcessId = 103; ParentProcessId = 1; Name = 'node.exe'; CommandLine = ('node.exe ' + $qaRunner) },
  [pscustomobject]@{ ProcessId = 104; ParentProcessId = 103; Name = 'node.exe'; CommandLine = ('"C:\node\node.exe" ' + $serverScript) },
  [pscustomobject]@{ ProcessId = 105; ParentProcessId = 1; Name = 'powershell.exe'; CommandLine = '"powershell.exe" -NoProfile -File .\scripts\windows\run-tuna-tunnel.ps1 -Port 3000 -Subdomain quick-hedgehog-5724 -TunaPath "C:\tuna\tuna.exe"' },
  [pscustomobject]@{ ProcessId = 106; ParentProcessId = 105; Name = 'cmd.exe'; CommandLine = 'cmd.exe /d /c ""C:\tuna\tuna.exe" http 3000 --subdomain=quick-hedgehog-5724 --inspect=false"' },
  [pscustomobject]@{ ProcessId = 107; ParentProcessId = 106; Name = 'tuna.exe'; CommandLine = '"C:\tuna\tuna.exe" http 3000 --subdomain=quick-hedgehog-5724 --inspect=false --no-colors' },
  [pscustomobject]@{ ProcessId = 108; ParentProcessId = 1; Name = 'tuna.exe'; CommandLine = '"C:\tuna\tuna.exe" http 3000 --subdomain=other-sub --inspect=false' },
  [pscustomobject]@{ ProcessId = 109; ParentProcessId = 1; Name = 'powershell.exe'; CommandLine = '"powershell.exe" -NoProfile -File C:\Other\scripts\windows\run-app-server.ps1"' },
  [pscustomobject]@{ ProcessId = 110; ParentProcessId = 109; Name = 'node.exe'; CommandLine = '"C:\node\node.exe" C:\Other\server\server.js"' },
  [pscustomobject]@{ ProcessId = 111; ParentProcessId = 100; Name = 'conhost.exe'; CommandLine = 'conhost.exe 0x4' },
  [pscustomobject]@{ ProcessId = 120; ParentProcessId = 1; Name = 'powershell.exe'; CommandLine = '"powershell.exe" -NoLogo' },
  [pscustomobject]@{ ProcessId = 121; ParentProcessId = 120; Name = 'node.exe'; CommandLine = ('"C:\node\node.exe" ' + $serverScript) },
  [pscustomobject]@{ ProcessId = 130; ParentProcessId = 1; Name = 'powershell.exe'; CommandLine = '"powershell.exe" -NoProfile -File scripts\windows\run-app-server.ps1' },
  [pscustomobject]@{ ProcessId = 131; ParentProcessId = 1; Name = 'powershell.exe'; CommandLine = '"powershell.exe" -NoProfile -File scripts\windows\run-tuna-tunnel.ps1' },
  [pscustomobject]@{ ProcessId = 132; ParentProcessId = 131; Name = 'tuna.exe'; CommandLine = '"C:\tuna\tuna.exe" http 3000 --subdomain=other-sub --inspect=false' }
)
function Get-CimInstance {
  [CmdletBinding()]
  param([Parameter(Position = 0)][string]$ClassName)
  if ($ClassName -eq 'Win32_Process') { return $script:MockProcs }
  return @()
}

$p = Get-PublicStackProcesses -Root $root -Subdomain 'quick-hedgehog-5724'
function Ids($Items) { return @(@($Items) | ForEach-Object { [int]$_.ProcessId } | Sort-Object) }
$allIds = Ids $p.All
$wIds = Ids $p.Wrappers
Assert-True (($wIds -join ',') -eq '100,105') "wrappers expected 100,105 got $($wIds -join ',')"
Assert-True (((Ids $p.AppWrappers) -join ',') -eq '100') 'app wrapper expected 100'
Assert-True (((Ids $p.TunnelWrappers) -join ',') -eq '105') 'tunnel wrapper expected 105'
Assert-True (((Ids $p.ServerNodes) -join ',') -eq '101,121') "server nodes expected 101,121 got $((Ids $p.ServerNodes) -join ',')"
Assert-True (((Ids $p.TunaProcesses) -join ',') -eq '107') "tuna expected 107 got $((Ids $p.TunaProcesses) -join ',')"
Assert-True ($allIds -notcontains 102) 'parser process must not be wrapper'
Assert-True ($allIds -notcontains 104) 'QA node->node must be excluded'
Assert-True ($allIds -notcontains 109 -and $allIds -notcontains 110) 'other project must be excluded'
Assert-True ($allIds -notcontains 108) 'other tuna subdomain must be excluded'
Assert-True ($allIds -notcontains 111) 'conhost must be excluded'
Assert-True ($allIds -notcontains 130) 'foreign relative wrapper without our worker must be excluded'
Assert-True ($allIds -notcontains 131 -and $allIds -notcontains 132) 'foreign relative wrapper with other worker must be excluded'
$workerIds = Ids $p.Workers
Assert-True ($workerIds -contains 101 -and $workerIds -contains 106 -and $workerIds -contains 107 -and $workerIds -contains 121) 'workers must include node/cmd/tuna/unnamed-console node'
Assert-True ($wIds -notcontains 120) 'unnamed console must not be classified as wrapper'

# План управления по компонентам: задачи планировщика или ярлыки.
$plan1 = Get-PublicStackTaskPlan -EnabledTasks @(
  [pscustomobject]@{ Name = 'TrenerServer'; State = 'Ready' },
  [pscustomobject]@{ Name = 'TrenerHealth'; State = 'Ready' }
)
Assert-True ($plan1.ServerMode -eq 'task' -and $plan1.ServerTask.Name -eq 'TrenerServer') 'only TrenerServer: server must use task'
Assert-True ($plan1.TunnelMode -eq 'shortcut' -and -not $plan1.TunnelTask) 'only TrenerServer: tunnel must use shortcut'
Assert-True (@($plan1.Warnings).Count -eq 0) 'only TrenerServer: no conflict warnings'

$plan2 = Get-PublicStackTaskPlan -EnabledTasks @(
  [pscustomobject]@{ Name = 'TrenerApp'; State = 'Ready' },
  [pscustomobject]@{ Name = 'TrenerServer'; State = 'Ready' }
)
Assert-True ($plan2.ServerMode -eq 'task' -and $plan2.ServerTask.Name -eq 'TrenerApp') 'App+Server: must choose TrenerApp only'
Assert-True (@($plan2.Warnings | Where-Object { $_ -match 'TrenerApp' -and $_ -match 'TrenerServer' }).Count -ge 1) 'App+Server: conflict warning required'

$plan3 = Get-PublicStackTaskPlan -EnabledTasks @(
  [pscustomobject]@{ Name = 'TrenerServer'; State = 'Ready' },
  [pscustomobject]@{ Name = 'TrenerPublicTunnel'; State = 'Running' }
)
Assert-True ($plan3.ServerMode -eq 'task' -and $plan3.ServerTask.Name -eq 'TrenerServer') 'Server+Tunnel: server task'
Assert-True ($plan3.TunnelMode -eq 'task' -and $plan3.TunnelTask.Name -eq 'TrenerPublicTunnel') 'Server+Tunnel: tunnel task'
Assert-True ($plan3.AnyTaskMode -eq $true) 'Server+Tunnel: any task mode true'

# Предупреждение о существующих ярлыках при task-режиме.
$startupMock = Join-Path ([System.IO.Path]::GetTempPath()) ('trener-startup-mock-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $startupMock -Force | Out-Null
try {
  Set-Content -LiteralPath (Join-Path $startupMock 'Trener App.lnk') -Value 'mock' -Encoding ascii
  $plan4 = Get-PublicStackTaskPlan -EnabledTasks @(
    [pscustomobject]@{ Name = 'TrenerServer'; State = 'Ready' }
  ) -StartupDir $startupMock
  Assert-True (@($plan4.Warnings | Where-Object { $_ -match 'Trener App\.lnk' }).Count -ge 1) 'existing app shortcut must trigger conflict warning'
  Remove-Item -LiteralPath (Join-Path $startupMock 'Trener App.lnk') -Force
  Set-Content -LiteralPath (Join-Path $startupMock 'Trener Tunnel.lnk') -Value 'mock' -Encoding ascii
  $plan5 = Get-PublicStackTaskPlan -EnabledTasks @(
    [pscustomobject]@{ Name = 'TrenerPublicTunnel'; State = 'Ready' }
  ) -StartupDir $startupMock
  Assert-True (@($plan5.Warnings | Where-Object { $_ -match 'Trener Tunnel\.lnk' }).Count -ge 1) 'existing tunnel shortcut must trigger conflict warning'
} finally {
  Remove-Item -LiteralPath $startupMock -Recurse -Force -ErrorAction SilentlyContinue
}

# Задачи планировщика: нет задач.
function Get-ScheduledTask {
  [CmdletBinding()]
  param([string]$TaskName)
  return @()
}
$r0 = Stop-ProjectScheduledTasks
$g0 = Get-PublicStackScheduledTasks
Assert-True (@($r0.Errors).Count -eq 0 -and @($r0.Disabled).Count -eq 0 -and @($r0.Stopped).Count -eq 0) 'no tasks: stop result must be empty'
Assert-True (@($g0.Enabled).Count -eq 0 -and @($g0.Disabled).Count -eq 0 -and @($g0.Errors).Count -eq 0) 'no tasks: scan empty'

# Задачи планировщика: Ready/Running/Disabled -> Running останавливаем, все не-Disabled отключаем, Health первой.
$script:TaskState = @{ TrenerHealth = 'Ready'; TrenerServer = 'Running'; TrenerApp = 'Disabled' }
$script:StopCalls = @(); $script:DisableCalls = @()
function Get-ScheduledTask {
  [CmdletBinding()]
  param([string]$TaskName)
  $list = @()
  foreach ($k in $script:TaskState.Keys) {
    $list += [pscustomobject]@{ TaskName = $k; State = $script:TaskState[$k] }
  }
  if ($TaskName) { $list = @($list | Where-Object { $_.TaskName -eq $TaskName }) }
  return $list
}
function Stop-ScheduledTask {
  [CmdletBinding()]
  param([string]$TaskName)
  $script:StopCalls += $TaskName
}
function Disable-ScheduledTask {
  [CmdletBinding()]
  param([string]$TaskName)
  $script:DisableCalls += $TaskName
  return [pscustomobject]@{ TaskName = $TaskName }
}
$g1 = Get-PublicStackScheduledTasks
Assert-True (((@($g1.Enabled) | ForEach-Object { $_.Name }) -join ',') -eq 'TrenerHealth,TrenerServer') 'enabled task list wrong'
Assert-True ((@($g1.Disabled) -join ',') -eq 'TrenerApp') 'disabled task list wrong'
$r1 = Stop-ProjectScheduledTasks
Assert-True ((@($r1.Stopped) -join ',') -eq 'TrenerServer') 'Running task must be stopped'
Assert-True ((@($r1.Disabled) -join ',') -eq 'TrenerHealth,TrenerServer') 'Ready and Running tasks must be disabled'
Assert-True (@($r1.Errors).Count -eq 0) 'successful tasks must not produce errors'
Assert-True ((@($script:DisableCalls) -join ',') -eq 'TrenerHealth,TrenerServer') 'disable order must put Health first'

# Задачи планировщика: отказ доступа при отключении -> ошибка (не warning).
function Disable-ScheduledTask {
  [CmdletBinding()]
  param([string]$TaskName)
  throw 'Access is denied.'
}
$r2 = Stop-ProjectScheduledTasks
Assert-True (@($r2.Errors).Count -ge 2) 'access denied must produce errors'

# Задачи планировщика: отказ доступа при получении списка -> ошибка в scan/stop.
function Get-ScheduledTask {
  [CmdletBinding()]
  param([string]$TaskName)
  throw 'Access is denied.'
}
$rAccess = Stop-ProjectScheduledTasks
$gAccess = Get-PublicStackScheduledTasks
Assert-True (@($rAccess.Errors).Count -ge 1 -and @($gAccess.Errors).Count -ge 1) 'task query access denied must produce errors'

# Задачи планировщика: Get-ScheduledTask недоступен -> пустой результат без ошибок.
function Get-Command {
  [CmdletBinding()]
  param([Parameter(Position = 0)][string]$Name, [Parameter(ValueFromRemainingArguments = $true)]$Rest)
  if ($Name -eq 'Get-ScheduledTask') { return $null }
  return Microsoft.PowerShell.Core\Get-Command -Name $Name -ErrorAction SilentlyContinue
}
$r3 = Stop-ProjectScheduledTasks
$g3 = Get-PublicStackScheduledTasks
Assert-True (@($r3.Errors).Count -eq 0 -and @($g3.Enabled).Count -eq 0 -and @($g3.Errors).Count -eq 0) 'unavailable Get-ScheduledTask must be tolerated'

Write-Output 'COMMON_MOCK_TESTS_OK'`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trener-stack-common-'));
  const psFile = path.join(dir, 'common-mock.test.ps1');
  fs.writeFileSync(psFile, `\uFEFF${ps}`, 'utf8');
  try {
    const res = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psFile], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 60000,
    });
    if (res.error && res.error.code === 'ENOENT') return;
    assert.equal(res.status, 0, `${res.stdout || ''}\n${res.stderr || ''}`);
    assert.match(res.stdout, /COMMON_MOCK_TESTS_OK/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
