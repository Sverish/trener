// @ts-check
'use strict';

function createSessionsRepo(db) {
  const deleteHashStmt = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const deleteByUserStmt = db.prepare('DELETE FROM sessions WHERE user_id = ?');
  const deleteByUserExceptStmt = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?');
  const deleteExpiredStmt = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');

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
  };
}

module.exports = { createSessionsRepo };
