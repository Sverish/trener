'use strict';

/**
 * QA-проверка блока `math-8-uravneniya-i-sistemy-t01` «Квадратное уравнение и его корни» (алгебра, 8 класс):
 * 4 подтемы, 43 задания (001–043), банки s01–s04.
 * Запуск: node --test --test-reporter=spec tests/qa/tasks-t01.test.js
 *
 * Не заменяет tests/qa/content.test.js (s01, независимая проверка корней) —
 * дополняет его проверками каталога, строгой схемы, чекера и гигиены контента.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('./helpers');
const { loadContent } = require('../../server/content');
const { bankSchema } = require('../../server/content/schemas');
const { parseExpectedRoots, checkRootsAnswer } = require('../../server/checker');

const TOPIC_ID = 'math-8-uravneniya-i-sistemy-t01';
const SECTION_ID = 'math-8-uravneniya-i-sistemy';
const SITE_DIR = path.join(ROOT, 'site');
const DATA_DIR = path.join(SITE_DIR, 'data');
const CATALOG_PATH = path.join(DATA_DIR, 'catalog.json');

const EXPECTED_SUBTOPICS = [
  {
    id: `${TOPIC_ID}-s01`,
    title: 'Неполные квадратные уравнения',
    dataFile: 'math/8/algebra/uravneniya-i-sistemy.json',
    count: 15,
    first: 1,
    last: 15,
  },
  {
    id: `${TOPIC_ID}-s02`,
    title: 'Дискриминант и формула корней',
    dataFile: 'math/8/algebra/uravneniya-i-sistemy-diskriminant.json',
    count: 11,
    first: 16,
    last: 26,
  },
  {
    id: `${TOPIC_ID}-s03`,
    title: 'Решение задач с помощью квадратных уравнений',
    dataFile: 'math/8/algebra/uravneniya-i-sistemy-zadachi.json',
    count: 9,
    first: 27,
    last: 35,
  },
  {
    id: `${TOPIC_ID}-s04`,
    title: 'Теорема Виета',
    dataFile: 'math/8/algebra/uravneniya-i-sistemy-vieta.json',
    count: 8,
    first: 36,
    last: 43,
  },
];

const TOTAL_TASKS = EXPECTED_SUBTOPICS.reduce((sum, s) => sum + s.count, 0); // 43

function taskId(n) {
  return `math-8-uravneniya-i-sistemy-${String(n).padStart(3, '0')}`;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function findTopic(catalog) {
  const found = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.id === TOPIC_ID && Array.isArray(node.subtopics)) found.push(node);
    for (const value of Object.values(node)) walk(value);
  };
  walk(catalog);
  return found;
}

let cachedContent = null;
function content() {
  if (!cachedContent) cachedContent = loadContent({ siteDir: SITE_DIR });
  return cachedContent;
}

test('каталог: 4 подтемы t01 с dataFile, корректными путями и taskCount 15/11/9/8', () => {
  const catalog = readJson(CATALOG_PATH);
  const topics = findTopic(catalog);
  assert.equal(topics.length, 1, 'в каталоге ровно одна тема с id t01');
  const topic = topics[0];
  assert.equal(topic.title, 'Квадратное уравнение и его корни');
  assert.equal(topic.subtopics.length, 4, 'у темы 4 подтемы');

  const loaded = content();
  assert.equal(loaded.banks.size, 4, 'loadContent загрузил 4 банка');
  assert.equal(loaded.tasksById.size, TOTAL_TASKS, `loadContent загрузил ${TOTAL_TASKS} заданий`);

  assert.deepEqual(
    topic.subtopics.map((s) => s.id),
    EXPECTED_SUBTOPICS.map((s) => s.id),
    'id подтем и порядок совпадают с s01–s04'
  );

  for (const expected of EXPECTED_SUBTOPICS) {
    const sub = topic.subtopics.find((s) => s.id === expected.id);
    assert.ok(sub, `есть подтема ${expected.id}`);
    assert.equal(sub.title, expected.title, `${expected.id}: title`);
    assert.ok(typeof sub.dataFile === 'string' && sub.dataFile.length > 0, `${expected.id}: есть dataFile`);
    assert.equal(sub.dataFile, expected.dataFile, `${expected.id}: dataFile`);

    const normalized = path.resolve(DATA_DIR, sub.dataFile);
    assert.ok(
      normalized.startsWith(DATA_DIR + path.sep),
      `${expected.id}: dataFile не выходит за site/data (${sub.dataFile})`
    );
    assert.ok(fs.existsSync(normalized), `${expected.id}: файл ${sub.dataFile} существует`);
    assert.ok(normalized.endsWith('.json'), `${expected.id}: dataFile — JSON`);

    const catalogSub = loaded.subtopics.get(expected.id);
    assert.ok(catalogSub, `${expected.id}: подтема есть в loadContent`);
    assert.equal(catalogSub.taskCount, expected.count, `${expected.id}: вычисляемый taskCount в content.subtopics`);
    const bank = loaded.banks.get(expected.id);
    assert.ok(bank, `${expected.id}: банк есть в content.banks`);
    assert.equal(bank.tasks.length, expected.count, `${expected.id}: заданий в банке`);
  }
});

test('все 43 задания проходят строгую схему, ID уникальны и соответствуют диапазонам s01–s04', () => {
  const loaded = content();
  const allIds = [];
  const allStatements = [];

  for (const expected of EXPECTED_SUBTOPICS) {
    const file = path.join(DATA_DIR, expected.dataFile);
    const raw = readJson(file);
    const parsed = bankSchema.safeParse(raw);
    assert.ok(
      parsed.success,
      `${expected.dataFile}: не проходит строгую схему bankSchema: ${
        parsed.success ? '' : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
      }`
    );

    const bank = raw;
    assert.equal(bank.schemaVersion, '1.0', `${expected.dataFile}: schemaVersion`);
    assert.equal(bank.sectionId, SECTION_ID, `${expected.dataFile}: sectionId`);
    assert.equal(bank.topicId, TOPIC_ID, `${expected.dataFile}: topicId`);
    assert.equal(bank.subtopicId, expected.id, `${expected.dataFile}: subtopicId банка`);
    assert.equal(bank.subtopicTitle, expected.title, `${expected.dataFile}: subtopicTitle`);

    const loadedBank = loaded.banks.get(expected.id);
    assert.equal(loadedBank.meta.sectionId, bank.sectionId);
    assert.equal(loadedBank.meta.topicId, bank.topicId);
    assert.equal(loadedBank.meta.subtopicTitle, expected.title);
    assert.equal(loadedBank.meta.subtopicParagraphRef, bank.subtopicParagraphRef);

    assert.equal(bank.tasks.length, expected.count, `${expected.id}: число заданий`);

    const ids = bank.tasks.map((t) => t.id);
    assert.equal(new Set(ids).size, ids.length, `${expected.id}: id внутри банка уникальны`);

    const expectedIds = [];
    for (let n = expected.first; n <= expected.last; n++) expectedIds.push(taskId(n));
    assert.deepEqual([...ids].sort(), [...expectedIds].sort(), `${expected.id}: id соответствуют диапазону 001–043`);

    for (const task of bank.tasks) {
      assert.equal(task.subtopicId, expected.id, `${task.id}: subtopicId задания = id банка`);
      assert.equal(task.subtopicId, bank.subtopicId, `${task.id}: subtopicId задания = subtopicId банка`);
      const loadedTask = loaded.tasksById.get(task.id);
      assert.ok(loadedTask, `${task.id}: задание доступно в content.tasksById`);
      assert.deepEqual(loadedTask, task, `${task.id}: задание в content.tasksById совпадает с файлом банка`);
      assert.equal(loadedTask.subtopicId, expected.id, `${task.id}: subtopicId в tasksById`);

      assert.equal(task.type, 'short_answer', `${task.id}: type`);
      assert.equal(task.answer_rule, 'roots', `${task.id}: answer_rule`);
      assert.ok(['basic', 'intermediate', 'advanced'].includes(task.difficulty), `${task.id}: difficulty`);
      assert.ok(task.statement.trim().length > 5, `${task.id}: statement`);
      assert.ok(Array.isArray(task.answer), `${task.id}: answer — массив`);
      assert.ok(task.answer_display.trim().length > 0, `${task.id}: answer_display`);
      assert.ok(task.hint.trim().length > 10, `${task.id}: hint`);
      assert.ok(task.solution.trim().length > 15, `${task.id}: solution`);
      assert.match(task.solution, /Ответ:/, `${task.id}: в решении есть итоговый ответ`);

      allIds.push(task.id);
      allStatements.push(task.statement.trim().toLowerCase());
    }
  }

  assert.equal(allIds.length, TOTAL_TASKS, `всего ${TOTAL_TASKS} заданий`);
  assert.equal(new Set(allIds).size, allIds.length, 'id уникальны по всем 4 банкам');
  assert.deepEqual(
    [...allIds].sort(),
    Array.from({ length: TOTAL_TASKS }, (_, i) => taskId(i + 1)).sort(),
    'id покрывают ровно 001–043'
  );
  assert.equal(new Set(allStatements).size, allStatements.length, 'формулировки не дублируются между банками');
});

test('все 43 задания: parseExpectedRoots и checkRootsAnswer (включая answer: [] для «нет корней»)', () => {
  const loaded = content();
  const noRootIds = [];

  for (const task of loaded.tasksById.values()) {
    const expected = parseExpectedRoots(task.answer);
    assert.ok(expected !== null, `${task.id}: parseExpectedRoots не должен вернуть null`);
    assert.ok(Array.isArray(expected), `${task.id}: parseExpectedRoots возвращает массив`);
    assert.equal(expected.length, task.answer.length, `${task.id}: каждый элемент answer разобран`);

    // Канонический эталон не должен содержать дубликатов/противоречий.
    const uniq = new Set(expected.map((v) => Object.is(v, -0) ? 0 : v));
    assert.equal(uniq.size, expected.length, `${task.id}: answer без дубликатов (${JSON.stringify(task.answer)})`);

    // answer_display, записанный в контенте, принимается чекером как верный.
    const displayCheck = checkRootsAnswer(task.answer_display, task.answer);
    assert.equal(
      displayCheck.correct,
      true,
      `${task.id}: answer_display «${task.answer_display}» должен приниматься чекером (${JSON.stringify(displayCheck)})`
    );

    // Пустой ввод всегда отклоняется.
    assert.equal(checkRootsAnswer('', task.answer).correct, false, `${task.id}: пустой ввод отклоняется`);
    assert.equal(checkRootsAnswer('   ', task.answer).correct, false, `${task.id}: пробелы отклоняются`);

    if (expected.length === 0) {
      noRootIds.push(task.id);
      assert.deepEqual(task.answer, [], `${task.id}: для «нет корней» answer — пустой массив`);
      assert.equal(task.answer_display, 'нет корней', `${task.id}: answer_display «нет корней»`);
      for (const text of ['нет корней', 'корней нет', 'Нет корней!', 'нет']) {
        assert.equal(checkRootsAnswer(text, task.answer).correct, true, `${task.id}: «${text}» принимается`);
      }
      for (const text of ['0', '-1', '1; 2', 'нет корней; 0']) {
        assert.equal(checkRootsAnswer(text, task.answer).correct, false, `${task.id}: «${text}» отклоняется`);
      }
    } else {
      // «нет корней» не должно приниматься для задания с корнями.
      assert.equal(checkRootsAnswer('нет корней', task.answer).correct, false, `${task.id}: «нет корней» отклоняется`);
      // Мусор отклоняется с reason unparseable.
      assert.equal(checkRootsAnswer('abc', task.answer).reason, 'unparseable', `${task.id}: «abc» — unparseable`);
      // Заведомо неверное число отклоняется.
      const wrongNumber = String((expected[0] || 0) + 17.25);
      assert.equal(checkRootsAnswer(wrongNumber, task.answer).correct, false, `${task.id}: неверное число отклоняется`);
    }
  }

  assert.deepEqual(
    noRootIds.sort(),
    ['math-8-uravneniya-i-sistemy-004', 'math-8-uravneniya-i-sistemy-011', 'math-8-uravneniya-i-sistemy-019'],
    'задания без корней: 004, 011 (s01) и 019 (s02)'
  );
});

test('s02 и s04: answer_display согласован с answer по чекеру, формы записи и неверные ответы', () => {
  const loaded = content();

  for (const subId of [`${TOPIC_ID}-s02`, `${TOPIC_ID}-s04`]) {
    const bank = loaded.banks.get(subId);
    assert.ok(bank, `банк ${subId} загружен`);
    for (const task of bank.tasks) {
      assert.equal(
        checkRootsAnswer(task.answer_display, task.answer).correct,
        true,
        `${task.id}: answer_display «${task.answer_display}» согласован с answer ${JSON.stringify(task.answer)}`
      );
      if (task.answer.length > 0) {
        assert.equal(
          checkRootsAnswer(task.answer.join('; '), task.answer).correct,
          true,
          `${task.id}: канонический answer через «;» принимается`
        );
      }
    }
  }

  const byId = (n) => loaded.tasksById.get(taskId(n));

  // s02: 016 — дискриминант 25; 017 — корни 1/3 и 2; 019 — нет корней; 020 — −3 и 0,5.
  assert.deepEqual(byId(16).answer, ['25']);
  assert.equal(checkRootsAnswer('25', byId(16).answer).correct, true);
  assert.equal(checkRootsAnswer('24', byId(16).answer).correct, false);

  assert.deepEqual(byId(17).answer, ['1/3', '2']);
  assert.equal(checkRootsAnswer(byId(17).answer_display, byId(17).answer).correct, true);
  assert.equal(checkRootsAnswer('2; 1/3', byId(17).answer).correct, true, '017: порядок корней не важен');
  assert.equal(checkRootsAnswer('2; 0,33', byId(17).answer).correct, false, '017: приближённое значение не принимается');

  assert.deepEqual(byId(19).answer, []);
  assert.equal(checkRootsAnswer('нет корней', byId(19).answer).correct, true);
  assert.equal(checkRootsAnswer('0', byId(19).answer).correct, false);

  assert.deepEqual(byId(20).answer, ['-3', '0,5']);
  assert.equal(checkRootsAnswer('−3; 0,5', byId(20).answer).correct, true, '020: минус U+2212 и запятая');
  assert.equal(checkRootsAnswer('-3; 0.5', byId(20).answer).correct, true, '020: точка как разделитель');
  assert.equal(checkRootsAnswer('−3; 1/2', byId(20).answer).correct, true, '020: обыкновенная дробь 1/2 = 0,5');
  assert.equal(checkRootsAnswer('-3; 0,5; 1', byId(20).answer).correct, false, '020: лишний корень отклоняется');

  // s04: 036 — сумма корней 7; 038 — второй корень −5; 040 — сумма −0,6; 043 — q = 14.
  assert.deepEqual(byId(36).answer, ['7']);
  assert.equal(checkRootsAnswer('7', byId(36).answer).correct, true);
  assert.equal(checkRootsAnswer('−7', byId(36).answer).correct, false);

  assert.deepEqual(byId(38).answer, ['-5']);
  assert.equal(checkRootsAnswer('−5', byId(38).answer).correct, true);
  assert.equal(checkRootsAnswer('5', byId(38).answer).correct, false);

  assert.deepEqual(byId(40).answer, ['-0,6']);
  assert.equal(checkRootsAnswer('−0,6', byId(40).answer).correct, true);
  assert.equal(checkRootsAnswer('-0.6', byId(40).answer).correct, true);
  assert.equal(checkRootsAnswer('-3/5', byId(40).answer).correct, true, '040: −3/5 = −0,6');
  assert.equal(checkRootsAnswer('0,6', byId(40).answer).correct, false);

  assert.deepEqual(byId(43).answer, ['14']);
  assert.equal(checkRootsAnswer('14', byId(43).answer).correct, true);
  assert.equal(checkRootsAnswer('7', byId(43).answer).correct, false);
});

test('s03: ключевые исправленные задания 030 (5), 032 (11), 033 (4)', () => {
  const loaded = content();
  const expected = {
    30: { answer: ['5'], display: '5' },
    32: { answer: ['11'], display: '11' },
    33: { answer: ['4'], display: '4' },
  };

  for (const [n, exp] of Object.entries(expected)) {
    const task = loaded.tasksById.get(taskId(Number(n)));
    assert.ok(task, `задание ${taskId(Number(n))} существует`);
    assert.equal(task.subtopicId, `${TOPIC_ID}-s03`, `${task.id}: subtopicId`);
    assert.deepEqual(task.answer, exp.answer, `${task.id}: answer`);
    assert.equal(task.answer_display, exp.display, `${task.id}: answer_display`);
    assert.equal(checkRootsAnswer(exp.display, task.answer).correct, true, `${task.id}: эталон принимается`);
  }

  // Смысловая проверка ответов по условиям текстовых задач.
  const t030 = loaded.tasksById.get(taskId(30));
  assert.match(t030.statement, /последовательных натуральных чисел/i);
  assert.match(t030.statement, /61/);
  assert.equal(5 * 5 + 6 * 6, 61, '030: 5² + 6² = 61, меньшее число 5');
  assert.equal(4 * 4 + 5 * 5, 41, '030: 4² + 5² ≠ 61');

  const t032 = loaded.tasksById.get(taskId(32));
  assert.match(t032.statement, /квадрат/i);
  assert.match(t032.statement, /64/);
  assert.equal((11 - 3) ** 2, 64, '032: (11 − 3)² = 64');
  assert.equal((3 - 3) ** 2, 0, '032: вариант 3 не подходит');

  const t033 = loaded.tasksById.get(taskId(33));
  assert.match(t033.statement, /14/);
  assert.match(t033.statement, /40/);
  assert.equal(4 + 10, 14, '033: 4 + 10 = 14');
  assert.equal(4 * 10, 40, '033: 4 · 10 = 40');
  assert.equal(Math.min(4, 10), 4, '033: меньшее число 4');
});

test('s03: в формулировках, подсказках и решениях нет переменной в знаменателе', () => {
  const loaded = content();
  const bank = loaded.banks.get(`${TOPIC_ID}-s03`);
  assert.ok(bank, 'банк s03 загружен');

  // Деление на переменную: «/x», «/(x», «/ (n», «/v» и т.п.
  // Не срабатывает на обычные числовые дроби («/2», «/3», «/4») и формулы с коэффициентом («/(2a)»).
  const variableDenominator = /\/\s*\(?\s*[a-zA-Zа-яА-Я](?![a-zA-Zа-яА-Я])/u;

  const problems = [];
  for (const task of bank.tasks) {
    for (const field of ['statement', 'hint', 'solution', 'answer_display']) {
      const value = String(task[field] ?? '');
      const match = value.match(variableDenominator);
      if (match) {
        const idx = match.index || 0;
        problems.push(`${task.id}.${field}: «${value.slice(Math.max(0, idx - 25), idx + 30)}»`);
      }
    }
    // Дополнительно: явные шаблоны вида 1/x, 2/(x...), x/(x...), /(n...
    const explicit = /(?:\d|[a-zA-Zа-яА-Я])\s*\/\s*\(?\s*[a-zA-Zа-яА-Я]\s*(?:[+\-−²)\s]|$)/u;
    const explicitMatch = ['statement', 'hint', 'solution'].some((field) => explicit.test(String(task[field] ?? '')));
    if (explicitMatch) problems.push(`${task.id}: найдено деление на переменную (явный шаблон)`);
  }

  assert.deepEqual(problems, [], `в s03 найдено деление на переменную:\n${problems.join('\n')}`);

  // Контрольный пример: задача 035 содержит деление на число «/2» — это допустимо.
  const t035 = loaded.tasksById.get(taskId(35));
  assert.match(t035.solution, /\/\s*2/);
  assert.equal(variableDenominator.test(t035.solution), false, '«/2» не считается переменной в знаменателе');
});

test('гигиена контента: нет HTML, внешних ссылок, скриптов и секретов', () => {
  const loaded = content();
  const htmlTag = /<\/?[a-z][a-z0-9]*\b[^>]*>/i;
  const scriptLike = /<script|javascript:|on(?:error|load|click)\s*=|data:text\/html/i;
  const externalUrl = /(?:https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}/i;
  const markdownLink = /\]\([^)]*\)/;
  const secretPatterns = [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
    /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
    /\bsk_(?:live|test)_[A-Za-z0-9]{10,}\b/,
    /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
    /PRIVATE_DATA_KEY\s*=/,
    /\b(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*["']?[A-Za-z0-9_\-]{8,}/i,
  ];

  const problems = [];
  for (const task of loaded.tasksById.values()) {
    for (const field of ['statement', 'answer_display', 'hint', 'solution']) {
      const value = String(task[field] ?? '');
      if (htmlTag.test(value)) problems.push(`${task.id}.${field}: HTML-тег`);
      if (scriptLike.test(value)) problems.push(`${task.id}.${field}: скрипт/обработчик события`);
      if (externalUrl.test(value)) problems.push(`${task.id}.${field}: внешняя ссылка`);
      if (markdownLink.test(value)) problems.push(`${task.id}.${field}: markdown-ссылка`);
      for (const re of secretPatterns) {
        if (re.test(value)) problems.push(`${task.id}.${field}: похоже на секрет (${re})`);
      }
    }
    for (const token of task.answer) {
      if (htmlTag.test(token) || externalUrl.test(token)) problems.push(`${task.id}.answer: подозрительный токен «${token}»`);
    }
  }

  // Метаданные банков тоже не должны содержать HTML/ссылок.
  for (const [subId, bank] of loaded.banks) {
    for (const field of ['sectionTitle', 'topicTitle', 'subtopicTitle']) {
      const value = String(bank.meta[field] ?? '');
      if (htmlTag.test(value)) problems.push(`${subId}.${field}: HTML-тег`);
      if (externalUrl.test(value)) problems.push(`${subId}.${field}: внешняя ссылка`);
    }
  }

  assert.deepEqual(problems, [], `проблемы гигиены контента:\n${problems.join('\n')}`);
});

test('распределение сложности по 4 подтемам: допустимые значения и есть все уровни в блоке', () => {
  const loaded = content();
  const totals = { basic: 0, intermediate: 0, advanced: 0 };
  for (const expected of EXPECTED_SUBTOPICS) {
    const bank = loaded.banks.get(expected.id);
    for (const task of bank.tasks) {
      assert.ok(task.difficulty in totals, `${task.id}: difficulty=${task.difficulty}`);
      totals[task.difficulty] += 1;
    }
  }
  assert.equal(totals.basic + totals.intermediate + totals.advanced, TOTAL_TASKS);
  assert.ok(totals.basic >= 1, 'есть basic');
  assert.ok(totals.intermediate >= 1, 'есть intermediate');
  assert.ok(totals.advanced >= 1, 'есть advanced');
});
