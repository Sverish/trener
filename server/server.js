'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { checkRootsAnswer } = require('./checker');

const ROOT_DIR = path.resolve(__dirname, '..');
const SITE_DIR = path.join(ROOT_DIR, 'site');
const DATA_DIR = path.join(SITE_DIR, 'data');
const PROGRESS_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, 'data');
const PROGRESS_FILE = path.join(PROGRESS_DIR, 'progress.json');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT) || 3000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
};

// ---------------------------------------------------------------------------
// Данные заданий
// ---------------------------------------------------------------------------

function listJsonFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const result = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...listJsonFiles(full));
    else if (entry.isFile() && entry.name.endsWith('.json')) result.push(full);
  }
  return result;
}

function loadTopicBank(subtopicId) {
  const files = listJsonFiles(DATA_DIR);
  for (const file of files) {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    if (!data || !Array.isArray(data.tasks)) continue;
    const tasks = data.tasks.filter((t) => t.subtopicId === subtopicId);
    if (tasks.length === 0) continue;
    return {
      meta: {
        sectionId: data.sectionId,
        sectionTitle: data.sectionTitle,
        topicId: data.topicId,
        topicTitle: data.topicTitle,
        subtopicId: data.subtopicId,
        subtopicTitle: data.subtopicTitle,
        subtopicParagraphRef: data.subtopicParagraphRef,
      },
      tasks,
    };
  }
  return null;
}

function publicTask(task) {
  return {
    id: task.id,
    statement: task.statement,
    difficulty: task.difficulty || 'basic',
    hint: task.hint || '',
  };
}

function countTasksForSubtopic(subtopicId, dataFile) {
  try {
    if (!dataFile) return 0;
    const target = path.resolve(DATA_DIR, dataFile);
    if (!target.startsWith(DATA_DIR + path.sep)) return 0;
    const data = JSON.parse(fs.readFileSync(target, 'utf8'));
    if (!data || !Array.isArray(data.tasks)) return 0;
    return data.tasks.filter((t) => t.subtopicId === subtopicId).length;
  } catch {
    return 0;
  }
}

function loadCatalog() {
  const catalogFile = path.join(DATA_DIR, 'catalog.json');
  let catalog;
  try {
    catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
  } catch {
    return { schemaVersion: '1.0', subjects: [] };
  }
  const subjects = Array.isArray(catalog.subjects) ? catalog.subjects : [];
  for (const subject of subjects) {
    for (const course of subject.courses || []) {
      for (const grade of course.grades || []) {
        for (const section of grade.sections || []) {
          for (const topic of section.topics || []) {
            for (const subtopic of topic.subtopics || []) {
              subtopic.taskCount = countTasksForSubtopic(subtopic.id, subtopic.dataFile);
            }
          }
        }
      }
    }
  }
  return { schemaVersion: catalog.schemaVersion || '1.0', subjects };
}

// ---------------------------------------------------------------------------
// Прогресс (для чернового MVP — один общий ученик, файл JSON)
// ---------------------------------------------------------------------------

function loadProgress() {
  try {
    const raw = fs.readFileSync(PROGRESS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && parsed.students && typeof parsed.students === 'object') return parsed;
  } catch {
    // файла ещё нет или он повреждён — начинаем с чистого прогресса
  }
  return { schemaVersion: 1, students: {} };
}

function saveProgress(progress) {
  fs.mkdirSync(PROGRESS_DIR, { recursive: true });
  const tmp = `${PROGRESS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(progress, null, 2), 'utf8');
  fs.renameSync(tmp, PROGRESS_FILE);
}

function getAttempts(progress, subtopicId) {
  const student = progress.students.default || { attempts: [] };
  return (student.attempts || []).filter((a) => a.subtopicId === subtopicId);
}

function computeProgress(tasks, attempts) {
  const byTask = {};
  for (const task of tasks) {
    byTask[task.id] = { attempts: 0, correct: 0, lastCorrect: null };
  }
  for (const attempt of attempts) {
    if (!byTask[attempt.taskId]) {
      byTask[attempt.taskId] = { attempts: 0, correct: 0, lastCorrect: null };
    }
    byTask[attempt.taskId].attempts += 1;
    if (attempt.correct) byTask[attempt.taskId].correct += 1;
    byTask[attempt.taskId].lastCorrect = Boolean(attempt.correct);
  }

  const totalAttempts = attempts.length;
  const correctAttempts = attempts.filter((a) => a.correct).length;
  const score = totalAttempts ? Math.round((correctAttempts / totalAttempts) * 100) : 0;
  const tasksSolved = Object.values(byTask).filter((x) => x.attempts > 0).length;
  const tasksCorrect = Object.values(byTask).filter((x) => x.correct > 0).length;

  return {
    stats: {
      score,
      totalAttempts,
      correctAttempts,
      tasksInBank: tasks.length,
      tasksSolved,
      tasksCorrect,
    },
    progress: byTask,
  };
}

// Последний ответ ученика по каждому заданию (для показа в поле при возврате к заданию).
function computeLastAnswers(tasks, attempts) {
  const result = {};
  for (const attempt of attempts) {
    if (typeof attempt.answer === 'string') result[attempt.taskId] = attempt.answer;
  }
  return result;
}

// ---------------------------------------------------------------------------
// HTTP-утилиты
// ---------------------------------------------------------------------------

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, limitBytes = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > limitBytes) {
        tooLarge = true;
        reject(Object.assign(new Error('Слишком большой запрос'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return;
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Некорректный JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let relative;
  try {
    relative = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }
  relative = relative.replace(/\\/g, '/');
  if (relative === '/' || relative === '') relative = '/index.html';

  // Данные банка заданий (с ответами и решениями) отдаются только через API:
  // напрямую статикой /data/** не отдаём, чтобы ответы нельзя было подсмотреть.
  if (relative === '/data' || relative.startsWith('/data/')) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const target = path.normalize(path.join(SITE_DIR, relative));
  if (!target.startsWith(SITE_DIR + path.sep) && target !== SITE_DIR) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.stat(target, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'no-cache',
    });
    fs.createReadStream(target).pipe(res);
  });
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

function methodNotAllowed(res) {
  return sendJson(res, 405, { error: 'Метод не поддерживается' });
}

async function handleApi(req, res, url) {
  const { pathname } = url;

  if (pathname === '/api/health') {
    if (req.method !== 'GET') return methodNotAllowed(res);
    return sendJson(res, 200, { ok: true, service: 'trener', time: new Date().toISOString() });
  }

  if (pathname === '/api/catalog') {
    if (req.method !== 'GET') return methodNotAllowed(res);
    return sendJson(res, 200, loadCatalog());
  }

  if (pathname.startsWith('/api/last-answers/')) {
    if (req.method !== 'GET') return methodNotAllowed(res);
    const subtopicId = decodeURIComponent(pathname.slice('/api/last-answers/'.length));
    const bank = loadTopicBank(subtopicId);
    if (!bank) return sendJson(res, 404, { error: 'Тема не найдена' });
    const progress = loadProgress();
    const attempts = getAttempts(progress, subtopicId);
    return sendJson(res, 200, { lastAnswers: computeLastAnswers(bank.tasks, attempts) });
  }

  if (pathname.startsWith('/api/topics/')) {
    if (req.method !== 'GET') return methodNotAllowed(res);
    const subtopicId = decodeURIComponent(pathname.slice('/api/topics/'.length));
    const bank = loadTopicBank(subtopicId);
    if (!bank) {
      return sendJson(res, 404, { error: 'Тема не найдена или банк заданий ещё не наполнен' });
    }
    const progress = loadProgress();
    const attempts = getAttempts(progress, subtopicId);
    const { stats, progress: byTask } = computeProgress(bank.tasks, attempts);
    return sendJson(res, 200, {
      topic: bank.meta,
      stats,
      progress: byTask,
      tasks: bank.tasks.map(publicTask),
    });
  }

  if (pathname === '/api/answer') {
    if (req.method !== 'POST') return methodNotAllowed(res);
    const body = await readJsonBody(req);
    const subtopicId = String(body.subtopicId || '').trim();
    const taskId = String(body.taskId || '').trim();
    const answer = typeof body.answer === 'string' ? body.answer : '';
    if (!subtopicId || !taskId) {
      return sendJson(res, 400, { error: 'Нужны subtopicId и taskId' });
    }
    const bank = loadTopicBank(subtopicId);
    if (!bank) return sendJson(res, 404, { error: 'Тема не найдена' });
    const task = bank.tasks.find((t) => t.id === taskId);
    if (!task) return sendJson(res, 404, { error: 'Задание не найдено' });

    let check;
    try {
      if (task.answer_rule === 'roots') {
        check = checkRootsAnswer(answer, task.answer);
      } else {
        return sendJson(res, 500, { error: `Неподдерживаемое правило проверки: ${task.answer_rule}` });
      }
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }

    const progress = loadProgress();
    if (!progress.students.default) progress.students.default = { attempts: [] };
    if (!Array.isArray(progress.students.default.attempts)) progress.students.default.attempts = [];
    const attempt = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      subtopicId,
      taskId,
      answer: String(answer).slice(0, 300),
      correct: Boolean(check.correct),
      at: new Date().toISOString(),
    };
    progress.students.default.attempts.push(attempt);
    saveProgress(progress);

    const attempts = getAttempts(progress, subtopicId);
    const { stats, progress: byTask } = computeProgress(bank.tasks, attempts);

    return sendJson(res, 200, {
      taskId,
      correct: Boolean(check.correct),
      reason: check.reason || null,
      correctAnswer: task.answer_display,
      solution: task.solution,
      hint: task.hint || '',
      stats,
      progress: byTask,
    });
  }

  if (pathname === '/api/reset') {
    if (req.method !== 'POST') return methodNotAllowed(res);
    const body = await readJsonBody(req);
    const subtopicId = String(body.subtopicId || '').trim();
    if (!subtopicId) return sendJson(res, 400, { error: 'Нужен subtopicId' });
    const bank = loadTopicBank(subtopicId);
    if (!bank) return sendJson(res, 404, { error: 'Тема не найдена' });

    const progress = loadProgress();
    if (progress.students.default && Array.isArray(progress.students.default.attempts)) {
      progress.students.default.attempts = progress.students.default.attempts.filter(
        (a) => a.subtopicId !== subtopicId
      );
      saveProgress(progress);
    }
    const { stats, progress: byTask } = computeProgress(bank.tasks, []);
    return sendJson(res, 200, { ok: true, stats, progress: byTask });
  }

  return sendJson(res, 404, { error: 'Неизвестный API-маршрут' });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method not allowed');
      return;
    }
    serveStatic(req, res, url.pathname);
  } catch (err) {
    const status = err.status || (err instanceof URIError ? 400 : 500);
    if (!res.headersSent) sendJson(res, status, { error: err.message || 'Внутренняя ошибка сервера' });
    else res.end();
  }
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`Тренажёр запущен: http://localhost:${PORT} (${HOST}:${PORT})`);
    console.log(`Файл прогресса: ${PROGRESS_FILE}`);
  });
}

module.exports = { server, checkRootsAnswer };
