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
- в production старые `/api/*` (включая `/api/reset`) и JSON-прогресс отключены (`legacyApi=false`).

## Старый API (временно, только dev/test до этапа C)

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
`site/` раздаётся с корня `/` (`/` → `site/index.html`). Каталог `site/data/**` статикой не отдаётся (только через API), чтобы ответы и решения нельзя было получить в обход проверки. Защита от path traversal; битый percent-encoding → `400`.

## Планы развития
Аутентификация и сессии, БД вместо `server/data/progress.json`, кабинет репетитора, ОГЭ-варианты, справочник, ограничение частоты запросов, HTTPS и заголовки безопасности — см. `docs/План_сайта.md` §7.2.
