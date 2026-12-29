// Onglet Historique : liste des séances + détail avec commentaires du coach.
import { db, save, remove, workoutsOf, cardioOf, setsOfWorkout, setsOf, exerciseName, commentsOf, nameOf, isAssisted, isTimed } from '../store.js';
import { esc, toast, confirmDialog, openSheet } from '../ui.js';
import { openImportSheet } from './import.js';
import { fmtShort, fmtMonth, fmtNum, setVolume, e1rm, round, computeRecords, uuid, parseDate } from '../calc.js';
import { currentSubject, subjectChipsHtml, bindSubjectChips } from './people.js';
import { CARDIO, openCardioSheet, openPastSheet } from './today.js';
import { activeWorkoutId, setActiveWorkout } from './session.js';
import { searchHtml, bindSearch } from '../exo-search.js';
import { locale } from '../i18n.js';
import { addPreparedSession, preparedToast, myAthletes, pickPerson } from './program.js';

let filter = 'all'; // all | muscu | cardio

const rpeClass = (r) => (r >= 9 ? 'rpe-hi' : r >= 7 ? 'rpe-mid' : 'rpe-lo');

export function renderHistory(root) {
  const uid = currentSubject();
  const workouts = workoutsOf(uid);
  const allCardio = cardioOf(uid);
  const wById = new Map(db.workouts.map((w) => [w.id, w]));
  const { prSetIds } = computeRecords(setsOf(uid).filter((s) => !isAssisted(s.exercise_id)), wById);

  const items = [];
  const live = activeWorkoutId();
  const hasData = (w) => w.id === live || db.workout_sets.some((s) => s.workout_id === w.id) || db.cardio_sessions.some((c) => c.workout_id === w.id);
  if (filter !== 'cardio') workouts.filter(hasData).forEach((w) => items.push({ kind: 'w', date: w.performed_on, at: w.created_at, w }));
  if (filter !== 'muscu') allCardio.filter((c) => filter === 'cardio' || !c.workout_id || !wById.has(c.workout_id))
    .forEach((c) => items.push({ kind: 'c', date: c.performed_on, at: c.created_at, c }));
  items.sort((a, b) => b.date.localeCompare(a.date) || (b.at || '').localeCompare(a.at || ''));

  let html = '', month = '';
  for (const it of items) {
    const m = fmtMonth(it.date);
    if (m !== month) { month = m; html += `<h2 class="month">${esc(m)}</h2>`; }
    if (it.kind === 'w') {
      const w = it.w;
      const sets = setsOfWorkout(w.id);
      const exCount = new Set(sets.map((s) => s.exercise_id)).size;
      const vol = sets.reduce((t, s) => t + setVolume(s), 0);
      const prs = sets.filter((s) => prSetIds.has(s.id)).length;
      const com = commentsOf(w.id).length;
      const live = w.id === activeWorkoutId();
      html += `<a class="card w-item" href="#/workout/${w.id}">
        <span class="w-date">${esc(fmtShort(w.performed_on))}</span>
        <span class="w-main"><b>${esc(w.split_label || 'Séance')}</b>${live ? ' <span class="tag live">en cours</span>' : ''}
          <small>${exCount} exo${exCount > 1 ? 's' : ''} · ${sets.length} séries · ${fmtNum(vol / 1000, 2)} t</small></span>
        <span class="w-side">
          ${w.rpe ? `<span class="rpe-pill ${rpeClass(w.rpe)}" title="RPE">${w.rpe}</span>` : ''}
          ${prs ? `<span class="tag pr">🏆 ${prs}</span>` : ''}
          ${com ? `<span class="tag">💬 ${com}</span>` : ''}
        </span></a>`;
    } else {
      const c = it.c;
      html += `<button class="card w-item cardio-item" data-cardio="${c.id}">
        <span class="w-date">${esc(fmtShort(c.performed_on))}</span>
        <span class="w-main"><b>🏃 ${esc(CARDIO[c.machine] || c.machine)}</b>
          <small>${fmtNum(c.duration_min)} min${c.distance_km ? ` · ${fmtNum(c.distance_km, 2)} km` : ''}${c.avg_hr ? ` · ${c.avg_hr} bpm` : ''}</small></span>
        <span class="w-side"></span></button>`;
    }
  }

  root.innerHTML = `
    <header class="page-head"><h1>Historique</h1></header>
      ${uid === db.me ? `<div class="row-2 head-actions"><button class="btn btn-ghost btn-sm" id="past-w">＋ Séance passée</button>
        <button class="btn btn-ghost btn-sm" id="import-notes">Importer des notes</button></div>` : ''}
    ${subjectChipsHtml(uid)}
    ${searchHtml()}
    <div class="segmented" role="tablist">
      ${[['all', 'Tout'], ['muscu', 'Muscu'], ['cardio', 'Cardio']].map(([k, l]) =>
        `<button role="tab" data-filter="${k}" aria-selected="${filter === k}">${l}</button>`).join('')}
    </div>
    ${html || `<section class="card empty"><p class="big">Aucune séance</p><p class="muted">${uid === db.me ? 'Lance ta première séance depuis l’onglet Séance, ou importe tes anciennes notes avec le bouton en haut.' : 'Rien d’enregistré pour le moment.'}</p></section>`}
  `;
  bindSubjectChips(root, () => renderHistory(root));
  bindSearch(root, () => uid);
  root.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.filter; renderHistory(root); }));
  root.querySelector('#import-notes')?.addEventListener('click', openImportSheet);
  root.querySelector('#past-w')?.addEventListener('click', openPastSheet);
  root.querySelectorAll('[data-cardio]').forEach((b) => b.addEventListener('click', () =>
    openCardioDetail(db.cardio_sessions.find((c) => c.id === b.dataset.cardio), () => renderHistory(root))));
}

function openCardioDetail(c, onChange) {
  if (!c) return;
  if (c.user_id === db.me) { openCardioSheet({ existing: c, onSaved: onChange }); return; }
  openSheet(`<h2>🏃 ${esc(CARDIO[c.machine] || c.machine)}</h2>
    <dl class="kv">
      <dt>Date</dt><dd>${esc(fmtShort(c.performed_on))}</dd>
      <dt>Durée</dt><dd>${fmtNum(c.duration_min)} min</dd>
      ${c.distance_km ? `<dt>Distance</dt><dd>${fmtNum(c.distance_km, 2)} km</dd>` : ''}
      ${c.avg_hr ? `<dt>FC moyenne</dt><dd>${c.avg_hr} bpm</dd>` : ''}
      ${c.max_hr ? `<dt>FC max</dt><dd>${c.max_hr} bpm</dd>` : ''}
      ${c.calories ? `<dt>Calories</dt><dd>${c.calories} kcal</dd>` : ''}
      ${c.notes ? `<dt>Notes</dt><dd data-noi18n>${esc(c.notes)}</dd>` : ''}
    </dl>`);
}

// ---------------------------------------------------------------------
// Détail d'une séance
// ---------------------------------------------------------------------
// Séance faite -> objectifs de séance préparée (séries de travail, fourchette de reps, charge max)
function workoutToItems(byEx) {
  return [...byEx.entries()].map(([exId, list]) => {
    const work = list.filter((s) => !s.is_warmup && !s.is_dropset);
    const base = work.length ? work : list;
    const reps = base.map((s) => Number(s.reps) || 0).filter((r) => r > 0);
    const lo = reps.length ? Math.min(...reps) : 0, hi = reps.length ? Math.max(...reps) : 0;
    const kg = Math.max(0, ...base.map((s) => Number(s.weight_kg) || 0));
    return { exercise_id: exId, target_sets: base.length || 3,
      target_reps: !hi ? (isTimed(exId) ? '30-60' : '8-12') : lo === hi ? String(hi) : `${lo}-${hi}`,
      target_weight_kg: kg || null, rest_seconds: isTimed(exId) ? 60 : 90 };
  });
}

export function renderWorkout(root, id) {
  const w = db.workouts.find((x) => x.id === id);
  if (!w) {
    root.innerHTML = `<a class="back" href="#/history">‹ Historique</a>
      <section class="card empty"><p class="big">Séance introuvable</p><p class="muted">Elle a peut-être été supprimée, ou les données ne sont pas encore synchronisées.</p></section>`;
    return;
  }
  const mine = w.user_id === db.me;
  const athletes = mine ? myAthletes() : [];
  const sets = setsOfWorkout(w.id);
  const wById = new Map(db.workouts.map((x) => [x.id, x]));
  const { prSetIds } = computeRecords(setsOf(w.user_id).filter((s) => !isAssisted(s.exercise_id)), wById);
  const byEx = new Map();
  sets.forEach((s) => { if (!byEx.has(s.exercise_id)) byEx.set(s.exercise_id, []); byEx.get(s.exercise_id).push(s); });
  const vol = sets.reduce((t, s) => t + setVolume(s), 0);
  const cardio = db.cardio_sessions.filter((c) => c.workout_id === w.id);
  const comments = commentsOf(w.id);
  const dateLong = parseDate(w.performed_on).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  root.innerHTML = `
    <a class="back" href="#/history">‹ Historique</a>
    <header class="page-head">
      <p class="eyebrow">${esc(dateLong)}${mine ? '' : ` · ${esc(nameOf(w.user_id))}`}</p>
      <h1>${esc(w.split_label || 'Séance')}</h1>
    </header>
    <section class="kpis">
      <div class="kpi"><span>${w.rpe ?? '–'}</span><small>RPE</small></div>
      <div class="kpi"><span>${w.duration_min ?? '–'}</span><small>minutes</small></div>
      <div class="kpi"><span>${sets.filter((s) => !s.is_warmup && !s.is_dropset).length}</span><small>séries</small></div>
      <div class="kpi"><span>${fmtNum(vol / 1000, 2)}</span><small>tonnes</small></div>
    </section>
    ${mine && athletes.length && byEx.size ? `<section class="card stack-tight send-prep">
      <p class="small muted">Tu as préparé cette séance pour ${esc(athletes.map(nameOf).join(' / '))} ? Envoie-la : elle apparaîtra sur son accueil, prête à démarrer, avec tes séries, reps et charges comme objectifs.</p>
      <button class="btn btn-primary" id="send-prep">📤 Envoyer à ${esc(athletes.length > 1 ? '…' : nameOf(athletes[0]))}</button>
    </section>` : ''}
    ${w.notes ? `<section class="card note"><p data-noi18n>${esc(w.notes)}</p></section>` : ''}
    ${[...byEx.entries()].map(([exId, list]) => {
      let n = 0;
      return `<section class="card ex-detail">
      <h2>${esc(exerciseName(exId))}</h2>
      <table class="sets-table"><thead><tr><th>#</th><th>Charge</th><th>Reps</th><th>1RM est.</th></tr></thead><tbody>
      ${list.map((s) => `<tr class="${s.is_warmup ? 'warm' : ''}">
        <td>${s.is_warmup ? 'É' : s.is_dropset ? '↘' : ++n}</td><td>${fmtNum(s.weight_kg, 2)} kg</td><td>${s.reps}${isTimed(s.exercise_id) ? ' s' : ''}</td>
        <td>${s.is_warmup || isTimed(s.exercise_id) || !(Number(s.weight_kg) > 0) ? '–' : round(e1rm(s.weight_kg, s.reps))}${prSetIds.has(s.id) ? ' <span class="tag pr">🏆 record</span>' : ''}</td></tr>`).join('')}
      </tbody></table></section>`;
    }).join('')}
    ${cardio.map((c) => `<section class="card"><b>🏃 ${esc(CARDIO[c.machine] || c.machine)}</b> · ${fmtNum(c.duration_min)} min${c.distance_km ? ` · ${fmtNum(c.distance_km, 2)} km` : ''}${c.avg_hr ? ` · FC ${c.avg_hr}` : ''}${c.max_hr ? `/${c.max_hr}` : ''} bpm</section>`).join('')}
    ${!sets.length && !cardio.length ? '<section class="card empty"><p class="muted">Aucune série enregistrée.</p></section>' : ''}

    <section class="card comments">
      <h2>Commentaires</h2>
      ${comments.length ? `<ul class="comment-list">${comments.map((c) => `
        <li class="${c.author_id === db.me ? 'me' : ''}">
          <p class="c-author">${c.author_id === db.me ? 'Moi' : esc(nameOf(c.author_id))} <small class="muted">${new Date(c.created_at).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small></p>
          <p class="c-body" data-noi18n>${esc(c.body)}</p>
          ${c.author_id === db.me ? `<button class="btn-link small" data-del-comment="${c.id}">Supprimer</button>` : ''}
        </li>`).join('')}</ul>` : `<p class="muted">${mine ? 'Pas encore de commentaire de ton coach.' : 'Laisse un retour sur cette séance.'}</p>`}
      <form class="comment-form">
        <textarea name="body" rows="2" maxlength="2000" placeholder="${mine ? 'Répondre…' : 'Ton commentaire…'}" aria-label="Commentaire" required></textarea>
        <button class="btn btn-primary">Envoyer</button>
      </form>
    </section>

    ${mine ? `<div class="row-2">
      <a class="btn btn-ghost" href="#/session/${w.id}">Modifier</a>
      <button class="btn btn-danger" id="del-w">Supprimer</button>
    </div>` : ''}
  `;

  root.querySelector('#send-prep')?.addEventListener('click', async () => {
    const to = athletes.length > 1 ? await pickPerson(athletes) : athletes[0];
    if (!to) return;
    if (!(await confirmDialog(`Envoyer « ${w.split_label || 'Séance'} » à ${nameOf(to)} comme séance préparée ?`, { ok: 'Envoyer' }))) return;
    preparedToast(addPreparedSession(to, w.split_label || 'Séance du coach', workoutToItems(byEx)), to);
  });
  root.querySelector('.comment-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const ta = e.currentTarget.querySelector('textarea');
    const body = ta.value.trim();
    if (!body) return;
    save('comments', {
      id: uuid(), workout_id: w.id, workout_owner_id: w.user_id, author_id: db.me, body,
      created_at: new Date().toISOString(),
    });
    ta.value = '';
    toast('Commentaire envoyé ✔', 'ok');
    renderWorkout(root, id);
  });
  root.querySelectorAll('[data-del-comment]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmDialog('Supprimer ce commentaire ?', { ok: 'Supprimer', danger: true }))) return;
    remove('comments', b.dataset.delComment);
    renderWorkout(root, id);
  }));
  root.querySelector('#del-w')?.addEventListener('click', async () => {
    if (!(await confirmDialog('Supprimer définitivement cette séance et toutes ses séries ?', { ok: 'Supprimer', danger: true }))) return;
    if (activeWorkoutId() === w.id) setActiveWorkout(null);
    remove('workouts', w.id);
    toast('Séance supprimée');
    location.hash = '#/history';
  });
}
