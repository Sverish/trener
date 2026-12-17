// @ts-check
'use strict';

const crypto = require('node:crypto');

function parseKey(keyB64) {
  if (!keyB64 || typeof keyB64 !== 'string') throw new Error('PRIVATE_DATA_KEY не задан');
  const trimmed = keyB64.trim();
  if (!/^[A-Za-z0-9+/]{43}=$/.test(trimmed)) {
    throw new Error('PRIVATE_DATA_KEY должен быть каноническим base64 (44 символа)');
  }
  const key = Buffer.from(trimmed, 'base64');
  if (key.length !== 32 || key.toString('base64') !== trimmed) {
    throw new Error('PRIVATE_DATA_KEY должен быть каноническим base64 (32 байта)');
  }
  return key;
}

function encryptPrivateName(plainText, keyB64, aad = null) {
  if (typeof plainText !== 'string' || !plainText.trim()) throw new Error('Имя не может быть пустым');
  const key = parseKey(keyB64);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aad) cipher.setAAD(Buffer.from(String(aad), 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plainText.trim(), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`;
}

function decryptPrivateName(payload, keyB64, aad = null) {
  const key = parseKey(keyB64);
  const parts = String(payload || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Некорректный формат шифротекста');
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');
  if (iv.length !== 12 || tag.length !== 16) throw new Error('Некорректный формат шифротекста');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  if (aad) decipher.setAAD(Buffer.from(String(aad), 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

module.exports = { encryptPrivateName, decryptPrivateName, parseKey };
