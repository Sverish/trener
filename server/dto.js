// @ts-check
'use strict';

/** Публичное задание: строгий allowlist полей, без answer/answer_display/answer_rule/solution. */
function publicTask(task) {
  return {
    id: task.id,
    statement: task.statement,
    difficulty: task.difficulty || 'basic',
    hint: task.hint || '',
  };
}

module.exports = { publicTask };
