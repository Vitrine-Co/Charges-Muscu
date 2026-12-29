// Onglet "Séance" : le programme du jour, la semaine en cours, le cardio, les notifications.
import { db, save, remove, programOf, plannedDay, isRotation, isFreeChoice, hasFixedDays, workoutsOf, cardioOf, setsOfWorkout, exerciseName, linkedPeople, isTimed, fmtReps,
  unreadCount, markNotificationsRead, nameOf } from '../store.js';
import { state } from '../state.js';
import { esc, fmtDateLong, openSheet, toast, confirmDialog } from '../ui.js';
import { thumb } from '../exo-img.js';
import { advise, ADVICE_ICON } from '../progression.js';
import { goalsOf, progressOf, goalCardHtml, bindGoals } from '../goals.js';
import { todayRecapsHtml, bindRecapClose } from '../recap.js';
import { isoDate, isoWeekday, WEEKDAYS, mondayOf, uuid, fmtNum, fmtShort, setVolume, parseDate, toNum, toField } from '../calc.js';
import { createDefaultProgram } from './program.js';
import { activeWorkoutId, setActiveWorkout, tidyWorkouts } from './session.js';
import { coachBoardHtml, bindCoachBoard } from './coach-home.js';
import { searchHtml, bindSearch, muscleRecency, ago } from '../exo-search.js';
import { currentSubject } from './people.js';
import { locale, t } from '../i18n.js';

export function startWorkout({ label = 'Séance libre', programDayId = null, date = isoDate() } = {}) {
  const id = uuid();
  save('workouts', {
    id, user_id: db.me, performed_on: date, split_label: label, program_day_id: programDayId,
    created_at: new Date().toISOString(),
  });
  setActiveWorkout(id);
  location.hash = '#/session/' + id;
}

// Noter une séance oubliée : on choisit la date et le jour du programme
export function openPastSheet() {
  const prog = programOf(db.me);
  const y = new Date(); y.setDate(y.getDate() - 1);
  const min = new Date(); min.setFullYear(min.getFullYear() - 2);
  const sheet = openSheet(`
    <h2>Séance passée</h2>
    <p class="muted">Tu as oublié de noter une séance ? Choisis le jour, puis saisis tes séries.</p>
    <form class="stack" id="past-form">
      <label class="field">Date<input type="date" name="date" required value="${isoDate(y)}" max="${isoDate()}" min="${isoDate(min)}"></label>
      <fieldset class="field"><legend>Séance</legend>
        <div class="chips">
          ${(prog?.days || []).map((d, i) => `<label class="chip-radio"><input type="radio" name="day" value="${d.id}" ${i === 0 ? 'checked' : ''}><span>${esc(d.label)}</span></label>`).join('')}
          <label class="chip-radio"><input type="radio" name="day" value="" ${prog?.days.length ? '' : 'checked'}><span>Séance libre</span></label>
        </div></fieldset>
      <button class="btn btn-primary btn-xl">Saisir cette séance</button>
    </form>`);
  const form = sheet.el.querySelector('#past-form');
  // présélectionne le jour du programme qui correspond à la date choisie
  const syncDay = () => {
    const d = plannedDay(prog, db.me, form.date.value || isoDate());
    if (d) form.querySelector(`[name=day][value="${d.id}"]`).checked = true;
  };
  form.date.addEventListener('change', syncDay); syncDay();
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const date = form.date.value;
    if (!date || date > isoDate()) return toast('Choisis une date passée', 'error');
    const dayId = form.querySelector('[name=day]:checked')?.value || null;
    const d = prog?.days.find((x) => x.id === dayId);
    sheet.close();
    startWorkout({ label: d?.label || 'Séance libre', programDayId: d?.id || null, date });
  });
}

// Séances libres (full body, jours irréguliers) : on démarre et on ajoute au fur et à mesure
const MAIN_MUSCLES = ['Pectoraux', 'Dos', 'Épaules', 'Quadriceps', 'Ischios', 'Fessiers', 'Biceps', 'Triceps', 'Abdos', 'Mollets'];
function freeHeroHtml(me, doneTodayCount, hasPrepared = false) {
  const lastW = workoutsOf(me).find((w) => setsOfWorkout(w.id).length);
  const rec = muscleRecency(me);
  const days = (d) => Math.round((new Date(new Date().toDateString()) - new Date(d + 'T00:00')) / 864e5);
  // les muscles qui attendent depuis le plus longtemps (jamais travaillés d'abord)
  const due = MAIN_MUSCLES.map((m) => ({ m, d: rec.has(m) ? days(rec.get(m)) : Infinity }))
    .sort((a, b) => b.d - a.d).filter((x) => x.d >= 4).slice(0, 5);
  const paused = db.programs.find((p) => p.owner_id === me && !p.is_active);
  return `<section class="card hero">
      <p class="eyebrow">Full body · séance libre</p>
      <h2 class="hero-title">${doneTodayCount ? 'Encore une ?' : 'Prêt à t\'entraîner ?'}</h2>
      <p class="muted">${lastW ? `Dernière séance : <b>${esc(ago(lastW.performed_on))}</b> (${esc(fmtShort(lastW.performed_on))})` : 'Ta première séance t\'attend.'}</p>
      ${due.length && lastW ? `<div class="due"><span class="muted small">À travailler en priorité</span>
        <div class="chips">${due.map((x) => `<span class="cov">${esc(x.m)} <small>${x.d === Infinity ? 'jamais' : x.d + ' j'}</small></span>`).join('')}</div></div>` : ''}
      <button class="btn btn-primary btn-xl" id="start-free">Démarrer ma séance</button>
      ${hasPrepared ? '' : paused ? `<button class="btn-link" id="resume-prog">Reprendre mon programme « ${esc(paused.name)} »</button>`
        : `<button class="btn-link" id="default-prog">Plutôt suivre un programme ? Créer un split de départ</button>`}
    </section>`;
}

// Séances préparées (programme « au choix ») : souvent faites par le coach
function preparedHtml(prog, me) {
  const coach = db.links.find((l) => l.athlete_id === me)?.coach_id;
  const title = coach ? `Préparées par ${esc(nameOf(coach))}` : 'Tes séances préparées';
  const ws = workoutsOf(me);
  return `<section class="stack-tight" id="prepared">
    <h2 class="section-title">${title}</h2>
    ${prog.days.length ? prog.days.map((d) => {
      const last = ws.find((w) => w.program_day_id === d.id && setsOfWorkout(w.id).length);
      return `<section class="card prep-card stack-tight">
        <div class="prep-head"><h3>${esc(d.label)}</h3><small class="muted">${d.items.length} exercice${d.items.length > 1 ? 's' : ''}${last ? ` · faite ${esc(ago(last.performed_on))}` : ' · pas encore faite'}</small></div>
        ${d.items.length ? `<ol class="plan-list">${d.items.map((it, i, arr) => `
          <li class="${it.superset_next ? 'ss-a' : ''} ${arr[i - 1]?.superset_next ? 'ss-b' : ''}"><button class="plan-pic" data-photo="${it.exercise_id}" aria-label="Photos : ${esc(exerciseName(it.exercise_id))}">${thumb(it.exercise_id)}</button>
            <span>${esc(exerciseName(it.exercise_id))}<small>${it.superset_next || arr[i - 1]?.superset_next ? '🔗 ' : ''}${fmtTarget(it)}</small>${it.notes ? `<small class="muted" data-noi18n>${esc(it.notes)}</small>` : ''}${adviceLine(it)}</span></li>`).join('')}</ol>` : ''}
        <button class="btn btn-primary" data-start="${d.id}">Démarrer cette séance</button>
      </section>`;
    }).join('') : `<section class="card"><p class="muted small">Aucune séance préparée pour l'instant${coach ? ` : ${esc(nameOf(coach))} peut en ajouter depuis son téléphone` : ''}.</p></section>`}
  </section>`;
}

const fmtTarget = (it) =>
  `${it.target_sets} × ${esc(fmtReps(it.exercise_id, it.target_reps))}${it.target_weight_kg ? ` · ${fmtNum(it.target_weight_kg, 2)} kg` : ''}`;

// Charge conseillée pour la séance du jour (en jaune si on monte)
function adviceLine(it) {
  const a = advise(db.me, it.exercise_id, it);
  if (a.kind === 'first') return '';
  const what = a.w ? `${fmtNum(a.w, 2)} kg × ${a.r}${isTimed(it.exercise_id) ? ' s' : ''}` : isTimed(it.exercise_id) ? `${a.r} secondes` : `${a.r} répétitions`;
  return `<small class="advice-inline advice-${a.kind}">${ADVICE_ICON[a.kind]} Conseil : ${what}</small>`;
}

export function renderToday(root) {
  const me = db.me;
  const isCoach = state.profile?.role === 'coach';
  const closed = tidyWorkouts();
  if (closed) setTimeout(() => toast(`Ta séance « ${closed.split_label || 'Séance'} » du ${fmtShort(closed.performed_on)} a été clôturée automatiquement.`, 'ok'), 300);
  const prog = programOf(me);
  const wd = isoWeekday();
  const day = plannedDay(prog, me);
  const rot = isRotation(prog);
  const activeId = activeWorkoutId();
  const active = activeId && db.workouts.find((w) => w.id === activeId);
  const todayStr = isoDate();
  const doneToday = workoutsOf(me).filter((w) => w.performed_on === todayStr && w.id !== activeId && setsOfWorkout(w.id).length);
  const unread = unreadCount();

  // ---- Bloc principal ----
  let main;
  if (active) {
    const n = setsOfWorkout(active.id).length;
    main = `<section class="card hero">
        <p class="eyebrow">Séance en cours</p>
        <h2 class="hero-title">${esc(active.split_label || 'Séance')}</h2>
        <p class="muted">${n} série${n > 1 ? 's' : ''} enregistrée${n > 1 ? 's' : ''}</p>
        <a class="btn btn-primary btn-xl" href="#/session/${active.id}">Reprendre la séance</a>
      </section>`;
  } else if (day) {
    main = `<section class="card hero">
        <p class="eyebrow">${rot ? `Rotation · séance ${prog.days.indexOf(day) + 1}/${prog.days.length}` : "Au programme aujourd'hui"}</p>
        <h2 class="hero-title">${esc(day.label)}</h2>
        ${day.items.length ? `<ol class="plan-list">${day.items.map((it, i, arr) => `
          <li class="${it.superset_next ? 'ss-a' : ''} ${arr[i - 1]?.superset_next ? 'ss-b' : ''}"><button class="plan-pic" data-photo="${it.exercise_id}" aria-label="Photos : ${esc(exerciseName(it.exercise_id))}">${thumb(it.exercise_id)}</button>
            <span>${esc(exerciseName(it.exercise_id))}<small>${it.superset_next || arr[i - 1]?.superset_next ? '🔗 ' : ''}${fmtTarget(it)}</small>${adviceLine(it)}</span></li>`).join('')}</ol>`
          : '<p class="muted">Aucun exercice prévu pour ce jour.</p>'}
        ${doneToday.length ? `<p class="ok-line">✔ Déjà une séance enregistrée aujourd'hui</p>` : ''}
        <button class="btn btn-primary btn-xl" data-start="${day.id}">Commencer la séance</button>
      </section>`;
  } else if (prog && !isFreeChoice(prog)) {
    const next = prog.days.find((d) => d.weekday > wd) || prog.days[0];
    main = `<section class="card hero">
        <p class="eyebrow">Jour de repos</p>
        <h2 class="hero-title">Récupère bien</h2>
        ${next ? `<p class="muted">Prochaine séance : <b>${WEEKDAYS[next.weekday]}</b>, ${esc(next.label)}</p>` : ''}
      </section>`;
  } else if (isCoach && !prog) {
    // un coach qui ne s'entraîne pas : pas de grand bloc « crée ton programme »
    main = `<section class="card stack-tight">
        <h2>Ton entraînement</h2>
        <p class="muted small">Tu t'entraînes aussi ? Note une séance ou crée ton propre programme.</p>
        <div class="row-2"><button class="btn btn-ghost" id="free">Séance libre</button>
        <a class="btn btn-ghost" href="#/program/${me}">Mon programme</a></div>
      </section>`;
  } else {
    main = freeHeroHtml(me, doneToday.length, isFreeChoice(prog));
    // les séances du coach d'abord, la séance libre ensuite
    if (isFreeChoice(prog)) main = preparedHtml(prog, me) + main;
  }

  // ---- Autres séances possibles ----
  const others = isFreeChoice(prog) ? [] : (prog?.days || []).filter((d) => d.id !== day?.id);
  const alt = active || (isCoach && !prog) ? '' : `
    <section class="stack-tight">
      <h2 class="section-title">Autre séance</h2>
      <div class="chips">
        ${others.map((d) => `<button class="chip chip-lg" data-start="${d.id}">${esc(d.label)} ${!hasFixedDays(prog) ? '' : `<small>${WEEKDAYS[d.weekday].slice(0, 3)}.</small>`}</button>`).join('')}
        <button class="chip chip-lg" id="free">Séance libre</button>
        <button class="chip chip-lg" id="past">📅 Séance passée</button>
      </div>
    </section>`;

  // ---- Semaine en cours ----
  const monday = mondayOf(new Date());
  const myW = workoutsOf(me), myC = cardioOf(me);
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday); d.setDate(monday.getDate() + i);
    const ds = isoDate(d);
    const planned = !hasFixedDays(prog) ? null : prog?.days.find((x) => x.weekday === i + 1);
    const did = myW.some((w) => w.performed_on === ds && (setsOfWorkout(w.id).length || w.id === activeId));
    const cardio = myC.some((c) => c.performed_on === ds);
    return `<li class="wd ${ds === todayStr ? 'is-today' : ''} ${did ? 'did' : ''} ${cardio ? 'cardio' : ''}">
      <span class="wd-name">${t(WEEKDAYS[i + 1]).slice(0, 1)}</span>
      <span class="wd-dot" aria-hidden="true">${did ? '✔' : planned ? '•' : ''}</span>
      <span class="sr-only">${WEEKDAYS[i + 1]} : ${did ? 'séance faite' : planned ? 'prévu ' + planned.label : 'rien'}${cardio ? ', cardio' : ''}</span>
    </li>`;
  }).join('');
  const weekVolume = myW.filter((w) => parseDate(w.performed_on) >= monday)
    .reduce((t, w) => t + setsOfWorkout(w.id).reduce((s, x) => s + setVolume(x), 0), 0);

  // ---- Activité des personnes liées ----
  const peers = linkedPeople().map((p) => {
    const last = workoutsOf(p.id)[0];
    if (!last) return '';
    const n = setsOfWorkout(last.id).length;
    return `<a class="card peer" href="#/workout/${last.id}">
      <span class="avatar sm ${p.relation === 'coach' ? 'coach' : p.relation === 'friend' ? 'friend' : ''}">${esc(p.name.charAt(0).toUpperCase())}</span>
      <span><b>${esc(p.name)}</b> · ${esc(last.split_label || 'Séance')}<br>
      <small class="muted">${fmtShort(last.performed_on)} · ${n} séries</small></span><span aria-hidden="true">›</span></a>`;
  }).join('');

  const todayCardio = myC.filter((c) => c.performed_on === todayStr);

  // Objectifs en cours (les plus proches de l'échéance d'abord)
  const myGoals = goalsOf(me).filter((g) => !progressOf(g).done)
    .sort((a, b) => (a.deadline || '9').localeCompare(b.deadline || '9')).slice(0, 3);

  root.innerHTML = `
    <header class="page-head head-row">
      <div><p class="eyebrow">${esc(fmtDateLong())}</p>
      <h1>Salut ${esc(state.profile?.display_name || '')}</h1></div>
      <button class="icon-btn bell" id="bell" aria-label="Notifications${unread ? ` (${unread} non lues)` : ''}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>
        ${unread ? `<span class="badge-count">${unread}</span>` : ''}
      </button>
    </header>
    ${searchHtml(isCoach ? 'Chercher un exercice de ton athlète…' : 'Machine ou exercice (ex. leg press)…')}
    ${isCoach ? coachBoardHtml() : ''}
    ${main}
    ${alt}
    ${todayRecapsHtml()}
    ${isCoach && !prog && !myW.length ? '' : `<section class="card">
      <div class="row-between"><h2>Cette semaine</h2><span class="muted small">${fmtNum(weekVolume / 1000, 2)} t soulevées</span></div>
      <ol class="week-strip">${week}</ol>
    </section>`}
    ${myGoals.length ? `<section class="card stack-tight">
      <div class="row-between"><h2>Objectifs</h2><a class="muted small" href="#/stats">Tout voir</a></div>
      <ul class="goal-list">${myGoals.map((g) => goalCardHtml(g, { compact: true })).join('')}</ul>
    </section>` : ''}
    <section class="stack-tight">
      <button class="btn btn-ghost btn-xl" id="cardio">＋ Ajouter du cardio</button>
      ${todayCardio.map((c) => `<p class="muted small center">Aujourd'hui : ${esc(CARDIO[c.machine] || c.machine)} · ${fmtNum(c.duration_min)} min${c.distance_km ? ` · ${fmtNum(c.distance_km, 2)} km` : ''}</p>`).join('')}
    </section>
    ${peers && !isCoach ? `<section class="stack-tight"><h2 class="section-title">Dernière séance</h2>${peers}</section>` : ''}
  `;

  bindGoals(root, me, () => renderToday(root));
  bindCoachBoard(root);
  // coach : on cherche dans les séances de son athlète
  bindSearch(root, () => (!isCoach ? me : currentSubject() !== me ? currentSubject()
    : db.links.find((l) => l.coach_id === me)?.athlete_id || me));
  bindRecapClose(root, () => renderToday(root));
  root.querySelectorAll('[data-start]').forEach((b) => b.addEventListener('click', () => {
    const d = prog.days.find((x) => x.id === b.dataset.start);
    startWorkout({ label: d.label, programDayId: d.id });
  }));
  root.querySelector('#free')?.addEventListener('click', () => startWorkout());
  root.querySelector('#start-free')?.addEventListener('click', () => startWorkout({ label: 'Full body' }));
  root.querySelector('#resume-prog')?.addEventListener('click', () => {
    const p = db.programs.find((x) => x.owner_id === me && !x.is_active);
    if (p) { save('programs', { ...p, is_active: true, updated_at: new Date().toISOString() }); toast('Programme repris ✔', 'ok'); renderToday(root); }
  });
  root.querySelector('#past')?.addEventListener('click', openPastSheet);
  root.querySelector('#default-prog')?.addEventListener('click', () => {
    createDefaultProgram(me);
    toast('Programme créé ✔ Modifiable depuis Profil › Programme', 'ok');
    renderToday(root);
  });
  root.querySelector('#cardio').addEventListener('click', () => openCardioSheet({ onSaved: () => renderToday(root) }));
  root.querySelector('#bell').addEventListener('click', () => openNotifications(() => renderToday(root)));
}

// ---------------------------------------------------------------------
// Cardio
// ---------------------------------------------------------------------
export const CARDIO = { tapis: 'Tapis', velo: 'Vélo', velo_allonge: 'Vélo allongé', rameur: 'Rameur', elliptique: 'Elliptique',
  stepper: 'Stepper', escalier: 'Escalier', ski_erg: 'Ski erg', corde: 'Corde à sauter', autre: 'Autre' };

export function openCardioSheet({ workoutId = null, existing = null, onSaved } = {}) {
  const c = existing || { machine: 'tapis', duration_min: 20, performed_on: isoDate() };
  const sheet = openSheet(`
    <form class="stack" id="cardio-form">
      <h2>${existing ? 'Modifier le cardio' : 'Cardio'}</h2>
      <fieldset class="field"><legend>Machine</legend>
        <div class="chips">${Object.entries(CARDIO).map(([k, v]) => `
          <label class="chip-radio"><input type="radio" name="machine" value="${k}" ${c.machine === k ? 'checked' : ''}><span>${v}</span></label>`).join('')}
        </div>
      </fieldset>
      <div class="row-2">
        <label class="field">Durée (min)<input name="duration_min" type="text" inputmode="decimal" autocomplete="off" required value="${toField(c.duration_min)}"></label>
        <label class="field">Distance (km)<input name="distance_km" type="text" inputmode="decimal" autocomplete="off" value="${toField(c.distance_km)}" placeholder="—"></label>
      </div>
      <div class="row-2">
        <label class="field">FC moyenne<input name="avg_hr" type="number" inputmode="numeric" min="30" max="230" value="${c.avg_hr ?? ''}" placeholder="bpm"></label>
        <label class="field">FC max<input name="max_hr" type="number" inputmode="numeric" min="30" max="240" value="${c.max_hr ?? ''}" placeholder="bpm"></label>
      </div>
      <div class="row-2">
        <label class="field">Calories<input name="calories" type="number" inputmode="numeric" min="0" value="${c.calories ?? ''}" placeholder="kcal"></label>
        <label class="field">Date<input name="performed_on" type="date" value="${c.performed_on}" max="${isoDate()}"></label>
      </div>
      <label class="field">Notes<input name="notes" maxlength="300" value="${esc(c.notes || '')}" placeholder="ex. inclinaison 10 %, vitesse 5,5"></label>
      <p class="form-error" role="alert"></p>
      <button class="btn btn-primary btn-xl">Enregistrer</button>
      ${existing ? '<button type="button" class="btn btn-danger" id="del-cardio">Supprimer ce cardio</button>' : ''}
    </form>`);
  sheet.el.querySelector('#del-cardio')?.addEventListener('click', async () => {
    sheet.close();
    if (!(await confirmDialog('Supprimer ce cardio ?', { ok: 'Supprimer', danger: true }))) return;
    remove('cardio_sessions', existing.id);
    onSaved?.(null);
  });
  sheet.el.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    const num = (v) => toNum(v);
    const row = {
      id: existing?.id || uuid(), user_id: db.me, workout_id: existing ? existing.workout_id : workoutId,
      machine: f.machine, duration_min: num(f.duration_min), distance_km: num(f.distance_km),
      avg_hr: num(f.avg_hr), max_hr: num(f.max_hr), calories: num(f.calories),
      performed_on: f.performed_on || isoDate(), notes: f.notes?.trim() || null,
    };
    const err = sheet.el.querySelector('.form-error');
    if (!row.duration_min || !(row.duration_min > 0) || row.duration_min > 600) { err.textContent = 'Indique la durée en minutes (ex. 20 ou 12,5).'; return; }
    if (Number.isNaN(row.distance_km) || row.distance_km < 0) { err.textContent = 'Distance invalide (ex. 2,5).'; return; }
    if ([row.avg_hr, row.max_hr, row.calories].some(Number.isNaN)) { err.textContent = 'Un des nombres est invalide.'; return; }
    if (row.avg_hr && (row.avg_hr < 30 || row.avg_hr > 230)) { err.textContent = 'FC moyenne entre 30 et 230.'; return; }
    if (row.max_hr && (row.max_hr < 30 || row.max_hr > 240)) { err.textContent = 'FC max entre 30 et 240.'; return; }
    save('cardio_sessions', row);
    sheet.close();
    toast('Cardio enregistré ✔', 'ok');
    onSaved?.(row);
  });
}

// ---------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------
function timeAgo(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  return new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
}

const notifHref = (n) => (n.workout_id ? `#/workout/${n.workout_id}`
  : n.kind === 'message' && n.actor_id ? `#/messages/${n.actor_id}`
  : n.kind === 'goal' ? '#/stats' : n.kind === 'program' ? '#/program/me' : '');

export function openNotifications(onClose) {
  const items = db.notifications.slice(0, 50);
  const sheet = openSheet(`
    <h2>Notifications</h2>
    ${items.length ? `<ul class="notif-list">${items.map((n) => `
      <li class="${n.read_at ? '' : 'unread'}">
        ${notifHref(n) ? `<a href="${notifHref(n)}">` : '<div>'}
          <span>${esc(n.message)}</span><small class="muted">${timeAgo(n.created_at)}</small>
        ${notifHref(n) ? '</a>' : '</div>'}
      </li>`).join('')}</ul>` : '<p class="muted">Rien pour le moment.</p>'}
  `, { onClose });
  sheet.el.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => sheet.close()));
  if (items.some((n) => !n.read_at)) markNotificationsRead().catch(() => {});
}
