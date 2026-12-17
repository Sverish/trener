// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { catalogSchema, bankSchema } = require('./schemas');
const { parseExpectedRoots } = require('../checker');

function listJsonFiles(dir) {
  const result = [];
  if (!fs.existsSync(dir)) return result;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...listJsonFiles(full));
    else if (entry.isFile() && entry.name.endsWith('.json')) result.push(full);
  }
  return result;
}

function readJsonFile(file, label) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    throw new Error(`${label}: не удалось прочитать файл ${file}: ${err.message}`);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`${label}: некорректный JSON в ${file}: ${err.message}`);
  }
}

function formatZodIssues(error) {
  return error.issues
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ');
}

/**
 * Загружает и строго валидирует контент (каталог и банки заданий).
 * Строит индексы Map<subtopicId, bank> и Map<taskId, task>.
 */
function loadContent(opts = {}) {
  const root = /** @type {any} */ (opts).siteDir || path.join(__dirname, '..', '..', 'site');
  const dataDir = path.join(root, 'data');
  const catalogFile = path.join(dataDir, 'catalog.json');
  const rawCatalog = readJsonFile(catalogFile, 'catalog.json');
  const catalogParsed = catalogSchema.safeParse(rawCatalog);
  if (!catalogParsed.success) {
    throw new Error(`catalog.json не соответствует схеме: ${formatZodIssues(catalogParsed.error)}`);
  }
  const catalog = catalogParsed.data;

  const subtopics = new Map();
  /** @type {Map<string, { sectionId: string, topicId: string }>} */
  const subtopicParents = new Map();
  for (const subject of catalog.subjects) {
    for (const course of subject.courses) {
      for (const grade of course.grades) {
        for (const section of grade.sections) {
          for (const topic of section.topics) {
            for (const subtopic of topic.subtopics) {
              if (subtopics.has(subtopic.id)) {
                throw new Error(`catalog.json: дублируется id подтемы ${subtopic.id}`);
              }
              if (subtopic.dataFile) {
                const target = path.resolve(dataDir, subtopic.dataFile);
                if (!target.startsWith(dataDir + path.sep)) {
                  throw new Error(`catalog.json: dataFile вне site/data: ${subtopic.dataFile}`);
                }
              }
              subtopics.set(subtopic.id, subtopic);
              subtopicParents.set(subtopic.id, { sectionId: section.id, topicId: topic.id });
            }
          }
        }
      }
    }
  }

  const banks = new Map();
  const tasksById = new Map();
  const errors = [];

  const files = listJsonFiles(dataDir).filter((f) => path.resolve(f) !== path.resolve(catalogFile));

  for (const file of files) {
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      errors.push(`${path.relative(dataDir, file)}: некорректный JSON (${err.message})`);
      continue;
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(`${path.relative(dataDir, file)}: JSON-файл в site/data должен быть объектом банка заданий`);
      continue;
    }
    if (!('tasks' in raw) && !('subtopicId' in raw)) {
      errors.push(`${path.relative(dataDir, file)}: неизвестный JSON-файл в site/data (нет tasks/subtopicId)`);
      continue;
    }

    const parsed = bankSchema.safeParse(raw);
    if (!parsed.success) {
      errors.push(`${path.relative(dataDir, file)}: ${formatZodIssues(parsed.error)}`);
      continue;
    }
    const bank = parsed.data;

    const catalogSubtopic = subtopics.get(bank.subtopicId);
    if (!catalogSubtopic) {
      errors.push(`${path.relative(dataDir, file)}: subtopicId ${bank.subtopicId} отсутствует в каталоге`);
      continue;
    }
    const parent = subtopicParents.get(bank.subtopicId);
    if (parent && (parent.sectionId !== bank.sectionId || parent.topicId !== bank.topicId)) {
      errors.push(
        `${path.relative(dataDir, file)}: sectionId/topicId банка (${bank.sectionId}/${bank.topicId}) не совпадают с каталогом (${parent.sectionId}/${parent.topicId})`
      );
      continue;
    }
    if (!catalogSubtopic.dataFile) {
      errors.push(`${path.relative(dataDir, file)}: у подтемы ${bank.subtopicId} в каталоге не указан dataFile`);
      continue;
    }
    if (path.resolve(dataDir, catalogSubtopic.dataFile) !== path.resolve(file)) {
      errors.push(`${path.relative(dataDir, file)}: путь не совпадает с dataFile в каталоге (${catalogSubtopic.dataFile})`);
      continue;
    }
    if (banks.has(bank.subtopicId)) {
      errors.push(`${path.relative(dataDir, file)}: банк для ${bank.subtopicId} уже загружен`);
      continue;
    }

    for (const task of bank.tasks) {
      if (task.subtopicId !== bank.subtopicId) {
        errors.push(`${task.id}: subtopicId задания не совпадает с subtopicId банка`);
      }
      if (tasksById.has(task.id)) {
        errors.push(`${task.id}: дублируется id задания`);
      } else {
        tasksById.set(task.id, task);
      }
      try {
        const roots = parseExpectedRoots(task.answer);
        if (roots === null) errors.push(`${task.id}: эталонный answer не парсится чекером`);
      } catch (err) {
        errors.push(`${task.id}: эталонный answer некорректен (${err.message})`);
      }
    }

    banks.set(bank.subtopicId, {
      meta: {
        sectionId: bank.sectionId,
        sectionTitle: bank.sectionTitle,
        topicId: bank.topicId,
        topicTitle: bank.topicTitle,
        subtopicId: bank.subtopicId,
        subtopicTitle: bank.subtopicTitle,
        subtopicParagraphRef: bank.subtopicParagraphRef,
      },
      tasks: bank.tasks,
    });
  }

  // Каждая подтема каталога с dataFile должна иметь корректный банк.
  for (const [subtopicId, subtopic] of subtopics) {
    if (subtopic.dataFile && !banks.has(subtopicId)) {
      errors.push(`catalog.json: для ${subtopicId} указан dataFile ${subtopic.dataFile}, но банк не найден/не прошёл валидацию`);
    }
    const bank = banks.get(subtopicId);
    subtopic.taskCount = bank ? bank.tasks.filter((t) => t.subtopicId === subtopicId).length : 0;
  }

  if (errors.length) {
    throw new Error(`Ошибки валидации контента:\n- ${errors.join('\n- ')}`);
  }

  return { catalog, banks, tasksById, subtopics };
}

module.exports = { loadContent };
