// @ts-check
'use strict';

const { createUsersRepo } = require('./users');
const { createSessionsRepo } = require('./sessions');
const { createAttemptsRepo } = require('./attempts');
const { createNotificationsRepo } = require('./notifications');

function createRepositories(db) {
  const users = createUsersRepo(db);
  const sessions = createSessionsRepo(db);
  const attempts = createAttemptsRepo(db);
  const notifications = createNotificationsRepo(db);
  return {
    users,
    sessions,
    attempts,
    notifications,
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
