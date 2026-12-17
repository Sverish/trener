'use strict';

/**
 * Проверка ответов для заданий с правилом answer_rule = "roots".
 * Ученик вводит корни через точку с запятой (например, "-3; 3"),
 * либо "нет корней". Допускаются десятичная запятая/точка и простые дроби.
 */

function normalizeMinus(value) {
  return String(value)
    .replace(/[\u2212\u2013\u2014\u2010\u2011]/g, '-')
    .replace(/\u00a0/g, ' ')
    .trim();
}

function parseNumberToken(token) {
  const raw = normalizeMinus(token).replace(/\s+/g, '');
  if (!raw) return null;

  // Простая дробь a/b
  const fractionMatch = raw.match(/^([+-]?\d+)\/(\d+)$/);
  if (fractionMatch) {
    const numerator = Number(fractionMatch[1]);
    const denominator = Number(fractionMatch[2]);
    if (!denominator) return null;
    return numerator / denominator;
  }

  // Десятичное число с точкой или запятой
  const decimalMatch = raw.match(/^([+-]?\d+(?:[.,]\d+)?)$/);
  if (decimalMatch) {
    const num = Number(decimalMatch[1].replace(',', '.'));
    return Number.isFinite(num) ? num : null;
  }

  return null;
}

function parseRootList(input) {
  const normalized = normalizeMinus(input);
  if (!normalized) return null;

  // Запись «±3» или «±1,5» означает пару противоположных корней
  const plusMinusMatch = normalized.match(/^±\s*(.+)$/);
  if (plusMinusMatch) {
    const value = parseNumberToken(plusMinusMatch[1]);
    if (value === null) return null;
    const abs = Math.abs(value);
    return abs === 0 ? [0] : [-abs, abs];
  }

  // Разбиваем по точке с запятой или переводу строки
  let parts = normalized.split(/[;\n]+/).map((p) => p.trim()).filter(Boolean);

  if (parts.length === 0) return null;

  // Если одна часть — сначала проверяем, не является ли она списком через
  // запятую с пробелом ("-3, 3") или через пробел ("1,5 -1,5").
  if (parts.length === 1) {
    const commaSpaceParts = parts[0].split(/,\s+/).map((p) => p.trim()).filter(Boolean);
    const spaceParts = parts[0].split(/\s+/).filter(Boolean);

    if (commaSpaceParts.length > 1 && commaSpaceParts.every((p) => parseNumberToken(p) !== null)) {
      parts = commaSpaceParts;
    } else if (spaceParts.length > 1 && spaceParts.every((p) => parseNumberToken(p) !== null)) {
      parts = spaceParts;
    } else {
      const single = parseNumberToken(parts[0]);
      if (single !== null) return [single];
    }
  }

  const roots = [];
  for (const part of parts) {
    const tokens = part.split(/\s+/).filter(Boolean);
    for (let token of tokens) {
      // Убираем возможные скобки/лишние знаки препинания по краям
      token = token.replace(/^[([{]+/, '').replace(/[)\]}.,]+$/g, '');
      if (!token) continue;
      const num = parseNumberToken(token);
      if (num === null) return null;
      roots.push(num);
    }
  }

  return roots.length ? roots : null;
}

function parseExpectedRoots(values) {
  if (!Array.isArray(values)) return null;
  const result = [];
  for (const v of values) {
    const num = parseNumberToken(String(v));
    if (num === null) return null;
    result.push(num);
  }
  return result;
}

function uniqueSorted(values, eps = 1e-9) {
  const sorted = [...values].sort((a, b) => a - b);
  const out = [];
  for (const v of sorted) {
    if (!out.length || Math.abs(v - out[out.length - 1]) > eps) {
      // Приводим -0 к 0
      out.push(Object.is(v, -0) ? 0 : v);
    }
  }
  return out;
}

function sameRootSets(a, b, eps = 1e-9) {
  const ua = uniqueSorted(a, eps);
  const ub = uniqueSorted(b, eps);
  if (ua.length !== ub.length) return false;
  for (let i = 0; i < ua.length; i++) {
    if (Math.abs(ua[i] - ub[i]) > eps) return false;
  }
  return true;
}

const NO_ROOTS_RE = /^(нет\s+корней|корней\s+нет|нет|∅|пусто|решений\s+нет|нет\s+решений)$/i;

/**
 * @param {string} userAnswer — ответ ученика
 * @param {string[]} expectedRoots — эталонные корни (пустой массив = корней нет)
 * @returns {{correct: boolean, reason?: string, parsed?: number[] | 'no_roots'}}
 */
function checkRootsAnswer(userAnswer, expectedRoots) {
  const expected = parseExpectedRoots(expectedRoots);
  if (expected === null) {
    throw new Error('Некорректный эталонный ответ: ожидается массив чисел');
  }

  if (typeof userAnswer !== 'string') {
    return { correct: false, reason: 'empty' };
  }
  const raw = normalizeMinus(userAnswer)
    .toLowerCase()
    .replace(/[.!?]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!raw) {
    return { correct: false, reason: 'empty' };
  }

  if (expected.length === 0) {
    const correct = NO_ROOTS_RE.test(raw);
    return { correct, parsed: correct ? 'no_roots' : undefined, reason: correct ? undefined : 'wrong' };
  }

  if (NO_ROOTS_RE.test(raw)) {
    return { correct: false, reason: 'wrong' };
  }

  const parsed = parseRootList(userAnswer);
  if (parsed === null) {
    return { correct: false, reason: 'unparseable' };
  }

  return {
    correct: sameRootSets(parsed, expected),
    parsed: uniqueSorted(parsed),
    reason: sameRootSets(parsed, expected) ? undefined : 'wrong',
  };
}

module.exports = {
  normalizeMinus,
  parseNumberToken,
  parseRootList,
  parseExpectedRoots,
  sameRootSets,
  checkRootsAnswer,
};
