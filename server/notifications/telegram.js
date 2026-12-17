// @ts-check
'use strict';

const { decryptPrivateName } = require('../security/private-data');

const MAX_ATTEMPTS = 5;
const SEND_TIMEOUT_MS = 10000;

/**
 * Воркер отправки outbox-уведомлений владельцу в Telegram.
 * Секреты (токен) и имена никогда не попадают в логи/БД-ошибки;
 * сообщение отправляется только в настроенный TELEGRAM_ADMIN_CHAT_ID.
 */
function createTelegramWorker({ db, repos, config, content, fetchImpl, now, logger, intervalMs = 30000 }) {
  const fetchFn = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  const nowFn = now || (() => new Date());
  let timer = null;
  let running = false;
  let currentRun = null;
  /** @type {Set<AbortController>} */
  const activeControllers = new Set();

  function buildText(notification) {
    const payload = notification.payload || {};
    let realName = null;
    if (config.privateDataKey && notification.studentId) {
      try {
        const row = db
          .prepare('SELECT real_name_enc FROM student_private WHERE student_id = ?')
          .get(notification.studentId);
        if (row && row.real_name_enc) {
          realName = decryptPrivateName(row.real_name_enc, config.privateDataKey, notification.studentId);
        }
      } catch {
        realName = null;
      }
    }
    const display = realName || payload.login || 'Ученик';
    const bank = payload.subtopicId ? content.banks.get(payload.subtopicId) : null;
    const topicTitle =
      bank && bank.meta && bank.meta.subtopicTitle ? bank.meta.subtopicTitle : String(payload.subtopicId || 'тема');
    const score = Number.isFinite(Number(payload.score)) ? Number(payload.score) : 0;
    const correct = Number.isFinite(Number(payload.correctAttempts)) ? Number(payload.correctAttempts) : 0;
    const total = Number.isFinite(Number(payload.totalAttempts)) ? Number(payload.totalAttempts) : 0;
    return `«${display}» завершил(а) тему «${topicTitle}»: ${score} из 100 (верных ${correct} из ${total}).`;
  }

  function processPending(limit = 20) {
    if (!config.telegram.enabled || !fetchFn) {
      return Promise.resolve({ processed: 0, sent: 0, failed: 0, disabled: true });
    }
    if (running) return Promise.resolve({ processed: 0, sent: 0, failed: 0, skipped: true });
    running = true;
    const run = (async () => {
      let sent = 0;
      let failed = 0;
      let processed = 0;
      try {
        const pending = repos.notifications.listPending(limit);
        for (const notification of pending) {
          processed += 1;
          try {
            const text = buildText(notification);
            const url = `https://api.telegram.org/bot${config.telegram.botToken}/sendMessage`;
            const controller = new AbortController();
            activeControllers.add(controller);
            const timeout = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
            if (typeof timeout.unref === 'function') timeout.unref();
            try {
              const response = await fetchFn(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  chat_id: config.telegram.adminChatId,
                  text,
                  disable_web_page_preview: true,
                }),
                signal: controller.signal,
              });
              let data = null;
              try {
                data = await response.json();
              } catch {
                data = null;
              }
              if (!response.ok || !data || data.ok !== true) {
                const err = new Error('telegram_send_failed');
                /** @type {any} */ (err).status = Number(response.status) || 0;
                throw err;
              }
              // Пока шла отправка, ученика могли удалить и отменить событие — не перезаписываем.
              const fresh = repos.notifications.getById(notification.id);
              if (!fresh || fresh.status !== 'pending') continue;
              const changes = repos.notifications.markSent(notification.id, nowFn().toISOString());
              if (changes === 1) {
                sent += 1;
                if (logger) {
                  logger.info(
                    { event: 'telegram_sent', notificationId: notification.id, type: notification.type, studentId: notification.studentId },
                    'Уведомление отправлено владельцу'
                  );
                }
              }
            } finally {
              clearTimeout(timeout);
              activeControllers.delete(controller);
            }
          } catch (err) {
            failed += 1;
            // Если запись уже удалена/статус изменён (например, ученик удалён) — не перезаписываем.
            const fresh = repos.notifications.getById(notification.id);
            if (!fresh || fresh.status !== 'pending') continue;
            const attempts = fresh.attempts + 1;
            const status = attempts >= MAX_ATTEMPTS ? 'failed' : 'pending';
            const statusCode = err && Number(/** @type {any} */ (err).status);
            const errorCode = statusCode ? `telegram_http_${statusCode}` : 'telegram_network_error';
            repos.notifications.markAttemptFailed(fresh.id, attempts, errorCode, status);
            if (logger) {
              logger.warn(
                {
                  event: 'telegram_send_failed',
                  notificationId: fresh.id,
                  type: fresh.type,
                  studentId: fresh.studentId,
                  attempts,
                  status,
                  errorCode,
                },
                'Не удалось отправить уведомление'
              );
            }
          }
        }
      } finally {
        running = false;
      }
      return { processed, sent, failed, disabled: false };
    })();
    currentRun = run;
    run
      .finally(() => {
        if (currentRun === run) currentRun = null;
      })
      .catch(() => {
        // ошибка уже обработана вызывающей стороной
      });
    return run;
  }

  function start() {
    if (!config.telegram.enabled || timer) return;
    timer = setInterval(() => {
      processPending().catch(() => {
        if (logger) logger.error({ event: 'telegram_worker_error' }, 'Ошибка воркера Telegram');
      });
    }, intervalMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  async function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    for (const controller of activeControllers) {
      try {
        controller.abort();
      } catch {
        // ignore
      }
    }
    if (currentRun) {
      try {
        await currentRun;
      } catch {
        // ignore
      }
    }
  }

  return {
    processPending,
    start,
    stop,
    isEnabled: Boolean(config.telegram.enabled),
    maxAttempts: MAX_ATTEMPTS,
  };
}

module.exports = { createTelegramWorker, MAX_ATTEMPTS };
