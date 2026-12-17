'use strict';

/**
 * QA-проверка контента: JSON банка заданий «Неполные квадратные уравнения».
 * Запуск: node --test tests/qa/content.test.js
 *
 * Ответы проверяются независимо от checker.js: для каждого задания задаётся
 * функция невязки f(x) = LHS − RHS, по трём точкам восстанавливаются
 * коэффициенты квадратного уравнения и корни сравниваются с эталоном.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { BANK_PATH, loadBank, SUBTOPIC_ID } = require('./helpers');

const SUB = SUBTOPIC_ID;

// Невязка уравнения f(x) = LHS − RHS для каждого задания (по тексту условия).
const RESIDUALS = {
  'math-8-uravneniya-i-sistemy-001': (x) => 3 * x * x - 27,
  'math-8-uravneniya-i-sistemy-002': (x) => x * x - 0.25,
  'math-8-uravneniya-i-sistemy-003': (x) => 4 * x * x,
  'math-8-uravneniya-i-sistemy-004': (x) => x * x + 9,
  'math-8-uravneniya-i-sistemy-005': (x) => -3 * x * x + 12,
  'math-8-uravneniya-i-sistemy-006': (x) => x * x + 5 * x,
  'math-8-uravneniya-i-sistemy-007': (x) => -4 * x * x + 12 * x,
  'math-8-uravneniya-i-sistemy-008': (x) => 4 * x * x - 9,
  'math-8-uravneniya-i-sistemy-009': (x) => 5 * x * x - 2 * x,
  'math-8-uravneniya-i-sistemy-010': (x) => (x - 2) * (x + 2) - 21,
  'math-8-uravneniya-i-sistemy-011': (x) => -x * x + 5 * x - (5 * x + 16),
  'math-8-uravneniya-i-sistemy-012': (x) => 2 * x * x + 3 - (3 * x * x - 33),
  'math-8-uravneniya-i-sistemy-013': (x) => (2 * x - 3) * (2 * x + 3) - 16,
  'math-8-uravneniya-i-sistemy-014': (x) => (5 * x * x) / 6 - (x * x) / 3 - 8,
  'math-8-uravneniya-i-sistemy-015': (x) => 5 * (x * x - 2 * x) - 3 * (x * x - 2 * x),
};

const EPS = 1e-9;

function parseCanonicalRoots(answer) {
  assert.ok(Array.isArray(answer), 'answer должен быть массивом');
  return answer.map((v) => {
    const num = Number(String(v).replace(',', '.'));
    assert.ok(Number.isFinite(num), `нечисловой корень в эталоне: ${v}`);
    return num;
  });
}

function parseDisplayRoots(display) {
  const normalized = String(display)
    .replace(/[\u2212\u2013\u2014\u2010\u2011]/g, '-')
    .replace(/,/g, '.')
    .trim();
  if (/^нет\s+корней$/i.test(normalized)) return [];
  return normalized
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const num = Number(s);
      assert.ok(Number.isFinite(num), `нечисловой корень в answer_display: ${s}`);
      return num;
    });
}

/** Восстанавливает a, b, c квадратного уравнения f(x) = a·x² + b·x + c по трём точкам. */
function fitQuadratic(f) {
  const f0 = f(0);
  const fp = f(1);
  const fm = f(-1);
  return {
    a: (fp + fm) / 2 - f0,
    b: (fp - fm) / 2,
    c: f0,
  };
}

/** Решает уравнение a·x² + b·x + c = 0 над действительными числами. */
function solveQuadratic({ a, b, c }) {
  if (Math.abs(a) < EPS) {
    if (Math.abs(b) < EPS) return [];
    return [-c / b];
  }
  const disc = b * b - 4 * a * c;
  if (disc < -EPS) return [];
  if (Math.abs(disc) <= EPS) return [-b / (2 * a)];
  const sq = Math.sqrt(disc);
  return [(-b - sq) / (2 * a), (-b + sq) / (2 * a)];
}

function sameNumberSets(actual, expected, eps = 1e-7) {
  const uniqSorted = (arr) => {
    const sorted = [...arr].sort((x, y) => x - y);
    const out = [];
    for (const v of sorted) {
      if (!out.length || Math.abs(v - out[out.length - 1]) > eps) out.push(Object.is(v, -0) ? 0 : v);
    }
    return out;
  };
  const ua = uniqSorted(actual);
  const ub = uniqSorted(expected);
  if (ua.length !== ub.length) return false;
  return ua.every((v, i) => Math.abs(v - ub[i]) <= eps);
}

test('JSON банка заданий валиден и содержит 15 заданий темы', () => {
  const raw = fs.readFileSync(BANK_PATH, 'utf8');
  assert.doesNotThrow(() => JSON.parse(raw), 'JSON должен парситься');
  const bank = loadBank();
  assert.equal(bank.schemaVersion, '1.0');
  assert.equal(bank.subtopicId, SUB);
  assert.ok(bank.sectionId && bank.sectionTitle, 'есть раздел');
  assert.ok(bank.topicId && bank.topicTitle, 'есть тема');
  assert.equal(bank.subtopicTitle, 'Неполные квадратные уравнения');
  assert.ok(Array.isArray(bank.tasks));
  assert.equal(bank.tasks.length, 15, 'в банке должно быть 15 заданий');
});

test('все 15 заданий на месте: уникальные id, порядок 001…015, без дублей формулировок', () => {
  const bank = loadBank();
  const ids = bank.tasks.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length, 'id заданий уникальны');
  for (let i = 1; i <= 15; i++) {
    const expectedId = `math-8-uravneniya-i-sistemy-${String(i).padStart(3, '0')}`;
    assert.ok(ids.includes(expectedId), `есть задание ${expectedId}`);
  }
  const statements = bank.tasks.map((t) => t.statement.trim().toLowerCase());
  assert.equal(new Set(statements).size, statements.length, 'формулировки не дублируются');
});

test('каждое задание содержит обязательные поля и корректные значения', () => {
  const bank = loadBank();
  const allowedDifficulty = new Set(['basic', 'intermediate', 'advanced']);
  for (const task of bank.tasks) {
    assert.equal(typeof task.id, 'string');
    assert.equal(task.type, 'short_answer', `${task.id}: type`);
    assert.equal(task.answer_rule, 'roots', `${task.id}: answer_rule`);
    assert.ok(allowedDifficulty.has(task.difficulty), `${task.id}: difficulty=${task.difficulty}`);
    assert.equal(task.subtopicId, bank.subtopicId, `${task.id}: subtopicId`);
    assert.ok(typeof task.statement === 'string' && task.statement.trim().length > 5, `${task.id}: statement`);
    assert.ok(task.statement.startsWith('Решите уравнение:'), `${task.id}: формулировка условия`);
    assert.ok(Array.isArray(task.answer), `${task.id}: answer — массив`);
    assert.ok(typeof task.answer_display === 'string' && task.answer_display.trim(), `${task.id}: answer_display`);
    assert.ok(typeof task.hint === 'string' && task.hint.trim().length > 10, `${task.id}: hint`);
    assert.ok(typeof task.solution === 'string' && task.solution.trim().length > 15, `${task.id}: solution`);
    assert.match(task.solution, /Ответ:/, `${task.id}: в решении есть итоговый ответ`);
  }
});

test('answer_display согласован с каноническим answer', () => {
  const bank = loadBank();
  for (const task of bank.tasks) {
    const canonical = parseCanonicalRoots(task.answer);
    const display = parseDisplayRoots(task.answer_display);
    if (canonical.length === 0) {
      assert.equal(task.answer_display, 'нет корней', `${task.id}: для пустого answer ожидается «нет корней»`);
    } else {
      assert.ok(
        sameNumberSets(display, canonical),
        `${task.id}: answer_display «${task.answer_display}» не совпадает с answer ${JSON.stringify(task.answer)}`
      );
    }
  }
});

test('математическая правильность ответов всех 15 заданий (независимый расчёт)', () => {
  const bank = loadBank();
  assert.deepEqual(
    Object.keys(RESIDUALS).sort(),
    bank.tasks.map((t) => t.id).sort(),
    'для каждого задания банка задана функция невязки'
  );

  const problems = [];
  for (const task of bank.tasks) {
    const f = RESIDUALS[task.id];
    const expected = parseCanonicalRoots(task.answer);
    const coeffs = fitQuadratic(f);
    const solved = solveQuadratic(coeffs);

    // 1) Каждый эталонный корень обращает уравнение в верное равенство.
    for (const root of expected) {
      if (Math.abs(f(root)) > 1e-7) {
        problems.push(`${task.id}: корень ${root} не удовлетворяет уравнению (f=${f(root)})`);
      }
    }
    // 2) Эталонный набор корней совпадает с набором, полученным решением уравнения.
    if (!sameNumberSets(expected, solved)) {
      problems.push(
        `${task.id}: эталон ${JSON.stringify(expected)} ≠ решённые корни ${JSON.stringify(solved)} (a=${coeffs.a}, b=${coeffs.b}, c=${coeffs.c})`
      );
    }
  }
  assert.deepEqual(problems, [], problems.join('\n'));
});

test('задания без корней: 004 (x² + 9 = 0) и 011 (−x² + 5x = 5x + 16)', () => {
  const bank = loadBank();
  const noRoots = bank.tasks.filter((t) => t.answer.length === 0);
  assert.deepEqual(
    noRoots.map((t) => t.id),
    ['math-8-uravneniya-i-sistemy-004', 'math-8-uravneniya-i-sistemy-011'],
    'без корней ровно задания 004 и 011'
  );
  for (const task of noRoots) {
    const f = RESIDUALS[task.id];
    // Квадратный трёхчлен не имеет действительных корней: дискриминант отрицателен,
    // а невязка не обращается в ноль и не меняет знак (x² + 9 > 0; −x² − 16 < 0).
    const coeffs = fitQuadratic(f);
    const disc = coeffs.b * coeffs.b - 4 * coeffs.a * coeffs.c;
    assert.ok(disc < -EPS, `${task.id}: дискриминант ${disc} должен быть отрицательным`);
    const sign = Math.sign(f(0));
    for (let x = -10; x <= 10; x += 0.5) {
      assert.equal(Math.sign(f(x)), sign, `${task.id}: f(${x}) = ${f(x)} меняет знак`);
      assert.ok(Math.abs(f(x)) > EPS, `${task.id}: f(${x}) = ${f(x)} близко к нулю`);
    }
    assert.equal(task.answer_display, 'нет корней');
  }
});

test('распределение сложности: есть базовые, повышенные и высокие задания', () => {
  const bank = loadBank();
  const byDifficulty = { basic: 0, intermediate: 0, advanced: 0 };
  for (const t of bank.tasks) byDifficulty[t.difficulty] += 1;
  assert.ok(byDifficulty.basic >= 1 && byDifficulty.intermediate >= 1 && byDifficulty.advanced >= 1, JSON.stringify(byDifficulty));
  assert.equal(byDifficulty.basic + byDifficulty.intermediate + byDifficulty.advanced, 15);
});

test(
  'B-3 (todo): задание соответствует формату docs/План_сайта.md §6.2 (subject, grade, section, topic, source, tags)',
  { todo: 'B-3: метаданные вынесены на уровень файла; полей задания из плана и docs/api/README.md нет (см. отчёт)' },
  () => {
    const bank = loadBank();
    for (const task of bank.tasks) {
      for (const field of ['subject', 'grade', 'section', 'topic', 'source', 'tags']) {
        assert.ok(task[field] !== undefined, `${task.id}: нет поля ${field}`);
      }
    }
  }
);
