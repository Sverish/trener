# Контракт данных — content schema v1.0

**Статус:** действующий контракт для чернового MVP (зафиксирован 17.12.2026).
**Владелец:** `backend`; согласовано с `frontend` и `curriculum` через `lead`.
**Источник правды:** этот файл. При расхождении с `docs/curriculum/*/task-structure.md` для текущего MVP действует данный контракт; `task-structure.md` описывает целевую расширенную схему (генераторы, `open_answer`, `criteria`, ОГЭ и т.д.), поля которой добавляются обратносовместимо.

> Это решение закрывает QA-замечание B-3: фактический JSON заданий в `site/data/math/8/algebra/uravneniya-i-sistemy.json` считается каноническим форматом MVP v1.0. Поля `subject`, `grade`, `section`, `topic`, `source`, `tags` из раннего примера `docs/План_сайта.md` §6.2 не являются обязательными на уровне задания: метаданные темы вынесены на верхний уровень файла банка, а каталог хранит дерево тем.

## 1. Каталог `site/data/catalog.json`

Корень:

```json
{
  "schemaVersion": "1.0",
  "subjects": [
    {
      "id": "math",
      "title": "Математика",
      "courses": [
        {
          "id": "algebra",
          "title": "Алгебра",
          "grades": [
            {
              "grade": 8,
              "sections": [
                {
                  "id": "math-8-uravneniya-i-sistemy",
                  "title": "Уравнения и системы уравнений",
                  "topics": [
                    {
                      "id": "math-8-uravneniya-i-sistemy-t01",
                      "title": "Квадратное уравнение и его корни",
                      "paragraphs": "§7, п. 20–23",
                      "optional": false,
                      "priority": "MVP",
                      "subtopics": [
                        {
                          "id": "math-8-uravneniya-i-sistemy-t01-s01",
                          "title": "Неполные квадратные уравнения",
                          "paragraphRef": "п. 20",
                          "plannedCount": 6,
                          "description": "Уравнения видов ax² + c = 0, ax² + bx = 0 и ax² = 0…",
                          "dataFile": "math/8/algebra/uravneniya-i-sistemy.json"
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]
    }
  ]
}
```

Правила:
- `subject.id`: `math` | `physics` | `informatics`.
- `course.id`: `algebra` | `geometry` | `probability` | `matematika` | `physics` | `informatics`.
- `subtopic.dataFile` — путь относительно `site/data/`; есть только у тем с готовым банком заданий.
- Заглушки: тема без `subtopics` (пустой массив) или подтема без `dataFile`. Сервер при отдаче `/api/catalog` добавляет к подтемам вычисляемое поле `taskCount` (в файле не хранится).
- Файл генерируется скриптом `scripts/build-catalog.js` (`npm run build:catalog`); альтернативные темы-заглушки — из планов `docs/curriculum/*/catalog-skeleton.json` и списков `docs/План_сайта.md`.

## 2. Файл банка заданий

Пример пути: `site/data/math/8/algebra/uravneniya-i-sistemy.json`.

Верхний уровень:

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `schemaVersion` | string | да | `"1.0"` |
| `sectionId` | string | да | ID раздела из каталога |
| `sectionTitle` | string | да | Название раздела |
| `topicId` | string | да | ID темы из каталога |
| `topicTitle` | string | да | Название темы |
| `subtopicId` | string | да | ID подтемы из каталога |
| `subtopicTitle` | string | да | Название подтемы |
| `subtopicParagraphRef` | string | нет | Пункт учебника, например `"п. 20"` |
| `tasks` | array | да | Массив заданий (может быть пустым в черновике) |

Задание:

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `id` | string | да | Стабильный ID: `math-8-<section-slug>-NNN` |
| `type` | string | да | В MVP: `"short_answer"` |
| `answer_rule` | string | да | В MVP: `"roots"` |
| `difficulty` | string | да | `basic` \| `intermediate` \| `advanced` |
| `subtopicId` | string | да | ID подтемы, совпадает с каталогом |
| `statement` | string | да | Текст условия (Unicode-математика, без HTML) |
| `answer` | string[] | да | Эталон: массив чисел-строк (`"-3"`, `"0,5"`, `"3/2"`); `[]` = корней нет |
| `answer_display` | string | да | Эталон для показа: `"−3; 3"`, `"−0,5; 0,5"`, `"нет корней"` |
| `hint` | string | да | Подсказка (не раскрывает ответ) |
| `solution` | string | да | Пошаговое решение (хранится в API, в UI после ответа не показывается) |

Схема **v1.0 строгая**: `schemaVersion` должен быть `"1.0"`, `subject.id`/`course.id` — из перечня выше, неизвестные поля запрещены (`.strict()`) и валят загрузку контента. Зарезервированные поля целевой схемы `task-structure.md` (`tags`, `ogeLines`, `source`, `status`, `version`, `kind`, `svg`, `options`, `criteria`, `generators`) в v1.0 не допускаются: перед использованием их нужно сначала добавить в `server/content/schemas.js` (обратносовместимо) и обновить этот документ. `taskCount` в `catalog.json` не хранится — вычисляется сервером при отдаче API.

Пример задания:

```json
{
  "id": "math-8-uravneniya-i-sistemy-001",
  "type": "short_answer",
  "answer_rule": "roots",
  "difficulty": "basic",
  "subtopicId": "math-8-uravneniya-i-sistemy-t01-s01",
  "statement": "Решите уравнение: 3x² − 27 = 0",
  "answer": ["-3", "3"],
  "answer_display": "−3; 3",
  "hint": "Разделите обе части на 3, а затем извлеките квадратный корень из обеих частей.",
  "solution": "3x² − 27 = 0; 3x² = 27; x² = 9; x = ±3. Ответ: −3; 3."
}
```

## 3. Правило проверки `roots`

Реализация — `server/checker.js`, функция `checkRootsAnswer(userAnswer, expectedRoots)`.
- Вход ученика нормализуется: Unicode-минусы (`−`, `–`, `—`) → `-`, пробелы; принимаются десятичная запятая и точка, простые дроби `a/b`, запись `±a` (пара `−a; a`), несколько корней через `;`, `, ` или пробел; «нет корней», «корней нет», «нет», `∅`.
- Сравнение — как множеств чисел (порядок и дубликаты не важны, допуск `1e-9`).
- Если эталон `[]`, правильным считается только вариант «нет корней».
- Некорректный ввод возвращает `{ correct: false, reason: "unparseable" }`; пустой — `"empty"`; неверный ответ — `"wrong"`.
- Эталон в `answer` может быть с запятой или точкой; `answer_display` для ученика — с запятой и Unicode-минусом.

## 4. Объекты API

> Актуальный контракт v1 — в `docs/api/rest.md`. Legacy-эндпоинты `/api/*` (включая `correctAnswer`/`solution`) доступны только в dev/test на loopback и в production отключены.

- **Публичное задание** (`GET /api/v1/topics/:subtopicId` → `tasks[]`): `{ id, statement, difficulty, hint }`. `answer`, `answer_display`, `answer_rule`, `solution` в публичный ответ не входят.
- **`progress`**: объект `{ [taskId]: { attempts, correct, lastCorrect } }` только по текущим заданиям темы; `lastCorrect: true|false|null`. В v1 — в `GET /api/v1/me/topics/:subtopicId` и `POST /api/v1/answer`; в legacy `GET /api/topics/:id` — временно для старого фронтенда.
- **`lastAnswers`**: `{ [taskId]: "последний ответ ученика" }`; пустой объект, если попыток не было. В v1 — в `GET /api/v1/me/topics/:subtopicId`.
- **`stats`**: `{ score, totalAttempts, correctAttempts, tasksInBank, tasksSolved, tasksCorrect }`; `score = Math.round(correctAttempts / totalAttempts * 100)` при `totalAttempts > 0`, иначе `0`. В интерфейсе баллы показываются только когда `tasksSolved >= tasksInBank` (все задания темы получили хотя бы одну попытку). В v1 считаются только текущие задания банка.
- **Ответ на `POST /api/v1/answer`**: `{ taskId, correct, reason, stats, progress }` — **без `correctAnswer`, `solution`, `hint`**; `reason`: `null | "empty" | "unparseable" | "wrong"`. Legacy `POST /api/answer` (только dev/test loopback) всё ещё отдаёт `correctAnswer`/`solution`/`hint` для старых QA-тестов и будет удалён.

## 5. Файл прогресса `server/data/progress.json`

Не коммитится (`.gitignore`: `server/data/`). Путь переопределяется переменной `DATA_DIR`.

```json
{
  "schemaVersion": 1,
  "students": {
    "default": {
      "attempts": [
        {
          "id": "1765990000000-ab12cd",
          "subtopicId": "math-8-uravneniya-i-sistemy-t01-s01",
          "taskId": "math-8-uravneniya-i-sistemy-001",
          "answer": "-3; 3",
          "correct": true,
          "at": "2026-12-17T16:00:00.000Z"
        }
      ]
    }
  }
}
```

В черновике один профиль `default`; при повреждённом/отсутствующем файле прогресс начинается с чистого состояния. Переход на БД и аккаунты — следующий этап (см. `docs/План_сайта.md` §7.2).

## 6. Связанные документы

- `docs/api/rest.md` — описание HTTP API.
- `docs/curriculum/algebra-8/task-structure.md` — целевая расширенная схема (генераторы, типы, ОГЭ, SVG, критерии).
- `docs/План_сайта.md` — общий план и архитектура.
