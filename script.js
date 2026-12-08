
/* STUDYFLOW — Supabase, monthly calendar, date pickers and smart planner */

const SUPABASE_URL = 'https://hzpswdvfuqgcvvfmphww.supabase.co';
const SUPABASE_KEY = 'sb_publishable_Ko0W35AGFtbhBJTU1uDzcQ_aDT17a_7';

const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

let currentUser = null;
let tasks = [];
let exams = [];
let availability = [];

let preferences = {
  daily_study_goal_minutes: 90,
  preferred_session_minutes: 45,
  break_minutes: 10,
  smart_planning_enabled: true
};

let generatedPlan = [];
let visibleMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let selectedDate = dateKey(new Date());
let activeCalendar = null;

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const el = id => document.getElementById(id);

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[char]));

function dateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function parseDate(value) {
  if (!value) return null;
  const [year, month, day] = String(value).slice(0, 10).split('-').map(Number);
  return year && month && day ? new Date(year, month - 1, day) : null;
}

function fmtDate(value, options = {}) {
  const date = parseDate(value);
  return date
    ? date.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', ...options })
    : 'Sin fecha';
}

function fmtTime(value) {
  return value ? String(value).slice(0, 5) : '';
}

function mins(start, end) {
  const [h1, m1] = start.split(':').map(Number);
  const [h2, m2] = end.split(':').map(Number);
  return h2 * 60 + m2 - h1 * 60 - m1;
}

function msg(text, type = 'info') {
  const node = el('appMessage') || el('authMessage');
  if (node) {
    node.textContent = text;
    node.dataset.type = type;
  }
}

function setHTML(id, html) {
  if (el(id)) el(id).innerHTML = html;
}

function setText(id, text) {
  if (el(id)) el(id).textContent = text;
}

function showApp(on) {
  if (el('authScreen')) el('authScreen').hidden = on;
  if (el('app')) el('app').hidden = !on;
}

function taskDate(task) {
  return task.planned_for ? String(task.planned_for).slice(0, 10) : '';
}

function taskStart(task) {
  return fmtTime(task.start_time);
}

function taskDateTime(date, time) {
  return time ? `${date}T${time}:00` : null;
}


/* AUTH */

async function loginWithGoogle() {
  const button = el('googleLoginBtn');
  if (button) button.disabled = true;

  msg('Conectando con Google…');

  const { error } = await db.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin + window.location.pathname
    }
  });

  if (error) {
    msg('No se ha podido iniciar sesión: ' + error.message, 'error');
    if (button) button.disabled = false;
  }
}

async function logout() {
  const { error } = await db.auth.signOut();
  if (error) msg('No se ha podido cerrar sesión: ' + error.message, 'error');
}

async function handleSession(session) {
  if (!session) {
    currentUser = null;
    showApp(false);
    return;
  }

  currentUser = session.user;
  showApp(true);

  const name =
    currentUser.user_metadata?.full_name ||
    currentUser.user_metadata?.name ||
    currentUser.email?.split('@')[0] ||
    'Estudiante';

  setText('userName', name);
  setText('userAvatar', name.charAt(0).toUpperCase());

  const { error } = await db.from('profiles').upsert(
    {
      id: currentUser.id,
      display_name: name
    },
    { onConflict: 'id' }
  );

  if (error) console.warn('Profile:', error.message);

  await loadAll();
}

async function initAuth() {
  const { data, error } = await db.auth.getSession();

  if (error) {
    msg('No se ha podido comprobar la sesión.', 'error');
    return;
  }

  await handleSession(data.session);

  db.auth.onAuthStateChange((_event, session) => {
    setTimeout(() => handleSession(session), 0);
  });
}


/* DATA */

async function loadAll() {
  if (!currentUser) return;

  const [taskResult, examResult, availabilityResult, preferenceResult] = await Promise.all([
    db.from('tasks')
      .select('*')
      .eq('user_id', currentUser.id)
      .order('planned_for', { ascending: true }),

    db.from('exams')
      .select('*')
      .eq('user_id', currentUser.id)
      .order('exam_at', { ascending: true }),

    db.from('availability_blocks')
      .select('*')
      .eq('user_id', currentUser.id)
      .order('weekday', { ascending: true }),

    db.from('user_preferences')
      .select('*')
      .eq('user_id', currentUser.id)
      .maybeSingle()
  ]);

  for (const [name, result] of [
    ['tasks', taskResult],
    ['exams', examResult],
    ['availability', availabilityResult],
    ['preferences', preferenceResult]
  ]) {
    if (result.error) console.error(name, result.error);
  }

  tasks = taskResult.data || [];
  exams = examResult.data || [];
  availability = availabilityResult.data || [];

  if (preferenceResult.data) {
    preferences = { ...preferences, ...preferenceResult.data };
  }

  renderAll();
}

async function insertTask(data) {
  const { error } = await db.from('tasks').insert({
    ...data,
    user_id: currentUser.id
  });

  if (error) {
    console.error(error);
    msg('No se ha podido guardar la actividad: ' + error.message, 'error');
    return false;
  }

  await loadAll();
  msg('Actividad guardada.', 'success');
  return true;
}

async function toggleTask(id) {
  const task = tasks.find(item => item.id === id);
  if (!task) return;

  const completed = task.status !== 'completed';

  const { error } = await db.from('tasks')
    .update({
      status: completed ? 'completed' : 'pending',
      completed_at: completed ? new Date().toISOString() : null
    })
    .eq('id', id)
    .eq('user_id', currentUser.id);

  if (error) {
    msg('No se ha podido actualizar: ' + error.message, 'error');
    return;
  }

  await loadAll();
}

async function deleteTask(id) {
  if (!confirm('¿Quieres eliminar esta actividad?')) return;

  const { error } = await db.from('tasks')
    .delete()
    .eq('id', id)
    .eq('user_id', currentUser.id);

  if (error) {
    msg(error.message, 'error');
    return;
  }

  await loadAll();
}


/* ACTIVITIES */

async function saveActivity(event) {
  event.preventDefault();

  const title = el('activityName').value.trim();
  const date = el('activityDate').value;
  const start = el('activityStart').value;
  const end = el('activityEnd').value;
  const type = el('activityType').value;

  if (!title || !date || !start || !end) {
    msg('Completa todos los campos.', 'error');
    return;
  }

  const duration = mins(start, end);

  if (duration < 5 || duration > 600) {
    msg('La duración debe estar entre 5 minutos y 10 horas, y la hora de fin debe ser posterior al inicio.', 'error');
    return;
  }

  const dbTaskType = ['study', 'homework'].includes(type) ? type : 'other';

  const success = await insertTask({
    title,
    details: '',
    task_type: dbTaskType,
    activity_type: type,
    planned_for: date,
    start_time: start,
    end_time: end,
    due_at: taskDateTime(date, end),
    estimated_minutes: duration,
    difficulty: 2,
    priority: 'normal',
    status: 'pending'
  });

  if (success) {
    event.target.reset();
    el('activityDate').value = '';
    closeModal();
  }
}


/* EXAMS */


function calculatePreparationMinutes(difficulty, knowledge, targetGrade) {
  const difficultyFactor = [0.75, 0.9, 1, 1.25, 1.5][difficulty - 1];
  const knowledgeFactor = [1.5, 1.25, 1, 0.8, 0.65][knowledge - 1];
  const gradeFactor = {
    5: 0.85,
    6: 0.95,
    7: 1,
    8: 1.1,
    9: 1.2,
    10: 1.3
  }[targetGrade] || 1;

  const estimated = 180 * difficultyFactor * knowledgeFactor * gradeFactor;

  // Redondear a bloques de 15 minutos
  return Math.max(45, Math.min(1200, Math.round(estimated / 15) * 15));
}

async function saveExam(e) {
  e.preventDefault();

  const subject = el('examSubject').value.trim();
  const title = el('examTitle').value.trim();
  const date = el('examDate').value;
  const difficulty = Number(el('examDifficulty').value);
  const knowledge = Number(el('examKnowledge').value);
  const targetGrade = 8;
  const notes = el('examTopics').value.trim();

  if (!subject || !title || !date) {
    msg('Completa asignatura, nombre y fecha.', 'error');
    return;
  }

  if (date < dateKey(new Date())) {
    msg('La fecha del examen no puede estar en el pasado.', 'error');
    return;
  }

  const preparationMinutes = calculatePreparationMinutes(
    difficulty,
    knowledge,
    targetGrade
  );

  const { error } = await db.from('exams').insert({
    user_id: currentUser.id,
    subject,
    title,
    exam_at: `${date}T12:00:00`,
    difficulty,
    knowledge_level: knowledge,
    target_grade: targetGrade,
    preparation_minutes: preparationMinutes,
    notes
  });

  if (error) {
    msg('No se ha podido guardar el examen: ' + error.message, 'error');
    return;
  }

  e.target.reset();
  el('examDate').value = '';
  closeModal();
  await loadAll();

  const hours = (preparationMinutes / 60).toFixed(1);

  msg(`Examen guardado. StudyFlow estima ${hours} horas de preparación.`, 'success');
}

async function deleteExam(id) {
  if (!confirm('¿Quieres eliminar este examen?')) return;

  const { error } = await db.from('exams')
    .delete()
    .eq('id', id)
    .eq('user_id', currentUser.id);

  if (error) {
    msg(error.message, 'error');
    return;
  }

  await loadAll();
}


/* AVAILABILITY */

async function saveAvailability(event) {
  event.preventDefault();

  const day = Number(el('availabilityDay').value);
  const start = el('availabilityStart').value;
  const end = el('availabilityEnd').value;

  if (!start || !end || mins(start, end) <= 0) {
    msg('Comprueba las horas.', 'error');
    return;
  }

  const weekday = (day + 6) % 7;

  const { error } = await db.from('availability_blocks').insert({
    user_id: currentUser.id,
    weekday,
    starts_at: start,
    ends_at: end,
    label: 'Tiempo disponible'
  });

  if (error) {
    msg('No se ha podido guardar: ' + error.message, 'error');
    return;
  }

  event.target.reset();
  await loadAll();
  msg('Horario guardado.', 'success');
}

async function deleteAvailability(id) {
  if (!confirm('¿Eliminar este horario?')) return;

  const { error } = await db.from('availability_blocks')
    .delete()
    .eq('id', id)
    .eq('user_id', currentUser.id);

  if (error) {
    msg(error.message, 'error');
    return;
  }

  await loadAll();
}


/* PREFERENCES */

async function savePreferences(event) {
  event.preventDefault();

  const values = {
    user_id: currentUser.id,
    daily_study_goal_minutes: Math.max(15, Math.min(600, Number(el('dailyGoal').value) || 90)),
    preferred_session_minutes: Math.max(10, Math.min(120, Number(el('sessionLength').value) || 45)),
    break_minutes: Math.max(1, Math.min(30, Number(el('breakLength').value) || 10)),
    smart_planning_enabled: true
  };

  const { error } = await db.from('user_preferences').upsert(
    values,
    { onConflict: 'user_id' }
  );

  if (error) {
    msg('No se han podido guardar las preferencias: ' + error.message, 'error');
    return;
  }

  await loadAll();
  msg('Preferencias guardadas.', 'success');
}


/* RENDER */

function renderAll() {
  renderDashboard();
  renderActivities();
  renderExams();
  renderCalendar();
  renderAvailability();
  renderStats();
  renderPreferences();
  renderSelectedDay();
}

function renderDashboard() {
  const today = dateKey(new Date());
  const todayTasks = tasks.filter(task => taskDate(task) === today);

  const completed = todayTasks.filter(task => task.status === 'completed').length;
  const percentage = todayTasks.length
    ? Math.round(completed / todayTasks.length * 100)
    : 0;

  setText('dailyProgress', percentage + '%');
  setText('taskCount', todayTasks.length + ' ACTIVITIES');
  setText('agendaCount', todayTasks.length + ' ACTIVITIES');

  if (el('dailyProgressRing')) {
    el('dailyProgressRing').style.setProperty('--progress', percentage + '%');
  }

  const hour = new Date().getHours();

  setText(
    'greeting',
    hour < 12 ? 'Buenos días' : hour < 20 ? 'Buenas tardes' : 'Buenas noches'
  );

  setText('headerDate', new Date().toLocaleDateString('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long'
  }));

  const upcoming = exams
    .filter(exam => exam.exam_at.slice(0, 10) >= today)
    .slice(0, 3);

  setHTML(
    'upcomingExams',
    upcoming.length
      ? upcoming.map(exam => `
        <article class="exam-mini">
          <div>
            <strong>${esc(exam.title)}</strong>
            <span>${esc(exam.subject || '')}</span>
          </div>
          <time>${fmtDate(exam.exam_at)}</time>
        </article>
      `).join('')
      : '<p class="empty-state">Todavía no tienes exámenes próximos.</p>'
  );
}

function taskCard(task) {
  const completed = task.status === 'completed';
  const time = fmtTime(taskStart(task));

  return `
    <article class="task-card ${completed ? 'completed' : ''}">
      <label class="task-check">
        <input type="checkbox" data-toggle-task="${esc(task.id)}" ${completed ? 'checked' : ''}>
        <span></span>
      </label>
      <div class="task-info">
        <strong>${esc(task.title)}</strong>
        <span>
          ${time ? time + ' · ' : ''}
          ${Number(task.estimated_minutes) || 0} min
          ${task.activity_type ? ' · ' + esc(task.activity_type) : ''}
        </span>
      </div>
      <button class="icon-button" data-delete-task="${esc(task.id)}" aria-label="Eliminar">×</button>
    </article>
  `;
}

function renderActivities() {
  const today = dateKey(new Date());

  const todayTasks = tasks
    .filter(task => taskDate(task) === today)
    .sort((a, b) => (a.start_time || '').localeCompare(b.start_time || ''));

  setHTML(
    'dailyAgenda',
    todayTasks.length
      ? todayTasks.map(taskCard).join('')
      : '<p class="empty-state">No tienes actividades para hoy. ¡Puedes añadir una!</p>'
  );

  const allTasks = [...tasks].sort((a, b) =>
    (taskDate(a) + String(a.start_time || '')).localeCompare(
      taskDate(b) + String(b.start_time || '')
    )
  );

  setHTML(
    'activityList',
    allTasks.length
      ? allTasks.map(task => `
        <div>
          ${taskCard(task)}
          <p class="muted" style="font-size:10px;margin:3px 12px 9px">
            ${fmtDate(taskDate(task))}
          </p>
        </div>
      `).join('')
      : '<p class="empty-state">Aún no tienes actividades.</p>'
  );
}

function renderExams() {
  const sorted = [...exams].sort((a, b) => a.exam_at.localeCompare(b.exam_at));

  setHTML(
    'examList',
    sorted.length
      ? sorted.map(exam => {
        const date = parseDate(exam.exam_at);

        return `
          <article class="exam-card">
            <div class="exam-card-date">
              <strong>${date?.getDate() || ''}</strong>
              <span>${date?.toLocaleDateString('es-ES', { month: 'short' }) || ''}</span>
            </div>
            <div class="exam-card-info">
              <strong>${esc(exam.title)}</strong>
              <span>${esc(exam.subject || '')}</span>
              <small>${exam.preparation_minutes} min de preparación · Dificultad ${exam.difficulty}/5</small>
            </div>
            <button class="icon-button" data-delete-exam="${esc(exam.id)}" aria-label="Eliminar examen">×</button>
          </article>
        `;
      }).join('')
      : '<p class="empty-state">Aún no has añadido exámenes.</p>'
  );
}

function renderAvailability() {
  const names = [
    'Lunes', 'Martes', 'Miércoles', 'Jueves',
    'Viernes', 'Sábado', 'Domingo'
  ];

  setHTML(
    'availabilityList',
    availability.length
      ? availability.map(block => `
        <article class="availability-item">
          <div class="availability-day">
            <i class="availability-dot"></i>
            <strong>${names[block.weekday] || 'Día'}</strong>
          </div>
          <div class="availability-time">
            ${fmtTime(block.starts_at)} — ${fmtTime(block.ends_at)}
          </div>
          <button class="availability-delete" data-delete-availability="${esc(block.id)}" aria-label="Eliminar">×</button>
        </article>
      `).join('')
      : '<p class="empty-state">Añade tus horas libres para que el planificador pueda utilizarlas.</p>'
  );
}

function renderStats() {
  const completed = tasks.filter(task => task.status === 'completed');
  const minutes = completed.reduce(
    (sum, task) => sum + (Number(task.estimated_minutes) || 0),
    0
  );

  const percentage = tasks.length
    ? Math.round(completed.length / tasks.length * 100)
    : 0;

  const cards = [
    ['ACTIVIDADES COMPLETADAS', completed.length],
    ['TOTAL DE ACTIVIDADES', tasks.length],
    ['TASA DE COMPLETADO', percentage + '%'],
    ['EXÁMENES REGISTRADOS', exams.length],
    ['TIEMPO DE ESTUDIO', `${Math.floor(minutes / 60)} h ${minutes % 60} min`]
  ];

  setHTML(
    'statisticsContent',
    cards.map(([label, value]) => `
      <article class="stat-card">
        <span>${label}</span>
        <strong>${value}</strong>
      </article>
    `).join('')
  );
}

function renderPreferences() {
  if (el('dailyGoal')) {
    el('dailyGoal').value = preferences.daily_study_goal_minutes ?? 90;
  }

  if (el('sessionLength')) {
    el('sessionLength').value = preferences.preferred_session_minutes ?? 45;
  }

  if (el('breakLength')) {
    el('breakLength').value = preferences.break_minutes ?? 10;
  }
}


/* MAIN MONTH CALENDAR */

function eventsForDay(key) {
  const dayTasks = tasks.filter(task => taskDate(task) === key);
  const dayExams = exams.filter(exam => exam.exam_at.slice(0, 10) === key);

  return [
    ...dayTasks.map(task => ({
      kind: 'task',
      title: task.title,
      time: task.start_time || '',
      done: task.status === 'completed',
      id: task.id
    })),
    ...dayExams.map(exam => ({
      kind: 'exam',
      title: exam.title,
      time: '',
      done: false,
      id: exam.id,
      subject: exam.subject
    }))
  ].sort((a, b) => a.time.localeCompare(b.time));
}

function renderCalendar() {
  const box = el('weeklyCalendar');
  if (!box) return;

  const year = visibleMonth.getFullYear();
  const month = visibleMonth.getMonth();
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(year, month, 1 - offset);
  const count = Math.ceil((offset + new Date(year, month + 1, 0).getDate()) / 7) * 7;

  setText(
    'monthTitle',
    visibleMonth.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })
  );

  setText('monthSubtitle', `${tasks.length} actividades · ${exams.length} exámenes`);

  let html = '';

  for (let i = 0; i < count; i++) {
    const date = new Date(start);
    date.setDate(start.getDate() + i);

    const key = dateKey(date);
    const outside = date.getMonth() !== month;
    const events = eventsForDay(key);
    const today = key === dateKey(new Date());

    html += `
      <button
        type="button"
        class="month-cell ${outside ? 'outside' : ''} ${today ? 'today' : ''} ${key === selectedDate ? 'selected' : ''}"
        data-select-day="${key}">
        <span class="day-number">
          ${date.getDate()}
          ${today ? '<i class="today-mark"></i>' : ''}
        </span>

        ${events.slice(0, 2).map(event => `
          <span class="calendar-chip ${event.kind === 'exam' ? 'exam' : ''} ${event.done ? 'done' : ''}">
            ${event.kind === 'exam' ? '◆ ' : ''}
            ${event.time ? fmtTime(event.time) + ' ' : ''}
            ${esc(event.title)}
          </span>
        `).join('')}

        ${events.length > 2 ? `<span class="more-chip">+${events.length - 2} más</span>` : ''}
      </button>
    `;
  }

  box.innerHTML = html;
}

function renderSelectedDay() {
  setText(
    'selectedDayTitle',
    fmtDate(selectedDate, { weekday: 'long', year: 'numeric' })
  );

  const events = eventsForDay(selectedDate);
  let html = '';

  for (const event of events) {
    if (event.kind === 'task') {
      const task = tasks.find(item => item.id === event.id);
      if (task) html += taskCard(task);
    } else {
      html += `
        <article class="exam-card">
          <div class="exam-card-date">◆</div>
          <div class="exam-card-info">
            <strong>${esc(event.title)}</strong>
            <span>${esc(event.subject || 'Examen')}</span>
          </div>
          <button class="icon-button" data-delete-exam="${esc(event.id)}" aria-label="Eliminar examen">×</button>
        </article>
      `;
    }
  }

  setHTML(
    'selectedDayItems',
    html || '<p class="empty-state">No tienes nada programado para este día.</p>'
  );
}

function shiftMonth(amount) {
  visibleMonth = new Date(
    visibleMonth.getFullYear(),
    visibleMonth.getMonth() + amount,
    1
  );

  renderCalendar();
}


/* SMART PLANNER */


/* SMART PLANNER */

function sfTimeToMinutes(value) {
  const [hours, minutes] = String(value).slice(0, 5).split(':').map(Number);
  return hours * 60 + minutes;
}

function sfMinutesToTime(value) {
  const hours = Math.floor(value / 60);
  const minutes = value % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

async function generateSmartPlan() {
  const result = el('smartPlanResult');

  if (!currentUser) {
    msg('Inicia sesión para crear tu plan.', 'error');
    return;
  }

  if (!exams.length) {
    result.innerHTML = '<p class="empty-state">Primero añade algún examen.</p>';
    return;
  }

  if (!availability.length) {
    result.innerHTML = '<p class="empty-state">Primero añade tus horas disponibles, incluidos los fines de semana si quieres estudiar esos días.</p>';
    return;
  }

  const sessionLength = Math.max(
    15,
    Number(preferences.preferred_session_minutes) || 45
  );

  const dailyGoal = Math.max(
    15,
    Number(preferences.daily_study_goal_minutes) || 90
  );

  const breakLength = Math.max(
    0,
    Number(preferences.break_minutes) || 0
  );

  const sortedExams = [...exams]
    .filter(exam => exam.exam_at)
    .sort((a, b) => new Date(a.exam_at) - new Date(b.exam_at));

  if (!sortedExams.length) {
    result.innerHTML = '<p class="empty-state">Tus exámenes necesitan tener una fecha.</p>';
    return;
  }

  const remaining = sortedExams.map(exam => ({
    exam,
    minutes: Math.max(45, Number(exam.preparation_minutes) || 180)
  }));

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const lastExam = new Date(sortedExams[sortedExams.length - 1].exam_at);
  lastExam.setHours(0, 0, 0, 0);

  generatedPlan = [];

  for (
    let date = new Date(today);
    date <= lastExam;
    date.setDate(date.getDate() + 1)
  ) {
    const key = dateKey(date);

    // Lunes = 0, martes = 1 ... domingo = 6.
    const weekday = (date.getDay() + 6) % 7;

    const blocks = availability
      .filter(block => Number(block.weekday) === weekday)
      .sort((a, b) =>
        sfTimeToMinutes(a.starts_at) - sfTimeToMinutes(b.starts_at)
      );

    if (!blocks.length) continue;

    let dailyMinutes = 0;
    let previousSession = false;

    for (const block of blocks) {
      let cursor = sfTimeToMinutes(block.starts_at);
      const blockEnd = sfTimeToMinutes(block.ends_at);

      if (key === dateKey(new Date())) {
        const now = new Date();
        cursor = Math.max(cursor, now.getHours() * 60 + now.getMinutes() + 5);
      }

      while (cursor + 15 <= blockEnd && dailyMinutes < dailyGoal) {
        const examItem = remaining.find(item => {
          const examDate = new Date(item.exam.exam_at);
          examDate.setHours(0, 0, 0, 0);
          return item.minutes > 0 && date <= examDate;
        });

        if (!examItem) break;

        const availableMinutes = Math.min(
          sessionLength,
          dailyGoal - dailyMinutes,
          examItem.minutes,
          blockEnd - cursor
        );

        if (availableMinutes < 15) break;

        if (
          previousSession &&
          breakLength > 0 &&
          cursor + breakLength + availableMinutes <= blockEnd
        ) {
          cursor += breakLength;
        }

        const start = sfMinutesToTime(cursor);
        const end = sfMinutesToTime(cursor + availableMinutes);

        generatedPlan.push({
          title: `Estudiar: ${examItem.exam.title}`,
          subject: examItem.exam.subject || 'Estudio',
          date: key,
          start_time: start,
          end_time: end,
          duration: availableMinutes,
          exam_id: examItem.exam.id
        });

        examItem.minutes -= availableMinutes;
        dailyMinutes += availableMinutes;
        cursor += availableMinutes;
        previousSession = true;
      }

      if (dailyMinutes >= dailyGoal) break;
    }
  }

  if (!generatedPlan.length) {
    result.innerHTML = `
      <p class="empty-state">
        No he encontrado huecos disponibles antes de tus exámenes.
        Revisa tus horarios y las fechas.
      </p>
    `;
    return;
  }

  renderSmartPlan();
}

function renderSmartPlan() {
  const result = el('smartPlanResult');

  const grouped = {};

  generatedPlan.forEach((session, index) => {
    if (!grouped[session.date]) grouped[session.date] = [];
    grouped[session.date].push({ ...session, index });
  });

  let html = `
    <div class="smart-plan-heading">
      <h3>Tu plan de estudio</h3>
      <p>${generatedPlan.length} sesiones organizadas automáticamente</p>
    </div>
  `;

  Object.entries(grouped).forEach(([date, sessions]) => {
    html += `
      <div class="smart-plan-day">
        <h4>${fmtDate(date, { weekday: 'long' })}</h4>
    `;

    sessions.forEach((session, position) => {
      if (position > 0) {
        html += `
          <div class="smart-plan-break">
            <em>break</em>
          </div>
        `;
      }

      html += `
        <article class="smart-plan-session">
          <div>
            <strong>${esc(session.title)}</strong>
            <span>${esc(session.subject)}</span>
            <small>
              ${fmtTime(session.start_time)} – ${fmtTime(session.end_time)}
              · ${session.duration} min
            </small>
          </div>
          <button
            class="secondary-button"
            type="button"
            data-add-plan="${session.index}"
          >
            Añadir
          </button>
        </article>
      `;
    });

    html += '</div>';
  });

  html += `
    <button class="primary-button" type="button" id="addAllPlan">
      Añadir todo a mi agenda
    </button>
  `;

  result.innerHTML = html;
}

async function addPlan(index) {
  const session = generatedPlan[index];

  if (!session || !currentUser) return;

 
const { error } = await db.from('tasks').insert({
  user_id: currentUser.id,
  title: session.title,
  details: `Sesión de estudio de ${session.subject}.`,
  estimated_minutes: session.duration,
  planned_for: session.date,
  start_time: session.start_time,
  end_time: session.end_time,
  status: 'pending'
});

if (error) {
  msg('No se ha podido añadir la sesión: ' + error.message, 'error');
  return;
}

generatedPlan.splice(index, 1);
await loadAll();

if (generatedPlan.length) {
  renderSmartPlan();
} else {
  el('smartPlanResult').innerHTML =
    '<p class="empty-state">¡Has añadido todas las sesiones a tu agenda!</p>';
}

msg('Sesión añadida a tu agenda.', 'success');
}


async function addAllPlan() {
  if (!currentUser || !generatedPlan.length) return;

  
const rows = generatedPlan.map(session => ({
  user_id: currentUser.id,
  title: session.title,
  details: `Sesión de estudio de ${session.subject}.`,
  estimated_minutes: session.duration,
  planned_for: session.date,
  start_time: session.start_time,
  end_time: session.end_time,
  status: 'pending'
}));


  const { error } = await db.from('tasks').insert(rows);

  if (error) {
    msg('No se ha podido guardar el plan: ' + error.message, 'error');
    return;
  }

  generatedPlan = [];
  await loadAll();

  el('smartPlanResult').innerHTML =
    '<p class="empty-state">¡Tu plan se ha añadido correctamente a la agenda!</p>';

  msg('Plan añadido correctamente.', 'success');
}


/* MINI DATE PICKERS */

function drawDatePicker(popup, input) {
  const value = parseDate(input.value);
  const base = activeCalendar?.month || value || new Date();

  const year = base.getFullYear();
  const month = base.getMonth();
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const today = dateKey(new Date());

  let html = `
    <div class="mini-calendar-header">
      <button type="button" data-mini-prev aria-label="Mes anterior">‹</button>
      <strong>${base.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })}</strong>
      <button type="button" data-mini-next aria-label="Mes siguiente">›</button>
    </div>

    <div class="mini-calendar-grid">
      ${['L', 'M', 'X', 'J', 'V', 'S', 'D']
        .map(day => `<span class="calendar-weekday">${day}</span>`)
        .join('')}
  `;

  for (let i = 0; i < offset; i++) {
    html += '<span class="calendar-empty"></span>';
  }

  for (let day = 1; day <= days; day++) {
    const date = new Date(year, month, day);
    const key = dateKey(date);

    html += `
      <button
        type="button"
        class="calendar-day ${key === input.value ? 'selected' : ''} ${key === today ? 'today' : ''}"
        data-mini-day="${key}">
        ${day}
      </button>
    `;
  }

  popup.innerHTML = html + '</div>';
  popup.hidden = false;
}

function openDatePicker(inputId, popupId) {
  const input = el(inputId);
  const popup = el(popupId);

  if (!input || !popup) return;

  closeDatePicker();

  activeCalendar = {
    input,
    popup,
    month: parseDate(input.value) || new Date()
  };

  drawDatePicker(popup, input);
}

function closeDatePicker() {
  $$('.date-calendar').forEach(popup => popup.hidden = true);
  activeCalendar = null;
}

function setupDatePickers() {
  [
    ['activityDate', 'activityCalendar'],
    ['examDate', 'examCalendar']
  ].forEach(([inputId, popupId]) => {
    const input = el(inputId);
    const trigger = document.querySelector(`[data-calendar="${popupId}"]`);

    input?.addEventListener('click', () => openDatePicker(inputId, popupId));
    trigger?.addEventListener('click', () => openDatePicker(inputId, popupId));
  });

  document.addEventListener('click', event => {
    if (!event.target.closest('.date-field')) {
      closeDatePicker();
    }
  });
}


/* NAVIGATION, MODALS, THEME AND USER MENU */

function navigate(page) {
  $$('[data-page]').forEach(button => {
    button.classList.toggle('active', button.dataset.page === page);
  });

  $$('.page').forEach(section => {
    const active = section.id === `page-${page}`;
    section.hidden = !active;
    section.classList.toggle('active', active);
  });
}

function openModal(id) {
  const modal = el(id);

  if (modal) {
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
  }
}

function closeModal() {
  $$('.modal').forEach(modal => modal.hidden = true);
  document.body.style.overflow = '';
  closeDatePicker();
}

function setupTheme() {
  const saved = localStorage.getItem('studyflow-theme') || 'dark';
  document.body.dataset.theme = saved;

  el('themeToggle')?.addEventListener('click', () => {
    const next = document.body.dataset.theme === 'dark' ? 'light' : 'dark';

    document.body.dataset.theme = next;
    localStorage.setItem('studyflow-theme', next);
  });
}

function setupUserMenu() {
  const menu = $('.user-menu');
  const avatar = el('userAvatar');

  if (!menu || !avatar) return;

  avatar.addEventListener('click', event => {
    event.stopPropagation();
    menu.classList.toggle('open');
  });

  document.addEventListener('click', event => {
    if (!menu.contains(event.target)) {
      menu.classList.remove('open');
    }
  });

  avatar.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      menu.classList.toggle('open');
    }
  });

  el('logoutBtn')?.addEventListener('click', logout);
}

function updateClock() {
  const date = new Date();

  setText('liveClock', date.toLocaleTimeString('es-ES', {
    hour: '2-digit',
    minute: '2-digit'
  }));

  setText('headerDate', date.toLocaleDateString('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long'
  }));
}


/* EVENT LISTENERS */

function setupEvents() {
  el('googleLoginBtn')?.addEventListener('click', loginWithGoogle);

  el('activityForm')?.addEventListener('submit', saveActivity);
  el('examForm')?.addEventListener('submit', saveExam);
  el('availabilityForm')?.addEventListener('submit', saveAvailability);
  el('preferencesForm')?.addEventListener('submit', savePreferences);

  el('generatePlanBtn')?.addEventListener('click', generateSmartPlan);

  el('prevMonth')?.addEventListener('click', () => shiftMonth(-1));
  el('nextMonth')?.addEventListener('click', () => shiftMonth(1));

  el('todayMonth')?.addEventListener('click', () => {
    visibleMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    selectedDate = dateKey(new Date());
    renderCalendar();
    renderSelectedDay();
  });

  el('addActivityBtn')?.addEventListener('click', () => {
    openModal('activityModal');
  });

  el('addScheduleActivityBtn')?.addEventListener('click', () => {
    el('activityDate').value = selectedDate;
    openModal('activityModal');
  });

  el('addExamBtn')?.addEventListener('click', () => {
    openModal('examModal');
  });

  $$('[data-page]').forEach(button => {
    button.addEventListener('click', () => navigate(button.dataset.page));
  });

  $$('[data-close], [data-close-modal]').forEach(button => {
    button.addEventListener('click', closeModal);
  });

  $$('.modal').forEach(modal => {
    modal.addEventListener('click', event => {
      if (event.target === modal) closeModal();
    });
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeModal();
  });

  document.addEventListener('click', event => {
    const selectedDay = event.target.closest('[data-select-day]');

    if (selectedDay) {
      selectedDate = selectedDay.dataset.selectDay;
      renderCalendar();
      renderSelectedDay();
      return;
    }

    const toggle = event.target.closest('[data-toggle-task]');
    if (toggle) {
      toggleTask(toggle.dataset.toggleTask);
      return;
    }

    const deleteTaskButton = event.target.closest('[data-delete-task]');
    if (deleteTaskButton) {
      deleteTask(deleteTaskButton.dataset.deleteTask);
      return;
    }

    const deleteExamButton = event.target.closest('[data-delete-exam]');
    if (deleteExamButton) {
      deleteExam(deleteExamButton.dataset.deleteExam);
      return;
    }

    const deleteAvailabilityButton = event.target.closest('[data-delete-availability]');
    if (deleteAvailabilityButton) {
      deleteAvailability(deleteAvailabilityButton.dataset.deleteAvailability);
      return;
    }

    const addPlanButton = event.target.closest('[data-add-plan]');
    if (addPlanButton) {
      addPlan(Number(addPlanButton.dataset.addPlan));
      return;
    }

    if (event.target.closest('#addAllPlan')) {
      addAllPlan();
      return;
    }

    if (activeCalendar) {
      const previous = event.target.closest('[data-mini-prev]');
      const next = event.target.closest('[data-mini-next]');
      const selected = event.target.closest('[data-mini-day]');

      if (previous || next) {
        const month = activeCalendar.month;

        activeCalendar.month = new Date(
          month.getFullYear(),
          month.getMonth() + (previous ? -1 : 1),
          1
        );

        drawDatePicker(activeCalendar.popup, activeCalendar.input);
        return;
      }

      if (selected) {
        activeCalendar.input.value = selected.dataset.miniDay;
        closeDatePicker();
        return;
      }
    }
  });
}


/* START */

async function init() {
  setupEvents();
  setupDatePickers();
  setupTheme();
  setupUserMenu();
  updateClock();
  setInterval(updateClock, 30000);
  await initAuth();
}

init();
// =================================
// STUDYFLOW - AYUDA FLOTANTE
// =================================

const helpButton = document.getElementById('helpButton');
const helpPanel = document.getElementById('helpPanel');
const closeHelp = document.getElementById('closeHelp');

if (helpButton && helpPanel && closeHelp) {
  helpButton.addEventListener('click', () => {
    helpPanel.classList.toggle('hidden');
  });

  closeHelp.addEventListener('click', () => {
    helpPanel.classList.add('hidden');
  });
}