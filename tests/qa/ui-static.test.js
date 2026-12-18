'use strict';

/**
 * Статические проверки фронтенда (без браузера): офлайн-ресурсы, связность DOM,
 * безопасная отрисовка данных, базовые требования доступности.
 * Запуск: node --test tests/qa/ui-static.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, loadBank, SUBTOPIC_ID } = require('./helpers');

const INDEX_PATH = path.join(ROOT, 'site', 'index.html');
const CSS_PATH = path.join(ROOT, 'site', 'css', 'styles.css');
const APP_PATH = path.join(ROOT, 'site', 'js', 'app.js');

const indexHtml = fs.readFileSync(INDEX_PATH, 'utf8');
const css = fs.readFileSync(CSS_PATH, 'utf8');
const appJs = fs.readFileSync(APP_PATH, 'utf8');

function stripDataUris(text) {
  // Заменяем data-URI (в т.ч. содержащие кавычки внутри значения атрибута) на пустышку.
  return text
    .replace(/="data:[^"]*"/g, '="data:"')
    .replace(/data:[^"')\s]+/g, '');
}

test('офлайн: index.html/css/app.js не ссылаются на внешние CDN и ресурсы', () => {
  const htmlNoData = stripDataUris(indexHtml);
  assert.ok(!/https?:\/\//i.test(htmlNoData), 'в index.html нет внешних URL (кроме xmlns в data-URI)');
  assert.ok(!/<script[^>]+src\s*=\s*["']\/\//i.test(indexHtml), 'нет protocol-relative script');
  assert.ok(!/<link[^>]+href\s*=\s*["']\/\//i.test(indexHtml), 'нет protocol-relative link');

  assert.ok(!/@import/i.test(css), 'в CSS нет @import');
  assert.ok(!/url\(\s*['"]?https?:/i.test(css), 'в CSS нет внешних url()');
  assert.ok(!/https?:\/\//i.test(css), 'в CSS нет внешних URL');

  assert.ok(!/https?:\/\//i.test(appJs), 'в app.js нет внешних URL');
  assert.ok(!/fetch\(\s*['"`]https?:/i.test(appJs), 'fetch только к относительным адресам');
  assert.ok(!/XMLHttpRequest|sendBeacon|new WebSocket/i.test(appJs), 'нет сторонних каналов отправки данных');
  const fetchTargets = [...appJs.matchAll(/\bapi\(\s*[`'"]([^`'"]+)/g)].map((m) => m[1]);
  assert.ok(fetchTargets.length >= 3, 'найдены вызовы api()');
  for (const target of fetchTargets) {
    assert.ok(target.startsWith('/api/'), `api() вызывается только к /api/*, найдено: ${target}`);
  }
});

test('index.html подключает только локальные стили и скрипты (плюс data-URI favicon)', () => {
  const links = [...indexHtml.matchAll(/<link[^>]+href="([^"]+)"/g)].map((m) => m[1]);
  const scripts = [...indexHtml.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
  const externalLinks = links.filter((href) => !href.startsWith('data:'));
  const dataLinks = links.filter((href) => href.startsWith('data:'));
  assert.deepEqual(externalLinks, ['/css/styles.css']);
  assert.ok(dataLinks.every((href) => href.startsWith('data:image/svg+xml')), 'data-URI только для встроенной иконки');
  assert.deepEqual(scripts, ['/js/app.js']);
});

test('все id, которые ищет app.js через getElementById, есть в index.html', () => {
  const idsInHtml = new Set([...indexHtml.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const idsInJs = [...appJs.matchAll(/getElementById\(\s*'([^']+)'\s*\)/g)].map((m) => m[1]);
  assert.ok(idsInJs.length >= 20, 'app.js использует getElementById');
  const missing = idsInJs.filter((id) => !idsInHtml.has(id));
  assert.deepEqual(missing, [], `в index.html нет элементов: ${missing.join(', ')}`);
});

test('SUBTOPIC_ID в app.js соответствует банку заданий', () => {
  const bank = loadBank();
  const match = appJs.match(/const SUBTOPIC_ID = '([^']+)'/);
  assert.ok(match, 'в app.js задан SUBTOPIC_ID');
  assert.equal(match[1], bank.subtopicId);
  assert.equal(match[1], SUBTOPIC_ID);
});

test('безопасная отрисовка: app.js не пишет данные в innerHTML (только очистка)', () => {
  const assignments = [...appJs.matchAll(/\.innerHTML\s*=\s*([^;]+);/g)].map((m) => m[1].trim());
  const unsafe = assignments.filter((value) => value !== "''" && value !== '""' && value !== '``');
  assert.deepEqual(unsafe, [], `найдены небезопасные присваивания innerHTML: ${unsafe.join(' | ')}`);
  // Условие и подсказка выводятся через textContent; после ответа показывается только «Верно!/Неверно»,
  // без правильного ответа и решения.
  assert.match(appJs, /els\.statement\.textContent\s*=\s*task\.statement/);
  assert.match(appJs, /els\.hintBox\.textContent\s*=\s*task\.hint/);
  assert.ok(!/result\.solution/.test(appJs), 'решение не выводится после ответа');
  assert.ok(!/result\.correctAnswer/.test(appJs), 'правильный ответ не выводится после ответа');
  // Новые пользовательские данные (логин, ошибки входа, фидбек) тоже только через textContent.
  assert.match(appJs, /els\.userBadge\.textContent\s*=/);
  assert.match(appJs, /els\.loginError\.textContent\s*=/);
  assert.match(appJs, /els\.feedbackTitle\.textContent\s*=/);
  assert.match(appJs, /els\.errorText\.textContent\s*=/);
  // Кабинет владельца: ключ/имя/логин только через textContent, DOM очищается при выходе/уходе.
  assert.match(appJs, /els\.adminNewKey\.textContent\s*=/);
  assert.match(appJs, /els\.adminNewLogin\.textContent\s*=/);
  assert.match(appJs, /els\.adminError\.textContent\s*=/);
  assert.match(appJs, /makeAdminButton\('Переименовать'/);
  assert.match(appJs, /window\.prompt\('Новое имя ученика'/);
  assert.match(appJs, /els\.deleteAccountError\.textContent\s*=/);
  assert.match(appJs, /els\.deleteAccountHint\.textContent\s*=/);
  assert.match(appJs, /function resetAdminView\(\)/);
  assert.match(
    appJs,
    /resetAdminView\(\);\s*\n\s*closeDeleteAccountModal\(\);\s*\n\s*try \{\s*\n\s*await api\('\/api\/v1\/auth\/logout'/
  );
});

test('базовая доступность и семантика index.html', () => {
  assert.match(indexHtml, /<html lang="ru">/);
  assert.match(indexHtml, /<meta name="viewport" content="width=device-width, initial-scale=1"/);
  assert.match(indexHtml, /<meta charset="utf-8"/);
  assert.match(indexHtml, /<title>[^<]*Тренажёр[^<]*<\/title>/);
  assert.match(indexHtml, /<h1 id="statement"/);
  assert.match(indexHtml, /<label for="answerInput"/);
  assert.match(indexHtml, /id="answerInput"/);
  assert.match(indexHtml, /aria-live="polite"/);
  assert.match(indexHtml, /aria-label="Результат"/);
  // У кнопок явно задан type, чтобы не отправлять форму случайно.
  const buttons = [...indexHtml.matchAll(/<button\b[^>]*>/g)].map((m) => m[0]);
  assert.ok(buttons.length >= 5);
  for (const btn of buttons) {
    assert.match(btn, /\btype="(button|submit)"/, `у кнопки не задан type: ${btn}`);
  }
  // Формы входа не должны отправлять ключ/пароль через GET в URL при отключённом JS.
  assert.match(indexHtml, /<form id="keyLoginForm"[^>]*method="post"/);
  assert.match(indexHtml, /<form id="adminLoginForm"[^>]*method="post"[^>]*hidden/);
  assert.match(indexHtml, /<form id="adminCreateForm"[^>]*method="post"/);
  assert.match(indexHtml, /Логин ученика \(псевдоним в кабинете владельца\)/);
  assert.match(indexHtml, /Ключ доступа для входа ученика/);
  assert.ok(!/Логин для входа/.test(indexHtml), 'логин ученика не должен называться логином для входа');
  assert.match(indexHtml, /<form id="deleteAccountForm"[^>]*method="post"/);
  assert.match(indexHtml, /id="ownerLoginToggleBtn"[^>]*type="button"/);
  assert.ok(!indexHtml.includes('Ученик входит по личному ключу'), 'подпись про вход ученика/владельца убрана');
});

test('в репозитории нет секретов и реальных данных; server/data исключён из git', () => {
  const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  assert.ok(gitignore.includes('server/data/'), '.gitignore содержит server/data/');
  assert.ok(/^\.env$/m.test(gitignore), '.gitignore игнорирует .env');
  assert.ok(gitignore.includes('!.env.example'), '.env.example не игнорируется');

  // Поле ввода пароля/его id в форме входа — не секрет; ищем реальные секреты и их литералы.
  const secretRe = /(api[_-]?key|client[_-]?secret|(?:password|passwd)\s*[:=]\s*['"][^'"]{6,}['"]|BEGIN [A-Z ]*PRIVATE KEY|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})/i;
  const files = [
    path.join(ROOT, 'site', 'index.html'),
    path.join(ROOT, 'site', 'privacy.html'),
    path.join(ROOT, 'site', 'consent.html'),
    path.join(ROOT, 'site', 'css', 'styles.css'),
    path.join(ROOT, 'site', 'js', 'app.js'),
    path.join(ROOT, 'server', 'server.js'),
    path.join(ROOT, 'server', 'checker.js'),
    path.join(ROOT, 'server', 'routes', 'admin.js'),
    path.join(ROOT, 'server', 'notifications', 'telegram.js'),
    path.join(ROOT, 'server', 'security', 'private-data.js'),
    path.join(ROOT, 'scripts', 'retention.js'),
    path.join(ROOT, 'tests', 'qa', 'e2e-runner.js'),
    path.join(ROOT, 'package.json'),
    path.join(ROOT, 'README.md'),
  ];
  const hits = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    const m = text.match(secretRe);
    if (m) hits.push(`${path.relative(ROOT, file)}: ${m[0]}`);
  }
  assert.deepEqual(hits, [], `похоже на секреты: ${hits.join('; ')}`);

  // В сервере и checker нет исходящих запросов на внешние хосты (локальные URL и шаблоны допустимы).
  for (const file of [path.join(ROOT, 'server', 'server.js'), path.join(ROOT, 'server', 'checker.js')]) {
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(!/https?:\/\/(?!localhost|127\.0\.0\.1|\$\{)/i.test(text), `внешний URL в ${path.relative(ROOT, file)}`);
    assert.ok(!/\b(https?\.request|https?\.get|fetch)\s*\(/.test(text), `исходящие HTTP-запросы в ${path.relative(ROOT, file)} не используются`);
  }
});

test('адаптивность: в CSS есть медиазапросы для планшета и телефона', () => {
  assert.match(css, /@media \(max-width: 880px\)/);
  assert.match(css, /@media \(max-width: 560px\)/);
  assert.match(css, /\[hidden\]\s*\{[^}]*display:\s*none\s*!important/);
});
