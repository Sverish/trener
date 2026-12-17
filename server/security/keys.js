// @ts-check
'use strict';

const crypto = require('node:crypto');

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford Base32 без I, L, O, U

function randomChars(length) {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

/** Ключ ученика: 6 групп по 4 символа (120 бит энтропии). */
function generateAccessKey() {
  const groups = [];
  for (let i = 0; i < 6; i++) groups.push(randomChars(4));
  return groups.join('-');
}

function normalizeAccessKey(input) {
  return String(input || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
}

function hashAccessKey(key) {
  return `key:${crypto.createHash('sha256').update(normalizeAccessKey(key)).digest('hex')}`;
}

/** Случайный логин ученика вида u-7f3k9a2c (без связи с именем). */
function generateStudentLogin() {
  return `u-${randomChars(8).toLowerCase()}`;
}

function generateSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function generateId() {
  return crypto.randomUUID();
}

function generateAdminPassword() {
  return crypto.randomBytes(18).toString('base64url');
}

module.exports = {
  generateAccessKey,
  normalizeAccessKey,
  hashAccessKey,
  generateStudentLogin,
  generateSessionToken,
  hashToken,
  generateId,
  generateAdminPassword,
};
