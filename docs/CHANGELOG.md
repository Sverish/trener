# Журнал изменений

Формат: дата — что сделано — затронутые файлы/контракты — автор (человек или агент).

## 2026-12-17
- **Добавлен QA-агент.** Создан `.opencode/agents/qa.md` (субагент, зона `tests/qa/**`, `docs/qa/**`), команда `.opencode/commands/qa.md` (`/qa`), `docs/qa/README.md`. Обновлены `lead.md` (делегирование и порядок тестирования), `backend.md` (исключение `tests/qa/**`), `AGENTS.md`, `docs/team.md`, `docs/ownership.md`, `docs/glossary.md`.
- **Команда агентов и документация.** Созданы роли `lead`, `backend`, `frontend`, `curriculum`, `code-reviewer`, `curriculum-reviewer`, `docs-keeper` в `.opencode/agents/`. Добавлены команды `.opencode/commands/` (`/task`, `/backend`, `/frontend`, `/curriculum`, `/review-code`, `/review-curriculum`, `/docs-audit`, `/changelog`), общие настройки `.opencode/opencode.jsonc`, устав `AGENTS.md`, документы `docs/team.md`, `docs/ownership.md`, `docs/INDEX.md`, `docs/glossary.md`, ADR-0001, заглушки контрактов `docs/api/README.md` и `docs/curriculum/README.md`.
- **Каркас проекта.** Инициализирован Git-репозиторий (ветка `main`), созданы `site/` (`css/`, `js/`, `data/`, `assets/`), `docs/`, `README.md`, `.gitignore`; план сайта перенесён в `docs/План_сайта.md`. Автор: человек + агент.

## Шаблон записи
```
## ГГГГ-ММ-ДД
- **Краткое название задачи.** Что сделано; какие файлы/контракты затронуты; результат ревью. Автор: <человек/агент>.
```
