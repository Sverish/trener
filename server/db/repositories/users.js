// @ts-check
'use strict';

/**
 * @param {any} row
 * @returns {any}
 */
function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    login: row.login,
    displayName: row.display_name,
    role: row.role,
    passwordHash: row.password_hash,
    createdAt: row.created_at,
    disabledAt: row.disabled_at,
  };
}

function createUsersRepo(db) {
  const insertStmt = db.prepare(
    'INSERT INTO users (id, login, display_name, role, password_hash, created_at, disabled_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const byIdStmt = db.prepare('SELECT * FROM users WHERE id = ?');
  const byLoginStmt = db.prepare('SELECT * FROM users WHERE login = ?');
  const byPasswordHashStmt = db.prepare('SELECT * FROM users WHERE password_hash = ? LIMIT 2');
  const updateDisplayNameStmt = db.prepare('UPDATE users SET display_name = ? WHERE id = ?');
  const updatePasswordHashStmt = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?');
  const setDisabledStmt = db.prepare('UPDATE users SET disabled_at = ? WHERE id = ?');
  const deleteSessionsStmt = db.prepare('DELETE FROM sessions WHERE user_id = ?');
  const countAdminsStmt = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND disabled_at IS NULL");
  const deleteStmt = db.prepare('DELETE FROM users WHERE id = ?');

  return {
    /**
     * @param {{ id: string, login: string, displayName: string, role: string, passwordHash: string, createdAt: string, disabledAt?: string | null }} data
     */
    create(data) {
      insertStmt.run(
        data.id,
        data.login,
        data.displayName,
        data.role,
        data.passwordHash,
        data.createdAt,
        data.disabledAt ?? null
      );
      return this.findById(data.id);
    },
    findById(id) {
      return mapUser(byIdStmt.get(id));
    },
    findByLogin(login) {
      return mapUser(byLoginStmt.get(login));
    },
    findByPasswordHash(passwordHash) {
      const rows = byPasswordHashStmt.all(passwordHash);
      if (rows.length !== 1) return null;
      return mapUser(rows[0]);
    },
    updateDisplayName(id, displayName) {
      updateDisplayNameStmt.run(displayName, id);
    },
    updatePasswordHash(id, passwordHash) {
      updatePasswordHashStmt.run(passwordHash, id);
    },
    /**
     * При отключении проактивно удаляет все сессии пользователя в той же транзакции,
     * чтобы старая cookie не ожила после повторного включения.
     * @param {string} id
     * @param {string | null} disabledAt
     */
    setDisabledAt(id, disabledAt) {
      if (disabledAt) {
        db.exec('BEGIN IMMEDIATE');
        try {
          setDisabledStmt.run(disabledAt, id);
          deleteSessionsStmt.run(id);
          db.exec('COMMIT');
        } catch (err) {
          try {
            db.exec('ROLLBACK');
          } catch {
            // ignore
          }
          throw err;
        }
      } else {
        setDisabledStmt.run(null, id);
      }
    },
    /** Без собственной транзакции — для вызова внутри общей withTransaction. */
    setDisabledAtSimple(id, disabledAt) {
      setDisabledStmt.run(disabledAt, id);
    },
    countActiveAdmins() {
      return Number(countAdminsStmt.get().c);
    },
    deleteById(id) {
      deleteStmt.run(id);
    },
  };
}

module.exports = { createUsersRepo };
