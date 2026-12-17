'use strict';

/**
 * Сценарий UI-проверки в реальном браузере (Chromium через Playwright), этап C.
 * Проверяет гостевой режим (без сохранения), окно входа, итоговое окно,
 * отсутствие XSS/внешних запросов/ошибок консоли.
 *
 * Запуск (нужен установленный пакет playwright и браузер Chromium):
 *   npm i -D playwright && npx playwright install chromium
 *   node tests/qa/browser-scenario.playwright.js
 * Переменные: BASE_URL (по умолчанию http://127.0.0.1:3000),
 * TRENER_TEST_KEY — необязательный ключ тестового ученика для проверки входа/сохранения,
 * E2E_OWNER_LOGIN/E2E_OWNER_PASSWORD — владелец для полного сценария (вход → админка → ученик).
 *
 * Если playwright не установлен, скрипт печатает SKIP и завершается с кодом 0.
 */

const { SUBTOPIC_ID } = require('./helpers');

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3000';
const TEST_KEY = process.env.TRENER_TEST_KEY || '';
const OWNER_LOGIN = process.env.E2E_OWNER_LOGIN || '';
const OWNER_PASSWORD = process.env.E2E_OWNER_PASSWORD || '';

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  if (process.env.REQUIRE_PLAYWRIGHT === '1') {
    console.error('ОШИБКА: пакет playwright не установлен (нужен для E2E).');
    process.exit(1);
  }
  console.log('SKIP: пакет playwright не установлен (см. комментарий в начале файла).');
  process.exit(0);
}

function assert(condition, message) {
  if (!condition) throw new Error(`ПРОВАЛ: ${message}`);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  const externalRequests = [];
  let expected401Resolve = null;
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    // Ожидаемая проверка неверного подтверждения удаления даёт ровно один 401 от API.
    if (expected401Resolve && m.text().includes('401')) {
      const resolve = expected401Resolve;
      expected401Resolve = null;
      resolve();
      return;
    }
    errors.push(`console: ${m.text()}`);
  });
  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith(BASE_URL) && !url.startsWith('data:')) externalRequests.push(url);
  });

  const text = async (sel) => ((await page.locator(sel).textContent()) || '').trim();

  try {
    await page.goto(`${BASE_URL}/#/topic/${encodeURIComponent(SUBTOPIC_ID)}`);
    await page.waitForSelector('#taskView:not([hidden])');

    // 1. Гостевой режим: плашка и первое задание
    assert(await page.locator('#guestNotice').isVisible(), 'гостевая плашка видна');
    assert((await text('#taskNumber')) === '№ 1 из 15', 'счётчик задания');
    assert((await text('#statement')) === 'Решите уравнение: 3x² − 27 = 0', 'условие задания 1');

    // 2. Пустой ответ не отправляется
    await page.click('#checkBtn');
    assert(!(await page.locator('#feedback').isVisible()), 'пустой ответ не показывает фидбек');
    assert((await page.getAttribute('#answerInput', 'aria-invalid')) === 'true', 'aria-invalid у пустого ответа');

    // 3. Мусорный ответ + XSS-попытка: показывается только «Неверно», без ответа/решения
    await page.fill('#answerInput', '<img src=x onerror="window.__xss=1">');
    await page.click('#checkBtn');
    await page.waitForSelector('#feedback:not([hidden])');
    assert((await text('#feedbackTitle')) === 'Неверно', 'неверный ответ');
    assert((await page.evaluate(() => window.__xss || null)) === null, 'XSS не выполнился');
    assert((await page.locator('#taskView img').count()) === 0, 'HTML из ответа не вставлен');
    assert(!/Правильный ответ|Решение/.test(await text('#taskView')), 'нет правильного ответа/решения');
    assert((await text('#topicProgress')) === 'Пройдено: 1 из 15', 'гостевой прогресс 1/15');

    // 4. Верный ответ на второе задание
    await page.click('#nextBtn');
    assert((await text('#taskNumber')) === '№ 2 из 15', 'переход к заданию 2');
    await page.fill('#answerInput', '0,5; -0,5');
    await page.click('#checkBtn');
    await page.waitForSelector('#feedback:not([hidden])');
    assert((await text('#feedbackTitle')) === 'Верно!', 'верный ответ');
    assert((await text('#topicProgress')) === 'Пройдено: 2 из 15', 'гостевой прогресс 2/15');

    // 5. Добиваем остальные задания неверными ответами: итоговое окно открывается само
    for (let i = 3; i <= 15; i++) {
      await page.click('#nextBtn');
      await page.fill('#answerInput', '0');
      await page.click('#checkBtn');
      await page.waitForSelector('#feedback:not([hidden])');
    }
    await page.waitForSelector('#resultModal:not([hidden])', { timeout: 5000 });
    assert((await text('#modalScoreValue')).length > 0, 'итоговое окно с баллами открылось');
    await page.click('#modalCloseBtn');

    // 6. Вход с клавиатуры в окне входа не перехватывается «Следующим заданием»
    await page.click('#loginBtn');
    await page.waitForSelector('#loginModal:not([hidden])');
    await page.focus('#keyInput');
    await page.press('#keyInput', 'Enter');
    await page.waitForSelector('#loginError:not([hidden])');
    assert(await page.locator('#loginModal').isVisible(), 'окно входа осталось открытым');
    await page.keyboard.press('Escape');
    assert(await page.locator('#loginModal').isHidden(), 'Escape закрывает окно входа');

    // 7. Гостевой прогресс сбрасывается при перезагрузке (на сервере не хранится)
    await page.reload();
    await page.waitForSelector('#taskView:not([hidden])');
    assert((await text('#topicProgress')) === 'Пройдено: 0 из 15', 'гостевой прогресс не сохраняется после перезагрузки');

    // 8. Опционально: вход по ключу и сохранение прогресса
    if (TEST_KEY) {
      await page.click('#loginBtn');
      await page.fill('#keyInput', TEST_KEY);
      await page.press('#keyInput', 'Enter');
      await page.waitForSelector('#guestNotice[hidden]');
      assert((await text('#userBadge')) !== '', 'бейдж пользователя показан');
      await page.fill('#answerInput', '-3; 3');
      await page.click('#checkBtn');
      await page.waitForSelector('#feedback:not([hidden])');
      assert((await text('#topicProgress')) === 'Пройдено: 1 из 15', 'прогресс ученика 1/15');
      await page.reload();
      await page.waitForSelector('#taskView:not([hidden])');
      assert((await text('#topicProgress')) === 'Пройдено: 1 из 15', 'прогресс ученика сохранился');
      await page.click('#logoutBtn');
      await page.waitForSelector('#guestNotice:not([hidden])');
    }

    // 8b. Полный сценарий владельца: вход → создание ученика → ключ один раз → вход ученика.
    if (OWNER_LOGIN && OWNER_PASSWORD) {
      await page.click('#loginBtn');
      await page.waitForSelector('#loginModal:not([hidden])');
      assert(await page.locator('#keyLoginForm').isVisible(), 'по умолчанию показан вход ученика');
      assert(await page.locator('#adminLoginForm').isHidden(), 'вход владельца скрыт по умолчанию');
      await page.click('#ownerLoginToggleBtn');
      await page.waitForSelector('#adminLoginForm:not([hidden])');
      await page.fill('#loginInput', OWNER_LOGIN);
      await page.fill('#loginPassword', OWNER_PASSWORD);
      await page.click('#adminLoginBtn');
      await page.waitForSelector('#userBadge:not([hidden])');
      assert((await text('#userBadge')).includes(OWNER_LOGIN), 'бейдж владельца');
      await page.click('#adminBtn');
      await page.waitForSelector('#adminView:not([hidden])');

      await page.fill('#adminRealName', 'E2E Ученик');
      await page.click('#adminCreateBtn');
      await page.waitForSelector('#adminCreateResult:not([hidden])');
      const createdLogin = await text('#adminNewLogin');
      const createdKey = await text('#adminNewKey');
      assert(/^u-[a-z0-9]{8}$/.test(createdLogin), 'логин ученика сгенерирован');
      assert(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){5}$/.test(createdKey), 'ключ ученика сгенерирован');
      assert((await page.locator('.admin-item').first().textContent()).includes('E2E Ученик'), 'имя ученика в списке');

      // Ключ показывается один раз: уход и возврат в админку очищают его из DOM.
      await page.evaluate(() => {
        window.location.hash = '#/';
      });
      await page.waitForSelector('#catalogView:not([hidden])');
      await page.evaluate(() => {
        window.location.hash = '#/admin';
      });
      await page.waitForSelector('#adminView:not([hidden])');
      assert(await page.locator('#adminCreateResult').isHidden(), 'ключ не показывается повторно');
      assert((await text('#adminNewKey')) === '', 'поле ключа очищено');

      await page.click('#logoutBtn');
      await page.waitForSelector('#loginBtn:not([hidden])');

      await page.click('#loginBtn');
      await page.waitForSelector('#keyLoginForm:not([hidden])');
      await page.fill('#keyInput', createdKey);
      await page.click('#keyLoginBtn');
      await page.waitForSelector('#userBadge:not([hidden])');
      assert((await text('#userBadge')) === createdLogin, 'бейдж ученика');
      await page.goto(`${BASE_URL}/#/topic/${encodeURIComponent(SUBTOPIC_ID)}`);
      await page.waitForSelector('#taskView:not([hidden])');
      await page.fill('#answerInput', '-3; 3');
      await page.click('#checkBtn');
      await page.waitForSelector('#feedback:not([hidden])');
      assert((await text('#feedbackTitle')) === 'Верно!', 'ответ ученика принят');
      assert((await text('#topicProgress')) === 'Пройдено: 1 из 15', 'прогресс ученика 1/15');
      await page.reload();
      await page.waitForSelector('#taskView:not([hidden])');
      assert((await text('#topicProgress')) === 'Пройдено: 1 из 15', 'прогресс ученика сохранился');

      // Удаление собственного аккаунта из интерфейса: неверный ключ → ошибка, Escape, затем верный ключ.
      await page.click('#deleteAccountBtn');
      await page.waitForSelector('#deleteAccountModal:not([hidden])');
      await page.fill('#deleteAccountInput', 'WRONG-KEY-0000-0000-0000-0000');
      const expected401 = new Promise((resolve) => {
        expected401Resolve = resolve;
      });
      await page.click('#deleteAccountConfirmBtn');
      await page.waitForSelector('#deleteAccountError:not([hidden])');
      await Promise.race([expected401, page.waitForTimeout(2000)]);
      if (expected401Resolve) {
        expected401Resolve = null;
        errors.push('console: ожидаемая ошибка 401 не появилась в консоли');
      }
      assert((await page.inputValue('#deleteAccountInput')) === '', 'поле подтверждения очищено после ошибки');
      await page.keyboard.press('Escape');
      await page.waitForSelector('#deleteAccountModal', { state: 'hidden' });
      await page.click('#deleteAccountBtn');
      await page.waitForSelector('#deleteAccountModal:not([hidden])');
      await page.fill('#deleteAccountInput', createdKey);
      await page.click('#deleteAccountConfirmBtn');
      await page.waitForSelector('#loginBtn:not([hidden])');
      assert(await page.locator('#deleteAccountModal').isHidden(), 'окно удаления закрылось');
      assert(await page.locator('#deleteAccountBtn').isHidden(), 'кнопка удаления скрыта после выхода');

      // Страница политики доступна и открывается без ошибок.
      await page.goto(`${BASE_URL}/privacy.html`);
      await page.waitForSelector('.policy-page');
      assert((await text('.policy-page h1')).includes('Политика обработки'), 'страница политики открывается');
      await page.goto(`${BASE_URL}/#/topic/${encodeURIComponent(SUBTOPIC_ID)}`);
      await page.waitForSelector('#taskView:not([hidden])');
    }

    // 9. Мобильная вёрстка без горизонтальной прокрутки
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
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exitCode = 1;
});
