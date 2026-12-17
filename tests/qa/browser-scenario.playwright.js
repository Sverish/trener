'use strict';

/**
 * Сценарий UI-проверки в реальном браузере (Chromium через Playwright).
 *
 * В QA-сессии 2026-12-17 сценарий выполнен через браузерные MCP-инструменты
 * (Playwright): ошибок консоли нет, внешних запросов нет, все шаги ниже прошли.
 *
 * Запуск (нужен установленный пакет playwright и браузер Chromium):
 *   npm i -D playwright && npx playwright install chromium
 *   node tests/qa/browser-scenario.playwright.js
 * Адрес сервера можно переопределить: set BASE_URL=http://127.0.0.1:3000
 *
 * Если playwright не установлен, скрипт печатает SKIP и завершается с кодом 0.
 * В начале и в конце сценарий сбрасывает прогресс темы через API.
 * ВАЖНО: не запускайте одновременно с другими тестами на том же сервере.
 */

const { SUBTOPIC_ID } = require('./helpers');

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3000';

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.log('SKIP: пакет playwright не установлен (см. комментарий в начале файла).');
  process.exit(0);
}

function assert(condition, message) {
  if (!condition) throw new Error(`ПРОВАЛ: ${message}`);
}

async function resetProgress(request) {
  const res = await request.post(`${BASE_URL}/api/reset`, { data: { subtopicId: SUBTOPIC_ID } });
  assert(res.ok(), `reset: HTTP ${res.status()}`);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  const externalRequests = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith(BASE_URL) && !url.startsWith('data:')) externalRequests.push(url);
  });

  const text = async (sel) => ((await page.locator(sel).textContent()) || '').trim();

  try {
    await resetProgress(page.request);
    await page.goto(`${BASE_URL}/`);
    await page.waitForSelector('#taskView:not([hidden])');

    // 1. Первое задание
    assert((await text('#statement')) === 'Решите уравнение: 3x² − 27 = 0', 'условие задания 1');
    assert((await text('#taskNumber')) === '№ 1 из 15', 'счётчик задания');
    assert((await text('#scoreValue')) === '0', 'начальный балл 0');
    assert((await page.evaluate(() => document.activeElement.id)) === 'answerInput', 'фокус в поле ответа');

    // 2. Подсказка
    await page.click('#hintBtn');
    assert(await page.locator('#hintBox').isVisible(), 'подсказка видна');
    assert((await text('#hintBtn')) === 'Скрыть подсказку', 'текст кнопки подсказки');
    await page.click('#hintBtn');
    assert(!(await page.locator('#hintBox').isVisible()), 'подсказка скрыта');

    // 3. Пустой ответ не отправляется
    await page.click('#checkBtn');
    assert(!(await page.locator('#feedback').isVisible()), 'пустой ответ не показывает фидбек');
    assert((await page.getAttribute('#answerInput', 'aria-invalid')) === 'true', 'aria-invalid у пустого ответа');

    // 4. Мусорный ответ + XSS-попытка
    await page.fill('#answerInput', '<img src=x onerror="window.__xss=1">');
    await page.click('#checkBtn');
    await page.waitForSelector('#feedback:not([hidden])');
    assert((await text('#feedbackTitle')) === 'Неверно', 'неверный ответ');
    assert((await text('#feedbackAnswer')).includes('Не удалось распознать ответ'), 'сообщение о нераспознанном ответе');
    assert((await text('#feedbackAnswer')).includes('Правильный ответ: −3; 3'), 'показан правильный ответ');
    assert(await page.locator('#solutionBox').isVisible(), 'показано решение');
    assert((await page.evaluate(() => window.__xss || null)) === null, 'XSS не выполнился');
    assert((await page.locator('#feedback img').count()) === 0, 'HTML из ответа не вставлен');
    assert((await text('#scoreValue')) === '0', 'балл 0 после ошибки');
    assert((await text('#totalAttempts')) === '1', 'счётчик попыток 1');
    assert(await page.locator('#answerInput').isDisabled(), 'поле заблокировано после ответа');
    assert(await page.locator('#nextBtn').isVisible(), 'кнопка «Следующее задание» видна');
    assert((await page.evaluate(() => document.activeElement.id)) === 'nextBtn', 'фокус на «Следующее задание»');

    // 5. Следующее задание, верный ответ (десятичная запятая, обратный порядок)
    await page.click('#nextBtn');
    assert((await text('#taskNumber')) === '№ 2 из 15', 'переход к заданию 2');
    await page.fill('#answerInput', '0,5; -0,5');
    await page.click('#checkBtn');
    await page.waitForSelector('#feedback:not([hidden])');
    assert((await text('#feedbackTitle')) === 'Верно!', 'верный ответ');
    assert((await text('#feedbackAnswer')).includes('Корни: −0,5; 0,5'), 'показаны корни');
    assert((await text('#scoreValue')) === '50', 'балл 50 (1 из 2)');
    assert((await text('#tasksCorrect')) === '1 / 15', 'заданий решено верно 1 / 15');

    // 6. Задание 3: ответ 0 через Enter
    await page.click('#nextBtn');
    await page.fill('#answerInput', '0');
    await page.press('#answerInput', 'Enter');
    await page.waitForSelector('#feedback:not([hidden])');
    assert((await text('#feedbackTitle')) === 'Верно!', 'верный ответ 0');
    assert((await text('#scoreValue')) === '67', 'балл 67 (2 из 3)');

    // 7. Задание 4 без корней: число отклоняется, «нет корней» принимается
    await page.click('#nextBtn');
    await page.fill('#answerInput', '0');
    await page.click('#checkBtn');
    await page.waitForSelector('#feedback:not([hidden])');
    assert((await text('#feedbackTitle')) === 'Неверно', 'число для задания без корней отклонено');
    assert((await text('#feedbackAnswer')).includes('Правильный ответ: нет корней'), 'показан ответ «нет корней»');
    assert((await text('#scoreValue')) === '50', 'балл 50 (2 из 4)');

    // 8. Перезагрузка страницы — прогресс сохраняется
    await page.reload();
    await page.waitForSelector('#taskView:not([hidden])');
    assert((await text('#scoreValue')) === '50', 'балл сохранился после перезагрузки');
    assert((await text('#totalAttempts')) === '4', 'попытки сохранились после перезагрузки');

    // 9. Сброс прогресса (подтверждаем диалог)
    page.once('dialog', (d) => d.accept());
    await page.click('#resetBtn');
    await page.waitForFunction(() => document.querySelector('#totalAttempts').textContent === '0');
    assert((await text('#scoreValue')) === '0', 'балл 0 после сброса');
    assert((await text('#taskNumber')) === '№ 1 из 15', 'после сброса снова задание 1');
    assert(await page.locator('#feedback').isHidden(), 'после сброса фидбек скрыт');

    // 10. Мобильная вёрстка без горизонтальной прокрутки
    await page.setViewportSize({ width: 375, height: 667 });
    await page.reload();
    await page.waitForSelector('#taskView:not([hidden])');
    const overflow = await page.evaluate(() => ({
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    assert(overflow.scrollWidth <= overflow.innerWidth, `горизонтальная прокрутка на 375px: ${JSON.stringify(overflow)}`);

    assert(errors.length === 0, `ошибки консоли: ${errors.join(' | ')}`);
    assert(externalRequests.length === 0, `внешние запросы: ${externalRequests.join(', ')}`);
    console.log('Все UI-проверки в браузере пройдены.');
  } finally {
    try {
      await resetProgress(page.request);
    } catch {
      // ignore
    }
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exitCode = 1;
});
