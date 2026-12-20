// Écran de saisie pendant la séance : pensé pour une main, gros boutons,
// valeurs reprises de la dernière fois, minuteur de repos automatique.
import { db, save, remove, setsOfWorkout, exerciseName, exerciseOf, lastPerformance, cardioOf, isAssisted, isTimed, fmtSet, fmtReps } from '../store.js';
import { esc, openSheet, toast, confirmDialog, buzz } from '../ui.js';
import { photoStrip, thumb } from '../exo-img.js';
import { advise, ADVICE_ICON } from '../progression.js';
import { adjust, snap, stepLabel, openMachineSheet } from '../loads.js';
import { goalsOf, progressOf, goalTitle } from '../goals.js';
import { uuid, e1rm, fmtNum, fmtDay, round, isoDate, toNum, toField } from '../calc.js';
import { getSettings } from '../settings.js';
import { startRest, primeAudio, stop as stopTimer } from '../timer.js';
import { openExercisePicker, MUSCLES } from '../picker.js';
import { exerciseSummary, fmt as fmtKg } from '../exo-search.js';
import { openCardioSheet, CARDIO } from './today.js';

// ---------- Séance en cours (mémorisée sur le téléphone) ----------
const ACTIVE = 'charge-active';
export const activeWorkoutId = () => {
  const id = localStorage.getItem(ACTIVE);
  if (id && !db.workouts.some((w) => w.id === id)) { localStorage.removeItem(ACTIVE); return null; }
  return id;
};
export const setActiveWorkout = (id) => (id ? localStorage.setItem(ACTIVE, id) : localStorage.removeItem(ACTIVE));

// Séance oubliée : plus rien de saisi depuis 4 h => on la clôture (vide : on la supprime).
// Sinon le lendemain, les séries s'ajouteraient à la séance de la veille.
const STALE_MS = 4 * 3600e3;
const lastActivity = (w) => Math.max(Date.parse(w.created_at) || 0,
  ...db.workout_sets.filter((s) => s.workout_id === w.id).map((s) => Date.parse(s.created_at) || 0),
  ...db.cardio_sessions.filter((c) => c.workout_id === w.id).map((c) => Date.parse(c.created_at) || 0));
const isEmpty = (w) => !db.workout_sets.some((s) => s.workout_id === w.id) && !db.cardio_sessions.some((c) => c.workout_id === w.id);

export function tidyWorkouts() {
  let closed = null;
  const id = activeWorkoutId();
  const active = id && db.workouts.find((w) => w.id === id);
  if (active && Date.now() - lastActivity(active) > STALE_MS) {
    setActiveWorkout(null);
    if (!isEmpty(active)) closed = active;
  }
  // séances vides abandonnées (démarrées puis quittées sans rien noter)
  const current = activeWorkoutId();
  db.workouts
    .filter((w) => w.user_id === db.me && w.id !== current && isEmpty(w) && Date.now() - (Date.parse(w.created_at) || 0) > STALE_MS)
    .forEach((w) => { remove('workouts', w.id); localStorage.removeItem(extraKey(w.id)); });
  return closed;
}

// Exercices ajoutés en cours de séance (pas encore de série)
const extraKey = (wid) => 'charge-extra:' + wid;
const getExtra = (wid) => JSON.parse(localStorage.getItem(extraKey(wid)) || '[]');
const setExtra = (wid, list) => localStorage.setItem(extraKey(wid), JSON.stringify(list));

// Valeurs en cours de réglage (+/-) pour chaque exercice
const drafts = new Map();
let openExId = null;
let openForWorkout = null;
let chronoTimer, wakeLock;

function plannedItems(w) {
  if (!w.program_day_id) return [];
  return db.program_exercises.filter((x) => x.program_day_id === w.program_day_id).sort((a, b) => a.position - b.position);
}

function exerciseOrder(w, sets) {
  const order = [];
  const add = (id) => { if (id && !order.includes(id)) order.push(id); };
  plannedItems(w).forEach((it) => add(it.exercise_id));
  sets.forEach((s) => add(s.exercise_id));
  getExtra(w.id).forEach(add);
  return order;
}

// Full body : muscles déjà travaillés dans cette séance
function coverageHtml(sets) {
  const count = new Map();
  sets.filter((s) => !s.is_warmup).forEach((s) => {
    const m = exerciseOf(s.exercise_id)?.muscle_group;
    if (m) count.set(m, (count.get(m) || 0) + 1);
  });
  const main = ['Pectoraux', 'Dos', 'Épaules', 'Quadriceps', 'Ischios', 'Fessiers', 'Biceps', 'Triceps', 'Abdos', 'Mollets'];
  const list = [...main, ...MUSCLES.filter((m) => count.has(m) && !main.includes(m))];
  return `<section class="coverage" aria-label="Muscles travaillés">${list.map((m) =>
    `<span class="cov ${count.has(m) ? 'on' : ''}">${count.has(m) ? '✓ ' : ''}${esc(m)}${count.get(m) ? ` <small>${count.get(m)}</small>` : ''}</span>`).join('')}</section>`;
}

// Série « de travail » : ni échauffement, ni dégressive (enchaînée sans repos après une série)
const isWork = (s) => !s.is_warmup && !s.is_dropset;

// Superset : exercice enchaîné juste après celui-ci (et inversement)
function supersetNext(items, exId) {
  const i = items.findIndex((x) => x.exercise_id === exId);
  return i >= 0 && items[i].superset_next && items[i + 1] ? items[i + 1].exercise_id : null;
}
function supersetHead(items, exId) {
  let i = items.findIndex((x) => x.exercise_id === exId);
  while (i > 0 && items[i - 1].superset_next) i--;
  return i >= 0 ? items[i].exercise_id : null;
}

// Valeurs proposées pour la prochaine série
function suggestion(w, exId, doneSets, plan) {
  if (doneSets.length) {
    const l = doneSets[doneSets.length - 1];
    return { w: Number(l.weight_kg), r: l.reps };
  }
  const a = advise(w.user_id, exId, plan, w.id);
  return { w: a.w, r: a.r };
}

async function keepScreenOn() {
  try { if ('wakeLock' in navigator && document.visibilityState === 'visible') wakeLock = await navigator.wakeLock.request('screen'); } catch {}
}

export function leaveSession() {
  clearInterval(chronoTimer);
  try { wakeLock?.release(); } catch {}
  wakeLock = null;
}

export function renderSession(root, workoutId) {
  const w = db.workouts.find((x) => x.id === workoutId);
  if (!w) {
    root.innerHTML = `<section class="card empty"><p class="big">Séance introuvable</p><a class="btn btn-ghost" href="#/today">Retour</a></section>`;
    return;
  }
  if (w.user_id !== db.me) { location.hash = '#/workout/' + w.id; return; }
  if (openForWorkout !== w.id) { openForWorkout = w.id; openExId = null; drafts.clear(); }

  const sets = setsOfWorkout(w.id);
  const plan = new Map(plannedItems(w).map((it) => [it.exercise_id, it]));
  const order = exerciseOrder(w, sets);
  const isToday = w.performed_on === isoDate();
  const settings = getSettings();

  // exercice ouvert par défaut : le premier pas terminé
  if (!openExId || !order.includes(openExId)) {
    openExId = order.find((id) => {
      const target = plan.get(id)?.target_sets || 0;
      return sets.filter((s) => s.exercise_id === id && isWork(s)).length < (target || 1);
    }) || order[order.length - 1] || null;
  }

  // records avant cette séance (pour détecter un nouveau record)
  const prevBest = new Map();
  db.workout_sets.forEach((s) => {
    if (s.user_id !== db.me || s.workout_id === w.id || s.is_warmup) return;
    prevBest.set(s.exercise_id, Math.max(prevBest.get(s.exercise_id) || 0, e1rm(s.weight_kg, s.reps)));
  });

  const card = (exId, idx) => {
    const p = plan.get(exId);
    const done = sets.filter((s) => s.exercise_id === exId);
    const workCount = done.filter(isWork).length;
    const isOpen = exId === openExId;
    const timed = isTimed(exId);
    const uni = !!exerciseOf(exId)?.is_unilateral;
    const items = plannedItems(w);
    const ssNext = supersetNext(items, exId);
    const ssPrev = items.find((x, i) => x.superset_next && items[i + 1]?.exercise_id === exId)?.exercise_id;
    const target = p ? `${p.target_sets} × ${esc(fmtReps(exId, p.target_reps))}${p.target_weight_kg ? ` · ${fmtNum(p.target_weight_kg, 2)} kg` : ''} · repos ${Math.floor(p.rest_seconds / 60)}:${String(p.rest_seconds % 60).padStart(2, '0')}` : (() => { const sm = exerciseSummary(w.user_id, exId); return sm?.record ? `Max ${esc(fmtKg(sm.record))}` : 'Nouvel exercice'; })();
    const complete = p && workCount >= p.target_sets;
    let body = '';
    if (isOpen) {
      const last = lastPerformance(w.user_id, exId, w.id);
      const d = drafts.get(exId) || { ...suggestion(w, exId, done, p), warm: false, drop: false };
      drafts.set(exId, d);
      let best = prevBest.get(exId) || 0;
      body = `
        ${photoStrip(exId, w.user_id)}
        ${!done.length ? (() => { const a = advise(w.user_id, exId, p, w.id); return `<p class="advice advice-${a.kind}"><span aria-hidden="true">${ADVICE_ICON[a.kind]}</span> ${esc(a.text)}</p>`; })() : ''}
        ${last ? `<p class="last-time"><span>Dernière fois, ${fmtDay(last.workout.performed_on)}</span>
          ${last.sets.map((s) => `<b class="${s.is_warmup ? 'warm' : ''}">${esc(fmtSet(s))}</b>`).join(' ')}</p>` : '<p class="last-time"><span>Première fois sur cet exercice</span></p>'}
        ${(() => { const sm = last && exerciseSummary(w.user_id, exId); return sm?.record && sm.sessions.length > 1 ? `<p class="last-time"><span>Ton max${isAssisted(exId) ? ' (le moins d\'assistance)' : ''}, ${fmtDay(sm.sessions.find((x) => x.sets.includes(sm.record))?.w.performed_on || sm.lastDate)}</span> <b class="rec">🏆 ${esc(fmtKg(sm.record))}</b></p>` : ''; })()}
        ${p?.notes ? `<p class="coach-note" data-noi18n>📝 ${esc(p.notes)}</p>` : ''}
        ${done.length ? `<ol class="set-list">${done.map((s, i) => {
          const est = e1rm(s.weight_kg, s.reps);
          const pr = !s.is_warmup && est > best && best > 0 && !isAssisted(exId);
          if (!s.is_warmup) best = Math.max(best, est);
          return `<li><button class="set-row ${s.is_dropset ? 'is-drop' : ''}" data-edit="${s.id}">
            <span class="set-n">${s.is_warmup ? 'É' : s.is_dropset ? '↘' : done.slice(0, i + 1).filter(isWork).length}</span>
            <span class="set-val">${timed ? esc(fmtSet(s)) : `${fmtNum(s.weight_kg, 2)} kg × ${s.reps}`}</span>
            <span class="set-1rm">${pr ? '🏆 ' : ''}${s.is_warmup ? 'échauff.' : s.is_dropset ? 'dégressive' : timed ? 'tenu' : `1RM ${round(est)}`}</span></button></li>`;
        }).join('')}</ol>` : ''}
        <div class="entry">
          <div class="stepper" data-field="w">
            <span class="stepper-label">Charge (kg) <button type="button" class="mach-btn" data-machine="${exId}" aria-label="Régler les crans de la machine">⚙ ${esc(stepLabel(exId))}</button></span>
            <div class="stepper-row">
              <button class="step" data-delta="-1" aria-label="Charge précédente">−</button>
              <input class="step-input" type="text" inputmode="decimal" autocomplete="off" value="${toField(d.w)}" aria-label="Charge en kg">
              <button class="step" data-delta="1" aria-label="Charge suivante">+</button>
            </div>
          </div>
          <div class="stepper" data-field="r">
            <span class="stepper-label">${timed ? 'Durée (secondes)' : 'Répétitions'}${uni ? ' <small>par côté</small>' : ''}</span>
            <div class="stepper-row">
              <button class="step" data-delta="-1" aria-label="${timed ? '5 secondes de moins' : 'Une répétition de moins'}">−</button>
              <input class="step-input" type="number" inputmode="numeric" step="1" min="0" max="${timed ? 300 : 999}" value="${d.r}" aria-label="${timed ? 'Durée en secondes' : 'Répétitions'}">
              <button class="step" data-delta="1" aria-label="${timed ? '5 secondes de plus' : 'Une répétition de plus'}">+</button>
            </div>
          </div>
          <div class="chips">
            <label class="chip-toggle"><input type="checkbox" class="warm-toggle" ${d.warm ? 'checked' : ''}><span>Échauffement</span></label>
            ${db.v5 && workCount && !timed ? `<label class="chip-toggle"><input type="checkbox" class="drop-toggle" ${d.drop ? 'checked' : ''}><span>↘ Dégressive</span></label>` : ''}
          </div>
          ${ssNext ? `<p class="ss-hint">🔗 Superset : enchaîne avec <b>${esc(exerciseName(ssNext))}</b>, sans repos</p>` : ''}
          <button class="btn btn-primary btn-xxl validate">${d.warm ? "Valider l'échauffement" : d.drop ? 'Valider la dégressive' : `Valider la série ${workCount + 1}`}</button>
          ${!done.length && !p ? `<button class="btn-link remove-ex">Retirer cet exercice</button>` : ''}
        </div>`;
    }
    return `<section class="ex-card ${isOpen ? 'open' : ''} ${complete ? 'complete' : ''}" data-ex="${exId}">
      <button class="ex-head" aria-expanded="${isOpen}">
        <span class="ex-pic">${thumb(exId, w.user_id)}<span class="ex-idx">${complete ? '✔' : idx + 1}</span></span>
        <span class="ex-title">${esc(exerciseName(exId))}<small>${ssPrev || ssNext ? '🔗 ' : ''}${target}</small></span>
        <span class="ex-count">${workCount}${p ? '/' + p.target_sets : ''}</span>
      </button>
      ${body}
    </section>`;
  };

  const cardio = cardioOf(db.me).filter((c) => c.workout_id === w.id);
  const elapsed = () => Math.max(0, Math.round((Date.now() - new Date(w.created_at).getTime()) / 60000));

  root.innerHTML = `
    <header class="page-head head-row session-head">
      <div>
        <a class="back" href="#/today">‹ Accueil</a>
        <h1>${esc(w.split_label || 'Séance')}</h1>
        <p class="muted small">${isToday ? `<span id="chrono">${elapsed()} min</span> · ` : `${fmtDay(w.performed_on)} · `}${sets.length} série${sets.length > 1 ? 's' : ''}</p>
      </div>
    </header>
    ${!w.program_day_id && order.length ? coverageHtml(sets) : ''}
    ${order.length ? order.map(card).join('') : `<section class="card empty stack-tight"><p class="big">C'est parti 💪</p><p class="muted">Ajoute les exercices au fur et à mesure : tu verras ta dernière charge et ton max pour chacun.</p>
      <button class="btn btn-primary btn-xl" id="add-first">＋ Ajouter un exercice</button></section>`}
    ${cardio.map((c) => `<button class="card cardio-row" data-cardio="${c.id}">🏃 ${esc(CARDIO[c.machine] || c.machine)} · ${fmtNum(c.duration_min)} min${c.distance_km ? ` · ${fmtNum(c.distance_km, 2)} km` : ''}${c.avg_hr ? ` · ${c.avg_hr} bpm` : ''}</button>`).join('')}
    <div class="row-2">
      <button class="btn btn-ghost" id="add-ex">＋ Exercice</button>
      <button class="btn btn-ghost" id="add-cardio">＋ Cardio</button>
    </div>
    <button class="btn btn-primary btn-xl" id="finish">Terminer la séance</button>
    ${!sets.length && !cardio.length ? `<button class="btn-link danger-link" id="abandon">Abandonner cette séance</button>` : ''}
  `;

  // ---- interactions ----
  root.querySelectorAll('.ex-head').forEach((b) => b.addEventListener('click', () => {
    const id = b.closest('.ex-card').dataset.ex;
    openExId = openExId === id ? '' : id;
    renderSession(root, w.id);
    root.querySelector(`[data-ex="${id}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }));

  const openCard = root.querySelector('.ex-card.open');
  if (openCard) {
    const exId = openCard.dataset.ex;
    const d = drafts.get(exId);
    openCard.querySelectorAll('.stepper').forEach((st) => {
      const field = st.dataset.field;
      const input = st.querySelector('input');
      st.querySelectorAll('.step').forEach((b) => b.addEventListener('click', () => {
        const cur = toNum(input.value) || 0, dir = Number(b.dataset.delta);
        const v = field === 'w' ? adjust(exId, cur, dir) : Math.max(0, cur + dir * (isTimed(exId) ? 5 : 1));
        input.value = toField(v); d[field] = v; buzz(10);
      }));
      input.addEventListener('input', () => { d[field] = toNum(input.value) ?? 0; });
      input.addEventListener('focus', () => input.select());
    });
    openCard.querySelector('[data-machine]')?.addEventListener('click', () => openMachineSheet(exId, { onSaved: () => renderSession(root, w.id) }));
    openCard.querySelector('.warm-toggle').addEventListener('change', (e) => {
      d.warm = e.target.checked; if (d.warm) d.drop = false; renderSession(root, w.id);
    });
    // Dégressive : on propose ~20 % de moins que la dernière série, sans repos
    openCard.querySelector('.drop-toggle')?.addEventListener('change', (e) => {
      d.drop = e.target.checked;
      if (d.drop) {
        d.warm = false;
        const last = sets.filter((s) => s.exercise_id === exId && !s.is_warmup).pop();
        if (last) { d.w = isAssisted(exId) ? adjust(exId, Number(last.weight_kg), +1) : snap(exId, Number(last.weight_kg) * 0.8); d.r = last.reps; }
      }
      renderSession(root, w.id);
    });
    openCard.querySelector('.validate').addEventListener('click', () => {
      primeAudio();
      const weight = Number(d.w), reps = Math.round(Number(d.r));
      if (Number.isNaN(weight)) { toast('Charge invalide (ex. 62,5)', 'error'); return; }
      if (!(reps > 0)) { toast(isTimed(exId) ? 'Indique la durée en secondes' : 'Indique le nombre de répétitions', 'error'); return; }
      if (reps > 300) { toast(isTimed(exId) ? 'Maximum 300 secondes (5 min) par série' : 'Maximum 300 répétitions', 'error'); return; }
      if (weight < 0 || weight > 1000) { toast('Charge invalide', 'error'); return; }
      const done = sets.filter((s) => s.exercise_id === exId);
      const goalsBefore = goalsOf(db.me).filter((g) => g.kind === 'charge' && g.exercise_id === exId && !progressOf(g).done);
      save('workout_sets', {
        id: uuid(), workout_id: w.id, user_id: db.me, exercise_id: exId,
        set_number: done.length + 1, reps, weight_kg: weight, is_warmup: !!d.warm,
        ...(db.v5 ? { is_dropset: !!d.drop && !d.warm } : {}),
        created_at: new Date().toISOString(),
      });
      buzz(40);
      const est = e1rm(weight, reps);
      const before = Math.max(prevBest.get(exId) || 0, ...done.filter(isWork).map((s) => e1rm(s.weight_kg, s.reps)));
      const reached = goalsBefore.find((g) => progressOf(g).done);
      if (reached) toast(`🎉 Objectif atteint : ${goalTitle(reached)} ${fmtNum(reached.target_value, 2)} kg !`, 'ok');
      else if (!d.warm && before > 0 && est > before && !isAssisted(exId)) toast(`🏆 Nouveau record ! 1RM estimé ${round(est)} kg`, 'ok');
      const p = plan.get(exId);
      const items = plannedItems(w);
      const ssNext = !d.warm && !d.drop ? supersetNext(items, exId) : null;
      const remaining = (id) => sets.filter((s) => s.exercise_id === id && isWork(s)).length + (id === exId && !d.warm && !d.drop ? 1 : 0) < (plan.get(id)?.target_sets || 1);
      if (d.drop) stopTimer(); // dégressive : enchaînée, pas de repos
      else if (ssNext) stopTimer(); // superset : on passe tout de suite à l'exercice suivant
      else startRest(d.warm ? Math.min(60, p?.rest_seconds || settings.restSeconds) : (p?.rest_seconds || settings.restSeconds));
      const head = supersetHead(items, exId);
      if (ssNext && remaining(ssNext)) openExId = ssNext;
      else if (!d.warm && !d.drop && head && head !== exId && remaining(head)) openExId = head; // fin du tour de superset
      else {
        // exercice terminé => on passe au suivant
        const workDone = done.filter(isWork).length + (d.warm || d.drop ? 0 : 1);
        if (p && workDone >= p.target_sets) {
          const next = order.find((id) => id !== exId && remaining(id));
          if (next) openExId = next;
        }
      }
      drafts.delete(exId);
      renderSession(root, w.id);
    });
    openCard.querySelector('.remove-ex')?.addEventListener('click', () => {
      setExtra(w.id, getExtra(w.id).filter((x) => x !== exId));
      openExId = null;
      renderSession(root, w.id);
    });
    openCard.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () =>
      editSet(db.workout_sets.find((s) => s.id === b.dataset.edit), () => renderSession(root, w.id))));
  }

  const pick = () => openExercisePicker({
    uid: w.user_id, exclude: order,
    onPick: (ex) => {
      if (!order.includes(ex.id)) setExtra(w.id, [...getExtra(w.id), ex.id]);
      openExId = ex.id;
      renderSession(root, w.id);
      root.querySelector(`[data-ex="${ex.id}"]`)?.scrollIntoView({ block: 'start' });
    },
  });
  root.querySelector('#add-ex').addEventListener('click', pick);
  root.querySelector('#add-first')?.addEventListener('click', pick);
  root.querySelector('#add-cardio').addEventListener('click', () =>
    openCardioSheet({ workoutId: w.id, onSaved: () => renderSession(root, w.id) }));
  root.querySelectorAll('[data-cardio]').forEach((b) => b.addEventListener('click', () =>
    openCardioSheet({ existing: db.cardio_sessions.find((c) => c.id === b.dataset.cardio), onSaved: () => renderSession(root, w.id) })));
  root.querySelector('#finish').addEventListener('click', () => openFinish(w, isToday ? elapsed() : null));
  root.querySelector('#abandon')?.addEventListener('click', async () => {
    if (!(await confirmDialog('Abandonner et supprimer cette séance vide ?', { ok: 'Abandonner', danger: true }))) return;
    remove('workouts', w.id);
    localStorage.removeItem(extraKey(w.id));
    if (activeWorkoutId() === w.id) setActiveWorkout(null);
    stopTimer();
    location.hash = '#/today';
  });

  clearInterval(chronoTimer);
  if (isToday) chronoTimer = setInterval(() => { const c = document.getElementById('chrono'); if (c) c.textContent = elapsed() + ' min'; }, 30000);
  if (!wakeLock) keepScreenOn();
}

// Modifier / supprimer une série déjà validée
function editSet(s, onDone) {
  if (!s) return;
  const sheet = openSheet(`
    <form class="stack">
      <h2>${esc(exerciseName(s.exercise_id))}</h2>
      <div class="row-2">
        <label class="field">Charge (kg)<input name="w" type="text" inputmode="decimal" autocomplete="off" value="${toField(s.weight_kg)}"></label>
        <label class="field">${isTimed(s.exercise_id) ? 'Durée (s)' : 'Répétitions'}<input name="r" type="number" inputmode="numeric" min="0" max="300" value="${s.reps}"></label>
      </div>
      <label class="check"><input type="checkbox" name="warm" ${s.is_warmup ? 'checked' : ''}> Série d'échauffement</label>
      <button class="btn btn-primary btn-xl">Enregistrer</button>
      <button type="button" class="btn btn-danger" id="del-set">Supprimer la série</button>
    </form>`);
  sheet.el.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const w = toNum(f.get('w')) ?? 0;
    if (Number.isNaN(w) || w < 0) { toast('Charge invalide (ex. 62,5)', 'error'); return; }
    save('workout_sets', { id: s.id, weight_kg: w, reps: Math.round(Number(f.get('r') || 0)), is_warmup: f.get('warm') === 'on' });
    sheet.close(); onDone();
  });
  sheet.el.querySelector('#del-set').addEventListener('click', () => {
    remove('workout_sets', s.id);
    // renumérote les séries suivantes de cet exercice
    setsOfWorkout(s.workout_id).filter((x) => x.exercise_id === s.exercise_id)
      .forEach((x, i) => { if (x.set_number !== i + 1) save('workout_sets', { id: x.id, set_number: i + 1 }); });
    sheet.close(); onDone();
  });
}

// Fin de séance : ressenti (RPE), durée, notes
function openFinish(w, minutes) {
  let rpe = w.rpe || null;
  const sheet = openSheet(`
    <form class="stack" id="finish-form">
      <h2>Fin de séance 💪</h2>
      <fieldset class="field"><legend>Ressenti global (RPE)</legend>
        <div class="rpe-grid">${Array.from({ length: 10 }, (_, i) => i + 1).map((n) =>
          `<button type="button" class="rpe-btn rpe-${n}" data-rpe="${n}" aria-pressed="${rpe === n}">${n}</button>`).join('')}</div>
        <p class="muted small rpe-help">1 = très facile · 7 = dur, 3 reps en réserve · 10 = échec total</p>
      </fieldset>
      <div class="row-2">
        <label class="field">Nom<input name="split_label" maxlength="40" value="${esc(w.split_label || '')}"></label>
        <label class="field">Date<input name="performed_on" type="date" required max="${isoDate()}" value="${w.performed_on}"></label>
        <label class="field">Durée (min)<input name="duration_min" type="number" inputmode="numeric" min="0" max="600" value="${w.duration_min ?? (minutes && minutes < 600 ? minutes : '')}"></label>
      </div>
      <label class="field">Notes<textarea name="notes" rows="3" maxlength="1000" placeholder="Sensations, douleurs, matériel occupé…">${esc(w.notes || '')}</textarea></label>
      <button class="btn btn-primary btn-xl">Enregistrer la séance</button>
    </form>`);
  sheet.el.querySelectorAll('[data-rpe]').forEach((b) => b.addEventListener('click', () => {
    rpe = Number(b.dataset.rpe);
    sheet.el.querySelectorAll('[data-rpe]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  }));
  sheet.el.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const dur = f.get('duration_min');
    save('workouts', {
      id: w.id, rpe, duration_min: dur === '' ? null : Math.round(Number(dur)),
      performed_on: f.get('performed_on') && f.get('performed_on') <= isoDate() ? f.get('performed_on') : w.performed_on,
      split_label: f.get('split_label').trim() || w.split_label, notes: f.get('notes').trim() || null,
    });
    if (activeWorkoutId() === w.id) setActiveWorkout(null);
    localStorage.removeItem(extraKey(w.id));
    stopTimer();
    sheet.close();
    toast('Séance enregistrée ✔', 'ok');
    location.hash = '#/workout/' + w.id;
  });
}

