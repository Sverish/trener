// @ts-check
'use strict';

/**
 * Считает прогресс только по текущим заданиям темы.
 * Попытки по заданиям, которых больше нет в банке, игнорируются.
 */
function computeProgress(tasks, attempts) {
  const taskIds = new Set(tasks.map((t) => t.id));
  const knownAttempts = attempts.filter((a) => taskIds.has(a.taskId));

  const byTask = {};
  for (const task of tasks) {
    byTask[task.id] = { attempts: 0, correct: 0, lastCorrect: null };
  }
  for (const attempt of knownAttempts) {
    const entry = byTask[attempt.taskId];
    entry.attempts += 1;
    if (attempt.correct) entry.correct += 1;
    entry.lastCorrect = Boolean(attempt.correct);
  }

  const totalAttempts = knownAttempts.length;
  const correctAttempts = knownAttempts.filter((a) => a.correct).length;
  const score = totalAttempts ? Math.round((correctAttempts / totalAttempts) * 100) : 0;
  const tasksSolved = Object.values(byTask).filter((x) => x.attempts > 0).length;
  const tasksCorrect = Object.values(byTask).filter((x) => x.correct > 0).length;

  return {
    stats: {
      score,
      totalAttempts,
      correctAttempts,
      tasksInBank: tasks.length,
      tasksSolved,
      tasksCorrect,
    },
    progress: byTask,
  };
}

function computeLastAnswers(tasks, attempts) {
  const taskIds = new Set(tasks.map((t) => t.id));
  const result = {};
  for (const attempt of attempts) {
    if (taskIds.has(attempt.taskId) && typeof attempt.answer === 'string') {
      result[attempt.taskId] = attempt.answer;
    }
  }
  return result;
}

function zeroStats(tasksInBank) {
  return {
    score: 0,
    totalAttempts: 0,
    correctAttempts: 0,
    tasksInBank,
    tasksSolved: 0,
    tasksCorrect: 0,
  };
}

module.exports = { computeProgress, computeLastAnswers, zeroStats };
