// ID первой темы — запасной вариант для старых ссылок вида #/topic
const SUBTOPIC_ID = 'math-8-uravneniya-i-sistemy-t01-s01';

const els = {
  loading: document.getElementById('loadingState'),
  error: document.getElementById('errorState'),
  errorText: document.getElementById('errorText'),
  retryBtn: document.getElementById('retryBtn'),
  crumbRoot: document.getElementById('crumbRoot'),
  crumbSep: document.getElementById('crumbSep'),
  crumbCurrent: document.getElementById('crumbCurrent'),

  userBadge: document.getElementById('userBadge'),
  adminBtn: document.getElementById('adminBtn'),
  loginBtn: document.getElementById('loginBtn'),
  deleteAccountBtn: document.getElementById('deleteAccountBtn'),
  logoutBtn: document.getElementById('logoutBtn'),
  guestNotice: document.getElementById('guestNotice'),
  guestLoginBtn: document.getElementById('guestLoginBtn'),

  adminView: document.getElementById('adminView'),
  adminError: document.getElementById('adminError'),
  adminCreateForm: document.getElementById('adminCreateForm'),
  adminRealName: document.getElementById('adminRealName'),
  adminCreateBtn: document.getElementById('adminCreateBtn'),
  adminCreateResult: document.getElementById('adminCreateResult'),
  adminNewLogin: document.getElementById('adminNewLogin'),
  adminNewKey: document.getElementById('adminNewKey'),
  adminRefreshBtn: document.getElementById('adminRefreshBtn'),
  adminStudentsList: document.getElementById('adminStudentsList'),

  loginModal: document.getElementById('loginModal'),
  loginModalClose: document.getElementById('loginModalClose'),
  loginError: document.getElementById('loginError'),
  keyLoginForm: document.getElementById('keyLoginForm'),
  keyInput: document.getElementById('keyInput'),
  keyLoginBtn: document.getElementById('keyLoginBtn'),
  adminLoginForm: document.getElementById('adminLoginForm'),
  loginInput: document.getElementById('loginInput'),
  loginPassword: document.getElementById('loginPassword'),
  adminLoginBtn: document.getElementById('adminLoginBtn'),
  ownerLoginToggleBtn: document.getElementById('ownerLoginToggleBtn'),

  deleteAccountModal: document.getElementById('deleteAccountModal'),
  deleteAccountClose: document.getElementById('deleteAccountClose'),
  deleteAccountHint: document.getElementById('deleteAccountHint'),
  deleteAccountError: document.getElementById('deleteAccountError'),
  deleteAccountForm: document.getElementById('deleteAccountForm'),
  deleteAccountInput: document.getElementById('deleteAccountInput'),
  deleteAccountConfirmBtn: document.getElementById('deleteAccountConfirmBtn'),

  catalogView: document.getElementById('catalogView'),
  catalogList: document.getElementById('catalogList'),
  catalogFilters: document.getElementById('catalogFilters'),
  catalogSearch: document.getElementById('catalogSearch'),
  searchClearBtn: document.getElementById('searchClearBtn'),
  subjectTabs: document.getElementById('subjectTabs'),
  gradeTabs: document.getElementById('gradeTabs'),

  topicView: document.getElementById('topicView'),
  topicTitle: document.getElementById('topicTitle'),
  topicMeta: document.getElementById('topicMeta'),
  taskNavList: document.getElementById('taskNavList'),
  topicProgress: document.getElementById('topicProgress'),

  taskView: document.getElementById('taskView'),
  taskCounter: document.getElementById('taskCounter'),
  taskNumber: document.getElementById('taskNumber'),
  difficulty: document.getElementById('difficulty'),
  statement: document.getElementById('statement'),
  answerForm: document.getElementById('answerForm'),
  answerInput: document.getElementById('answerInput'),
  checkBtn: document.getElementById('checkBtn'),
  hintBtn: document.getElementById('hintBtn'),
  hintBox: document.getElementById('hintBox'),
  feedback: document.getElementById('feedback'),
  feedbackTitle: document.getElementById('feedbackTitle'),
  nextBtn: document.getElementById('nextBtn'),

  showResultBtn: document.getElementById('showResultBtn'),

  resultModal: document.getElementById('resultModal'),
  modalSubtitle: document.getElementById('modalSubtitle'),
  modalCloseBtn: document.getElementById('modalCloseBtn'),
  modalCloseBtnBottom: document.getElementById('modalCloseBtnBottom'),
  modalErrorsBtn: document.getElementById('modalErrorsBtn'),
  modalScoreRing: document.getElementById('modalScoreRing'),
  modalScoreValue: document.getElementById('modalScoreValue'),
  modalCorrect: document.getElementById('modalCorrect'),
  modalTotal: document.getElementById('modalTotal'),
  modalTaskList: document.getElementById('modalTaskList'),
};

const DIFFICULTY_LABELS = {
  basic: 'базовый',
  intermediate: 'повышенный',
  advanced: 'высокий',
};

const state = {
  catalog: null,
  selectedSubject: 'math',
  selectedGrade: 8,
  searchQuery: '',
  expandedSections: new Set(),
  expandedTopics: new Set(),
  expansionInitialized: false,
  route: { view: 'catalog', subtopicId: null },
  user: null,
  guestTopics: {},
  lastFocusLogin: null,
  lastFocusResult: null,
  lastFocusDelete: null,
  pendingResultModal: false,
  topic: null,
  tasks: [],
  progress: {},
  lastAnswers: {},
  stats: null,
  currentTaskId: null,
  answered: false,
  checking: false,
  lastAnsweredTaskId: null,
  modalTimer: null,
};

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  let data = null;
  try {
    data = await response.json();
  } catch {
    // ignore
  }
  if (!response.ok) {
    let message = `Ошибка сервера (${response.status})`;
    let code = null;
    if (data && data.error) {
      if (typeof data.error === 'string') {
        message = data.error;
      } else if (typeof data.error === 'object') {
        message = data.error.message || message;
        code = data.error.code || null;
      }
    }
    const error = new Error(message);
    error.status = response.status;
    error.code = code;
    throw error;
  }
  return data;
}

// ---------------------------------------------------------------------------
// Аккаунт: вход по ключу ученика или логин/пароль владельца
// ---------------------------------------------------------------------------

function updateAuthUI() {
  const user = state.user;
  els.loginBtn.hidden = Boolean(user);
  els.logoutBtn.hidden = !user;
  els.deleteAccountBtn.hidden = !user;
  els.userBadge.hidden = !user;
  els.adminBtn.hidden = !(user && user.role === 'admin');
  els.userBadge.textContent = user ? (user.role === 'admin' ? `${user.login} · владелец` : user.login) : '';
  const showGuest = !user && state.route.view === 'topic' && Boolean(state.topic);
  els.guestNotice.hidden = !showGuest;
}

async function loadSession() {
  try {
    const data = await api('/api/v1/auth/session');
    state.user = data && data.user ? data.user : null;
  } catch {
    state.user = null;
  }
  updateAuthUI();
}

function showLoginError(message) {
  els.loginError.textContent = message || 'Не удалось войти';
  els.loginError.hidden = false;
}

function showOwnerLogin(show) {
  els.keyLoginForm.hidden = show;
  els.adminLoginForm.hidden = !show;
  els.ownerLoginToggleBtn.textContent = show ? '← Вход для ученика' : 'Вход для владельца';
  els.ownerLoginToggleBtn.setAttribute('aria-expanded', show ? 'true' : 'false');
  els.loginError.hidden = true;
  els.loginError.textContent = '';
  if (show) els.loginInput.focus();
  else els.keyInput.focus();
}

function openLoginModal() {
  state.lastFocusLogin = document.activeElement;
  els.loginError.hidden = true;
  els.loginError.textContent = '';
  els.keyInput.value = '';
  els.loginInput.value = '';
  els.loginPassword.value = '';
  showOwnerLogin(false);
  els.loginModal.hidden = false;
  document.body.classList.add('modal-open');
  els.keyInput.focus();
}

function closeLoginModal() {
  if (els.loginModal.hidden) return;
  els.loginModal.hidden = true;
  if (els.resultModal.hidden && els.deleteAccountModal.hidden) document.body.classList.remove('modal-open');
  els.keyInput.value = '';
  els.loginInput.value = '';
  els.loginPassword.value = '';
  els.loginError.hidden = true;
  showOwnerLogin(false);
  if (
    state.lastFocusLogin &&
    typeof state.lastFocusLogin.focus === 'function' &&
    document.contains(state.lastFocusLogin) &&
    !state.lastFocusLogin.hidden
  ) {
    state.lastFocusLogin.focus();
  }
  state.lastFocusLogin = null;
  if (state.pendingResultModal) {
    state.pendingResultModal = false;
    if (state.route.view === 'topic' && state.topic && isAllSolved(state.stats)) {
      openResultModal();
    }
  }
}

async function afterLogin(user) {
  state.user = user;
  closeLoginModal();
  updateAuthUI();
  if (state.route.view === 'topic' && state.route.subtopicId) {
    await loadTopic(state.route.subtopicId);
  } else {
    await renderRoute();
  }
}

async function submitKeyLogin(event) {
  event.preventDefault();
  const key = els.keyInput.value.trim();
  if (!key) {
    showLoginError('Введите ключ ученика');
    els.keyInput.focus();
    return;
  }
  els.keyLoginBtn.disabled = true;
  els.loginError.hidden = true;
  try {
    const data = await api('/api/v1/auth/key', {
      method: 'POST',
      body: JSON.stringify({ key }),
    });
    await afterLogin(data.user);
  } catch (err) {
    showLoginError(err.message);
  } finally {
    els.keyLoginBtn.disabled = false;
  }
}

function showDeleteAccountError(message) {
  els.deleteAccountError.textContent = message || 'Не удалось удалить аккаунт';
  els.deleteAccountError.hidden = false;
}

function openDeleteAccountModal() {
  if (!state.user) return;
  state.lastFocusDelete = document.activeElement;
  els.deleteAccountError.hidden = true;
  els.deleteAccountError.textContent = '';
  els.deleteAccountInput.value = '';
  els.deleteAccountHint.textContent =
    state.user.role === 'student'
      ? 'Все ваши попытки и данные будут удалены без возможности восстановления. Введите ключ доступа для подтверждения.'
      : 'Все данные аккаунта будут удалены без возможности восстановления. Введите пароль для подтверждения.';
  els.deleteAccountModal.hidden = false;
  document.body.classList.add('modal-open');
  els.deleteAccountInput.focus();
}

function closeDeleteAccountModal() {
  if (els.deleteAccountModal.hidden) return;
  els.deleteAccountModal.hidden = true;
  els.deleteAccountError.hidden = true;
  els.deleteAccountError.textContent = '';
  els.deleteAccountInput.value = '';
  if (els.resultModal.hidden && els.loginModal.hidden) document.body.classList.remove('modal-open');
  if (
    state.lastFocusDelete &&
    typeof state.lastFocusDelete.focus === 'function' &&
    document.contains(state.lastFocusDelete) &&
    !state.lastFocusDelete.hidden
  ) {
    state.lastFocusDelete.focus();
  }
  state.lastFocusDelete = null;
}

async function submitDeleteAccount(event) {
  event.preventDefault();
  if (!state.user) return;
  const secret = els.deleteAccountInput.value.trim();
  if (!secret) {
    showDeleteAccountError('Введите подтверждение');
    els.deleteAccountInput.focus();
    return;
  }
  els.deleteAccountConfirmBtn.disabled = true;
  els.deleteAccountError.hidden = true;
  try {
    const payload = state.user.role === 'student' ? { key: secret } : { password: secret };
    await api('/api/v1/me', {
      method: 'DELETE',
      body: JSON.stringify(payload),
    });
    resetAdminView();
    state.user = null;
    updateAuthUI();
    closeDeleteAccountModal();
    state.guestTopics = {};
    state.topic = null;
    state.tasks = [];
    state.progress = {};
    state.lastAnswers = {};
    state.stats = null;
    state.currentTaskId = null;
    if (window.location.hash && window.location.hash !== '#/') {
      window.location.hash = '#/';
    } else {
      await renderRoute();
    }
    if (!els.loginBtn.hidden) els.loginBtn.focus();
  } catch (err) {
    if (err.status === 401 && err.code === 'UNAUTHENTICATED') {
      state.user = null;
      updateAuthUI();
      closeDeleteAccountModal();
      window.location.hash = '#/';
      return;
    }
    if (err.code === 'INVALID_CONFIRMATION') els.deleteAccountInput.value = '';
    showDeleteAccountError(err.message);
  } finally {
    els.deleteAccountConfirmBtn.disabled = false;
  }
}

async function submitAdminLogin(event) {
  event.preventDefault();
  const login = els.loginInput.value.trim();
  const secret = els.loginPassword.value;
  if (!login || !secret) {
    showLoginError('Введите логин и пароль');
    return;
  }
  els.adminLoginBtn.disabled = true;
  els.loginError.hidden = true;
  try {
    const data = await api('/api/v1/auth/admin', {
      method: 'POST',
      body: JSON.stringify({ login, password: secret }),
    });
    await afterLogin(data.user);
  } catch (err) {
    showLoginError(err.message);
  } finally {
    els.adminLoginBtn.disabled = false;
  }
}

async function logout() {
  resetAdminView();
  closeDeleteAccountModal();
  try {
    await api('/api/v1/auth/logout', { method: 'POST', body: JSON.stringify({}) });
  } catch {
    // даже при ошибке сети сбрасываем локальное состояние
  }
  state.user = null;
  updateAuthUI();
  if (state.route.view === 'topic' && state.route.subtopicId) {
    await loadTopic(state.route.subtopicId);
  } else {
    await renderRoute();
  }
}

function makeEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function showLoading() {
  els.loading.hidden = false;
  els.error.hidden = true;
  els.catalogView.hidden = true;
  els.topicView.hidden = true;
  els.adminView.hidden = true;
}

function showError(message) {
  els.loading.hidden = true;
  els.catalogView.hidden = true;
  els.topicView.hidden = true;
  els.adminView.hidden = true;
  els.error.hidden = false;
  els.errorText.textContent = message || 'Проверьте, что сервер запущен, и обновите страницу.';
}

function setBreadcrumbs(root, current) {
  els.crumbRoot.textContent = root;
  if (current) {
    els.crumbSep.hidden = false;
    els.crumbCurrent.hidden = false;
    els.crumbCurrent.textContent = current;
  } else {
    els.crumbSep.hidden = true;
    els.crumbCurrent.hidden = true;
    els.crumbCurrent.textContent = '';
  }
}

// ---------------------------------------------------------------------------
// Каталог тем
// ---------------------------------------------------------------------------

function findSubtopicMeta(subtopicId) {
  if (!state.catalog || !Array.isArray(state.catalog.subjects)) return null;
  for (const subject of state.catalog.subjects) {
    for (const course of subject.courses || []) {
      for (const grade of course.grades || []) {
        for (const section of grade.sections || []) {
          for (const topic of section.topics || []) {
            for (const subtopic of topic.subtopics || []) {
              if (subtopic.id === subtopicId) {
                return { subject, course, grade, section, topic, subtopic };
              }
            }
          }
        }
      }
    }
  }
  return null;
}

function getSubjects() {
  return (state.catalog && Array.isArray(state.catalog.subjects)) ? state.catalog.subjects : [];
}

function getSelectedSubject() {
  const subjects = getSubjects();
  return subjects.find((s) => s.id === state.selectedSubject) || subjects[0] || null;
}

function getAvailableGrades(subject) {
  if (!subject) return [];
  const set = new Set();
  for (const course of subject.courses || []) {
    for (const grade of course.grades || []) set.add(Number(grade.grade));
  }
  return [...set].sort((a, b) => a - b);
}

function ensureValidSelection() {
  const subjects = getSubjects();
  if (!subjects.length) return;
  if (!subjects.some((s) => s.id === state.selectedSubject)) {
    state.selectedSubject = subjects[0].id;
  }
  const subject = getSelectedSubject();
  const grades = getAvailableGrades(subject);
  if (!grades.length) return;
  if (!grades.includes(Number(state.selectedGrade))) {
    // Для математики по умолчанию 8 класс (там уже есть задания), иначе первый доступный.
    state.selectedGrade = grades.includes(8) ? 8 : grades[0];
  }
}

function sectionTopics(section) {
  return Array.isArray(section.topics) ? section.topics : [];
}

function topicSubtopics(topic) {
  return Array.isArray(topic.subtopics) ? topic.subtopics : [];
}

function sectionHasAvailable(section) {
  return sectionTopics(section).some((topic) =>
    topicSubtopics(topic).some((sub) => Number(sub.taskCount || 0) > 0)
  );
}

function applyDefaultExpansion() {
  const subject = getSelectedSubject();
  if (!subject) return;
  const gradeNumber = Number(state.selectedGrade);
  for (const course of subject.courses || []) {
    const grade = (course.grades || []).find((g) => Number(g.grade) === gradeNumber);
    if (!grade) continue;
    for (const section of grade.sections || []) {
      if (!sectionHasAvailable(section)) continue;
      state.expandedSections.add(section.id);
      for (const topic of sectionTopics(section)) {
        if (topicSubtopics(topic).some((sub) => Number(sub.taskCount || 0) > 0)) {
          state.expandedTopics.add(topic.id);
        }
      }
    }
  }
}

function resetExpansion() {
  state.expandedSections = new Set();
  state.expandedTopics = new Set();
  applyDefaultExpansion();
}

function toggleSection(sectionId) {
  if (state.expandedSections.has(sectionId)) state.expandedSections.delete(sectionId);
  else state.expandedSections.add(sectionId);
  renderCatalog();
}

function toggleTopic(topicId) {
  if (state.expandedTopics.has(topicId)) state.expandedTopics.delete(topicId);
  else state.expandedTopics.add(topicId);
  renderCatalog();
}

function renderFilters() {
  const subject = getSelectedSubject();
  const subjects = getSubjects();

  els.subjectTabs.innerHTML = '';
  subjects.forEach((s) => {
    const btn = makeEl('button', 'filter-chip', s.title);
    btn.type = 'button';
    btn.classList.toggle('active', Boolean(subject && s.id === subject.id));
    btn.setAttribute('aria-pressed', subject && s.id === subject.id ? 'true' : 'false');
    btn.addEventListener('click', () => {
      state.selectedSubject = s.id;
      ensureValidSelection();
      state.expansionInitialized = true;
      resetExpansion();
      renderFilters();
      renderCatalog();
    });
    els.subjectTabs.append(btn);
  });

  els.gradeTabs.innerHTML = '';
  getAvailableGrades(subject).forEach((grade) => {
    const btn = makeEl('button', 'filter-chip', `${grade} класс`);
    btn.type = 'button';
    btn.classList.toggle('active', Number(state.selectedGrade) === grade);
    btn.setAttribute('aria-pressed', Number(state.selectedGrade) === grade ? 'true' : 'false');
    btn.addEventListener('click', () => {
      state.selectedGrade = grade;
      state.expansionInitialized = true;
      resetExpansion();
      renderFilters();
      renderCatalog();
    });
    els.gradeTabs.append(btn);
  });
}

function makeChevron(open) {
  return makeEl('span', `toggle-chevron${open ? ' open' : ''}`, '▸');
}

function buildSubtopicRow(subtopic, topicTitle) {
  const count = Number(subtopic.taskCount || 0);
  if (count > 0) {
    const row = makeEl('a', 'subtopic-row subtopic-row-active');
    row.href = `#/topic/${encodeURIComponent(subtopic.id)}`;
    const main = makeEl('div', 'subtopic-main');
    main.append(
      makeEl('span', 'subtopic-title', subtopic.title),
      makeEl('span', 'subtopic-desc', subtopic.description || subtopic.skill || topicTitle || '')
    );
    const side = makeEl('div', 'subtopic-side');
    side.append(
      makeEl('span', 'subtopic-count', `${count} заданий`),
      makeEl('span', 'subtopic-go', 'Перейти →')
    );
    row.append(main, side);
    return row;
  }

  const row = makeEl('div', 'subtopic-row subtopic-row-stub');
  const main = makeEl('div', 'subtopic-main');
  main.append(
    makeEl('span', 'subtopic-title', subtopic.title),
    makeEl('span', 'subtopic-desc', subtopic.skill || 'Задания по этой теме ещё готовятся.')
  );
  const side = makeEl('div', 'subtopic-side');
  if (subtopic.plannedCount) {
    side.append(makeEl('span', 'subtopic-count', `По плану: ${subtopic.plannedCount}`));
  }
  if (subtopic.paragraphRef) {
    side.append(makeEl('span', 'subtopic-ref', subtopic.paragraphRef));
  }
  side.append(makeEl('span', 'badge badge-soon', 'Скоро'));
  row.append(main, side);
  return row;
}

function buildTopicBlock(topic, gradeNumber, options = {}) {
  const { forceOpen = false, subtopicsOverride = null } = options;
  const subtopics = subtopicsOverride || topicSubtopics(topic);

  // Если у темы нет подтем (заглушка курса) — показываем её как конечный пункт.
  if (topicSubtopics(topic).length === 0) {
    const row = makeEl('div', 'stub-topic-row');
    row.append(
      makeEl('span', 'stub-topic-title', topic.title),
      makeEl('span', 'badge badge-soon', 'Скоро')
    );
    return row;
  }

  const open = forceOpen || state.expandedTopics.has(topic.id);
  const block = makeEl('div', 'catalog-topic');

  const toggle = makeEl('button', 'catalog-topic-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  const left = makeEl('span', 'catalog-topic-name', topic.title);
  const right = makeEl('span', 'toggle-right');
  const hasAvailable = subtopics.some((s) => Number(s.taskCount || 0) > 0);
  if (hasAvailable) right.append(makeEl('span', 'badge badge-available', 'Есть задания'));
  right.append(makeEl('span', 'toggle-meta', `${subtopics.length} подтем`), makeChevron(open));
  toggle.append(left, right);
  if (!forceOpen) {
    toggle.addEventListener('click', () => toggleTopic(topic.id));
  }
  block.append(toggle);

  if (open) {
    const list = makeEl('div', 'subtopic-list');
    subtopics.forEach((sub) => list.append(buildSubtopicRow(sub, topic.title)));
    block.append(list);
  }
  return block;
}

function buildSectionBlock(section, gradeNumber, options = {}) {
  const { forceOpen = false, topicsOverride = null } = options;
  const topics = topicsOverride || sectionTopics(section).map((topic) => ({ topic, subtopicsOverride: null }));
  const open = forceOpen || state.expandedSections.has(section.id);

  const block = makeEl('div', 'catalog-section');
  const toggle = makeEl('button', 'catalog-section-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  const title = makeEl('span', 'catalog-section-title', section.title);
  const right = makeEl('span', 'toggle-right');
  if (sectionHasAvailable(section)) right.append(makeEl('span', 'badge badge-available', 'Есть задания'));
  right.append(makeEl('span', 'toggle-meta', `${topics.length} тем`), makeChevron(open));
  toggle.append(title, right);
  if (!forceOpen) {
    toggle.addEventListener('click', () => toggleSection(section.id));
  }
  block.append(toggle);

  if (open) {
    const body = makeEl('div', 'catalog-section-body');
    topics.forEach(({ topic, subtopicsOverride }) => {
      body.append(buildTopicBlock(topic, gradeNumber, { forceOpen, subtopicsOverride }));
    });
    block.append(body);
  }
  return block;
}

function buildCourseGroup(subjectTitle, course, grade, sectionsElements) {
  const courseGroup = makeEl('div', 'catalog-group');
  const head = makeEl('div', 'catalog-group-head');
  head.append(
    makeEl('span', 'catalog-subject', subjectTitle),
    makeEl('span', 'catalog-course', `${course.title} · ${grade.grade} класс`)
  );
  courseGroup.append(head);
  sectionsElements.forEach((el) => courseGroup.append(el));
  return courseGroup;
}

function renderCatalogNormal() {
  const subject = getSelectedSubject();
  if (!subject) {
    els.catalogList.append(makeEl('p', 'catalog-empty', 'Каталог тем пока пуст.'));
    return;
  }

  const gradeNumber = Number(state.selectedGrade);
  let renderedCourses = 0;

  for (const course of subject.courses || []) {
    const grade = (course.grades || []).find((g) => Number(g.grade) === gradeNumber);
    if (!grade) continue;
    renderedCourses += 1;

    const sectionEls = [];
    for (const section of grade.sections || []) {
      if (!sectionTopics(section).length) continue;
      sectionEls.push(buildSectionBlock(section, gradeNumber));
    }
    if (sectionEls.length) {
      els.catalogList.append(buildCourseGroup(subject.title, course, grade, sectionEls));
    }
  }

  if (renderedCourses === 0) {
    els.catalogList.append(makeEl('p', 'catalog-empty', 'Для выбранного класса темы пока не добавлены.'));
  }
}

function normalizeSearchText(text) {
  return String(text || '').toLowerCase().replace(/ё/g, 'е').trim();
}

/**
 * Поиск по названиям разделов, тем и подтем только в выбранном предмете и классе.
 * Возвращает список групп: subject → course → grade → sections с отфильтрованными темами.
 */
function searchCatalog(query) {
  const q = normalizeSearchText(query);
  if (!q) return [];
  const subject = getSelectedSubject();
  if (!subject) return [];
  const gradeNumber = Number(state.selectedGrade);
  const results = [];

  for (const course of subject.courses || []) {
    const grade = (course.grades || []).find((g) => Number(g.grade) === gradeNumber);
    if (!grade) continue;
    const matchedSections = [];

    for (const section of grade.sections || []) {
      const sectionMatched = normalizeSearchText(section.title).includes(q);
      const topics = [];

      for (const topic of sectionTopics(section)) {
        const subtopics = topicSubtopics(topic);
        const topicMatched = normalizeSearchText(topic.title).includes(q);

        if (subtopics.length === 0) {
          if (sectionMatched || topicMatched) {
            topics.push({ topic, subtopicsOverride: [] });
          }
          continue;
        }

        if (sectionMatched || topicMatched) {
          topics.push({ topic, subtopicsOverride: null });
        } else {
          const matchedSubtopics = subtopics.filter((sub) =>
            normalizeSearchText(sub.title).includes(q)
          );
          if (matchedSubtopics.length) {
            topics.push({ topic, subtopicsOverride: matchedSubtopics });
          }
        }
      }

      if (topics.length) matchedSections.push({ section, topics });
    }

    if (matchedSections.length) {
      results.push({ subject, course, grade, matchedSections });
    }
  }
  return results;
}

function renderSearchResults() {
  const q = state.searchQuery.trim();
  const results = searchCatalog(q);
  const subject = getSelectedSubject();
  const gradeNumber = Number(state.selectedGrade);
  const context = subject ? `${subject.title}, ${gradeNumber} класс` : 'выбранный класс';

  if (!results.length) {
    els.catalogList.append(makeEl('p', 'catalog-empty', `По запросу «${q}» в выбранном классе (${context}) ничего не найдено.`));
    return;
  }

  let foundSections = 0;
  results.forEach(({ subject: resSubject, course, grade, matchedSections }) => {
    foundSections += matchedSections.length;
    const sectionEls = matchedSections.map(({ section, topics }) =>
      buildSectionBlock(section, grade.grade, { forceOpen: true, topicsOverride: topics })
    );
    els.catalogList.append(buildCourseGroup(resSubject.title, course, grade, sectionEls));
  });
  els.catalogList.prepend(makeEl('p', 'catalog-search-status', `Результаты поиска (${context}): найдено разделов — ${foundSections}.`));
}

function renderCatalog() {
  els.catalogList.innerHTML = '';
  ensureValidSelection();
  if (state.searchQuery.trim()) {
    renderSearchResults();
  } else {
    renderCatalogNormal();
  }
}

function updateSearchUI() {
  els.searchClearBtn.hidden = !state.searchQuery;
  els.catalogFilters.classList.toggle('searching', Boolean(state.searchQuery.trim()));
}

els.catalogSearch.addEventListener('input', () => {
  state.searchQuery = els.catalogSearch.value;
  updateSearchUI();
  if (state.route.view === 'catalog' && state.catalog) renderCatalog();
});

els.searchClearBtn.addEventListener('click', () => {
  state.searchQuery = '';
  els.catalogSearch.value = '';
  updateSearchUI();
  renderCatalog();
  els.catalogSearch.focus();
});

async function renderCatalogRoute() {
  showLoading();
  setBreadcrumbs('Каталог тем', null);
  document.title = 'Тренажёр — Каталог тем';
  els.adminView.hidden = true;
  try {
    if (!state.catalog) {
      state.catalog = await api('/api/v1/catalog');
    }
    ensureValidSelection();
    if (!state.expansionInitialized) {
      state.expansionInitialized = true;
      resetExpansion();
    }
    renderFilters();
    updateSearchUI();
    renderCatalog();
    els.loading.hidden = true;
    els.catalogView.hidden = false;
    updateFooter();
  } catch (err) {
    showError(err.message);
  }
}

// ---------------------------------------------------------------------------
// Тема и задания
// ---------------------------------------------------------------------------

function isAllSolved(stats = state.stats) {
  if (!stats) return false;
  const total = Number(stats.tasksInBank || state.tasks.length || 0);
  const solved = Number(stats.tasksSolved || 0);
  return total > 0 && solved >= total;
}

function updateFooter() {
  const inTopic = state.route.view === 'topic' && Boolean(state.topic);
  els.showResultBtn.hidden = !(inTopic && isAllSolved());
}

function getTaskById(taskId) {
  return state.tasks.find((t) => t.id === taskId) || null;
}

function getTaskProgress(taskId) {
  return state.progress[taskId] || { attempts: 0, correct: 0, lastCorrect: null };
}

function getTaskLastAnswer(taskId) {
  return typeof state.lastAnswers[taskId] === 'string' ? state.lastAnswers[taskId] : '';
}

function chooseInitialTaskId() {
  if (!state.tasks.length) return null;
  const untouched = state.tasks.find((t) => getTaskProgress(t.id).attempts === 0);
  if (untouched) return untouched.id;
  const wrong = state.tasks.find((t) => getTaskProgress(t.id).correct === 0);
  if (wrong) return wrong.id;
  return state.tasks[0].id;
}

function renderTaskNav() {
  els.taskNavList.innerHTML = '';
  state.tasks.forEach((task, index) => {
    const p = getTaskProgress(task.id);
    const attempted = (p.attempts || 0) > 0;
    const correct = (p.correct || 0) > 0;
    const isCurrent = task.id === state.currentTaskId;

    const btn = makeEl('button', 'task-nav-btn', String(index + 1));
    btn.type = 'button';
    if (isCurrent) btn.classList.add('current');
    if (attempted) btn.classList.add(correct ? 'correct' : 'incorrect');
    if (isCurrent) btn.setAttribute('aria-current', 'true');

    let label = `Задание ${index + 1}`;
    if (isCurrent) label += ' — открыто сейчас';
    if (attempted) label += correct ? ' — решено верно' : ' — решено с ошибкой';
    btn.setAttribute('aria-label', label);
    btn.title = label;
    btn.addEventListener('click', () => selectTask(task.id));
    els.taskNavList.append(btn);
  });

  const stats = state.stats || {};
  const total = Number(stats.tasksInBank || state.tasks.length || 0);
  const solved = Number(stats.tasksSolved || 0);
  els.topicProgress.textContent = `Пройдено: ${solved} из ${total}`;
}

function selectTask(taskId) {
  if (!getTaskById(taskId)) return;
  if (state.modalTimer) {
    clearTimeout(state.modalTimer);
    state.modalTimer = null;
  }
  if (!els.resultModal.hidden) {
    els.resultModal.hidden = true;
    if (els.loginModal.hidden && els.deleteAccountModal.hidden) document.body.classList.remove('modal-open');
  }
  state.currentTaskId = taskId;
  renderTaskNav();
  renderTask();
}

function renderTask() {
  const task = getTaskById(state.currentTaskId);
  if (!task) {
    showError('В банке нет заданий для этой темы.');
    return;
  }

  state.answered = false;
  state.lastAnsweredTaskId = null;
  els.taskView.hidden = false;

  const index = state.tasks.findIndex((t) => t.id === task.id);
  els.taskCounter.textContent = 'Задание';
  els.taskNumber.textContent = `№ ${index + 1} из ${state.tasks.length}`;
  els.difficulty.textContent = DIFFICULTY_LABELS[task.difficulty] || task.difficulty || 'базовый';
  els.difficulty.dataset.level = task.difficulty || 'basic';
  els.statement.textContent = task.statement;

  // Если задание уже решалось — показываем ответ ученика и результат проверки.
  const p = getTaskProgress(task.id);
  const attempted = (p.attempts || 0) > 0;
  const lastAnswer = typeof state.lastAnswers[task.id] === 'string' ? state.lastAnswers[task.id] : '';

  els.answerInput.value = attempted ? lastAnswer : '';
  els.answerInput.disabled = false;
  els.answerInput.setAttribute('aria-invalid', 'false');
  els.answerInput.placeholder = 'Например: −3; 3 или нет корней';
  els.checkBtn.hidden = false;
  els.checkBtn.disabled = false;
  els.checkBtn.textContent = 'Проверить';

  els.hintBox.hidden = true;
  els.hintBox.textContent = '';
  els.hintBtn.hidden = !task.hint;
  els.hintBtn.textContent = 'Подсказка';

  if (attempted) {
    const lastCorrect = p.lastCorrect === true;
    els.feedback.hidden = false;
    els.feedback.className = `feedback ${lastCorrect ? 'correct' : 'incorrect'}`;
    els.feedbackTitle.textContent = lastCorrect ? 'Верно!' : 'Неверно';
  } else {
    els.feedback.hidden = true;
    els.feedback.className = 'feedback';
    els.feedbackTitle.textContent = '';
  }
  els.nextBtn.hidden = true;

  els.answerInput.focus();
}

function showHint() {
  const task = getTaskById(state.currentTaskId);
  if (!task || !task.hint) return;
  const willShow = els.hintBox.hidden;
  els.hintBox.hidden = !willShow;
  if (willShow) {
    els.hintBox.textContent = task.hint;
    els.hintBtn.textContent = 'Скрыть подсказку';
  } else {
    els.hintBtn.textContent = 'Подсказка';
  }
}

function renderFeedback(result, wasAllSolvedBefore) {
  const wasAllSolved =
    typeof wasAllSolvedBefore === 'boolean' ? wasAllSolvedBefore : isAllSolved(state.stats);

  state.answered = true;
  state.lastAnsweredTaskId = result.taskId;
  state.stats = result.stats;
  state.progress = result.progress || state.progress;
  if (result.taskId && typeof state.currentAnswerText === 'string') {
    state.lastAnswers[result.taskId] = state.currentAnswerText;
  }
  updateFooter();
  renderTaskNav();

  // Показываем только результат проверки: верно или нет (без ответа и решения).
  els.feedback.hidden = false;
  els.feedback.className = `feedback ${result.correct ? 'correct' : 'incorrect'}`;
  els.feedbackTitle.textContent = result.correct ? 'Верно!' : 'Неверно';

  els.answerInput.disabled = true;
  els.checkBtn.hidden = true;
  els.nextBtn.hidden = false;
  els.nextBtn.focus();

  // Итоговое окно показываем, когда ученик впервые ответил на все задания темы.
  if (!wasAllSolved && isAllSolved(result.stats)) {
    if (state.modalTimer) clearTimeout(state.modalTimer);
    state.modalTimer = setTimeout(() => {
      state.modalTimer = null;
      if (els.loginModal.hidden) {
        openResultModal();
      } else {
        state.pendingResultModal = true;
      }
    }, 450);
  }
}

// ---------------------------------------------------------------------------
// Итоговое окно
// ---------------------------------------------------------------------------

function buildTaskNumberList() {
  els.modalTaskList.innerHTML = '';
  state.tasks.forEach((task, index) => {
    const p = getTaskProgress(task.id);
    const attempted = (p.attempts || 0) > 0;
    const correct = (p.correct || 0) > 0;

    const item = makeEl('button', 'task-chip', String(index + 1));
    item.type = 'button';
    if (!attempted) {
      item.classList.add('unanswered');
      item.setAttribute('aria-label', `Задание ${index + 1} — не решено`);
    } else if (correct) {
      item.classList.add('correct');
      item.setAttribute('aria-label', `Задание ${index + 1} — решено верно`);
    } else {
      item.classList.add('incorrect');
      item.setAttribute('aria-label', `Задание ${index + 1} — решено неверно`);
    }
    item.addEventListener('click', () => selectTask(task.id));
    els.modalTaskList.append(item);
  });
}

function openResultModal() {
  if (state.route.view !== 'topic' || !state.topic) return;
  if (!els.loginModal.hidden) {
    state.pendingResultModal = true;
    return;
  }
  state.pendingResultModal = false;
  state.lastFocusResult = document.activeElement;
  const stats = state.stats || {};
  const score = Math.max(0, Math.min(100, Number(stats.score) || 0));
  els.modalScoreValue.textContent = String(score);
  els.modalScoreRing.style.setProperty('--score', String(score));
  els.modalCorrect.textContent = `${stats.correctAttempts || 0} из ${stats.totalAttempts || 0}`;
  els.modalTotal.textContent = String(stats.totalAttempts || 0);
  els.modalSubtitle.textContent = `Ваш результат по теме «${state.topic.subtopicTitle}»`;

  buildTaskNumberList();

  const hasMistakes = state.tasks.some((task) => {
    const p = getTaskProgress(task.id);
    return (p.attempts || 0) > 0 && (p.correct || 0) === 0;
  });
  els.modalErrorsBtn.hidden = !hasMistakes;

  els.resultModal.hidden = false;
  document.body.classList.add('modal-open');
  els.modalCloseBtn.focus();
}

function closeResultModal() {
  if (state.modalTimer) {
    clearTimeout(state.modalTimer);
    state.modalTimer = null;
  }
  if (els.resultModal.hidden) return;
  els.resultModal.hidden = true;
  if (els.loginModal.hidden && els.deleteAccountModal.hidden) document.body.classList.remove('modal-open');
  if (state.lastFocusResult && typeof state.lastFocusResult.focus === 'function' && document.contains(state.lastFocusResult)) {
    state.lastFocusResult.focus();
  }
  state.lastFocusResult = null;
}

function startCorrection() {
  const firstMistake = state.tasks.find((task) => {
    const p = getTaskProgress(task.id);
    return (p.attempts || 0) > 0 && (p.correct || 0) === 0;
  });
  closeResultModal();
  if (firstMistake) selectTask(firstMistake.id);
}

async function submitAnswer(event) {
  event.preventDefault();
  if (state.checking || state.answered) return;
  const task = getTaskById(state.currentTaskId);
  if (!task || !state.topic) return;

  const answer = els.answerInput.value.trim();
  if (!answer) {
    els.answerInput.focus();
    els.answerInput.setAttribute('aria-invalid', 'true');
    els.answerInput.placeholder = 'Введите ответ';
    return;
  }
  els.answerInput.setAttribute('aria-invalid', 'false');

  state.checking = true;
  state.currentAnswerText = answer;
  const wasAllSolvedBefore = isAllSolved(state.stats);
  els.checkBtn.disabled = true;
  els.checkBtn.textContent = 'Проверяем…';

  try {
    let result;
    if (state.user) {
      result = await api('/api/v1/answer', {
        method: 'POST',
        body: JSON.stringify({ subtopicId: state.topic.subtopicId, taskId: task.id, answer }),
      });
    } else {
      const guestResult = await api('/api/v1/guest/answer', {
        method: 'POST',
        body: JSON.stringify({ subtopicId: state.topic.subtopicId, taskId: task.id, answer }),
      });
      result = applyGuestResult(guestResult, task.id, answer);
    }
    renderFeedback(result, wasAllSolvedBefore);
  } catch (err) {
    if (err.status === 401 && state.user) {
      // Сессия истекла или отозвана — перезагружаем тему как гость.
      state.user = null;
      updateAuthUI();
      await loadTopic(state.topic.subtopicId);
      return;
    }
    els.checkBtn.disabled = false;
    els.checkBtn.textContent = 'Проверить';
    els.feedback.hidden = false;
    els.feedback.className = 'feedback incorrect';
    els.feedbackTitle.textContent = err.message || 'Не удалось отправить ответ.';
    els.nextBtn.hidden = true;
  } finally {
    state.checking = false;
  }
}

function goNext() {
  if (!state.answered || !state.tasks.length) return;
  const index = state.tasks.findIndex((t) => t.id === state.currentTaskId);
  const next = state.tasks[(index + 1) % state.tasks.length];
  selectTask(next.id);
}

function emptyStats(tasksInBank) {
  return {
    score: 0,
    totalAttempts: 0,
    correctAttempts: 0,
    tasksInBank,
    tasksSolved: 0,
    tasksCorrect: 0,
  };
}

function applyGuestResult(guestResult, taskId, answer) {
  const entry = state.progress[taskId] || { attempts: 0, correct: 0, lastCorrect: null };
  entry.attempts += 1;
  if (guestResult.correct) entry.correct += 1;
  entry.lastCorrect = Boolean(guestResult.correct);
  state.progress[taskId] = entry;
  state.lastAnswers[taskId] = answer;

  let totalAttempts = 0;
  let correctAttempts = 0;
  let tasksSolved = 0;
  let tasksCorrect = 0;
  for (const task of state.tasks) {
    const p = state.progress[task.id];
    if (!p) continue;
    totalAttempts += p.attempts || 0;
    correctAttempts += p.correct || 0;
    if ((p.attempts || 0) > 0) tasksSolved += 1;
    if ((p.correct || 0) > 0) tasksCorrect += 1;
  }
  state.stats = {
    score: totalAttempts ? Math.round((correctAttempts / totalAttempts) * 100) : 0,
    totalAttempts,
    correctAttempts,
    tasksInBank: state.tasks.length,
    tasksSolved,
    tasksCorrect,
  };
  if (state.topic) {
    state.guestTopics[state.topic.subtopicId] = {
      progress: state.progress,
      lastAnswers: state.lastAnswers,
      stats: state.stats,
    };
  }
  return {
    taskId,
    correct: Boolean(guestResult.correct),
    reason: guestResult.reason,
    stats: state.stats,
    progress: state.progress,
  };
}

// ---------------------------------------------------------------------------
// Кабинет владельца (только роль admin)
// ---------------------------------------------------------------------------

function showAdminError(message) {
  els.adminError.textContent = message || 'Ошибка';
  els.adminError.hidden = false;
}

function hideAdminError() {
  els.adminError.hidden = true;
  els.adminError.textContent = '';
}

/** Полностью очищает админский DOM (имена, ключи, списки) при уходе/выходе/ошибке. */
function resetAdminView() {
  if (!els.adminView) return;
  els.adminView.hidden = true;
  els.adminError.hidden = true;
  els.adminError.textContent = '';
  els.adminCreateResult.hidden = true;
  els.adminNewLogin.textContent = '';
  els.adminNewKey.textContent = '';
  els.adminRealName.value = '';
  els.adminStudentsList.innerHTML = '';
}

function handleAdminActionError(err) {
  if (err && (err.status === 401 || err.status === 403)) {
    resetAdminView();
    state.user = null;
    updateAuthUI();
    window.location.hash = '#/';
    return;
  }
  showAdminError(err && err.message ? err.message : 'Ошибка запроса');
}

function formatDate(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function makeAdminButton(label, onClick) {
  const btn = makeEl('button', 'btn ghost btn-small', label);
  btn.type = 'button';
  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      await onClick();
    } finally {
      btn.disabled = false;
    }
  });
  return btn;
}

async function loadAdminStudents() {
  const data = await api('/api/v1/admin/students?limit=100&offset=0');
  renderAdminStudents(Array.isArray(data.students) ? data.students : []);
}

function renderAdminStudents(students) {
  els.adminStudentsList.innerHTML = '';
  if (!students.length) {
    els.adminStudentsList.append(makeEl('p', 'catalog-empty', 'Учеников пока нет. Создайте первого ученика выше.'));
    return;
  }
  for (const student of students) {
    const item = makeEl('div', 'admin-item');
    const head = makeEl('div', 'admin-item-head');
    head.append(makeEl('span', 'admin-item-name', `${student.realName || 'Без имени'} · ${student.login}`));
    head.append(makeEl('span', 'badge', student.disabledAt ? 'отключён' : 'активен'));
    item.append(head);

    const summary = student.progressSummary || {};
    const meta = makeEl(
      'p',
      'admin-item-meta',
      `Создан: ${formatDate(student.createdAt)} · Активность: ${formatDate(student.lastSeenAt)} · ` +
        `Попыток: ${summary.totalAttempts || 0}, верных: ${summary.correctAttempts || 0}, тем: ${summary.topicsStarted || 0}`
    );
    item.append(meta);

    const detail = makeEl('div', 'admin-progress', '');
    detail.hidden = true;
    const actions = makeEl('div', 'admin-actions');

    actions.append(
      makeAdminButton('Переименовать', async () => {
        hideAdminError();
        const next = window.prompt('Новое имя ученика', student.realName || '');
        if (next === null) return;
        const value = next.trim();
        if (!value) {
          showAdminError('Имя не может быть пустым');
          return;
        }
        try {
          const encodedId = encodeURIComponent(student.id);
          await api(`/api/v1/admin/students/${encodedId}`, {
            method: 'PATCH',
            body: JSON.stringify({ realName: value }),
          });
          await loadAdminStudents();
        } catch (err) {
          handleAdminActionError(err);
        }
      })
    );

    actions.append(
      makeAdminButton('Прогресс', async () => {
        hideAdminError();
        try {
          const encodedId = encodeURIComponent(student.id);
          const data = await api(
            `/api/v1/admin/students/${encodedId}/progress?subtopicId=${encodeURIComponent(SUBTOPIC_ID)}`
          );
          const stats = data.stats || {};
          detail.textContent =
            `«Неполные квадратные уравнения»: ${stats.score || 0} из 100, ` +
            `решено ${stats.tasksSolved || 0} из ${stats.tasksInBank || 0}, попыток ${stats.totalAttempts || 0}.`;
          detail.hidden = false;
        } catch (err) {
          handleAdminActionError(err);
        }
      })
    );

    actions.append(
      makeAdminButton('Новый ключ', async () => {
        hideAdminError();
        const ok = window.confirm(`Выпустить новый ключ для ${student.login}? Старый ключ и сессии перестанут работать.`);
        if (!ok) return;
        try {
          const encodedId = encodeURIComponent(student.id);
          const data = await api(`/api/v1/admin/students/${encodedId}/rotate-key`, {
            method: 'POST',
            body: JSON.stringify({}),
          });
          detail.textContent = `Новый ключ для ${data.login} (показывается один раз): ${data.accessKey}`;
          detail.hidden = false;
        } catch (err) {
          handleAdminActionError(err);
        }
      })
    );

    actions.append(
      makeAdminButton(student.disabledAt ? 'Включить' : 'Отключить', async () => {
        hideAdminError();
        try {
          const encodedId = encodeURIComponent(student.id);
          await api(`/api/v1/admin/students/${encodedId}`, {
            method: 'PATCH',
            body: JSON.stringify({ disabled: !student.disabledAt }),
          });
          await loadAdminStudents();
        } catch (err) {
          handleAdminActionError(err);
        }
      })
    );

    actions.append(
      makeAdminButton('Удалить', async () => {
        hideAdminError();
        const ok = window.confirm(`Удалить ученика ${student.login} и все его данные без возможности восстановления?`);
        if (!ok) return;
        try {
          const encodedId = encodeURIComponent(student.id);
          await api(`/api/v1/admin/students/${encodedId}`, {
            method: 'DELETE',
            body: JSON.stringify({}),
          });
          await loadAdminStudents();
        } catch (err) {
          handleAdminActionError(err);
        }
      })
    );

    item.append(actions);
    item.append(detail);
    els.adminStudentsList.append(item);
  }
}

async function submitAdminCreate(event) {
  event.preventDefault();
  hideAdminError();
  const realName = els.adminRealName.value.trim();
  if (!realName) {
    showAdminError('Введите имя ученика');
    els.adminRealName.focus();
    return;
  }
  els.adminCreateBtn.disabled = true;
  try {
    const data = await api('/api/v1/admin/students', {
      method: 'POST',
      body: JSON.stringify({ realName }),
    });
    els.adminNewLogin.textContent = data.student.login;
    els.adminNewKey.textContent = data.accessKey;
    els.adminCreateResult.hidden = false;
    els.adminRealName.value = '';
    await loadAdminStudents();
  } catch (err) {
    handleAdminActionError(err);
  } finally {
    els.adminCreateBtn.disabled = false;
  }
}

async function renderAdminRoute() {
  if (!state.user || state.user.role !== 'admin') {
    resetAdminView();
    window.location.hash = '#/';
    return;
  }
  resetAdminView();
  showLoading();
  setBreadcrumbs('Кабинет владельца', null);
  document.title = 'Тренажёр — Ученики';
  try {
    hideAdminError();
    await loadAdminStudents();
    els.loading.hidden = true;
    els.adminView.hidden = false;
    updateFooter();
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      resetAdminView();
      state.user = null;
      updateAuthUI();
      window.location.hash = '#/';
      return;
    }
    showError(err.message);
  }
}

// ---------------------------------------------------------------------------
// Загрузка темы и роутер
// ---------------------------------------------------------------------------

async function loadTopic(subtopicId) {
  showLoading();
  try {
    const encodedId = encodeURIComponent(subtopicId);
    const data = await api(`/api/v1/topics/${encodedId}`);
    state.topic = data.topic;
    state.tasks = Array.isArray(data.tasks) ? data.tasks : [];
    state.progress = {};
    state.lastAnswers = {};
    state.stats = emptyStats(state.tasks.length);
    const guestSaved = state.guestTopics[subtopicId];
    if (!state.user && guestSaved) {
      state.progress = guestSaved.progress || {};
      state.lastAnswers = guestSaved.lastAnswers || {};
      state.stats = guestSaved.stats || emptyStats(state.tasks.length);
    }
    if (state.user) {
      try {
        const personal = await api(`/api/v1/me/topics/${encodedId}`);
        state.progress = personal.progress || {};
        state.lastAnswers = personal.lastAnswers || {};
        state.stats = personal.stats || emptyStats(state.tasks.length);
      } catch (err) {
        if (err.status === 401) {
          state.user = null;
          updateAuthUI();
        } else {
          throw err;
        }
      }
    }
    updateAuthUI();
    if (!state.tasks.length) throw new Error('В банке пока нет заданий для этой темы.');

    const meta = findSubtopicMeta(subtopicId);
    const title = state.topic.subtopicTitle || (meta && meta.subtopic.title) || 'Тема';
    const parts = [];
    if (meta) {
      parts.push(meta.subject.title, `${meta.course.title} · ${meta.grade.grade} класс`);
      parts.push(meta.section.title);
    } else if (state.topic.sectionTitle) {
      parts.push(state.topic.sectionTitle);
    }
    if (state.topic.subtopicParagraphRef) parts.push(state.topic.subtopicParagraphRef);

    els.topicTitle.textContent = title;
    els.topicMeta.textContent = parts.join(' · ');
    setBreadcrumbs('Каталог тем', title);
    document.title = `Тренажёр — ${title}`;

    state.currentTaskId = chooseInitialTaskId();
    renderTaskNav();
    els.loading.hidden = true;
    els.topicView.hidden = false;
    renderTask();
    updateFooter();
  } catch (err) {
    showError(err.message);
  }
}

function parseHash() {
  const hash = window.location.hash || '#/';
  if (hash === '#/admin') {
    return { view: 'admin', subtopicId: null };
  }
  if (hash === '#/topic') {
    return { view: 'topic', subtopicId: SUBTOPIC_ID };
  }
  const match = hash.match(/^#\/topic\/(.+)$/);
  if (match) {
    try {
      return { view: 'topic', subtopicId: decodeURIComponent(match[1]) };
    } catch {
      return { view: 'catalog', subtopicId: null };
    }
  }
  return { view: 'catalog', subtopicId: null };
}

async function renderRoute() {
  if (state.modalTimer) {
    clearTimeout(state.modalTimer);
    state.modalTimer = null;
  }
  if (!els.deleteAccountModal.hidden) closeDeleteAccountModal();
  if (!els.loginModal.hidden) closeLoginModal();
  if (!els.resultModal.hidden) {
    els.resultModal.hidden = true;
    if (els.loginModal.hidden && els.deleteAccountModal.hidden) document.body.classList.remove('modal-open');
  }

  state.route = parseHash();
  if (state.route.view !== 'admin') resetAdminView();
  if (state.route.view === 'topic') {
    await loadTopic(state.route.subtopicId);
  } else if (state.route.view === 'admin') {
    await renderAdminRoute();
  } else {
    state.topic = null;
    state.tasks = [];
    state.progress = {};
    state.lastAnswers = {};
    state.stats = null;
    state.currentTaskId = null;
    await renderCatalogRoute();
  }
}

els.answerForm.addEventListener('submit', submitAnswer);
els.nextBtn.addEventListener('click', goNext);
els.hintBtn.addEventListener('click', showHint);
els.showResultBtn.addEventListener('click', openResultModal);
els.modalCloseBtn.addEventListener('click', closeResultModal);
els.modalCloseBtnBottom.addEventListener('click', closeResultModal);
els.modalErrorsBtn.addEventListener('click', startCorrection);
els.resultModal.addEventListener('click', (event) => {
  if (event.target === els.resultModal) closeResultModal();
});
els.retryBtn.addEventListener('click', renderRoute);
els.loginBtn.addEventListener('click', openLoginModal);
els.guestLoginBtn.addEventListener('click', openLoginModal);
els.logoutBtn.addEventListener('click', logout);
els.deleteAccountBtn.addEventListener('click', openDeleteAccountModal);
els.deleteAccountClose.addEventListener('click', closeDeleteAccountModal);
els.deleteAccountForm.addEventListener('submit', submitDeleteAccount);
els.deleteAccountModal.addEventListener('click', (event) => {
  if (event.target === els.deleteAccountModal) closeDeleteAccountModal();
});
els.adminBtn.addEventListener('click', () => {
  window.location.hash = '#/admin';
});
els.adminCreateForm.addEventListener('submit', submitAdminCreate);
els.adminRefreshBtn.addEventListener('click', async () => {
  if (els.adminRefreshBtn.disabled) return;
  els.adminRefreshBtn.disabled = true;
  hideAdminError();
  try {
    await loadAdminStudents();
  } catch (err) {
    handleAdminActionError(err);
  } finally {
    els.adminRefreshBtn.disabled = false;
  }
});
els.loginModalClose.addEventListener('click', closeLoginModal);
els.loginModal.addEventListener('click', (event) => {
  if (event.target === els.loginModal) closeLoginModal();
});
els.keyLoginForm.addEventListener('submit', submitKeyLogin);
els.adminLoginForm.addEventListener('submit', submitAdminLogin);
els.ownerLoginToggleBtn.addEventListener('click', () => {
  showOwnerLogin(els.adminLoginForm.hidden);
});

els.answerInput.addEventListener('input', () => {
  if (els.answerInput.getAttribute('aria-invalid') === 'true') {
    els.answerInput.setAttribute('aria-invalid', 'false');
    els.answerInput.placeholder = 'Например: −3; 3 или нет корней';
  }
});

document.addEventListener('keydown', (event) => {
  if (!els.deleteAccountModal.hidden) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeDeleteAccountModal();
    }
    return;
  }
  if (!els.loginModal.hidden) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeLoginModal();
    }
    return;
  }
  if (event.key === 'Escape' && !els.resultModal.hidden) {
    event.preventDefault();
    closeResultModal();
    return;
  }
  if (event.key === 'Enter' && els.resultModal.hidden && state.answered && !els.feedback.hidden) {
    const target = event.target;
    if (target && typeof target.closest === 'function' && target.closest('input,textarea,select,button,a,form')) {
      return;
    }
    if (document.activeElement === els.nextBtn || document.activeElement === els.answerInput) return;
    event.preventDefault();
    goNext();
  }
});

window.addEventListener('hashchange', renderRoute);

async function init() {
  await loadSession();
  await renderRoute();
}

init();
