# Runbook: эксплуатация «Тренажёра» на ноутбуке владельца (этап F)

Документ описывает боевой запуск на ноутбуке с Windows (основной вариант) и переезд на VPS в РФ без изменения кода. Перед запуском с реальными учениками заполните страницы `/privacy.html` и `/consent.html` и проверьте их у юриста.

## 1. Что понадобится

- Node.js 26.x (см. `.node-version`), `npm ci --omit=dev` (или полный `npm ci` для тестов).
- Постоянный локальный диск для БД (`server/data/trener.sqlite`, вне OneDrive/синхронизируемых папок).
- HTTPS-домен: reverse proxy на ноутбуке (Caddy, если есть белый IP) либо туннель (Tailscale Funnel / Cloudflare Tunnel — для закрытого теста; для публичного запуска с реальными учениками предпочтительнее российский VPS/прокси).
- Отдельный носитель/папка для резервных копий (внешний диск, шифруемый BitLocker, или сетевая папка вне OneDrive).
- Менеджер паролей/бумажная копия для `PRIVATE_DATA_KEY`: без него зашифрованные имена не восстановить.

## 2. Production-конфигурация

Скопируйте `.env.production.example` в `.env` и заполните:

```dotenv
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
PUBLIC_ORIGIN=https://<ваш-домен>
COOKIE_SECURE=true
TRUST_PROXY=127.0.0.1,::1
PRIVATE_DATA_KEY=<32 случайных байта в каноническом base64>
```

Сгенерировать ключ:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Проверки fail-fast: в production сервер не стартует без `COOKIE_SECURE=true`, `PRIVATE_DATA_KEY` (ровно 32 байта, канонический base64) и HTTPS `PUBLIC_ORIGIN`; `LEGACY_API=1` в production запрещён; ошибка загрузки существующего `.env` останавливает запуск. Порт 3000 слушается только на `127.0.0.1` и наружу не публикуется.

Ограничьте доступ к `.env`, данным и логам (Windows ACL; на Windows `chmod 600` не заменяет ACL):

```powershell
icacls .env /inheritance:r /grant:r "$($env:USERNAME):(R,W)"
icacls server\data /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)(F)"
New-Item -ItemType Directory -Force logs | Out-Null
icacls logs /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)(F)"
```

Создайте владельца (сгенерированный пароль показывается один раз; лучше без `--password`):

```powershell
node scripts/create-user.js --role admin --login owner --name "Владелец"
```

Первый запуск вручную и проверка:

```powershell
node server/server.js
# в другом окне:
Invoke-WebRequest http://127.0.0.1:3000/api/v1/ready -UseBasicParsing
```

Откройте сайт по HTTPS-адресу, войдите как владелец (кнопка «Войти» → «Вход для владельца»), создайте ученика, запишите логин и ключ (ключ показывается один раз).

### Публикация наружу (HTTPS)

`PUBLIC_ORIGIN` должен точно совпадать с внешним origin (схема+домен+порт, без пути и слэша в конце).

- **Caddy на ноутбуке (белый IP + домен):** `Caddyfile` с `trener.example.com { reverse_proxy 127.0.0.1:3000 }`; `TRUST_PROXY=127.0.0.1,::1`.
- **Tailscale Funnel:** HTTPS-адрес `https://<machine>.<tailnet>.ts.net`, проброс на `127.0.0.1:3000` (например, `tailscale funnel --bg 3000`); `TRUST_PROXY=127.0.0.1,::1`.
- **Cloudflare Tunnel (быстрый тест):** `cloudflared tunnel --url http://127.0.0.1:3000`; `TRUST_PROXY=127.0.0.1,::1`. Зарубежный посредник — только для закрытого теста, не для реальных учеников.
- **Docker Compose на VPS (см. раздел 9):** `TRUST_PROXY=172.28.0.0/16` (фиксированная сеть из `docker-compose.yml`).
- Брандмауэр Windows: не создавайте входящее правило для порта 3000; входящий трафик — только к прокси/туннелю (HTTPS).
- Проверьте, что снаружи открывается только HTTPS-сайт, а `http://<IP>:3000` недоступен.

### Временный публичный тест через Tuna (для друзей/знакомых)

Бесплатный анонимный Serveo закрывает туннель через ~10 минут, а localtunnel периодически отдаёт 408/502 и требует ввод IP, поэтому для длительного теста используется российский сервис Tuna (бесплатный тариф: 1 HTTP-туннель без ограничения по времени и 1 постоянный поддомен):

```powershell
# один раз: вход в аккаунт Tuna (сессия хранится в системном keyring)
tuna login
# основной способ запуска/проверки сервера и туннеля (запускает недостающее, печатает URL и логи)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\start-public-stack.ps1
```

Ручной запуск обёрток `run-app-server.ps1` и `run-tuna-tunnel.ps1` (`powershell -ExecutionPolicy Bypass -File scripts\windows\run-app-server.ps1`, `...\run-tuna-tunnel.ps1 -Subdomain quick-hedgehog-5724`) оставлен только как отладочный: `stop-public-stack.ps1`/`restart-public-stack.ps1` останавливают обёртки с относительным путём (`-File scripts\windows\run-*.ps1`), только если обёртка связана с worker-процессом нашего проекта (чужие копии не затрагиваются), но ручной запуск может конфликтовать с mutex/ярлыками автозагрузки — для обычного запуска используйте `start-public-stack.ps1` или ярлыки.

URL: `https://quick-hedgehog-5724.a.tuna.free` (пишется в `logs\public-url.txt`; `PUBLIC_ORIGIN` в `.env` должен совпадать). Для API-клиентов и curl передавайте заголовок `tuna-skip-browser-warning: 1`; в браузере при первом заходе Tuna показывает страницу подтверждения — нужно один раз нажать «Посетить» (дальше предупреждение не показывается). Логи: `logs\server.log`, `logs\tuna-tunnel.log`. Инспектор запросов отключён (`--inspect=false`), чтобы не сохранять тела запросов и cookie.

Сессия Tuna действует до истечения срока (сейчас до 17.01.2027); после этого выполните `tuna login` заново. При необходимости постоянный поддомен можно посмотреть в личном кабинете или в логе при запуске `tuna http`.

Автозапуск (от имени администратора): `scripts\windows\install-public-tunnel-task.ps1` — создаёт задачи `TrenerApp` и `TrenerPublicTunnel` (AtStartup, S4U). Без прав администратора на ноутбуке создаются ярлыки `Trener App.lnk` и `Trener Tunnel.lnk` в автозагрузке пользователя (`shell:startup`) — они запускают те же скрипты скрыто после входа в Windows (ярлыки создаёт/обновляет `start-public-stack.ps1`, см. ниже). Скрипты используют named mutex (нет дублей) и перезапускают сервер/туннель при падении.

#### Если сайт упал: запуск и перезапуск без администратора

Выполняйте команды из корня проекта:

```powershell
# запустить/проверить (если уже работает — ничего не перезапускает; запускает только недостающее)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\start-public-stack.ps1

# полный перезапуск сервера и туннеля
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\restart-public-stack.ps1

# остановить процессы проекта (и отключить проектные задачи планировщика)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\stop-public-stack.ps1
```

- `start-public-stack.ps1` проверяет локальный `/api/v1/ready` и публичные `/api/v1/ready` и `/api/v1/health` (через Tuna); проверка (`Test-Health`) требует HTTP 200 и JSON `ok:true`, а успех и код выхода 0 — только если все три проверки ОК (на первичные проверки отведён отдельный бюджет времени). Делает `.env` preflight (`PUBLIC_ORIGIN` должен совпадать с URL Tuna) и берёт mutex `Local\TrenerStartPublicStack` (ожидание до 10 с; если занят — код выхода 1). Режим управления выбирается по компонентам: для сервера — задача `TrenerApp` (предпочтительно, если включены и `TrenerApp`, и `TrenerServer`; при двух включённых выводится предупреждение с рекомендацией отключить лишнюю) или `TrenerServer`; для туннеля — `TrenerPublicTunnel`; если для компонента включённой задачи нет — создаётся/обновляется ярлык автозагрузки (`Trener App.lnk` / `Trener Tunnel.lnk`) и запуск идёт скрыто через `explorer.exe` (процессы переживают закрытие окна PowerShell). Если есть включённые задачи и одновременно ярлыки в Startup — выводится предупреждение о конфликте после перезагрузки (лишние ярлыки удалить/переименовать вручную). Задачи или ярлыки запускаются только для нездорового компонента; если задача уже в состоянии Running — скрипт ожидает восстановления. Ждёт до 30 с и печатает URL `https://quick-hedgehog-5724.a.tuna.free` и пути к логам (`logs\server.log`, `logs\tuna-tunnel.log`). Если стек уже работает, повторный запуск ничего не перезапускает.
- `restart-public-stack.ps1` берёт mutex `Local\TrenerStartPublicStack` (ожидание до 10 с, при занятости — код 1), удерживает его и вызывает start с `-LockHeld`. Сначала останавливает и **отключает** (`Disable-ScheduledTask`) включённые проектные задачи (`TrenerHealth` первой, затем `TrenerApp`, `TrenerPublicTunnel`, `TrenerServer`), чтобы `TrenerHealth` не перезапустил сервер; при отказе прав процессы **не** убиваются, выводится подсказка запустить от администратора/отключить задачи вручную и код 1. Останавливает только процессы проекта (`run-app-server.ps1`, `run-tuna-tunnel.ps1`, `node server.js`, `tuna.exe --subdomain=quick-hedgehog-5724`); обёртки с относительным путём (`-File scripts\windows\run-*.ps1`) — только если обёртка связана с worker-процессом нашего проекта (чужие копии не затрагиваются). После остановки проверяет локальный `http://127.0.0.1:<Port>/api/v1/ready` (по умолчанию порт 3000): если сервер всё ещё отвечает (например, запущен вручную `node server/server.js` вне обёртки/ярлыка) — ошибка, новый стек не запускается, код 1 (такой процесс остановите вручную). Выдерживает контрольное окно ~4.2 с (ловит перезапуск обёрткой) и запускает стек заново.
- `stop-public-stack.ps1` (параметр `-Port`, по умолчанию 3000) — те же mutex `Local\TrenerStartPublicStack` (ожидание до 10 с, при занятости код 1), остановка и отключение включённых проектных задач (`TrenerHealth` первой, затем `TrenerApp`, `TrenerPublicTunnel`, `TrenerServer`) и процессов проекта (сервер и туннель), не затрагивая остальные программы; при отказе прав процессы не убиваются, выводится подсказка про администратора/ручное отключение задач и код 1. После остановки проверяет `http://127.0.0.1:<Port>/api/v1/ready`: если сервер всё ещё отвечает (ручной `node server/server.js` вне обёртки/ярлыка) — ошибка и код 1. Выдерживает контрольное окно ~4.2 с; при успешном отключении печатает подсказку, как вернуть задачи (`Enable-ScheduledTask -TaskName ...` или install-скрипт).
- Если скрипты запускаются не из корня проекта — указывайте полный путь к `.ps1`, например `-File "C:\path\to\Тренажёр\scripts\windows\start-public-stack.ps1"`.

После входа в Windows ярлыки в автозагрузке поднимают стек сами (сервер и туннель перезапускаются при падении, named mutex не даёт дублей). Для возврата к режиму задач планировщика после `stop`/`restart` включите отключённые задачи (`Enable-ScheduledTask -TaskName TrenerHealth` и т.д.) или перезапустите install-скрипт. Для реальных учеников используйте российский VPS/прокси (или платный тариф Tuna без предупреждения) с постоянным HTTPS-адресом.

Проверить текущий URL:
```powershell
Get-Content .\logs\public-url.txt
(Select-String -Path .env -Pattern '^PUBLIC_ORIGIN=').Line
```

## 3. Автозапуск, логи и питание ноутбука

Запустите PowerShell **от имени администратора** в корне проекта:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\install-autostart.ps1
# проверяет production-.env (NODE_ENV/COOKIE_SECURE/HOST/PUBLIC_ORIGIN/PRIVATE_DATA_KEY/TRUST_PROXY/LEGACY_API)
# регистрирует TrenerServer (AtStartup, S4U) -> scripts\windows\run-server.ps1 (лог logs\server.log, ротация 5 МБ)
Start-ScheduledTask -TaskName TrenerServer
Get-ScheduledTask -TaskName TrenerServer
Get-Content .\logs\server.log -Tail 20
```

Задача работает без входа в систему (S4U); если регистрация S4U недоступна в вашей политике, используйте NSSM (служба Windows) или автологин.

Питание (от имени администратора; ноутбук должен оставаться подключённым к сети — от батареи политики `-dc` могут усыплять):

```powershell
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
powercfg /change monitor-timeout-ac 10
powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0
powercfg /setactive SCHEME_CURRENT
```

Закрытие крышки не должно переводить ноутбук в сон (при питании от сети); обновления Windows могут перезагрузить машину — задача поднимет сервер сама. Для постоянной доступности без ноутбука используйте VPS (раздел 9).

## 4. Резервное копирование и восстановление

Ежедневная задача (папка — на внешнем/отдельном диске, не OneDrive; шифруйте диск BitLocker или ограничьте ACL):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\install-backup-task.ps1 -BackupDir E:\TrenerBackups -Keep 14 -At 03:00
Start-ScheduledTask -TaskName TrenerBackup
Get-Content E:\TrenerBackups\backup.log -Tail 20
Get-ScheduledTaskInfo -TaskName TrenerBackup   # LastRunTime / LastTaskResult
```

`run-backup.ps1` вызывает `node scripts/backup-db.js <dest> --keep 14`: создаёт атомарную копию (временный файл → `PRAGMA integrity_check` → замена). Ротации подвергаются только автоматические имена `trener-YYYY-MM-DD-HH-MM-SS.sqlite` (а также ISO-имена по умолчанию `trener-YYYY-MM-DDTHH-MM-SS-mmmZ.sqlite`); ручные копии (`pre-update-*.sqlite`, `trener-manual.sqlite`) не удаляются. Ручные/страховочные копии храните в отдельном подкаталоге, например `E:\TrenerBackups\manual\`.

```powershell
New-Item -ItemType Directory -Force E:\TrenerBackups\manual | Out-Null
node scripts/backup-db.js E:\TrenerBackups\manual\pre-update.sqlite --force
```

Ограничьте доступ к папке бэкапов (ACL; на Windows `0600` не защищает) и включите BitLocker для внешнего диска:

```powershell
icacls E:\TrenerBackups /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)(F)"
```

**Проверка восстановления (обязательно раз в месяц или после обновлений):**

1. Остановите задачи: `Stop-ScheduledTask -TaskName TrenerHealth; Stop-ScheduledTask -TaskName TrenerServer`.
2. Скопируйте последнюю копию в отдельный временный каталог и откройте её **только для чтения** (не создавайте `-wal` рядом с копией на внешнем диске):
   ```powershell
   Copy-Item E:\TrenerBackups\trener-<stamp>.sqlite "$env:TEMP\check.sqlite" -Force
   node -e "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync(process.env.TEMP + '\\check.sqlite', {readOnly:true}); console.log(db.prepare('PRAGMA integrity_check').get()); db.close();"
   Remove-Item "$env:TEMP\check.sqlite" -Force
   ```
3. Для реального восстановления:
   - сделайте страховочную копию текущей БД **штатным backup API** (он учитывает WAL), пока сервер остановлен: `node scripts\backup-db.js E:\TrenerBackups\manual\pre-restore.sqlite --force`. Если конфиг сломан и скрипт не запускается — скопируйте все три файла (`trener.sqlite`, `trener.sqlite-wal`, `trener.sqlite-shm`) вместе в отдельный каталог;
   - удалите/переименуйте `server\data\trener.sqlite`, `trener.sqlite-wal`, `trener.sqlite-shm`;
   - скопируйте выбранную копию как `server\data\trener.sqlite`;
   - запустите `Start-ScheduledTask -TaskName TrenerServer`, проверьте `/api/v1/ready`, вход владельца и список учеников;
   - запустите `Start-ScheduledTask -TaskName TrenerHealth`.
4. Храните `PRIVATE_DATA_KEY` отдельно от бэкапов БД (менеджер паролей/бумажная копия). При смене ключа старые имена не читаются — владелец задаёт имена заново в кабинете владельца кнопкой «Переименовать».

## 5. Мониторинг и здоровье

Задача проверки каждые 5 минут (при ошибке останавливает и перезапускает `TrenerServer`):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\install-health-task.ps1 -IntervalMinutes 5 -Port 3000
Start-ScheduledTask -TaskName TrenerHealth
Get-Content .\logs\health.log -Tail 20
Get-ScheduledTaskInfo -TaskName TrenerHealth
```

Ручная проверка: `Invoke-WebRequest http://127.0.0.1:3000/api/v1/ready -UseBasicParsing`. `/api/v1/health` — liveness, `/api/v1/ready` проверяет БД. Логи приложения — `logs\server.log` (ротация при 5 МБ в `server.log.1` при старте/перезапуске сервера), health — `logs\health.log` (ротация при 1 МБ). Для внешнего контроля можно повесить аптайм-монитор на `https://<домен>/api/v1/health` (без персональных данных). Telegram-уведомления о завершённых темах приходят владельцу при включённых `TELEGRAM_*`.

## 6. Обновление и откат

```powershell
Stop-ScheduledTask -TaskName TrenerHealth
Stop-ScheduledTask -TaskName TrenerServer
New-Item -ItemType Directory -Force E:\TrenerBackups\manual | Out-Null
node scripts\backup-db.js E:\TrenerBackups\manual\pre-update.sqlite --force
git pull --ff-only origin main
npm ci --omit=dev
Start-ScheduledTask -TaskName TrenerServer
Invoke-WebRequest http://127.0.0.1:3000/api/v1/ready -UseBasicParsing
Start-ScheduledTask -TaskName TrenerHealth
```

Миграции БД применяются автоматически при старте (идемпотентно, в транзакции). Откат:

```powershell
Stop-ScheduledTask -TaskName TrenerHealth
Stop-ScheduledTask -TaskName TrenerServer
git switch --detach <commit>     # или git revert <commit> в обычной ветке
npm ci --omit=dev
# при необходимости — восстановить БД из E:\TrenerBackups\manual\pre-update.sqlite (раздел 4)
Start-ScheduledTask -TaskName TrenerServer
Invoke-WebRequest http://127.0.0.1:3000/api/v1/ready -UseBasicParsing
Start-ScheduledTask -TaskName TrenerHealth
```

Не откатывайтесь на версию, которая не знает о новых таблицах, без восстановления БД.

## 7. Retention и удаление данных

```powershell
Stop-ScheduledTask -TaskName TrenerHealth
Stop-ScheduledTask -TaskName TrenerServer
node scripts\backup-db.js E:\TrenerBackups\manual\pre-retention.sqlite --force
node scripts/retention.js                   # истёкшие сессии/инвайты + старые уведомления (90 дней)
# Опционально и необратимо — удалить учеников без активности > 365 дней (с их данными и уведомлениями):
node scripts/retention.js --inactive-students-days 365 --notifications-days 90
Start-ScheduledTask -TaskName TrenerServer
Start-ScheduledTask -TaskName TrenerHealth
```

Запускайте retention при остановленных `TrenerHealth` и `TrenerServer` (один писатель SQLite). Аргументы строгие: только целые ≥ 1; неизвестные/битые значения останавливают скрипт с ошибкой. Удаление аккаунта ученика доступно в интерфейсе («Удалить аккаунт») и в кабинете владельца.

## 8. Инциденты

- **Утерян/украден ключ ученика:** кабинет владельца → «Новый ключ» (старый ключ и сессии инвалидируются).
- **Утерян пароль владельца:** остановите задачи, выполните `node scripts/reset-password.js owner` (новый пароль показывается один раз, все сессии инвалидируются), запустите задачи.
- **Утерян `PRIVATE_DATA_KEY`:** имена не расшифровать; восстановите ключ из отдельного хранилища. Если ключ скомпрометирован — сгенерируйте новый, обновите `.env`, перезапустите сервер и заново задайте имена учеников в кабинете кнопкой «Переименовать» (старые шифротексты не читаются, перезапись новым ключом работает).
- **Подозрение на взлом ноутбука:** остановите задачи, смените пароль владельца (`scripts/reset-password.js`), ротируйте ключи учеников (или удалите/пересоздайте), проверьте `logs\server.log`/`logs\health.log`, при необходимости восстановите БД из чистой копии (раздел 4), включите HTTPS только через доверенный прокси; при смене `PRIVATE_DATA_KEY` переименуйте учеников заново.

## 9. Переезд на VPS в РФ

Код и БД не меняются.

1. На ноутбуке остановите **обе** задачи (`TrenerHealth` и `TrenerServer`), чтобы health-check не поднял сервер и не появились новые попытки после бэкапа, и сделайте **согласованную** копию через штатный backup API (не копируйте живой файл с `-wal`):
   ```powershell
   Stop-ScheduledTask -TaskName TrenerHealth
   Stop-ScheduledTask -TaskName TrenerServer
   node scripts\backup-db.js E:\TrenerBackups\manual\vps-move.sqlite --force
   ```
   Не запускайте ноутбук обратно до переключения DNS; если ученики могли заниматься после бэкапа — повторите бэкап непосредственно перед переключением DNS. Перенесите репозиторий и файл копии на VPS (например, в `/opt/trener/trener-move.sqlite`).
2. На VPS создайте `.env` (production): `HOST=0.0.0.0`, `TRUST_PROXY=172.28.0.0/16` (сеть из `docker-compose.yml`), `PUBLIC_ORIGIN=https://<домен>`, `COOKIE_SECURE=true`, тот же `PRIVATE_DATA_KEY` (или новый с переименованием учеников), Telegram-переменные; `chmod 600 .env`. В `Caddyfile` укажите реальный домен.
3. Соберите образ и создайте контейнеры/volume **без запуска приложения**:
   ```bash
   docker compose build
   docker compose create
   docker volume ls | grep trener-data
   ```
   Полное имя тома обычно `<проект>_trener-data` (например, `trener_trener-data`); подставьте его в следующую команду.
4. Загрузите согласованную копию в том (app остановлен, старые `-wal`/`-shm` удаляются, владелец файла — uid 1000 пользователя `node`):
   ```bash
   docker run --rm \
     -v trener_trener-data:/data \
     -v "$PWD/trener-move.sqlite:/backup.sqlite:ro" \
     alpine sh -c 'rm -f /data/trener.sqlite /data/trener.sqlite-wal /data/trener.sqlite-shm && cp /backup.sqlite /data/trener.sqlite && chown 1000:1000 /data /data/trener.sqlite && chmod 700 /data && chmod 600 /data/trener.sqlite'
   docker compose up -d
   curl -fsS https://<домен>/api/v1/ready
   ```
   Проверьте вход владельца и список учеников. Если контейнер `app` уже успел запуститься ранее и создать пустую БД — сначала `docker compose stop app`, затем повторите загрузку тома и `docker compose up -d app`.
5. **Бэкапы на VPS** (cron/systemd timer на хосте, например ежедневно 03:00; каталог `/opt/trener/backups` вне web-root). Создайте каталог и ограничьте права (cron запускайте от пользователя с доступом к docker; файлы копий после `docker compose cp` принадлежат uid 1000, поэтому меняйте владельца на пользователя cron и режим 600):
   ```bash
   mkdir -p /opt/trener/backups /opt/trener/backups/manual
   chmod 700 /opt/trener/backups /opt/trener/backups/manual
   chown "$(id -u):$(id -g)" /opt/trener/backups /opt/trener/backups/manual
   ```
   ```bash
   # /etc/cron.d/trener-backup (замените USER на пользователя с доступом к docker)
   0 3 * * * USER cd /opt/trener && docker compose exec -T app node scripts/backup-db.js /tmp/trener-backup.sqlite --force && docker compose cp app:/tmp/trener-backup.sqlite ./backups/trener-$(date +\%F-\%H-\%M-\%S).sqlite && docker compose exec -T app rm -f /tmp/trener-backup.sqlite && chown "$(id -u):$(id -g)" ./backups/trener-$(date +\%F-\%H-\%M-\%S).sqlite 2>/dev/null; chmod 600 ./backups/trener-*.sqlite && find ./backups -maxdepth 1 -type f -regextype posix-extended -regex '.*/trener-[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{2}-[0-9]{2}-[0-9]{2}\.sqlite' -printf '%T@ %p\n' | sort -nr | tail -n +15 | cut -d' ' -f2- | xargs -r rm -f
   ```
   (ротация cron касается только автоматических имён `trener-YYYY-MM-DD-HH-MM-SS.sqlite`; ручные копии кладите в `./backups/manual/`). Проверяйте восстановление на VPS по той же схеме: остановить `app`, helper-контейнером положить копию в том с `chown 1000:1000 /data /data/trener.sqlite` (и `chmod 700 /data`), поднять `app`, проверить `/ready`.
6. **Retention на VPS** — при остановленном приложении:
   ```bash
   docker compose stop app
   docker compose run --rm app node scripts/retention.js
   docker compose up -d app
   ```
7. Переключите DNS на VPS, проверьте HTTPS/cookie/вход/ученика; настройте внешний мониторинг `/api/v1/ready` и проверку `logs` Docker (`docker compose logs`). Ноутбук можно оставить как резерв.

## 10. Чек-лист перед реальными учениками

- [ ] `NODE_ENV=production`, `COOKIE_SECURE=true`, HTTPS `PUBLIC_ORIGIN` (точно совпадает с внешним origin), `PRIVATE_DATA_KEY` (копия ключа — отдельно), `LEGACY_API=0`.
- [ ] `TRUST_PROXY` соответствует прокси/туннелю (`127.0.0.1,::1` или `172.28.0.0/16`), порт 3000 не доступен снаружи, для реальных учеников не используется зарубежный туннель/посредник.
- [ ] Права на `.env`, `server/data`, `logs` и папку бэкапов ограничены (icacls/BitLocker), `0600` на Windows не заменяет ACL.
- [ ] Задача `TrenerServer` запущена, `TrenerBackup` и `TrenerHealth` зарегистрированы, восстановление из копии проверено.
- [ ] Питание настроено (сон/гибернация выключены при питании от сети), пароль владельца сохранён.
- [ ] `/privacy.html` и `/consent.html` заполнены и проверены, согласия родителей собраны.
- [ ] Прогнаны `npm test`, `npm run typecheck`, `npm run test:e2e` (или smoke на ноутбуке), проверен вход владельца и ученика.
