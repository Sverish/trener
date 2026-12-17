// @ts-check
'use strict';

const FORBIDDEN_NORMALIZED = new Set(['realname', 'realnameenc', 'fullname']);
const TOPIC_COMPLETED_KEYS = new Set([
  'studentId',
  'login',
  'subtopicId',
  'score',
  'correctAttempts',
  'totalAttempts',
]);

function normalizePayloadKey(key) {
  return String(key).replace(/[_\-\s]/g, '').toLowerCase();
}

/**
 * Проверяет, что payload уведомления не содержит приватного имени
 * (в любом регистре/написании: realName, real_name, RealName, fullName и т.п.).
 * @param {any} value
 */
function assertNoPrivateName(value) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach(assertNoPrivateName);
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_NORMALIZED.has(normalizePayloadKey(key))) {
      throw new Error('payload уведомления не должен содержать приватное имя');
    }
    assertNoPrivateName(child);
  }
}

function createNotificationsRepo(db) {
  const insertStmt = db.prepare(
    `INSERT INTO notifications (type, student_id, payload_json, status, attempts, created_at)
     VALUES (?, ?, ?, 'pending', 0, ?)`
  );
  const pendingStmt = db.prepare(
    `SELECT id, type, student_id, payload_json, status, attempts, created_at, sent_at, last_error
       FROM notifications
      WHERE status = 'pending'
      ORDER BY id ASC
      LIMIT ?`
  );
  const getStmt = db.prepare('SELECT * FROM notifications WHERE id = ?');
  const markSentStmt = db.prepare(
    "UPDATE notifications SET status = 'sent', sent_at = ?, last_error = NULL WHERE id = ? AND status = 'pending'"
  );
  const markRetryStmt = db.prepare(
    "UPDATE notifications SET attempts = ?, last_error = ?, status = ? WHERE id = ?"
  );
  const completedStmt = db.prepare(
    "SELECT payload_json FROM notifications WHERE type = 'topic_completed' AND student_id = ?"
  );
  const deleteForStudentStmt = db.prepare('DELETE FROM notifications WHERE student_id = ?');

  function mapRow(row) {
    if (!row) return null;
    let payload = null;
    try {
      payload = JSON.parse(row.payload_json);
    } catch {
      payload = null;
    }
    return {
      id: Number(row.id),
      type: row.type,
      studentId: row.student_id,
      payload,
      payloadJson: row.payload_json,
      status: row.status,
      attempts: Number(row.attempts),
      createdAt: row.created_at,
      sentAt: row.sent_at,
      lastError: row.last_error,
    };
  }

  return {
    /**
     * @param {{ type: string, studentId: string | null, payload: any, createdAt: string }} data
     */
    enqueue(data) {
      assertNoPrivateName(data.payload);
      if (data.type === 'topic_completed') {
        if (!data.payload || typeof data.payload !== 'object' || Array.isArray(data.payload)) {
          throw new Error('payload topic_completed должен быть объектом');
        }
        for (const key of Object.keys(data.payload)) {
          if (!TOPIC_COMPLETED_KEYS.has(key)) {
            throw new Error(`payload topic_completed содержит недопустимое поле: ${key}`);
          }
        }
      }
      const result = insertStmt.run(
        data.type,
        data.studentId ?? null,
        JSON.stringify(data.payload),
        data.createdAt
      );
      return Number(result.lastInsertRowid);
    },
    /** @param {number} limit */
    listPending(limit = 20) {
      return pendingStmt.all(limit).map(mapRow);
    },
    /** @param {number} id */
    getById(id) {
      return mapRow(getStmt.get(id));
    },
    /** @param {number} id @param {string} sentAt */
    markSent(id, sentAt) {
      return markSentStmt.run(sentAt, id).changes;
    },
    /**
     * @param {number} id
     * @param {number} attempts
     * @param {string} lastError
     * @param {'pending' | 'failed'} status
     */
    markAttemptFailed(id, attempts, lastError, status) {
      markRetryStmt.run(attempts, lastError, status, id);
    },
    /** Удаляет все уведомления ученика (включая payload с логином/результатами) при удалении аккаунта. */
    /** @param {string} studentId */
    deleteForStudent(studentId) {
      return deleteForStudentStmt.run(studentId).changes;
    },
    /** @param {string} studentId @param {string} subtopicId */
    hasTopicCompleted(studentId, subtopicId) {
      const rows = completedStmt.all(studentId);
      return rows.some((row) => {
        try {
          const payload = JSON.parse(row.payload_json);
          return payload && payload.subtopicId === subtopicId;
        } catch {
          return false;
        }
      });
    },
  };
}

module.exports = { createNotificationsRepo, assertNoPrivateName };
