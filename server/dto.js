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

/** Публичный профиль пользователя: без passwordHash, realName, disabledAt. */
function publicUser(user) {
  return {
    id: user.id,
    login: user.login,
    displayName: user.displayName,
    role: user.role,
  };
}

module.exports = { publicTask, publicUser };
