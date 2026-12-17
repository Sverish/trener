// @ts-check
'use strict';

const { createUsersRepo } = require('./users');
const { createSessionsRepo } = require('./sessions');

function createRepositories(db) {
  const users = createUsersRepo(db);
  const sessions = createSessionsRepo(db);
  return {
    users,
    sessions,
    cleanupExpired(nowIso) {
      const sessionsDeleted = sessions.deleteExpired(nowIso);
      const invitesDeleted = db
        .prepare('DELETE FROM invite_codes WHERE used_by IS NULL AND expires_at <= ?')
        .run(nowIso).changes;
      return { sessionsDeleted, invitesDeleted };
    },
  };
}

module.exports = { createRepositories };
