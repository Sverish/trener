// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');

/** JSON-хранилище прогресса старого API (только dev/test, до этапа C). */
function createLegacyStore(dataDir) {
  const progressFile = path.join(dataDir, 'progress.json');

  function loadProgress() {
    try {
      const raw = fs.readFileSync(progressFile, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && parsed.students && typeof parsed.students === 'object') return parsed;
    } catch {
      // файла ещё нет или он повреждён — начинаем с чистого прогресса
    }
    return { schemaVersion: 1, students: {} };
  }

  function saveProgress(progress) {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = `${progressFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(progress, null, 2), 'utf8');
    fs.renameSync(tmp, progressFile);
  }

  function getAttempts(progress, subtopicId) {
    const student = progress.students.default || { attempts: [] };
    return (student.attempts || []).filter((a) => a.subtopicId === subtopicId);
  }

  return { progressFile, loadProgress, saveProgress, getAttempts };
}

module.exports = { createLegacyStore };
