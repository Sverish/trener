// @ts-check
'use strict';

const LOGIN_RE = /^[a-z0-9_.-]{3,32}$/;

/**
 * Нормализует логин: NFKC + trim + lower.
 * @param {unknown} input
 */
function normalizeLogin(input) {
  return String(input ?? '').normalize('NFKC').trim().toLowerCase();
}

/**
 * @param {unknown} input
 * @returns {string | null}
 */
function parseLogin(input) {
  const login = normalizeLogin(input);
  return LOGIN_RE.test(login) ? login : null;
}

/**
 * Нормализация отображаемого псевдонима (ник).
 * @param {unknown} input
 * @returns {string | null}
 */
function normalizeDisplayName(input) {
  if (typeof input !== 'string') return null;
  const value = input.normalize('NFKC').trim().replace(/\s+/g, ' ');
  if (value.length < 1 || value.length > 64) return null;
  if (/[\u0000-\u001f\u007f-\u009f<>]/.test(value)) return null;
  if (/[\u202a-\u202e\u2066-\u2069]/.test(value)) return null;
  return value;
}

module.exports = { normalizeLogin, parseLogin, normalizeDisplayName, LOGIN_RE };
