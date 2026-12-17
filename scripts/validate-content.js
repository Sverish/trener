// @ts-check
'use strict';

/**
 * Строгая валидация контента: catalog.json + банки заданий.
 * Запуск: npm run validate:content
 */
const path = require('node:path');
const { loadContent } = require('../server/content');

try {
  const content = loadContent({ siteDir: path.join(__dirname, '..', 'site') });
  let totalTasks = 0;
  for (const bank of content.banks.values()) totalTasks += bank.tasks.length;
  console.log(`Контент валиден: подтем в каталоге — ${content.subtopics.size}, банков — ${content.banks.size}, заданий — ${totalTasks}.`);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
