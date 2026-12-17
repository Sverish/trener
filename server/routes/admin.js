// @ts-check
'use strict';

const { z } = require('zod');
const { apiError } = require('../errors');
const { withTransaction } = require('../db/connection');
const { requireAuth, requireRole } = require('../auth/guards');
const {
  generateAccessKey,
  hashAccessKey,
  generateStudentLogin,
  generateId,
} = require('../security/keys');
const { encryptPrivateName, decryptPrivateName } = require('../security/private-data');
const { computeProgress, computeLastAnswers } = require('../progress');

const adminGuard = [requireAuth, requireRole('admin')];
const studentParams = z.object({ studentId: z.string().min(1).max(64) });

function normalizeRealName(input) {
  if (typeof input !== 'string') return null;
  const value = input.normalize('NFKC').trim().replace(/\s+/g, ' ');
  if (value.length < 1 || value.length > 100) return null;
  if (/[\u0000-\u001f\u007f-\u009f<>]/.test(value)) return null;
  if (/[\u202a-\u202e\u2066-\u2069]/.test(value)) return null;
  return value;
}

function requirePrivateKey(app) {
  const key = app.config.privateDataKey;
  if (!key) {
    throw apiError(503, 'PRIVATE_DATA_DISABLED', 'Шифрование приватных данных не настроено (PRIVATE_DATA_KEY)');
  }
  return key;
}

function findStudentOrThrow(app, studentId) {
  const user = app.repos.users.findById(studentId);
  if (!user || user.role !== 'student') {
    throw apiError(404, 'STUDENT_NOT_FOUND', 'Ученик не найден');
  }
  return user;
}

function decryptNameOrNull(app, studentId, enc) {
  if (!enc || !app.config.privateDataKey) return null;
  try {
    return decryptPrivateName(enc, app.config.privateDataKey, studentId);
  } catch {
    app.log.warn({ event: 'private_name_decrypt_failed', studentId }, 'Не удалось расшифровать приватное имя');
    return null;
  }
}

function progressSummaryOf(app, userId) {
  const summary = app.repos.attempts.summaryByUser(userId);
  return {
    totalAttempts: summary.totalAttempts,
    correctAttempts: summary.correctAttempts,
    topicsStarted: summary.topicsStarted,
    lastAttemptAt: summary.lastAttemptAt,
    score: summary.totalAttempts
      ? Math.round((summary.correctAttempts / summary.totalAttempts) * 100)
      : 0,
  };
}

function lastSeenOf(app, userId, summary) {
  const sessionLastSeen = app.repos.sessions.maxLastSeen(userId);
  const values = [sessionLastSeen, summary.lastAttemptAt].filter(Boolean).sort();
  return values.length ? values[values.length - 1] : null;
}

function adminStudentView(app, studentRow) {
  const progressSummary = progressSummaryOf(app, studentRow.id);
  return {
    id: studentRow.id,
    login: studentRow.login,
    displayName: studentRow.displayName,
    realName: decryptNameOrNull(app, studentRow.id, studentRow.realNameEnc),
    createdAt: studentRow.createdAt,
    disabledAt: studentRow.disabledAt,
    lastSeenAt: lastSeenOf(app, studentRow.id, progressSummary),
    progressSummary,
  };
}

async function adminRoutes(app) {
  app.addHook('onSend', async (request, reply, payload) => {
    if (String(request.url).startsWith('/api/v1/admin')) {
      reply.header('Cache-Control', 'private, no-store');
      reply.header('Vary', 'Cookie');
    }
    return payload;
  });

  app.post(
    '/api/v1/admin/students',
    {
      preValidation: adminGuard,
      bodyLimit: 2048,
      schema: { body: z.object({ realName: z.string().min(1).max(200) }).strict() },
    },
    async (request, reply) => {
      const key = requirePrivateKey(app);
      const realName = normalizeRealName(request.body.realName);
      if (!realName) throw apiError(400, 'VALIDATION_ERROR', 'Некорректное имя ученика (1–100 символов)');
      const now = app.now();
      const createdAt = now.toISOString();

      let login = null;
      for (let i = 0; i < 10; i++) {
        const candidate = generateStudentLogin();
        if (!app.repos.users.findByLogin(candidate)) {
          login = candidate;
          break;
        }
      }
      if (!login) throw apiError(500, 'INTERNAL_ERROR', 'Не удалось сгенерировать уникальный логин');

      const studentId = generateId();
      const accessKey = generateAccessKey();
      const passwordHash = hashAccessKey(accessKey);
      const realNameEnc = encryptPrivateName(realName, key, studentId);

      withTransaction(app.db, () => {
        app.repos.users.create({
          id: studentId,
          login,
          displayName: login,
          role: 'student',
          passwordHash,
          createdAt,
        });
        app.repos.students.setRealNameEnc(studentId, realNameEnc, createdAt);
      });

      request.log.info(
        { event: 'student_created', adminId: request.user.id, studentId },
        'Ученик создан владельцем'
      );
      reply.code(201);
      return {
        student: {
          id: studentId,
          login,
          displayName: login,
          realName,
          role: 'student',
          createdAt,
        },
        accessKey,
      };
    }
  );

  app.get(
    '/api/v1/admin/students',
    {
      preValidation: adminGuard,
      schema: {
        querystring: z
          .object({
            limit: z.coerce.number().int().min(1).max(100).default(20),
            offset: z.coerce.number().int().min(0).max(100000).default(0),
          })
          .strict(),
      },
    },
    async (request) => {
      requirePrivateKey(app);
      const { limit, offset } = request.query;
      const total = app.repos.students.count();
      const rows = app.repos.students.list(limit, offset);
      return {
        students: rows.map((row) => adminStudentView(app, row)),
        total,
        limit,
        offset,
      };
    }
  );

  app.patch(
    '/api/v1/admin/students/:studentId',
    {
      preValidation: adminGuard,
      bodyLimit: 2048,
      schema: {
        params: studentParams,
        body: z
          .object({
            realName: z.string().min(1).max(200).optional(),
            disabled: z.boolean().optional(),
          })
          .strict()
          .refine((value) => value.realName !== undefined || value.disabled !== undefined, {
            message: 'Нужно передать realName или disabled',
          }),
      },
    },
    async (request) => {
      const student = findStudentOrThrow(app, request.params.studentId);
      const nowIso = app.now().toISOString();

      // Переименование и блокировка применяются атомарно в одной транзакции.
      let newEnc = null;
      if (request.body.realName !== undefined) {
        const key = requirePrivateKey(app);
        const realName = normalizeRealName(request.body.realName);
        if (!realName) throw apiError(400, 'VALIDATION_ERROR', 'Некорректное имя ученика (1–100 символов)');
        newEnc = encryptPrivateName(realName, key, student.id);
      }
      withTransaction(app.db, () => {
        if (newEnc !== null) {
          app.repos.students.setRealNameEnc(student.id, newEnc, nowIso);
        }
        if (request.body.disabled !== undefined) {
          app.repos.users.setDisabledAtSimple(student.id, request.body.disabled ? nowIso : null);
          if (request.body.disabled) app.repos.sessions.deleteByUserId(student.id);
        }
      });

      const updated = findStudentOrThrow(app, student.id);
      const enc = app.repos.students.getRealNameEnc(student.id);
      const key = app.config.privateDataKey;
      const realName = key ? decryptNameOrNull(app, student.id, enc) : null;

      request.log.info(
        {
          event: 'student_updated',
          adminId: request.user.id,
          studentId: student.id,
          renamed: request.body.realName !== undefined,
          disabled: request.body.disabled,
        },
        'Ученик изменён владельцем'
      );
      return {
        student: {
          id: updated.id,
          login: updated.login,
          displayName: updated.displayName,
          realName,
          disabledAt: updated.disabledAt,
        },
      };
    }
  );

  app.post(
    '/api/v1/admin/students/:studentId/rotate-key',
    {
      preValidation: adminGuard,
      schema: { params: studentParams },
    },
    async (request) => {
      const student = findStudentOrThrow(app, request.params.studentId);
      const accessKey = generateAccessKey();
      const passwordHash = hashAccessKey(accessKey);
      withTransaction(app.db, () => {
        app.repos.users.updatePasswordHash(student.id, passwordHash);
        app.repos.sessions.deleteByUserId(student.id);
      });
      request.log.info(
        { event: 'student_key_rotated', adminId: request.user.id, studentId: student.id },
        'Ключ ученика ротирован'
      );
      return { studentId: student.id, login: student.login, accessKey };
    }
  );

  app.get(
    '/api/v1/admin/students/:studentId/progress',
    {
      preValidation: adminGuard,
      schema: {
        params: studentParams,
        querystring: z.object({ subtopicId: z.string().min(1).max(100) }).strict(),
      },
    },
    async (request) => {
      requirePrivateKey(app);
      const student = findStudentOrThrow(app, request.params.studentId);
      const { subtopicId } = request.query;
      const bank = app.content.banks.get(subtopicId);
      if (!bank) throw apiError(404, 'TOPIC_NOT_FOUND', 'Тема не найдена');
      const attempts = app.repos.attempts.listByUserTopic(student.id, subtopicId);
      const { stats, progress } = computeProgress(bank.tasks, attempts);
      const enc = app.repos.students.getRealNameEnc(student.id);
      const realName = decryptNameOrNull(app, student.id, enc);
      return {
        studentId: student.id,
        login: student.login,
        realName,
        stats,
        progress,
        lastAnswers: computeLastAnswers(bank.tasks, attempts),
      };
    }
  );

  app.delete(
    '/api/v1/admin/students/:studentId',
    {
      preValidation: adminGuard,
      schema: { params: studentParams },
    },
    async (request, reply) => {
      const student = findStudentOrThrow(app, request.params.studentId);
      withTransaction(app.db, () => {
        app.repos.notifications.cancelPendingForStudent(student.id);
        app.repos.users.deleteById(student.id);
      });
      try {
        app.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } catch {
        // ignore
      }
      request.log.info(
        { event: 'student_deleted', adminId: request.user.id, studentId: student.id },
        'Ученик удалён владельцем'
      );
      return reply.code(204).send();
    }
  );
}

module.exports = { adminRoutes, normalizeRealName };
