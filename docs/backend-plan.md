# План разработки бэкенда «Тренажёр» (версия после ревью)

- **Дата:** 17.12.2026
- **Статус:** выполняется: этапы A–D (Fastify-каркас, БД/аккаунты/сессии, персональный прогресс/гость/фронтенд, кабинет владельца/приватные имена/Telegram-воркер) реализованы и покрыты тестами; впереди этапы E–F
- **История:** черновик проверен независимым ревьюером; обязательные правки (см. раздел 12) внесены в план. Итог — этот документ.

---

## 1. Что есть сейчас

- `server/server.js` — один файл на встроенном `node:http`: статика `site/` + `/api/health`, `/api/catalog`, `/api/topics/:id`, `/api/last-answers/:id`, `/api/answer`, `/api/reset`.
- `server/checker.js` — проверка `answer_rule: "roots"`.
- Прогресс — один общий профиль `default` в `server/data/progress.json`.
- Контент — JSON в `site/data/**`; ответы/решения не отдаются статикой и публичным API.
- Тесты — `node:test` (`tests/checker.test.js`, `tests/qa/*.test.js`), внешних зависимостей нет.
- Ограничения: нет аккаунтов/ролей, один пользователь, JSON-файл не годится для нагрузки, открыт `/api/reset`, нет CI/деплоя/бэкапов/валидации контента по схеме.

## 2. Цели и границы этапа «бэкенд»

**Входит:**
1. Аккаунты: регистрация учеников, вход, выход, смена пароля, удаление аккаунта; роль `tutor` выдаётся администратором (скрипт), не публичной регистрацией.
2. Персональный прогресс в БД: попытки, статистика, последние ответы привязаны к пользователю; изоляция данных между учениками.
3. Связка «репетитор → ученики» через одноразовые инвайт-коды и её отзыв с обеих сторон; просмотр прогресса только связанных учеников.
4. Версионированный API `/api/v1`, Zod-валидация входов, DTO-ответы без `answer`/`solution`, удаление публичного `/api/reset`.
5. Безопасность интернет-версии: scrypt, cookie-сессии, Origin/CSRF, rate limit, security headers/CSP, HTTPS за прокси, приватность и retention.
6. Тесты (unit + integration на временной БД), миграции, CI, конфигурация через env, ранний smoke-деплой.
7. Готовность к эксплуатации: **ноутбук владельца как домашний сервер** (Windows, постоянный локальный диск для SQLite, автозапуск, HTTPS-туннель/reverse proxy), бэкапы и восстановление; при необходимости — переезд на VPS в РФ без изменения кода.

**Не входит (позже):**
- ОГЭ-варианты, генераторы, справочник, новые типы заданий.
- Домашние задания/расписание/оплаты в кабинете репетитора.
- Восстановление пароля по email, OAuth, уведомления, админка контента.

## 3. Зафиксированные архитектурные решения

### 3.1. Платформа и версии
| Слой | Решение | Обоснование / ограничения |
|---|---|---|
| Runtime | **Node.js 26.x**, версия фиксируется в `.node-version` (локально проверено 26.15), `engines.node: ">=26 <27"`, Docker `node:26.15-slim` (точный тег проверить при сборке), CI — `node-version-file` | `node:sqlite`, Fastify 5 и встроенный `--env-file` требуют современной версии; одна версия для локали, Docker и CI |
| Язык | JavaScript CommonJS + JSDoc, `// @ts-check` в новых серверных файлах | без сборки и транспиляции; в CI — `tsc --noEmit --allowJs --checkJs` (devDependency), ошибки типов ловятся без изменения рантайма |
| HTTP | **Fastify 5** + `@fastify/static`, `@fastify/cookie`, `@fastify/helmet`; **`fastify-type-provider-zod`** для схем роутов; собственный in-memory rate limiter (`server/security/rate-limit.js`, один инстанс) | зрелые плагины безопасности; Zod используется и для HTTP, и для контента; один `setErrorHandler` и один формат ошибок; ответы отдаются только через allowlist-DTO; лимитер с инъекцией часов для тестов |
| Валидация | **Zod** | входные данные API, параметры, контент `catalog.json`/банков; Zod сам не вырезает поля ответа — DTO формируются явно |
| БД | **SQLite (встроенный `node:sqlite`, `DatabaseSync`)** — один инстанс приложения | без внешних сервисов и нативных сборок; синхронный API допустим при одном инстансе и нагрузке класса; кластеризацию не используем |
| Пароли | `node:crypto.scrypt` (async) с OWASP-параметрами: `N=2^17=131072, r=8, p=1`, `keylen=64`, `maxmem=256*1024*1024`; формат `scrypt$v=1$N$r$p$salt_b64$hash_b64` | при N≥2^16 дефолтный `maxmem` 32 МиБ даёт ошибку — задаём явно; лимит пароля 128 символов; `timingSafeEqual` по буферам ключа; при смене параметров — перехеширование при входе |
| Сессии | Серверные сессии в БД; случайный токен 32 байта в HttpOnly-cookie, в БД только SHA-256 хеш токена | отзыв сессий, смена пароля/блокировка; без JWT |
| Тесты | `node:test` + `fastify.inject()` + временная SQLite в tmp | без новых фреймворков; интеграционные тесты не требуют реального порта |
| Логи | `pino` (в составе Fastify) + redaction | структурные логи; без cookie, authorization, паролей, кодов инвайтов, полных ответов |

**Отказ от «лёгкого перехода на Postgres»:** код и миграции пишутся под SQLite. Переход на PostgreSQL при необходимости — отдельный этап с новыми миграциями и реализацией репозиториев, а не «тот же слой без изменений».

### 3.2. Хостинг, БД и приватность (решается до этапа B)
- **Целевой хостинг (решение владельца):** **ноутбук владельца (Windows) как домашний сервер**, пока он включён и есть интернет. Приложение Fastify слушает только `127.0.0.1:3000`; наружу публикуется HTTPS через reverse proxy/туннель (варианты: Caddy на ноутбуке при белом IP и своём домене; Tailscale Funnel; Cloudflare Tunnel — для теста, с оговоркой о зарубежном посреднике). Порт 3000 наружу не публикуется.
- **Доступность:** сайт работает, пока ноутбук включён, не спит и интернет доступен. Обязательны настройки питания (не засыпать при закрытой крышке/от сети), автозапуск сервера после перезагрузки (Планировщик задач Windows / служба через NSSM / Docker Desktop с `restart: unless-stopped`), перезапуск при падении, брандмауэр Windows (входящие только от reverse proxy/туннеля; порт 3000 — только localhost).
- **SQLite-файл** — на постоянном локальном диске (`server/data/trener.sqlite`, вне синхронизируемых папок вроде OneDrive); бэкапы — `backup-db.js` по расписанию на отдельный физический носитель/в защищённое хранилище, с проверкой восстановления. Бесплатные PaaS с эфемерным диском и зарубежный Supabase Cloud для реальных учеников не используем.
- **Масштаб и переезд:** для 10–30 учеников одного репетитора ноутбука достаточно (один инстанс, SQLite). При росте/необходимости круглосуточной доступности — переезд на VPS в РФ: код, БД и миграции не меняются, переносится файл SQLite + `.env`, запускается Docker Compose/Caddy (см. 3.9).
- **Персональные данные:** минимум (случайный логин, псевдоним `display_name`, ответы, время); настоящее имя ученика хранится только в `student_private` в зашифрованном виде и показывается только владельцу (`admin`) — это нужно для отчётов и будущих Telegram-уведомлений; в интерфейсе ученика и публичных ответах — только логин. Без email/телефона/ФИО в открытых полях. До публичного запуска: страница политики обработки ПДн и согласие (для несовершеннолетних — с участием родителя/законного представителя), `DELETE /api/v1/me` для удаления/анонимизации, retention: попытки хранятся пока аккаунт активен (или 12 месяцев после последней активности), логи — 30 дней, IP не хранить в БД; бэкапы — с правами 0600, вне web-root, с ограниченным сроком хранения.

### 3.3. Границы данных: контент vs пользовательские данные
- **Контент** остаётся в Git: JSON `site/data/**` по `docs/api/content-schema.md`; при старте сервер валидирует Zod-схемой (ссылочная целостность каталог↔банки, уникальность `task.id`, `answer` парсится `checker`, `dataFile` внутри `site/data`), строит индексы `Map<subtopicId, bank>` и `Map<taskId, task>` и падает при ошибке (fail fast). В CI — `npm run validate:content`.
- **Пользовательские данные** (аккаунты, сессии, попытки, связи, инвайты) — только в БД. Контент в БД не копируется.
- Статика `site/` раздаётся Fastify; `site/data/**` закрыт через `allowedPath`/явный запрет в плагине статики и покрыт тестами (`/data/...`, `%2e%2e`, `..%2f`, `\`); если перед приложением стоит Caddy/Nginx — запрет дублируется в прокси.

### 3.4. Модель данных (SQLite)

Все временные метки — **ISO 8601 UTC-строки, сформированные в JS** (`new Date().toISOString()`); SQLite `datetime('now')` не используется, сравнение строк корректно. Сортировка попыток — по `id DESC` (не по `created_at`).

В реализации индексы/FK заданы в `server/db/migrations/001_init.sql` (включая `UNIQUE` на `users.password_hash`); ниже — целевая схема.

```sql
PRAGMA foreign_keys = ON;       -- на каждом соединении
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;

users
  id TEXT PRIMARY KEY
  login TEXT UNIQUE NOT NULL              -- нормализованный: NFKC + lower, ^[a-z0-9_.-]{3,32}$
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 64) -- только псевдоним!
  role TEXT NOT NULL CHECK (role IN ('student','tutor','admin'))
  password_hash TEXT NOT NULL             -- для учеников — хеш ключа доступа; для админа/репетитора — scrypt
  created_at TEXT NOT NULL
  disabled_at TEXT NULL
  CHECK (login = lower(login))

student_private
  student_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE
  real_name_enc TEXT NOT NULL             -- AES-256-GCM (iv|tag|ciphertext, base64), ключ PRIVATE_DATA_KEY в env
  updated_at TEXT NOT NULL
  -- настоящее имя НЕ хранится в users/attempts/логах/публичных API;
  -- расшифровывается только на сервере для роли admin и для Telegram-уведомлений владельцу

sessions
  token_hash TEXT PRIMARY KEY             -- sha256(случайный токен cookie)
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
  created_at TEXT NOT NULL                -- абсолютный срок: created_at + 90 дней
  expires_at TEXT NOT NULL                -- скользящий: last_seen + 30 дней
  last_seen_at TEXT NOT NULL
  INDEX sessions_user_idx (user_id)
  INDEX sessions_expires_idx (expires_at)

attempts
  id INTEGER PRIMARY KEY AUTOINCREMENT
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
  subtopic_id TEXT NOT NULL CHECK (length(subtopic_id) BETWEEN 1 AND 100)
  task_id TEXT NOT NULL CHECK (length(task_id) BETWEEN 1 AND 100)
  answer TEXT NOT NULL CHECK (length(answer) <= 300)
  correct INTEGER NOT NULL CHECK (correct IN (0,1))
  created_at TEXT NOT NULL
  INDEX attempts_user_topic_idx (user_id, subtopic_id, created_at)
  INDEX attempts_user_topic_task_idx (user_id, subtopic_id, task_id, id)

tutor_students
  tutor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
  student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
  created_at TEXT NOT NULL
  PRIMARY KEY (tutor_id, student_id)
  CHECK (tutor_id <> student_id)
  INDEX tutor_students_student_idx (student_id)

invite_codes
  id TEXT PRIMARY KEY
  code_hash TEXT UNIQUE NOT NULL          -- sha256(код), сам код показывается один раз
  tutor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
  created_at TEXT NOT NULL
  expires_at TEXT NOT NULL
  used_by TEXT NULL REFERENCES users(id) ON DELETE SET NULL
  used_at TEXT NULL
  INDEX invite_codes_tutor_idx (tutor_id)

notifications                            -- outbox для Telegram-бота (и других уведомлений)
  id INTEGER PRIMARY KEY AUTOINCREMENT
  type TEXT NOT NULL                       -- 'topic_completed' | 'student_linked' | ...
  student_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL
  payload_json TEXT NOT NULL               -- БЕЗ имени: только id/login/subtopic/score и т.п.
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed'))
  attempts INTEGER NOT NULL DEFAULT 0
  created_at TEXT NOT NULL
  sent_at TEXT NULL
  last_error TEXT NULL
  INDEX notifications_pending_idx (status, id)
```

**Приватные имена:** настоящее имя ученика хранится только в `student_private.real_name_enc` в зашифрованном виде (AES-256-GCM, ключ `PRIVATE_DATA_KEY` — 32 байта в base64 в env, вне БД и репозитория; при его отсутствии админ-функции с именами отключены / сервер падает в production). В `users.display_name`, `attempts`, `notifications.payload_json`, логах и любых публичных/ученических ответах — только случайный `login` (`u-7f3k9a`), без имени. Расшифровка — только на сервере для роли `admin` (суперпользователь). Удаление пользователя каскадно удаляет и `student_private`.

- **Прогресс/статистика** не дублируются: считаются SQL-агрегацией по `attempts`, как сейчас, но **только по текущим заданиям темы** (неизвестные `task_id` из старых попыток не попадают в `byTask` и не завышают `tasksSolved`/`tasksInBank`).
- **Инвайт — атомарно:** в одной транзакции `UPDATE invite_codes SET used_by=?, used_at=? WHERE code_hash=? AND used_by IS NULL AND expires_at > ?` (ISO-время из JS), проверить `changes === 1`, затем `INSERT INTO tutor_students ...`; иначе откат и ошибка `409/410`. Есть тест на повторное использование и конкурентный захват.
- **Очистка:** при старте и по таймеру (раз в час) удалять истёкшие сессии и просроченные неиспользованные инвайты; проверка сессии делает JOIN с `users` и отклоняет `disabled_at IS NOT NULL`. Абсолютный срок сессии 90 дней, скользящий — 30 дней; при продлении cookie переустанавливается с тем же `Max-Age`.
- **Миграции:** SQL-файлы `server/db/migrations/001_init.sql`, … + таблица `schema_migrations` (version, name, applied_at); применение в `BEGIN IMMEDIATE` в транзакции; идемпотентность (повторный запуск ничего не делает) и тест «с нуля + повторно». ORM не используем; параметризованные запросы в репозиториях.
- **Логин:** нормализуется NFKC + lower, допустимы только `[a-z0-9_.-]{3,32}` (кириллица/пробелы отклоняются с понятной ошибкой 400). `display_name` — отдельное отображаемое имя (ник).
- **Пароли:** `scrypt` с форматом и параметрами из 3.1; при входе, если параметры хеша устарели, хеш пересчитывается.
- **Аудит:** структурные события `login_ok`, `login_fail`, `password_changed`, `invite_created`, `invite_used`, `link_removed`, `account_deleted` с `requestId` и `userId` (где есть), без логина/пароля/кода инвайта/тела ответа.

### 3.5. Аутентификация, роли, доступ

- **Регистрация:** публичная — только роль `student` по **уникальному ключу**, который выдаёт владелец в админке (регистрация логина/пароля учениками не требуется). **Роль `admin` (суперпользователь, владелец)** создаётся только скриптом `scripts/create-user.js --role admin` (или bootstrap-env при первом запуске); в системе один владелец, его супер-ключ/пароль хранится только в виде хеша и показывается один раз; восстановление — CLI `scripts/reset-admin-key.js`. **Роль `tutor`** (если появятся помощники) создаётся владельцем отдельно; публичной регистрации `tutor`/`admin` нет. Реальные имена учеников хранятся только в `student_private` (см. 3.4) и доступны только роли `admin`.
- **Вход:** проверка логина/пароля; при успехе создаётся сессия и ставится cookie:
  - prod: `__Host-trener_sid=<token>; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=...`;
  - dev: `trener_sid` без `Secure`/префикса; значения из env `COOKIE_SECURE`/`NODE_ENV`; `COOKIE_SECURE=false` в production запрещён (fail fast, кроме явного `ALLOW_INSECURE_COOKIE_FOR_LOCAL_PROD_TEST=1`).
- **Выход:** `POST /api/v1/auth/logout` (POST, удаляет сессию в БД и очищает cookie с теми же атрибутами) → 204.
- **Смена пароля:** `POST /api/v1/auth/password` (текущий пароль + новый); удаляет все сессии пользователя, кроме текущей.
- **Профиль:** `PATCH /api/v1/me` (только `display_name`), `DELETE /api/v1/me` (подтверждение паролем; каскадно удаляет попытки/сессии/связи/инвайты, чистит cookie).
- **Восстановление пароля:** без email; администратор запускает `scripts/reset-password.js <login>` — генерирует временный пароль, инвалидирует все сессии, выводит пароль один раз. Smoke-тест на фикстуре.
- **CSRF/Origin:** для всех не-GET запросов обязательны `Content-Type: application/json` (иначе 415) и заголовок `Origin` (или `Referer`), совпадающий с `PUBLIC_ORIGIN` из конфига; если оба отсутствуют или не совпадают — 403 fail closed. CORS не подключаем (same-origin).
- **Rate limit** (in-memory, один инстанс; лимиты из env, для тестов уменьшаются):
  - вход: жёсткий лимит по `IP + login` (например, 10/15 мин) и мягкий по IP (например, 50/15 мин), чтобы школьный NAT не блокировал весь класс; после неудач — задержка/блокировка по аккаунту;
  - регистрация: по IP (например, 10/час);
  - ответы: 120/мин на пользователя;
  - инвайты: 10/час на репетитора, принятие инвайта — 10/час на ученика.
  - 429 возвращается в общем конверте ошибок.
- **trustProxy:** `TRUST_PROXY=0` (по умолчанию, не доверять XFF) или явный список доверенных CIDR/`loopback` (например `127.0.0.1,::1` для Caddy/туннеля на том же ноутбуке); `true` и числовые хопы >0 запрещены (Fastify 5.x fail-closed для числовых хопов, конфиг падает fail-fast). Приложение слушает только `127.0.0.1`, наружу смотрит только reverse proxy/туннель. Тест: поддельный `X-Forwarded-For` не обходит лимиты при `TRUST_PROXY=0` и учитывается только за доверенным CIDR/loopback.
- **Роли и доступ:** студент не может вызывать `/tutor/*` (403); репетитор видит только связанных учеников; несвязанный `studentId` → 404 (не раскрываем существование); проверка связи на каждом запросе. Отвязка: `DELETE /api/v1/tutor/students/:studentId` (репетитор) и `DELETE /api/v1/me/tutors/:tutorId` (ученик).

### 3.6. API `/api/v1`

**Публичные (без сессии):**
- `GET /api/v1/health` — liveness `{ ok: true, time }` без обращения к БД; `GET /api/v1/ready` — readiness с `SELECT 1`, при недоступной БД 503 (без деталей и версий).
- `GET /api/v1/catalog` — каталог с `taskCount` (без персональных данных, можно кэшировать).
- `GET /api/v1/topics/:subtopicId` — **только контент**: `{ topic, tasks: [{ id, statement, difficulty, hint }] }`; никаких `progress`/`lastAnswers`/`answer`/`solution`; кэшируемый ответ без `Vary: Cookie`.
- `POST /api/v1/auth/key` — вход ученика по личному ключу (200 + сессионная cookie; ключ не логируется; rate limit по IP/ключу); `POST /api/v1/auth/admin` — вход владельца по супер-ключу/паролю (только админ; rate limit); `POST /api/v1/auth/logout` (204).
- `POST /api/v1/guest/answer` — проверка ответа для гостя без ключа и без записи в БД: возвращает только `{ taskId, correct, reason }` (без `correctAnswer`/`solution`/`stats`); rate limit по IP; гостевой счёт считается в браузере.

**Требуют сессию (`401` без неё):**
- `GET /api/v1/me` — профиль `{ id, login, displayName, role }`.
- `POST /api/v1/auth/password`, `PATCH /api/v1/me`, `DELETE /api/v1/me` (204).
- `GET /api/v1/me/topics/:subtopicId` — персональные данные темы: `{ stats, progress, lastAnswers }`; заголовки `Cache-Control: private, no-store`, `Vary: Cookie` (тест заголовков). Если тема/подтема не найдена — 404.
- `POST /api/v1/answer` — `{ subtopicId, taskId, answer }` (лимит тела 2 КБ, строки по Zod-лимитам: answer ≤ 300 и т.д.); проверка на сервере, запись попытки за `user_id`; ответ: `{ taskId, correct, reason, stats, progress }` — **`correctAnswer` и `solution` не возвращаются никогда, даже под флагом**. `reason`: `null | "empty" | "unparseable" | "wrong"`. Для анонима — 401.
- `GET /api/v1/tutor/students?limit=&offset=` — связанные ученики (только `tutor`; пагинация, сортировка по `display_name`/`created_at`).
- `POST /api/v1/tutor/invites` — создать инвайт `{ expiresInDays?: 1..30, default 7 }`, ответ 201 с кодом один раз; `GET /api/v1/tutor/invites` (список без кодов), `DELETE /api/v1/tutor/invites/:id` (отозвать неиспользованный).
- `POST /api/v1/me/invite` — принять код (только `student`; тело ≤ 64 байт); 200 `{ tutor: { id, displayName } }`; ошибки: 404/409/410 для неизвестного/использованного/истёкшего.
- `GET /api/v1/tutor/students/:studentId/progress?subtopicId=...` — только для связанного ученика: `{ stats, progress, lastAnswers }`; `no-store`.

**Только для роли `admin` (суперпользователь; `403` для остальных, `401` без админ-сессии):**
- `POST /api/v1/admin/students` — `{ realName }` → создаёт ученика со случайным `login` (`u-xxxxxxxx`) и личным ключом; ключ и логин возвращаются **один раз** (201); имя шифруется и кладётся в `student_private`.
- `GET /api/v1/admin/students` — список учеников: `{ id, login, realName, createdAt, lastSeenAt, progressSummary }` (имя расшифровывается только здесь; пагинация).
- `PATCH /api/v1/admin/students/:studentId` — изменить `realName` (шифруется заново) и/или `disabled_at`.
- `POST /api/v1/admin/students/:studentId/rotate-key` — выпустить новый ключ, старый отозвать, все сессии ученика удалить; новый ключ показывается один раз.
- `GET /api/v1/admin/students/:studentId/progress?subtopicId=...` — прогресс ученика (`{ stats, progress, lastAnswers, realName }`, `no-store`).
- `DELETE /api/v1/admin/students/:studentId` — удалить ученика и все его данные (каскад, включая `student_private`).
- `GET /api/v1/me` для ученика возвращает только `{ id, login, role }` — **без `realName`**; имя не попадает в ученические ответы, JWT/сессии, логи и outbox-полезную нагрузку.

**Единый формат ошибок** (`setErrorHandler` + `setNotFoundHandler` + `errorResponseBuilder` rate-limit):
```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Кратко для пользователя", "details": { } }, "requestId": "req-…" }
```
Статусы: 400 валидация; 401 нет/просрочена сессия; 403 роль/Origin/CSRF; 404 не найдено/несвязанный ученик; 409 дубликат логина/инвайт уже использован; 410 инвайт истёк; 413 слишком большое тело; 415 неверный Content-Type; 429 лимит; 500 без стектрейсов и путей. `details` — только безопасные поля.

**Переход со старых `/api/*`:**

| Старый путь | Что делаем | Когда удаляем |
|---|---|---|
| `/api/health` | оставить алиасом `/api/v1/health` для мониторинга | не удалять (или перенаправить документацию) |
| `/api/catalog` | read-only алиас на `/api/v1/catalog` | после релиза фронтенда с v1 |
| `/api/topics/:id` | алиас: контент + **нулевые** `stats`/`progress` (не `null`) и пустой `lastAnswers` для совместимости; без `Cache-Control`-утечек | после релиза фронтенда с v1 |
| `/api/last-answers/:id` | убрать; фронтенд берёт из `/api/v1/me/topics/:id` | сразу при обновлении фронтенда |
| `/api/answer` | внутренний алиас на `/api/v1/answer` с требованием сессии (без HTTP-redirect); старый анонимный фронт до релиза не совместим — обновляем одновременно | после релиза фронтенда с v1 |
| `/api/reset` | **удалить из публичного API**; маршрут существует только в тестовом app-builder (`buildApp({ test: true })` / `NODE_ENV==='test'`) и не регистрируется в production | сразу |

Важно: анонимный `GET /api/v1/topics/:id` (и временный старый алиас) отдаёт нулевую статистику той же формы (`score: 0, totalAttempts: 0, correctAttempts: 0, tasksInBank: N, tasksSolved: 0, tasksCorrect: 0`), чтобы текущий фронтенд не падал на `stats === null`.

### 3.7. Что переписывается в тестах и QA при переходе
- `server/server.js` разбивается на `app.js` (factory) + `server.js` (запуск); тестовый builder — без `/api/reset` в prod-сборке.
- Переписываются: `tests/qa/helpers.js`, `tests/qa/api.test.js`, `tests/qa/persistence.test.js`, `tests/qa/live-check.js`, `tests/qa/browser-scenario.playwright.js` — на `app.inject`/временную БД, либо на запуск с `NODE_ENV=test` и тестовым маршрутом сброса. `tests/checker.test.js` и `tests/qa/checker.test.js` остаются.
- `package.json`: `"test": "node --test tests/"` (или явные globs, включая `tests/api/*.test.js` и `tests/qa/*.test.js`); отдельный `npm run validate:content`; CI вызывает оба + `tsc --checkJs`.
- `browser-scenario.playwright.js` в CI не должен молча пропускаться: job ставит Playwright, поднимает сервер с тестовой БД и отдельным портом, сценарий обновляется под вход/регистрацию.

### 3.7a. Приватные имена и Telegram-уведомления владельцу
- **Где хранится имя:** только `student_private.real_name_enc` (AES-256-GCM; в реализации — с AAD по `student_id`). На сервере есть функции `encryptPrivateName` / `decryptPrivateName` (модуль `server/security/private-data.js`, ключ `PRIVATE_DATA_KEY`); без ключа или с ключом неверной длины production-сервер не стартует, в dev/test допускается ключ из env. В БД/бэкапах/логах — только шифротекст. В `users`, `attempts`, `notifications`, API ученика/гостя и публичных ответах имени нет.
- **Кто видит имя:** только владелец в админке (`/api/v1/admin/*`, роль `admin`). Ученик видит только свой случайный логин; будущие помощники-репетиторы (`tutor`) имя не видят, пока владелец явно не откроет такой доступ (не в MVP).
- **Telegram-бот (задел, реализация — этап D):**
  - таблица `notifications` — outbox: при завершении темы учеником (в той же транзакции, что и запись попытки) создаётся событие `topic_completed` с `payload_json = { studentId, login, subtopicId, score, correctAttempts, totalAttempts }` — **без имени**;
  - отдельный воркер (в том же процессе по таймеру или отдельный сервис) читает `pending`-события, по `studentId` достаёт и расшифровывает `real_name_enc`, формирует текст «Иван завершил тему „Неполные квадратные уравнения“: 87 из 100» и отправляет через Telegram Bot API `sendMessage` в `TELEGRAM_ADMIN_CHAT_ID`;
  - секреты бота — только в env (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_ADMIN_CHAT_ID`), не в БД/коде; если переменные не заданы — уведомления отключены;
  - бот отправляет сообщения только владельцу (whitelist chat_id); входящие команды бота либо отключены (только рассылка), либо принимаются только от `TELEGRAM_ADMIN_CHAT_ID`; webhook (если появится) — с secret token; long polling не требует публичного входящего порта;
  - при ошибке отправки — `attempts += 1`, `status='failed'` после N попыток (5), `last_error` без имени и токена (`telegram_http_<code>` / `telegram_network_error`); повторные попытки — на каждом тике воркера (30 с), не чаще; нагрузка на ответ ученику не влияет (отправка асинхронная);
  - в логах — только `notificationId`, `type`, `studentId`, статус; имя и токен не логируются; `payload_json` не содержит имени.
- **Тесты:** имя есть только в ответах `/api/v1/admin/*` под админ-сессией; в `/api/v1/me`, `/api/v1/topics`, `/api/v1/guest/answer`, `/api/v1/answer` и логах имени нет; в файле БД/бэкапе нет открытого имени (проверка по байтам); без `PRIVATE_DATA_KEY` production-старт падает; воркер отправляет уведомление только в настроенный chat_id, при ошибке Telegram делает ретрай и не падает; `payload_json` не содержит `realName`.

### 3.8. Безопасность и заголовки
- **CSP (helmet):**
  `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'`.
  Для этого до включения CSP убрать inline `style="--score: 0"` из `site/index.html` (перенести в CSS), favicon `data:` разрешён через `img-src`. `upgrade-insecure-requests` в dev отключить/проверить, чтобы не ломать локальный HTTP. Проверка CSP — в браузерном тесте уже на этапе A/B.
- Дополнительно: `@fastify/helmet` (X-Content-Type-Options, Referrer-Policy, frameguard), отключить `x-powered-by`.
- Cookie: `HttpOnly`, `SameSite=Lax`, `Secure` в prod, `__Host-` префикс в prod; не логировать.
- Логи pino: redaction `req.headers.cookie`, `req.headers.authorization`, `set-cookie`; не логировать тело запросов и ответы целиком.
- XSS: весь пользовательский контент (`display_name`, ответы) в UI — только через `textContent`/безопасные узлы; тест XSS на `display_name`.
- Бэкапы: `node:sqlite` `backup()` в отдельный файл с правами 0600 вне web-root; расписание — внешний cron хоста/контейнера (в slim-образе cron нет); офсайт-копия; описанный runbook восстановления; smoke-тест «бэкап → восстановление на временной БД».
- Секреты — только env (`.env.example` в репо, `.env` в `.gitignore`); загрузка через `process.loadEnvFile()`/`--env-file` без dotenv.
- `npm audit`/фиксация `package-lock.json`; версии зависимостей закрепляются.

### 3.9. Деплой и эксплуатация (ноутбук владельца)
- **Основной режим — запуск на ноутбуке (Windows):** `npm ci --omit=dev` (или Docker Desktop), `.env` рядом с проектом (не в Git, права только для владельца), `node server/server.js`; в production `NODE_ENV=production`, `HOST=127.0.0.1`, `PUBLIC_ORIGIN=https://<домен-туннеля>`, `COOKIE_SECURE=true`, `PRIVATE_DATA_KEY` в `.env`, `TRUST_PROXY` — `0` или CIDR/`loopback` локального прокси/туннеля (например `127.0.0.1,::1`; числа хопов и `true` запрещены fail-fast). Флаг `ALLOW_INSECURE_COOKIE_FOR_LOCAL_PROD_TEST=1` допускается только для локального теста на loopback (`HOST=127.0.0.1`, `PUBLIC_ORIGIN=http://localhost|127.0.0.1`) и не отменяет требование `PRIVATE_DATA_KEY`.
- **Публикация наружу (HTTPS обязателен):** reverse proxy/туннель перед приложением: Caddy (если есть белый IP и домен) либо Tailscale Funnel/Cloudflare Tunnel для теста; наружу открывается только HTTPS-порт прокси/туннеля, порт 3000 остаётся на localhost. Для публичного запуска с реальными детьми предпочтительны российские решения/российский VPS (туннели через зарубежных посредников — только для закрытого теста).
- **Автозапуск и устойчивость:** Планировщик задач Windows (задача «При старте системы» с перезапуском при сбое) или служба NSSM; питание — «не переводить в сон» при работе от сети/закрытии крышки, отключить гибернацию; журнал/логи в файл с ротацией; проверка `/api/v1/health` локально/через мониторинг.
- **Docker-скелет (для переезда на VPS/PaaS):** `Dockerfile` `node:26.15-slim`, non-root `node` (uid 1000), `docker-compose.yml` — `app` (порт только внутренний/127.0.0.1), `caddy` (фиксированная сеть `172.28.0.0/16`, `app` доверяет ей через `TRUST_PROXY=172.28.0.0/16`, `caddy` ждёт `service_healthy`), volume для SQLite и сертификатов; `HEALTHCHECK` через `node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(...)"`. На ноутбуке Docker-вариант опционален; при переезде на VPS в РФ он используется без изменения кода.
- Graceful shutdown: по SIGTERM/SIGINT — `fastify.close()`, `PRAGMA wal_checkpoint(TRUNCATE)`, затем `db.close()`; таймаут принудительного выхода 10 с; при ошибке загрузки существующего `.env` — fail-fast.
- **Ранний smoke-деплой — уже на этапе B:** проверить на ноутбуке: перезапуск сервера сохраняет SQLite-данные, HTTPS-куки работают через выбранный прокси/туннель, `trustProxy`/Origin настроены, порт 3000 недоступен снаружи, автозапуск после перезагрузки работает.
- Бэкапы и восстановление — на этапе F, но скрипт `backup-db.js` (внешний носитель/защищённая папка, не OneDrive) и тест восстановления делаются вместе с БД (этап B).

### 3.10. Конфигурация (`.env.example`)
```
NODE_ENV=development
PORT=3000
HOST=127.0.0.1
DATABASE_PATH=server/data/trener.sqlite
PUBLIC_ORIGIN=http://localhost:3000
COOKIE_SECURE=false
SESSION_IDLE_DAYS=30
SESSION_ABSOLUTE_DAYS=90
TRUST_PROXY=0              # 0 или CIDR/loopback (например 127.0.0.1,::1); never true / hop count
LOG_LEVEL=info
RATE_LIMIT_LOGIN_IP_LOGIN=10
RATE_LIMIT_LOGIN_IP=50
RATE_LIMIT_REGISTER_IP=10
RATE_LIMIT_ANSWER_USER=120
RATE_LIMIT_INVITES_USER=10
PRIVATE_DATA_KEY=            # 32 случайных байта в base64 (обязателен в production; генерируется: openssl rand -base64 32)
TELEGRAM_BOT_TOKEN=          # опционально; без него уведомления отключены
TELEGRAM_ADMIN_CHAT_ID=      # chat_id владельца, только ему отправляются уведомления
TELEGRAM_NOTIFICATIONS_ENABLED=0
```
В production: `COOKIE_SECURE=true`, `TRUST_PROXY` по факту прокси, `PUBLIC_ORIGIN` — реальный HTTPS-домен; неверные комбинации (например, `COOKIE_SECURE=false` в prod) — fail fast.

### 3.11. Структура каталогов сервера (план)
```
server/
├── server.js                 # загрузка env, сборка app, listen, graceful shutdown
├── app.js                    # buildApp({ test?: boolean }): плагины, роуты, статика, error handlers
├── config.js                 # чтение и валидация env (Zod)
├── db/
│   ├── connection.js         # DatabaseSync, PRAGMA foreign_keys/WAL/busy_timeout
│   ├── migrate.js            # BEGIN IMMEDIATE, schema_version, идемпотентность
│   ├── migrations/001_init.sql
│   └── repositories/{users,sessions,attempts,links,invites}.js
├── auth/{password.js,sessions.js,guards.js}
├── routes/{auth,catalog,topics,answers,me,tutor}.js
├── content/{load.js,validate.js,schemas.js,index.js}
├── checker.js
├── dto.js                    # allowlist-DTO ответов
└── data/                     # SQLite, .gitignore
tests/{checker.test.js, api/*.test.js, content/*.test.js}
tests/qa/*                    # переписываются под новое API
scripts/{build-catalog.js, validate-content.js, create-user.js, reset-password.js, backup-db.js, import-progress.js}
```

### 3.12. Тестирование и CI
- **Unit:** `checker.js`; пароли (verify, смена параметров/перехеширование, `maxmem`, лимит длины); нормализация логина; Zod-схемы контента; DTO не содержит `answer`/`solution`.
- **Integration (`app.inject` + временная БД):**
  - регистрация/логин/логаут, 201/204, дубликат логина 409, неверный пароль 401;
  - атрибуты cookie (`HttpOnly`, `SameSite=Lax`, `Secure` в prod-режиме, `__Host-`), истечение/отзыв сессии, logout, `disabled_at`, смена пароля инвалидирует другие сессии;
  - Origin/CSRF: cross-origin POST → 403, без Origin/Referer → 403, не-JSON Content-Type → 415;
  - rate limit: `IP+login`/`IP+ключ`, IP-лимит, 429 в едином конверте и `Retry-After`; поддельный `X-Forwarded-For` при `TRUST_PROXY=0` не обходит лимит, при доверенном CIDR/loopback — учитывается;
  - изоляция прогресса двух учеников, `stats`/`progress`/`lastAnswers` только для своих попыток; анонимный `/api/v1/topics/:id` → нулевая статистика в старом алиасе и без персональных данных; заголовки `private, no-store`/`Vary: Cookie` у `/me/*`;
  - инвайты: создание/список/отзыв, истёкший/использованный/повторный/конкурентный захват, привязка и отвязка с двух сторон, IDOR (чужой ученик → 404), `student` на `/tutor/*` → 403;
  - `DELETE /api/v1/me` удаляет данные; `reset` отсутствует в prod-приложении (fail fast при попытке включить тестовый флаг вне test);
  - в публичных ответах и логах нет `answer`/`solution`/паролей/cookie/кодов инвайтов;
  - миграции: с нуля + повторный запуск идемпотентен; backup/restore smoke;
  - валидация контента: битые ссылки, дубли ID, `answer` не парсится чекером, `dataFile` вне `site/data`.
- **CI (GitHub Actions):** Node из `.node-version`; `npm ci`; `npm run validate:content`; `npm run typecheck` (`tsc --noEmit --allowJs --checkJs`); `npm test` (unit + integration + QA static/api); job с Playwright (поднять сервер с тестовой БД, обновить сценарий под логин/регистрацию, не пропускать молча); `npm audit --omit=dev` (информационно/по политике).
- **QA-документация:** обновить `docs/qa/README.md`, `docs/api/rest.md`, `docs/api/content-schema.md` под v1 (включая форму ответа анонима и новые эндпоинты).

### 3.13. Этапы работ (исправленный порядок)

**Этап A — фундамент и контракт (безопасность сразу):**
1. ADR-0003: хостинг на ноутбуке владельца (Windows, HTTPS через прокси/туннель, переезд на VPS в РФ без изменения кода), SQLite + один инстанс, отказ от «лёгкого Postgres» и Supabase Cloud для реальных учеников, Node 26.x, Fastify+Zod+node:sqlite, scrypt, единый формат ошибок.
2. Каркас Fastify (`app.js` factory + `server.js`), `config.js` (Zod-валидация env), `.env.example`, `allowedPath` для статики, helmet/CSP (убрать inline `style` из `index.html`), Origin-проверка, `setErrorHandler`/`setNotFoundHandler`, DTO.
3. Контент: Zod-схемы, валидатор `validate-content`, загрузка с индексами `Map`, fail fast.
4. `/api/v1/health`, `/api/v1/ready`, `/api/v1/catalog`, `/api/v1/topics/:id` + временные алиасы `/api/health`, `/api/catalog`, `/api/topics/:id` (нулевые stats/progress); `tests/api/*`; CI (Node из файла, validate, typecheck, test); Dockerfile/compose скелет + ранний smoke-деплой на ноутбук владельца (позже — на VPS в РФ).
5. Тестовый builder с `/api/reset` только для `test`; переписывание QA-хелперов на `app.inject`/временную БД начинается здесь.

**Этап B — БД, аккаунты, сессии:**
1. Миграция `001_init`, репозитории, PRAGMA, идемпотентные миграции, очистка сессий/инвайтов.
2. `auth/register` (только student), `auth/login`, `auth/logout`, `me` (GET/PATCH/DELETE), `auth/password`; cookie/CSRF/rate limit/trustProxy; логи с redaction; скрипты `create-user.js`, `reset-password.js`, `backup-db.js` + тест восстановления.
3. Интеграционные тесты всего из 3.12; CI зелёный; повторный smoke-деплой на ноутбуке: сохранность SQLite после рестарта, HTTPS-cookie через прокси/туннель, Origin, недоступность порта приложения снаружи, автозапуск.

**Этап C — персональный прогресс и фронтенд:**
1. `/api/v1/answer` (без `correctAnswer`/`solution`), `/api/v1/me/topics/:subtopicId` (`no-store`, `Vary: Cookie`), `/api/v1/guest/answer` (гость без записи в БД), статистика только по текущим заданиям; ученик входит по личному ключу (`/api/v1/auth/key`), владелец — по супер-ключу (`/api/v1/auth/admin`).
2. Удаление `/api/reset` из публичного API; обновление `tests/qa/{helpers,api,persistence,live-check,browser-scenario}.js`; удаление старых алиасов после релиза фронтенда.
3. Фронтенд: экран входа/регистрации/выхода, `credentials` same-origin, запрос персонального прогресса, отображение пользователя; при желании — скрипт `import-progress.js` для старого `progress.json` (опционально, с тестом на фикстуре).

**Этап D — админка владельца, приватные имена, Telegram-бот (и репетиторы при необходимости):**
1. Админ-роль/супер-ключ, `student_private` (AES-256-GCM), админ-эндпоинты создания учеников с ключами, просмотра прогресса, отзыва/ротации ключей, изменения имени, удаления ученика; тесты приватности имени (никогда не попадает в публичные ответы/логи/БД-плейнтекст).
2. Минимальный UI админки: список учеников (`login` + имя только владельцу), создание ученика и выдача ключа, прогресс ученика, отзыв/ротация ключа.
3. Telegram-бот: outbox `notifications`, событие `topic_completed`, воркер отправки в `TELEGRAM_ADMIN_CHAT_ID` с ретраями, тесты с заглушкой Telegram API (сообщение содержит имя, только владельцу; payload без имени; секреты не логируются).
4. При появлении помощников-репетиторов — инвайты/связка tutor↔student и просмотр прогресса без имён (имена только у admin).

**Этап E — усиление и QA:**
1. Playwright-сценарий в CI (логин, прохождение, итоговое окно, репетитор), проверка CSP в браузере, нагрузочный smoke (например, 50 учеников × ответы), проверка логов на отсутствие секретов.
2. Политика ПДн/согласие, страница удаления аккаунта, retention-задачи (очистка старых логов/попыток по политике), финальный аудит безопасности.

**Этап F — продакшен-эксплуатация:**
1. Боевой режим на ноутбуке владельца: HTTPS-прокси/туннель, автозапуск и контроль питания, бэкапы на внешний носитель/в защищённое хранилище с ротацией и проверкой восстановления, мониторинг/алерты health, обновление и откат, инструкция восстановления после сбоя ноутбука/переезда.
2. При необходимости круглосуточной доступности — переезд на VPS в РФ: Docker Compose + Caddy + HTTPS + volume, перенос SQLite-файла и `.env`, внешние бэкапы; код не меняется.
3. При реальной необходимости перехода на PostgreSQL — отдельный проект: новые миграции/репозитории, тесты на обоих диалектах, перенос данных; «бесплатный PaaS без диска» и зарубежный Supabase Cloud для реальных учеников не используем.

### 3.14. Риски и открытые вопросы
- **Доступность ноутбука:** сайт работает только пока ноутбук включён, не спит и есть интернет; перезагрузки Windows/обновления/свет могут прерывать доступ. Решение — настройки питания/автозапуск и план переезда на VPS в РФ при росте требований.
- **Публикация наружу:** выбор туннеля/прокси (Caddy при белом IP, Tailscale Funnel/Cloudflare Tunnel для теста); для публичного запуска с реальными учениками — российский прокси/VPS, чтобы не было трансграничной передачи через зарубежного посредника.
- **Резервные копии на ноутбуке:** диск может выйти из строя/ноутбук украдут; обязательны регулярные копии SQLite на отдельный носитель и проверка восстановления, а также хранение `PRIVATE_DATA_KEY` отдельно от БД (иначе имена не расшифровать после потери `.env`).
- **`node:sqlite`:** проверить стабильность API в закреплённой версии Node 26 на хостинге; при проблемах — `better-sqlite3` (нативная сборка) или отдельный проект на Postgres.
- **Юридические требования 152-ФЗ/согласие несовершеннолетних:** нужна консультация/проверка перед публичным запуском; до этого — закрытый тестовый контур без реальных данных учеников.
- **CSP и favicon/стили:** проверить, что после удаления inline `style` и с `img-src 'self' data:` страница работает без ошибок в браузере.
- **Браузерные тесты в CI:** требуется установка Playwright и запуск сервера с тестовой БД; без этого job не считать успешным.
- **Сложность для второго участника:** появление `npm install`/`package-lock.json`; зафиксировать версии и порядок запуска в README.

---

## 4. Что изменилось после ревью черновика

Приняты и внесены в план обязательные правки ревьюера:
1. **Версии и хостинг:** закреплён Node 26.x (`.node-version`, `engines`, Docker, CI); выбраны VPS в РФ + постоянный диск + SQLite; обещание «лёгкого перехода на Postgres» убрано, PostgreSQL — отдельный этап.
2. **API и приватность:** `GET /api/v1/topics/:id` стал публичным только для контента; персональные `stats/progress/lastAnswers` вынесены в `/api/v1/me/topics/:id` с `private, no-store`, `Vary: Cookie`; для совместимости старый алиас отдаёт нулевую статистику (не `null`). `/answer` никогда не возвращает `correctAnswer`/`solution`.
3. **Сброс и тесты:** `/api/reset` только в тестовом app-builder, в prod отсутствует и флаг `ALLOW_TEST_RESET` удалён; обновлён `npm test`, перечислены переписываемые QA-файлы, добавлена матрица старых `/api/*`.
4. **Модель данных:** индексы и FK-каскады (`SET NULL` для `invite_codes.used_by`), CHECK-длины и `tutor_id <> student_id`, атомарный захват инвайта, единое UTC-время из JS, сортировка попыток по `id DESC`, очистка истёкших сессий/инвайтов, абсолютный срок сессии, нормализация логина `[a-z0-9_.-]`.
5. **Аутентификация:** scrypt с OWASP-параметрами и явным `maxmem`, async; `trustProxy` числом/CIDR (не `true`), Origin fail-closed, обязательный JSON Content-Type, rate limit по `IP+login` и мягкий по IP, смена пароля/профиля/удаление аккаунта, отвязка, проверка `disabled_at`, скрипты создания тьютора и сброса пароля, запрет публичной регистрации тьютора.
6. **Приватность:** хранение данных на ноутбуке владельца в РФ (переезд на VPS в РФ без изменения кода), политика/согласие, retention, удаление аккаунта, рекомендации по `display_name`, бэкапы 0600.
7. **Безопасность/CI/этапы:** CSP с `img-src 'self' data:` и удалением inline `style`, helmet/Origin/лимиты/валидатор контента/CI перенесены в этапы A–B, ранний smoke-деплой — в B, расширен список обязательных тестов (CSRF, cookie, сессии, IDOR, гонка инвайтов, XFF, заголовки кэша, DTO, миграции, backup/restore).
8. **Zod↔Fastify:** зафиксирован `fastify-type-provider-zod`, allowlist-DTO, единый error handler; убраны опечатка и лишние обещания.
