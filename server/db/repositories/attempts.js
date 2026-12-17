// @ts-check
'use strict';

function mapAttempt(row) {
  return {
    id: row.id,
    userId: row.user_id,
    subtopicId: row.subtopic_id,
    taskId: row.task_id,
    answer: row.answer,
    correct: Boolean(row.correct),
    createdAt: row.created_at,
  };
}

function createAttemptsRepo(db) {
  const insertStmt = db.prepare(
    'INSERT INTO attempts (user_id, subtopic_id, task_id, answer, correct, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const listStmt = db.prepare(
    'SELECT id, user_id, subtopic_id, task_id, answer, correct, created_at FROM attempts WHERE user_id = ? AND subtopic_id = ? ORDER BY id ASC'
  );
  const summaryStmt = db.prepare(
    `SELECT COUNT(*) AS total_attempts,
            COALESCE(SUM(correct), 0) AS correct_attempts,
            COUNT(DISTINCT subtopic_id) AS topics_started,
            MAX(created_at) AS last_attempt_at
       FROM attempts
      WHERE user_id = ?`
  );

  return {
    /**
     * @param {{ userId: string, subtopicId: string, taskId: string, answer: string, correct: boolean, createdAt: string }} data
     */
    add(data) {
      const result = insertStmt.run(
        data.userId,
        data.subtopicId,
        data.taskId,
        data.answer,
        data.correct ? 1 : 0,
        data.createdAt
      );
      return Number(result.lastInsertRowid);
    },
    /** @param {string} userId @param {string} subtopicId */
    listByUserTopic(userId, subtopicId) {
      return listStmt.all(userId, subtopicId).map(mapAttempt);
    },
    /** @param {string} userId */
    summaryByUser(userId) {
      const row = summaryStmt.get(userId);
      return {
        totalAttempts: Number(row.total_attempts || 0),
        correctAttempts: Number(row.correct_attempts || 0),
        topicsStarted: Number(row.topics_started || 0),
        lastAttemptAt: row.last_attempt_at || null,
      };
    },
  };
}

module.exports = { createAttemptsRepo };
