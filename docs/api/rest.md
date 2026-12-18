# HTTP API (черновой MVP, 17.12.2026)

## API v1 (этап A)

Сервер теперь работает на Fastify (`server/app.js` + `server/server.js`), а новые клиенты используют `/api/v1/*`.
Реализовано на этапе A:
- `GET /api/v1/health` — `{ ok: true, service: "trener", time }`;
- `GET /api/v1/ready` — готовность контента (далее будет проверять БД);
- `GET /api/v1/catalog` — каталог с вычисляемым `taskCount`;
- `GET /api/v1/topics/:subtopicId` — **только контент**: `{ topic, tasks: [{ id, statement, difficulty, hint }] }`, без `progress`, `lastAnswers`, `answer`, `solution`.

Безопасность этапа A:
- CSP: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'` (в production добавляется `upgrade-insecure-requests`);
- для не-GET запросов к `/api/*` обязательны `Content-Type: application/json` (иначе 415) и `Origin`/`Referer`, совпадающий с `PUBLIC_ORIGIN` (иначе 403);
- `site/data/**` не раздаётся статикой; неизвестные `/api/v1/*` возвращают конверт `{ error: { code, message, details? }, requestId }`;
- в production старые `/api/*` (включая `/api/reset`) и JSON-прогресс отключены (`legacyApi=false`); в dev/test legacy выключен по умолчанию и включается только явным `LEGACY_API=1` на loopback с `http://localhost|127.0.0.1` (в production `LEGACY_API=1` запрещён fail-fast; при ошибке загрузки существующего `.env` сервер не стартует);
- `ALLOW_INSECURE_COOKIE_FOR_LOCAL_PROD_TEST=1` — только для локального production-теста на loopback; не отменяет обязательный `PRIVATE_DATA_KEY` и запрещён для не-loopback хостов/origin.

### Аккаунты и сессии (этап B)

SQLite (`node:sqlite`) + миграция `server/db/migrations/001_init.sql`; пароли владельца/репетиторов — scrypt (N=131072, r=8, p=1, maxmem=256 МиБ), ученики входят по личному ключу (в БД — только SHA-256-хеш ключа), сессии — в таблице `sessions` (в БД только SHA-256-хеш токена, cookie `HttpOnly; SameSite=Lax; Path=/`, в production `Secure` и префикс `__Host-`).

- `POST /api/v1/auth/key` — `{ key }` → `200 { user: { id, login, displayName, role } }` + сессионная cookie; неверный/отозванный/отключённый ключ → `401 INVALID_CREDENTIALS` (одинаковый ответ); rate limit по IP и IP+ключ (429 + `Retry-After`).
- `POST /api/v1/auth/admin` — `{ login, password }` → `200 { user }` + cookie (роли `admin` или `tutor`, scrypt; доступ к `/api/v1/admin/*` по-прежнему только у `admin`); неверный логин/пароль/роль → одинаковый `401 INVALID_CREDENTIALS`; rate limit по IP и IP+логин; при устаревших параметрах scrypt хеш пересчитывается; параллельные scrypt-операции ограничены (при перегрузке `503 PASSWORD_BUSY` + `Retry-After`).
- `GET /api/v1/auth/session` — публичная проверка текущей сессии без 401: `200 { user: null }` для гостя/невалидной/истёкшей/отключённой сессии (невалидная cookie очищается) или `200 { user: publicUser }` с продлением сессии; `Cache-Control: private, no-store`, `Vary: Cookie`; новую сессию не создаёт.
- `POST /api/v1/auth/logout` — с `Content-Type: application/json`, `Origin` и телом `{}`; удаляет текущую сессию и очищает cookie → `204` (как и для всех не-GET `/api/*`, отсутствие Origin/JSON даёт 403/415).
- `GET /api/v1/me` — `{ id, login, displayName, role }` (без `realName`/хешей); требуется сессия.
- `PATCH /api/v1/me` — `{ displayName }` (1–64 символа, без управляющих символов и `< >`) → профиль.
- `POST /api/v1/auth/password` — `{ currentPassword, newPassword }` (только для парольных аккаунтов; ученику — `400 PASSWORD_NOT_SUPPORTED`); инвалидирует остальные сессии.
- `DELETE /api/v1/me` — `{ password }` или `{ key }` (подтверждение по типу аккаунта); каскадно удаляет пользователя, сессии, попытки, приватные данные и **все его уведомления outbox (включая payload)**; `204`. Ошибки: `401 UNAUTHENTICATED`/`INVALID_CONFIRMATION`, `409 LAST_ADMIN` (нельзя удалить последнего активного администратора), `429 RATE_LIMITED`, `503 PASSWORD_BUSY` (перегрузка scrypt, `Retry-After`).
- Ответы `/api/v1/auth/*` и `/api/v1/me*` отдаются с `Cache-Control: private, no-store` и `Vary: Cookie`.
- `GET /api/v1/ready` проверяет БД (`SELECT 1`), при недоступности — `503 NOT_READY` без деталей.

Скрипты: `node scripts/create-user.js --role admin|tutor --login <login> [--name <ник>] [--password <пароль>]` (сгенерированный пароль показывается один раз; без `--password` генерируется; можно задать `TRENER_USER_PASSWORD`, минимум 12 символов; явно заданный пароль не печатается), `node scripts/reset-password.js <login>` (новый пароль генерируется и показывается один раз, все сессии инвалидируются), `node scripts/backup-db.js [dest] [--force] [--keep N]` (консистентная копия SQLite + `PRAGMA integrity_check`, атомарная замена, запрещена запись в `site/` и совпадение с файлом БД; `--keep N` оставляет N самых свежих автоматических копий `trener-<timestamp>.sqlite`, ручные и только что созданная копия не удаляются; аргументы строгие).

### Персональный прогресс и гость (этап C)

Все попытки привязаны к `user_id` и считаются только по текущим заданиям темы (неизвестные `task_id` из старых попыток игнорируются). Ответы и решения никогда не возвращаются.

- `POST /api/v1/answer` (сессия обязательна; тело ≤ 2 КБ: `{ subtopicId, taskId, answer }`, `answer` ≤ 300 символов; rate limit `RATE_LIMIT_ANSWER_USER` в минуту) → `{ taskId, correct, reason, stats, progress }`, где `reason`: `null | "empty" | "unparseable" | "wrong"`. Записывает попытку в БД; при первом завершении всех заданий темы в той же транзакции создаёт outbox-уведомление `topic_completed` (payload без имени: `studentId, login, subtopicId, score, correctAttempts, totalAttempts`).
- `GET /api/v1/me/topics/:subtopicId` (сессия обязательна) → `{ stats, progress, lastAnswers }`; `Cache-Control: private, no-store`, `Vary: Cookie`; 404 для неизвестной темы.
- `POST /api/v1/guest/answer` (без сессии и без записи в БД) → `{ taskId, correct, reason }`; rate limit `RATE_LIMIT_GUEST_IP` по IP в минуту; прогресс и счёт гость хранит только в браузере до перезагрузки.
- Фронтенд: окно входа (ключ ученика или логин/пароль владельца), `/api/v1/auth/session` при загрузке, `/api/v1/catalog`, `/api/v1/topics/:id`, `/api/v1/me/topics/:id` для вошедших, `/api/v1/guest/answer` для гостя, выход через `/api/v1/auth/logout` (`{}`). Гостевой прогресс хранится в памяти страницы (переживает переходы по каталогу, теряется при перезагрузке).
- **Осознанный риск:** `/api/v1/guest/answer` — публичный оракул проверки ответов (без записи в БД). Ученик с ключом теоретически может сначала проверить ответ как гость в DevTools, а затем отправить верный в `/api/v1/answer`; это плата за гостевой режим без ключа. При необходимости честности статистики гостевой эндпоинт можно отключать конфигом/прокси на этапе эксплуатации.
- **Outbox:** событие `topic_completed` создаётся только для роли `student`, один раз на пару «ученик + тема» (повторное завершение после расширения банка не дублируется); payload не содержит `realName`/`full_name` (проверяется нормализованно).

### Кабинет владельца и приватные имена (этап D)

Все `/api/v1/admin/*` требуют сессию роли `admin` (гость → 401, ученик/репетитор → 403), отдают `Cache-Control: private, no-store`, `Vary: Cookie`. Настоящее имя ученика хранится только в `student_private.real_name_enc` (AES-256-GCM с AAD = `student_id`, ключ `PRIVATE_DATA_KEY`) и возвращается только в админ-ответах; в `users`, попытках, логах, `/api/v1/me`, `/api/v1/topics`, `/api/v1/answer`, `/api/v1/guest/answer` и payload уведомлений имени нет. Без `PRIVATE_DATA_KEY` админ-функции с именами отвечают `503 PRIVATE_DATA_DISABLED`.

- `POST /api/v1/admin/students` — `{ realName }` (1–100 символов, без управляющих/bidi/`<>`) → `201 { student: { id, login, displayName, realName, role, createdAt }, accessKey }`. Логин генерируется случайно (`u-xxxxxxxx`) как псевдоним для кабинета владельца (для входа ученика он не используется — ученик входит только по ключу доступа), ключ доступа (`XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`, 120 бит) и логин возвращаются **один раз**; в БД только SHA-256-хеш ключа.
- `GET /api/v1/admin/students?limit=1..100&offset=0` → `{ students: [{ id, login, displayName, realName, createdAt, disabledAt, lastSeenAt, progressSummary: { totalAttempts, correctAttempts, topicsStarted, lastAttemptAt, score } }], total, limit, offset }`; `progressSummary` — агрегат по всем попыткам ученика.
- `PATCH /api/v1/admin/students/:studentId` — `{ realName?, disabled? }` (хотя бы одно поле): переименование (шифруется заново) и/или блокировка; `disabled: true` проактивно удаляет все сессии ученика; `disabled: false` включает обратно.
- `POST /api/v1/admin/students/:studentId/rotate-key` (тело `{}`) → `{ studentId, login, accessKey }`: новый ключ, старый ключ и все сессии ученика инвалидируются; ключ показывается один раз.
- `GET /api/v1/admin/students/:studentId/progress?subtopicId=...` → `{ studentId, login, realName, stats, progress, lastAnswers }`; 404 для неизвестного ученика/темы.
- `DELETE /api/v1/admin/students/:studentId` (тело `{}`) → `204`: удаляет все уведомления ученика (включая payload), каскадно удаляет пользователя, сессии, попытки, `student_private`; выполняет `wal_checkpoint(TRUNCATE)`. Удалить админа/репетитора через этот маршрут нельзя (404).
- **Telegram-уведомления (outbox `notifications`):** при первом завершении темы учеником создаётся `topic_completed` с payload строго из allowlist-полей без имени; воркер (`server/notifications/telegram.js`) при `TELEGRAM_NOTIFICATIONS_ENABLED=1` + `TELEGRAM_BOT_TOKEN` + `TELEGRAM_ADMIN_CHAT_ID` раз в 30 секунд читает `pending`-события, расшифровывает имя по `student_id` (AAD) и отправляет `sendMessage` **только** в `TELEGRAM_ADMIN_CHAT_ID`. При ошибке — `attempts += 1`, `last_error` = `telegram_http_<code>`/`telegram_network_error` (без токена и имени), после 5 попыток статус `failed`; повторные попытки — на следующих тиках (30 с). Воркер не запускает параллельную отправку, `stop()`/`onClose` обрывает активный запрос и дожидается завершения; логи содержат только `event/notificationId/type/studentId/attempts/status/errorCode` (без имён, ключей и токена).

## Старый API (legacy, только явный `LEGACY_API=1` в dev/test на loopback; в production отключён)

Сервер: `server/server.js`, запуск `node server/server.js`, по умолчанию `http://localhost:3000`.
Формат обмена — JSON (`Content-Type: application/json; charset=utf-8`), если не указано иное.
Ошибки: `{ "error": "текст" }` с соответствующим HTTP-статусом.

| Метод | Путь | Назначение |
|---|---|---|
| GET | `/api/health` | Проверка работоспособности: `{ ok: true, service: "trener", time }` |
| GET | `/api/catalog` | Каталог предметов/курсов/классов/разделов/тем/подтем с вычисляемым `taskCount` |
| GET | `/api/topics/:subtopicId` | Метаданные темы, публичные задания, прогресс и статистика |
| GET | `/api/last-answers/:subtopicId` | Последние ответы ученика по заданиям темы |
| POST | `/api/answer` | Проверить ответ, сохранить попытку, вернуть результат и обновлённую статистику |
| POST | `/api/reset` | Служебный сброс прогресса темы (кнопки в интерфейсе нет; используется тестами) |

## GET /api/catalog
Возвращает `{ schemaVersion, subjects: [...] }` — дерево `subject → courses → grades → sections → topics → subtopics`; у каждой подтемы добавлено `taskCount` (число заданий, найденных в `dataFile`).

## GET /api/topics/:subtopicId
Ответ `200`:
```json
{
  "topic": {
    "sectionId": "math-8-uravneniya-i-sistemy",
    "sectionTitle": "Уравнения и системы уравнений",
    "topicId": "math-8-uravneniya-i-sistemy-t01",
    "topicTitle": "Квадратное уравнение и его корни",
    "subtopicId": "math-8-uravneniya-i-sistemy-t01-s01",
    "subtopicTitle": "Неполные квадратные уравнения",
    "subtopicParagraphRef": "п. 20"
  },
  "stats": { "score": 0, "totalAttempts": 0, "correctAttempts": 0, "tasksInBank": 15, "tasksSolved": 0, "tasksCorrect": 0 },
  "progress": { "math-8-uravneniya-i-sistemy-001": { "attempts": 0, "correct": 0, "lastCorrect": null } },
  "tasks": [ { "id": "…-001", "statement": "Решите уравнение: 3x² − 27 = 0", "difficulty": "basic", "hint": "…" } ]
}
```
`answer`, `answer_display`, `answer_rule`, `solution` не отдаются. Неизвестная тема → `404`.

## GET /api/last-answers/:subtopicId
Ответ `200`: `{ "lastAnswers": { "taskId": "последний ответ ученика" } }` (только задания с попытками). Неизвестная тема → `404`.

## POST /api/answer
Запрос:
```json
{ "subtopicId": "math-8-uravneniya-i-sistemy-t01-s01", "taskId": "math-8-uravneniya-i-sistemy-001", "answer": "-3; 3" }
```
Ответ `200`:
```json
{
  "taskId": "math-8-uravneniya-i-sistemy-001",
  "correct": true,
  "reason": null,
  "correctAnswer": "−3; 3",
  "solution": "3x² − 27 = 0; …",
  "hint": "…",
  "stats": { "score": 100, "totalAttempts": 1, "correctAttempts": 1, "tasksInBank": 15, "tasksSolved": 1, "tasksCorrect": 1 },
  "progress": { "…": { "attempts": 1, "correct": 1, "lastCorrect": true } }
}
```
Ошибки: `400` — нет `subtopicId`/`taskId` или некорректный JSON; `404` — тема/задание не найдены; `405` — неверный метод; `413` — тело больше 16 КБ.

## POST /api/reset
Запрос: `{ "subtopicId": "math-8-uravneniya-i-sistemy-t01-s01" }`.
Ответ `200`: `{ ok: true, stats, progress }`. Служебный маршрут; перед публикацией в интернет должен быть закрыт или защищён авторизацией.

## Статика
`site/` раздаётся с корня `/` (`/` → `site/index.html`). Каталог `site/data/**` статикой не отдаётся (только через API), чтобы ответы и решения нельзя было получить в обход проверки. Защита от path traversal; недопустимые пути и битый percent-encoding отклоняются `@fastify/static` (как правило `404`).

## Планы развития
Аутентификация и сессии, БД вместо `server/data/progress.json`, кабинет репетитора, ОГЭ-варианты, справочник, ограничение частоты запросов, HTTPS и заголовки безопасности — см. `docs/План_сайта.md` §7.2.
