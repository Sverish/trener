# Аудит безопасности «Тренажёр» (этапы E–F)

- **Дата:** 18.12.2026
- **Область:** Fastify-сервер (`server/**`), SQLite, аутентификация/сессии, персональный прогресс, кабинет владельца, приватные имена, Telegram-уведомления, скрипты, Docker/CI, фронтенд `site/**`.
- **Модель развёртывания:** ноутбук владельца (Windows) за HTTPS reverse proxy/туннелем; при необходимости — VPS в РФ; один инстанс приложения, SQLite на постоянном диске; ученики входят по личному ключу; владелец — `admin` по паролю scrypt; гость — без ключа и без сохранения прогресса на сервере.

## 1. Проведённые ревью

| Этап | Что проверялось | Итог |
|---|---|---|
| A | Fastify-каркас, config fail-fast, Zod-валидация контента, CSP/helmet, Origin/Content-Type, статика и `/data/**`, CI/Docker | Принято после повторного ревью |
| B | SQLite/миграции, scrypt, ключи доступа, сессии/cookie, rate limit, trustProxy, `/auth/*`, `/me`, скрипты, backup | Принято после повторного ревью |
| C | `/answer`, `/me/topics`, `/guest/answer`, outbox `topic_completed`, фронтенд входа/гостя, rate limit до валидации | Принято после двух раундов ревью |
| D | Админ-API/UI, AES-256-GCM имена (AAD=`student_id`), ротация/блокировка/удаление, Telegram-воркер | Принято после двух раундов ревью |
| A/B повторно | Fail-fast `.env`, legacy opt-in, семафор scrypt, `TRUST_PROXY`/Docker, безопасный backup, лимит сессий, `PASSWORD_BUSY` | Принято после исправлений |
| E | Retention, страницы ПДн/согласия, удаление аккаунта в UI, строгая валидация контента, Playwright E2E, нагрузочный smoke, аудит | Принято после двух раундов ревью |
| F | Runbook эксплуатации на ноутбуке и переезда на VPS, Windows-автоматизация (автозапуск, бэкапы, health-check), ротация копий, ACL/BitLocker | Принято после двух раундов ревью |

## 2. Реализованные меры защиты

### Аутентификация и сессии
- Пароли `admin`/`tutor`: `scrypt` (`N=2^17, r=8, p=1`, `maxmem=256 МиБ`, соль 16 байт, ключ 64 байта), `timingSafeEqual`, перехеширование устаревших параметров при входе; минимум 12 символов.
- Параллельные scrypt ограничены семафором (2 слота, очередь 3 с → `503 PASSWORD_BUSY` + `Retry-After: 1`), защита от DoS по памяти.
- Ученики входят по случайному ключу (120 бит, Crockford Base32); в БД только `key:<sha256>`, ключ показывается один раз (создание/ротация).
- Сессии серверные: 32-байтный токен, в БД только SHA-256; cookie `HttpOnly; SameSite=Lax; Secure; __Host-` в production, idle 30 дней + absolute 90 дней, лимит 10 сессий на пользователя; отключение пользователя проактивно удаляет сессии.
- Единый `401` для неверного логина/пароля/роли/ключа; dummy-scrypt для несуществующего пользователя; rate limit по IP и IP+логин/ключ.

### CSRF, Origin, заголовки
- Для всех не-GET/HEAD/OPTIONS `/api/*` обязательны `Content-Type: application/json` и `Origin`/`Referer` из allowlist; проверка в `onRequest` до парсинга/валидации/аутентификации; CORS не подключён.
- CSP: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'` (+ `upgrade-insecure-requests` в production); helmet, отключён `x-powered-by`.
- Статика `site/` не отдаёт `site/data/**`; path traversal/percent-encoding/обратные слэши отклоняются; JSON-ответы с allowlist-DTO (`publicTask`, `publicUser`).
- `Cache-Control: private, no-store` + `Vary: Cookie` на `/auth/*`, `/me*`, `/answer`, `/guest/answer`, `/admin/*`.

### Приватность и ПДн
- В `users`/`attempts`/логах/публичных и ученических API — только случайный логин; имя ученика хранится только в `student_private.real_name_enc` (AES-256-GCM, случайный IV 12 байт, AAD=`student_id`, ключ `PRIVATE_DATA_KEY` 32 байта канонического base64) и доступно только роли `admin` и Telegram-сообщению владельцу.
- `PRIVATE_DATA_KEY` обязателен в production (fail-fast, без ключа сервер не стартует в production; в dev/test админ-функции с именами отвечают 503).
- Outbox `notifications`: payload `topic_completed` — строгий allowlist (`studentId, login, subtopicId, score, correctAttempts, totalAttempts`), проверка на приватные ключи; при удалении ученика (владельцем, самим учеником или retention) **все его уведомления вместе с payload удаляются** в той же транзакции.
- Telegram-воркер отправляет только в `TELEGRAM_ADMIN_CHAT_ID`; токен только в URL запроса, не логируется и не пишется в БД; `last_error` только код ошибки; логи без имён/ключей/паролей.
- Удаление аккаунта: `DELETE /api/v1/me` (подтверждение ключом/паролем) и `DELETE /api/v1/admin/students/:id`; `secure_delete=ON`, `wal_checkpoint(TRUNCATE)`, каскад FK; резервные копии — 0600 (POSIX; на Windows — ACL/BitLocker, см. runbook), вне `site/`.
- Страницы `site/privacy.html` и `site/consent.html` — шаблоны политики и согласия для родителей (перед публичным запуском заполнить реквизиты владельца и проверить у юриста).

### Доступность данных и эксплуатация
- Retention-скрипт `scripts/retention.js`: одна транзакция + `wal_checkpoint(TRUNCATE)`; очистка истёкших сессий/инвайтов, старых отправленных/ошибочных уведомлений (по умолчанию 90 дней), опционально — неактивных учеников (`--inactive-students-days`, по умолчанию выключено) вместе с их уведомлениями; строгий fail-closed разбор аргументов/env (только целые ≥ 1). Запускать предпочтительно при остановленном сервере (один писатель SQLite; см. runbook).
- Резервное копирование `scripts/backup-db.js`: `node:sqlite` backup API, временный файл 0600 (на Windows дополнительно ACL/BitLocker — см. runbook), `integrity_check`, атомарная замена, ротация `--keep N` только автоматических копий с защитой только что созданной, защита от совпадения с живой БД (включая Windows-регистр/WAL/SHM) и записи в `site/`.
- Конфиг fail-fast: production требует `COOKIE_SECURE=true`, `PRIVATE_DATA_KEY`, HTTPS `PUBLIC_ORIGIN`; ошибка загрузки существующего `.env` останавливает запуск; legacy API только явный `LEGACY_API=1` в dev/test на loopback (в production запрещён).
- Graceful shutdown: `fastify.close()`, `wal_checkpoint(TRUNCATE)`, `db.close()`, таймаут 10 с.
- Эксплуатация (этап F): `docs/runbook-laptop.md` (production-конфиг, HTTPS, автозапуск, питание, бэкапы/восстановление, мониторинг, retention, инциденты, переезд на VPS в РФ); `scripts/windows/*` — задачи Планировщика `TrenerServer`/`TrenerBackup`/`TrenerHealth`; `scripts/backup-db.js --keep N` — ротация копий; `.env.production.example` — шаблон production-окружения.

### CI и проверки
- `npm test` (unit/integration/QA static + API + persistence): 93 теста (87 pass, 0 fail, 6 известных todo старых QA-заметок).
- `npm run validate:content`, `npm run typecheck`, `npm run test:load` (50 учеников × 15 ответов), `npm audit --omit=dev --audit-level=high`.
- `npm run test:e2e` — Playwright: гость → вход владельца → создание ученика и ключ один раз → вход ученика и сохранение прогресса → удаление аккаунта через UI (неверное подтверждение → ошибка/очистка поля → Escape → верный ключ) → страница политики; проверка отсутствия ошибок консоли/внешних запросов/горизонтальной прокрутки; сервер запускается с изолированной временной БД (`DATABASE_PATH`), `TRENER_SKIP_DOTENV=1`, без legacy/Telegram.
- CI: job `test` (validate/typecheck/test/load/audit) и job `e2e` (Playwright Chromium); `permissions: contents: read`.

## 3. Остаточные риски и принятые компромиссы
1. **Гостевой оракул:** `POST /api/v1/guest/answer` позволяет проверить ответ без записи в БД; ученик теоретически может сначала проверить ответ как гость. Принято для гостевого режима; при необходимости эндпоинт можно отключить на прокси/конфиге.
2. **Доступность ноутбука:** сайт работает, пока ноутбук включён и есть интернет; нужны автозапуск, контроль питания и внешние бэкапы (этап F/runbook).
3. **Один администратор без 2FA:** супер-ключ/пароль только у владельца; при утечке — ротация `scripts/reset-password.js`, сессии инвалидируются; 2FA/WebAuthn — возможное развитие.
4. **Загрузка внешних туннелей (Cloudflare/Tailscale):** для публичного запуска с реальными учениками предпочтительнее российский VPS/прокси; на этапе F описан переезд без изменения кода.
5. **Legacy `/api/*`:** выключен по умолчанию, доступен только явным `LEGACY_API=1` в dev/test на loopback; в production отсутствует.
6. **UI-ограничения MVP:** список учеников в админке — первые 100 без пагинации; прогресс в админке — по демо-теме «Неполные квадратные уравнения».
7. **Retention:** скрипт запускается вручную/по расписанию; автоудаление неактивных учеников по умолчанию выключено (требует решения владельца).
8. **Юридическая часть:** политика/согласие — шаблоны; перед публичным запуском нужна проверка у юриста и заполнение реквизитов оператора.
