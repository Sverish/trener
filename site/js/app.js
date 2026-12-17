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

  catalogView: document.getElementById('catalogView'),
  catalogList: document.getElementById('catalogList'),

  topicView: document.getElementById('topicView'),
  topicTitle: document.getElementById('topicTitle'),
  topicMeta: document.getElementById('topicMeta'),
  taskNavList: document.getElementById('taskNavList'),
  topicProgress: document.getElementById('topicProgress'),

  taskView: document.getElementById('taskView'),
  taskCounter: document.getElementById('taskCounter'),
  taskNumber: document.getElementById('taskNumber'),
  difficulty: document.getElementById('difficulty'),
  taskStatusNote: document.getElementById('taskStatusNote'),
  statement: document.getElementById('statement'),
  answerForm: document.getElementById('answerForm'),
  answerInput: document.getElementById('answerInput'),
  checkBtn: document.getElementById('checkBtn'),
  hintBtn: document.getElementById('hintBtn'),
  hintBox: document.getElementById('hintBox'),
  feedback: document.getElementById('feedback'),
  feedbackTitle: document.getElementById('feedbackTitle'),
  feedbackAnswer: document.getElementById('feedbackAnswer'),
  solutionBox: document.getElementById('solutionBox'),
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
  route: { view: 'catalog', subtopicId: null },
  topic: null,
  tasks: [],
  progress: {},
  stats: null,
  currentTaskId: null,
  answered: false,
  checking: false,
  lastAnsweredTaskId: null,
  modalTimer: null,
};

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  let data = null;
  try {
    data = await response.json();
  } catch {
    // ignore
  }
  if (!response.ok) {
    throw new Error((data && data.error) || `Ошибка сервера (${response.status})`);
  }
  return data;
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
}

function showError(message) {
  els.loading.hidden = true;
  els.catalogView.hidden = true;
  els.topicView.hidden = true;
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

function renderCatalog() {
  els.catalogList.innerHTML = '';
  const subjects = (state.catalog && state.catalog.subjects) || [];

  if (!subjects.length) {
    els.catalogList.append(makeEl('p', 'catalog-empty', 'Каталог тем пока пуст.'));
    return;
  }

  for (const subject of subjects) {
    for (const course of subject.courses || []) {
      for (const grade of course.grades || []) {
        for (const section of grade.sections || []) {
          for (const topic of section.topics || []) {
            for (const subtopic of topic.subtopics || []) {
              const group = makeEl('div', 'catalog-group');
              const head = makeEl('div', 'catalog-group-head');
              head.append(
                makeEl('span', 'catalog-subject', subject.title),
                makeEl('span', 'catalog-course', `${course.title} · ${grade.grade} класс`)
              );
              group.append(head);

              const sectionTitle = makeEl('div', 'catalog-section-title', section.title);
              const topicTitle = makeEl('div', 'catalog-topic-title', topic.title);
              group.append(sectionTitle, topicTitle);

              const cards = makeEl('div', 'catalog-cards');
              const count = Number(subtopic.taskCount || 0);

              if (count > 0) {
                const card = makeEl('a', 'topic-card');
                card.href = `#/topic/${encodeURIComponent(subtopic.id)}`;
                const top = makeEl('div', 'topic-card-top');
                top.append(
                  makeEl('span', 'badge', `${grade.grade} класс`),
                  makeEl('span', 'topic-card-count', `${count} заданий`)
                );
                const title = makeEl('h3', 'topic-card-title', subtopic.title);
                const desc = makeEl('p', 'topic-card-desc', subtopic.description || '');
                const footer = makeEl('div', 'topic-card-footer');
                footer.append(
                  makeEl('span', 'topic-card-paragraph', subtopic.paragraphRef || ''),
                  makeEl('span', 'topic-card-go', 'Перейти к заданиям →')
                );
                card.append(top, title, desc, footer);
                cards.append(card);
              } else {
                const card = makeEl('div', 'topic-card topic-card-disabled');
                card.append(
                  makeEl('h3', 'topic-card-title', subtopic.title),
                  makeEl('p', 'topic-card-desc', 'Задания по этой теме ещё готовятся.')
                );
                cards.append(card);
              }
              group.append(cards);
              els.catalogList.append(group);
            }
          }
        }
      }
    }
  }
}

async function renderCatalogRoute() {
  showLoading();
  setBreadcrumbs('Каталог тем', null);
  document.title = 'Тренажёр — Каталог тем';
  try {
    if (!state.catalog) {
      state.catalog = await api('/api/catalog');
    }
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
    document.body.classList.remove('modal-open');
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

  const p = getTaskProgress(task.id);
  if ((p.attempts || 0) > 0) {
    els.taskStatusNote.hidden = false;
    if ((p.correct || 0) > 0) {
      els.taskStatusNote.className = 'task-status-note correct';
      els.taskStatusNote.textContent = 'Вы уже решали это задание верно. Можно потренироваться ещё раз.';
    } else {
      els.taskStatusNote.className = 'task-status-note incorrect';
      els.taskStatusNote.textContent = 'В прошлый раз в этом задании была ошибка. Попробуйте решить снова.';
    }
  } else {
    els.taskStatusNote.hidden = true;
    els.taskStatusNote.textContent = '';
  }

  els.answerInput.value = '';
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

  els.feedback.hidden = true;
  els.feedback.className = 'feedback';
  els.feedbackTitle.textContent = '';
  els.feedbackAnswer.textContent = '';
  els.solutionBox.hidden = true;
  els.solutionBox.textContent = '';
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

function renderFeedback(result) {
  const wasAllSolved = isAllSolved(state.stats);

  state.answered = true;
  state.lastAnsweredTaskId = result.taskId;
  state.stats = result.stats;
  state.progress = result.progress || state.progress;
  updateFooter();
  renderTaskNav();

  // Обновляем заметку о статусе задания (теперь оно уже решено)
  const p = getTaskProgress(result.taskId);
  if ((p.attempts || 0) > 0) {
    els.taskStatusNote.hidden = false;
    els.taskStatusNote.className = `task-status-note ${result.correct ? 'correct' : 'incorrect'}`;
    els.taskStatusNote.textContent = result.correct
      ? 'Вы уже решали это задание верно. Можно потренироваться ещё раз.'
      : 'В прошлый раз в этом задании была ошибка. Попробуйте решить снова.';
  }

  els.feedback.hidden = false;
  els.feedback.className = `feedback ${result.correct ? 'correct' : 'incorrect'}`;
  els.feedbackTitle.textContent = result.correct ? 'Верно!' : 'Неверно';

  if (result.correct) {
    els.feedbackAnswer.innerHTML = '';
    if (result.correctAnswer === 'нет корней') {
      els.feedbackAnswer.append('Ответ верный. Корней нет.');
    } else {
      els.feedbackAnswer.append('Ответ верный. ');
      const strong = document.createElement('strong');
      strong.textContent = `Корни: ${result.correctAnswer}`;
      els.feedbackAnswer.append(strong);
    }
  } else {
    const prefix = result.reason === 'unparseable'
      ? 'Не удалось распознать ответ. '
      : '';
    els.feedbackAnswer.innerHTML = '';
    els.feedbackAnswer.append(prefix);
    const strong = document.createElement('strong');
    strong.textContent = `Правильный ответ: ${result.correctAnswer}`;
    els.feedbackAnswer.append(strong);
  }

  if (result.solution) {
    els.solutionBox.hidden = false;
    els.solutionBox.innerHTML = '';
    const label = document.createElement('span');
    label.className = 'solution-label';
    label.textContent = 'Решение';
    els.solutionBox.append(label, document.createTextNode(result.solution));
  } else {
    els.solutionBox.hidden = true;
  }

  els.answerInput.disabled = true;
  els.checkBtn.hidden = true;
  els.nextBtn.hidden = false;
  els.nextBtn.focus();

  // Итоговое окно показываем, когда ученик впервые ответил на все задания темы.
  if (!wasAllSolved && isAllSolved(result.stats)) {
    if (state.modalTimer) clearTimeout(state.modalTimer);
    state.modalTimer = setTimeout(() => {
      state.modalTimer = null;
      openResultModal();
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
  document.body.classList.remove('modal-open');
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
  els.checkBtn.disabled = true;
  els.checkBtn.textContent = 'Проверяем…';

  try {
    const result = await api('/api/answer', {
      method: 'POST',
      body: JSON.stringify({ subtopicId: state.topic.subtopicId, taskId: task.id, answer }),
    });
    renderFeedback(result);
  } catch (err) {
    els.checkBtn.disabled = false;
    els.checkBtn.textContent = 'Проверить';
    els.feedback.hidden = false;
    els.feedback.className = 'feedback incorrect';
    els.feedbackTitle.textContent = 'Ошибка проверки';
    els.feedbackAnswer.textContent = err.message || 'Не удалось отправить ответ.';
    els.solutionBox.hidden = true;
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

// ---------------------------------------------------------------------------
// Загрузка темы и роутер
// ---------------------------------------------------------------------------

async function loadTopic(subtopicId) {
  showLoading();
  try {
    const data = await api(`/api/topics/${encodeURIComponent(subtopicId)}`);
    state.topic = data.topic;
    state.tasks = Array.isArray(data.tasks) ? data.tasks : [];
    state.progress = data.progress || {};
    state.stats = data.stats;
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
  if (hash === '#/topic') {
    return { view: 'topic', subtopicId: SUBTOPIC_ID };
  }
  const match = hash.match(/^#\/topic\/(.+)$/);
  if (match) {
    return { view: 'topic', subtopicId: decodeURIComponent(match[1]) };
  }
  return { view: 'catalog', subtopicId: null };
}

async function renderRoute() {
  if (state.modalTimer) {
    clearTimeout(state.modalTimer);
    state.modalTimer = null;
  }
  if (!els.resultModal.hidden) {
    els.resultModal.hidden = true;
    document.body.classList.remove('modal-open');
  }

  state.route = parseHash();
  if (state.route.view === 'topic') {
    await loadTopic(state.route.subtopicId);
  } else {
    state.topic = null;
    state.tasks = [];
    state.progress = {};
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

els.answerInput.addEventListener('input', () => {
  if (els.answerInput.getAttribute('aria-invalid') === 'true') {
    els.answerInput.setAttribute('aria-invalid', 'false');
    els.answerInput.placeholder = 'Например: −3; 3 или нет корней';
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !els.resultModal.hidden) {
    event.preventDefault();
    closeResultModal();
    return;
  }
  if (event.key === 'Enter' && els.resultModal.hidden && state.answered && !els.feedback.hidden) {
    if (document.activeElement === els.nextBtn || document.activeElement === els.answerInput) return;
    event.preventDefault();
    goNext();
  }
});

window.addEventListener('hashchange', renderRoute);
renderRoute();
