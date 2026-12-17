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
  resultPending: document.getElementById('resultPending'),
  resultPanel: document.getElementById('resultPanel'),
  solvedProgressBar: document.getElementById('solvedProgressBar'),
  solvedProgressFill: document.getElementById('solvedProgressFill'),
  solvedCount: document.getElementById('solvedCount'),
  solvedTotal: document.getElementById('solvedTotal'),
  scoreRing: document.getElementById('scoreRing'),
  scoreValue: document.getElementById('scoreValue'),
  totalAttempts: document.getElementById('totalAttempts'),
  correctAttempts: document.getElementById('correctAttempts'),
  tasksCorrect: document.getElementById('tasksCorrect'),
  resetBtn: document.getElementById('resetBtn'),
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

function renderStats() {
  const stats = state.stats || {
    score: 0,
    totalAttempts: 0,
    correctAttempts: 0,
    tasksInBank: state.tasks.length,
    tasksSolved: 0,
    tasksCorrect: 0,
  };
  const total = Number(stats.tasksInBank || state.tasks.length || 0);
  const solved = Math.min(total, Number(stats.tasksSolved || 0));
  const allSolved = total > 0 && solved >= total;

  // Баллы скрыты, пока ученик не прошёл все задания темы.
  els.resultPending.hidden = allSolved;
  els.resultPanel.hidden = !allSolved;

  els.solvedCount.textContent = String(solved);
  els.solvedTotal.textContent = String(total);
  const percent = total ? Math.round((solved / total) * 100) : 0;
  els.solvedProgressFill.style.width = `${percent}%`;
  els.solvedProgressBar.setAttribute('aria-valuenow', String(percent));

  if (!allSolved) return;

  const score = Math.max(0, Math.min(100, Number(stats.score) || 0));
  els.scoreValue.textContent = String(score);
  els.scoreRing.style.setProperty('--score', String(score));
  els.totalAttempts.textContent = String(stats.totalAttempts || 0);
  els.correctAttempts.textContent = String(stats.correctAttempts || 0);
  els.tasksCorrect.textContent = `${stats.tasksCorrect || 0} / ${total}`;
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
  state.answered = true;
  state.lastAnsweredTaskId = result.taskId;
  state.stats = result.stats;
  state.progress = result.progress || state.progress;
  renderStats();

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
    renderStats();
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
    renderStats();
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

els.answerInput.addEventListener('input', () => {
  if (els.answerInput.getAttribute('aria-invalid') === 'true') {
    els.answerInput.setAttribute('aria-invalid', 'false');
    els.answerInput.placeholder = 'Например: −3; 3 или нет корней';
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && state.answered && !els.feedback.hidden) {
    if (document.activeElement === els.nextBtn || document.activeElement === els.answerInput) return;
    event.preventDefault();
    goNext();
  }
});

loadTopic();
