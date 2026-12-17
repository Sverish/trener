'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseNumberToken,
  parseRootList,
  checkRootsAnswer,
} = require('../server/checker');

test('parseNumberToken: целые, десятичные, дроби, минусы', () => {
  assert.equal(parseNumberToken('3'), 3);
  assert.equal(parseNumberToken('-3'), -3);
  assert.equal(parseNumberToken('−3'), -3);
  assert.equal(parseNumberToken('1,5'), 1.5);
  assert.equal(parseNumberToken('−1.5'), -1.5);
  assert.equal(parseNumberToken('3/2'), 1.5);
  assert.equal(parseNumberToken('-3/2'), -1.5);
  assert.equal(parseNumberToken('abc'), null);
  assert.equal(parseNumberToken('2/0'), null);
});

test('parseRootList: разные формы записи', () => {
  assert.deepEqual(parseRootList('-3; 3'), [-3, 3]);
  assert.deepEqual(parseRootList('3; -3'), [3, -3]);
  assert.deepEqual(parseRootList('0'), [0]);
  assert.deepEqual(parseRootList('−3; 3'), [-3, 3]);
  assert.deepEqual(parseRootList('1,5; −1,5'), [1.5, -1.5]);
  assert.deepEqual(parseRootList('-3, 3'), [-3, 3]);
  assert.deepEqual(parseRootList('1,5 -1,5'), [1.5, -1.5]);
  assert.deepEqual(parseRootList('±3'), [-3, 3]);
  assert.deepEqual(parseRootList('±1,5'), [-1.5, 1.5]);
  assert.deepEqual(parseRootList('±0'), [0]);
  assert.equal(parseRootList(''), null);
  assert.equal(parseRootList('нет корней'), null);
});

test('checkRootsAnswer: два корня', () => {
  assert.equal(checkRootsAnswer('-3; 3', ['-3', '3']).correct, true);
  assert.equal(checkRootsAnswer('3;-3', ['-3', '3']).correct, true);
  assert.equal(checkRootsAnswer('−3; 3', ['-3', '3']).correct, true);
  assert.equal(checkRootsAnswer('-3', ['-3', '3']).correct, false);
  assert.equal(checkRootsAnswer('3; 3', ['-3', '3']).correct, false);
  assert.equal(checkRootsAnswer('нет корней', ['-3', '3']).correct, false);
});

test('checkRootsAnswer: один корень и ноль', () => {
  assert.equal(checkRootsAnswer('0', ['0']).correct, true);
  assert.equal(checkRootsAnswer('0; 0', ['0']).correct, true);
  assert.equal(checkRootsAnswer('-0', ['0']).correct, true);
  assert.equal(checkRootsAnswer('0; 5', ['0']).correct, false);
});

test('checkRootsAnswer: дробные и десятичные корни', () => {
  assert.equal(checkRootsAnswer('1,5; -1,5', ['-1.5', '1.5']).correct, true);
  assert.equal(checkRootsAnswer('3/2; -3/2', ['-1.5', '1.5']).correct, true);
  assert.equal(checkRootsAnswer('-1.5; 1.5', ['-3/2', '3/2']).correct, true);
});

test('checkRootsAnswer: нет корней', () => {
  for (const answer of ['нет корней', 'корней нет', 'Нет корней', 'нет', '∅']) {
    assert.equal(checkRootsAnswer(answer, []).correct, true, `должно приниматься: ${answer}`);
  }
  assert.equal(checkRootsAnswer('0', []).correct, false);
  assert.equal(checkRootsAnswer('', []).correct, false);
});

test('checkRootsAnswer: нераспознаваемый и пустой ввод', () => {
  assert.equal(checkRootsAnswer('', ['1']).correct, false);
  assert.equal(checkRootsAnswer('   ', ['1']).correct, false);
  assert.equal(checkRootsAnswer('x=1', ['1']).correct, false);
  assert.equal(checkRootsAnswer('1', ['1']).correct, true);
});

test('checkRootsAnswer: ошибка при некорректном эталоне', () => {
  assert.throws(() => checkRootsAnswer('1', 'не массив'));
  assert.throws(() => checkRootsAnswer('1', ['abc']));
});
