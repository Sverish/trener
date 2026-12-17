// @ts-check
'use strict';

function createSessionsRepo(db) {
  const deleteHashStmt = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const deleteByUserStmt = db.prepare('DELETE FROM sessions WHERE user_id = ?');
  const deleteByUserExceptStmt = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?');
  const deleteExpiredStmt = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');
  const maxLastSeenStmt = db.prepare('SELECT MAX(last_seen_at) AS last_seen_at FROM sessions WHERE user_id = ?');

  return {
    deleteByTokenHash(tokenHash) {
      deleteHashStmt.run(tokenHash);
    },
    deleteByUserId(userId) {
      deleteByUserStmt.run(userId);
    },
    deleteByUserIdExcept(userId, keepTokenHash) {
      deleteByUserExceptStmt.run(userId, keepTokenHash);
    },
    deleteExpired(nowIso) {
      return deleteExpiredStmt.run(nowIso).changes;
    },
    /** @param {string} userId */
    maxLastSeen(userId) {
      const row = maxLastSeenStmt.get(userId);
      return row && row.last_seen_at ? row.last_seen_at : null;
    },
  };
}

module.exports = { createSessionsRepo };
