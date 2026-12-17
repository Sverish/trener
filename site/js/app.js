const SUBTOPIC_ID = 'math-8-uravneniya-i-sistemy-t01-s01';

const els = {
  loading: document.getElementById('loadingState'),
  error: document.getElementById('errorState'),
  errorText: document.getElementById('errorText'),
  retryBtn: document.getElementById('retryBtn'),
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
  feedbackAnswer: document.getElementById('feedbackAnswer'),
  solutionBox: document.getElementById('solutionBox'),
  nextBtn: document.getElementById('nextBtn'),
  showResultBtn: document.getElementById('showResultBtn'),
  resetBtn: document.getElementById('resetBtn'),
  resultModal: document.getElementById('resultModal'),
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

function showLoading() {
  els.loading.hidden = false;
  els.error.hidden = true;
  els.taskView.hidden = true;
}

function showError(message) {
  els.loading.hidden = true;
  els.taskView.hidden = true;
  els.error.hidden = false;
  els.errorText.textContent = message || 'Проверьте, что сервер запущен, и обновите страницу.';
}

function totalTasks() {
  const stats = state.stats || {};
  return Number(stats.tasksInBank || state.tasks.length || 0);
}

function isAllSolved(stats = state.stats) {
  if (!stats) return false;
  const total = Number(stats.tasksInBank || state.tasks.length || 0);
  const solved = Number(stats.tasksSolved || 0);
  return total > 0 && solved >= total;
}

function updateFooter() {
  els.showResultBtn.hidden = !isAllSolved();
}

function getTaskById(taskId) {
  return state.tasks.find((t) => t.id === taskId) || null;
}

function chooseNextTask() {
  if (!state.tasks.length) return null;

  const taskProgress = (task) => state.progress[task.id] || { attempts: 0, correct: 0 };

  // 1. Ещё не решавшиеся задания — по порядку
  const untouched = state.tasks.filter((t) => taskProgress(t).attempts === 0);
  if (untouched.length) return untouched[0];

  // 2. Задания, которые ещё ни разу не были решены верно (работа над ошибками)
  const notCorrect = state.tasks.filter((t) => taskProgress(t).correct === 0);
  if (notCorrect.length) return notCorrect[0];

  // 3. Все задания освоены — можно продолжить тренировку (следующее по кругу)
  const currentIndex = state.tasks.findIndex((t) => t.id === state.currentTaskId);
  return state.tasks[(currentIndex + 1 + state.tasks.length) % state.tasks.length];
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
  els.loading.hidden = true;
  els.error.hidden = true;

  const index = state.tasks.findIndex((t) => t.id === task.id);
  els.taskCounter.textContent = 'Задание';
  els.taskNumber.textContent = `№ ${index + 1} из ${state.tasks.length}`;
  els.difficulty.textContent = DIFFICULTY_LABELS[task.difficulty] || task.difficulty || 'базовый';
  els.difficulty.dataset.level = task.difficulty || 'basic';
  els.statement.textContent = task.statement;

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
    const p = state.progress[task.id] || { attempts: 0, correct: 0 };
    const attempted = (p.attempts || 0) > 0;
    const correct = (p.correct || 0) > 0;

    const item = document.createElement('span');
    item.className = 'task-chip';
    if (!attempted) {
      item.classList.add('unanswered');
      item.textContent = String(index + 1);
      item.setAttribute('aria-label', `Задание ${index + 1} — не решено`);
    } else if (correct) {
      item.classList.add('correct');
      item.textContent = String(index + 1);
      item.setAttribute('aria-label', `Задание ${index + 1} — решено верно`);
    } else {
      item.classList.add('incorrect');
      item.textContent = String(index + 1);
      item.setAttribute('aria-label', `Задание ${index + 1} — решено неверно`);
    }
    els.modalTaskList.append(item);
  });
}

function openResultModal() {
  const stats = state.stats || {};
  const score = Math.max(0, Math.min(100, Number(stats.score) || 0));
  els.modalScoreValue.textContent = String(score);
  els.modalScoreRing.style.setProperty('--score', String(score));
  els.modalCorrect.textContent = `${stats.correctAttempts || 0} из ${stats.totalAttempts || 0}`;
  els.modalTotal.textContent = String(stats.totalAttempts || 0);

  buildTaskNumberList();

  const hasMistakes = state.tasks.some((task) => {
    const p = state.progress[task.id] || { attempts: 0, correct: 0 };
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
  els.resultModal.hidden = true;
  document.body.classList.remove('modal-open');
  if (state.answered) {
    els.nextBtn.focus();
  } else {
    els.showResultBtn.focus();
  }
}

function startCorrection() {
  const firstMistake = state.tasks.find((task) => {
    const p = state.progress[task.id] || { attempts: 0, correct: 0 };
    return (p.attempts || 0) > 0 && (p.correct || 0) === 0;
  });
  closeResultModal();
  if (firstMistake) {
    state.currentTaskId = firstMistake.id;
    renderTask();
  }
}

async function submitAnswer(event) {
  event.preventDefault();
  if (state.checking || state.answered) return;
  const task = getTaskById(state.currentTaskId);
  if (!task) return;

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
      body: JSON.stringify({ subtopicId: SUBTOPIC_ID, taskId: task.id, answer }),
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
  if (!state.answered) return;
  const next = chooseNextTask();
  if (next) state.currentTaskId = next.id;
  renderTask();
}

async function resetProgress() {
  const ok = window.confirm('Сбросить весь прогресс по этой теме? Баллы и история ответов будут удалены.');
  if (!ok) return;
  try {
    const result = await api('/api/reset', {
      method: 'POST',
      body: JSON.stringify({ subtopicId: SUBTOPIC_ID }),
    });
    state.stats = result.stats;
    state.progress = result.progress || {};
    state.currentTaskId = chooseNextTask()?.id || state.tasks[0]?.id || null;
    closeResultModal();
    updateFooter();
    renderTask();
  } catch (err) {
    window.alert(err.message || 'Не удалось сбросить прогресс');
  }
}

async function loadTopic() {
  showLoading();
  try {
    const data = await api(`/api/topics/${encodeURIComponent(SUBTOPIC_ID)}`);
    state.topic = data.topic;
    state.tasks = Array.isArray(data.tasks) ? data.tasks : [];
    state.progress = data.progress || {};
    state.stats = data.stats;
    state.currentTaskId = chooseNextTask()?.id || null;
    if (!state.tasks.length) throw new Error('В банке пока нет заданий для этой темы.');
    updateFooter();
    renderTask();
  } catch (err) {
    showError(err.message);
  }
}

els.answerForm.addEventListener('submit', submitAnswer);
els.nextBtn.addEventListener('click', goNext);
els.hintBtn.addEventListener('click', showHint);
els.resetBtn.addEventListener('click', resetProgress);
els.retryBtn.addEventListener('click', loadTopic);
els.showResultBtn.addEventListener('click', openResultModal);
els.modalCloseBtn.addEventListener('click', closeResultModal);
els.modalCloseBtnBottom.addEventListener('click', closeResultModal);
els.modalErrorsBtn.addEventListener('click', startCorrection);
els.resultModal.addEventListener('click', (event) => {
  if (event.target === els.resultModal) closeResultModal();
});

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

loadTopic();
