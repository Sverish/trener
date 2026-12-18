# Индекс документации

| Документ | Что внутри | Кому читать в первую очередь |
|---|---|---|
| [`../AGENTS.md`](../AGENTS.md) | Краткий устав: зоны ответственности, команда, процесс, критерии готовности | всем агентам и людям |
| [`team.md`](team.md) | Роли агентов, команды запуска, пошаговый workflow, правила эскалации | `lead`, люди |
| [`ownership.md`](ownership.md) | Полная матрица «путь → владелец → правила» | всем агентам |
| [`План_сайта.md`](План_сайта.md) | Подробный план сайта: дизайн, функции, структура, темы по классам, ОГЭ, архитектура, дорожная карта | frontend, backend, curriculum, lead |
| [`api/README.md`](api/README.md) | Обзор контрактов API и схем данных (владелец — `backend`) | backend, frontend, curriculum |
| [`api/content-schema.md`](api/content-schema.md) | Действующая схема данных v1.0: каталог, банк заданий, правило `roots`, объекты API, файл прогресса | backend, frontend, curriculum, QA |
| [`api/rest.md`](api/rest.md) | Реализованные HTTP-эндпоинты, статика, ошибки и планы развития | backend, frontend, QA |
| [`curriculum/README.md`](curriculum/README.md) | Учебные программы, источники, ТЗ на контент (владелец — `curriculum`) | curriculum, curriculum-reviewer |
| [`curriculum/reviews/`](curriculum/reviews/) | Отчёты ревью учебных планов и заданий (владелец — `curriculum`); в т.ч. [`2026-12-18-tasks-uravneniya-i-sistemy-t01-review.md`](curriculum/reviews/2026-12-18-tasks-uravneniya-i-sistemy-t01-review.md) — ревью блока T3.1 «Квадратное уравнение и его корни» (готово к использованию: да) | curriculum, curriculum-reviewer |
| [`glossary.md`](glossary.md) | Единые термины проекта | всем |
| [`CHANGELOG.md`](CHANGELOG.md) | Журнал изменений проекта | всем |
| [`decisions/`](decisions/) | Принятые архитектурные и организационные решения (ADR): ADR-0001, ADR-0002, ADR-0003 (ноутбук владельца как сервер, SQLite, Fastify) | всем |
| [`frontend/README.md`](frontend/README.md) | Заметки по фронтенду: hash-роутер, каталог-аккордеон, навигатор заданий, итоговое окно | frontend |
| [`qa/README.md`](qa/README.md) | Тесты и отчёты QA, порядок запуска | qa, backend, frontend |
| [`qa/reports/`](qa/reports/) | Отчёты QA о тестировании; в т.ч. [`2026-12-18-tasks-t01.md`](qa/reports/2026-12-18-tasks-t01.md) — QA-отчёт по блоку T3.1 | qa, backend, frontend, lead |
| [`security-audit.md`](security-audit.md) | Итоговый аудит безопасности (этапы E–F): меры защиты, ревью, остаточные риски | всем |
| [`runbook-laptop.md`](runbook-laptop.md) | Runbook эксплуатации (этап F): production на ноутбуке, публикация через Tuna, запуск/перезапуск без администратора (`start/restart/stop-public-stack.ps1`), автозапуск, бэкапы/восстановление, мониторинг, retention, переезд на VPS в РФ | владельцу, backend |

## С чего начать агенту
1. Прочитай `AGENTS.md` и `docs/ownership.md` — где твоя зона.
2. Найди свою роль в `docs/team.md`.
3. Для задач по данным/API — открой `docs/api/**`; по темам и заданиям — `docs/План_сайта.md` (разделы 5–6) и `docs/curriculum/**`.
4. При противоречиях — сообщи `lead`, не меняй чужие документы.
