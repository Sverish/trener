// @ts-check
'use strict';

function createStudentsRepo(db) {
  const upsertPrivateStmt = db.prepare(
    `INSERT INTO student_private (student_id, real_name_enc, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(student_id) DO UPDATE SET
       real_name_enc = excluded.real_name_enc,
       updated_at = excluded.updated_at`
  );
  const getPrivateStmt = db.prepare('SELECT real_name_enc FROM student_private WHERE student_id = ?');
  const listStmt = db.prepare(
    `SELECT u.id, u.login, u.display_name, u.created_at, u.disabled_at, sp.real_name_enc
       FROM users u
       LEFT JOIN student_private sp ON sp.student_id = u.id
      WHERE u.role = 'student'
      ORDER BY u.created_at DESC, u.id DESC
      LIMIT ? OFFSET ?`
  );
  const countStmt = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'student'");

  return {
    /** @param {string} studentId @param {string} enc @param {string} updatedAt */
    setRealNameEnc(studentId, enc, updatedAt) {
      upsertPrivateStmt.run(studentId, enc, updatedAt);
    },
    /** @param {string} studentId */
    getRealNameEnc(studentId) {
      const row = getPrivateStmt.get(studentId);
      return row ? row.real_name_enc : null;
    },
    /** @param {number} limit @param {number} offset */
    list(limit, offset) {
      return listStmt.all(limit, offset).map((row) => ({
        id: row.id,
        login: row.login,
        displayName: row.display_name,
        createdAt: row.created_at,
        disabledAt: row.disabled_at,
        realNameEnc: row.real_name_enc || null,
      }));
    },
    count() {
      return Number(countStmt.get().c);
    },
  };
}

module.exports = { createStudentsRepo };
