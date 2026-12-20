// Objectifs : « Presse à cuisses 120 kg avant mars », « Peser 75 kg »…
// L'athlète se fixe ses objectifs ; le coach peut en fixer à son athlète.
import { db, save, remove, exerciseName, nameOf, bodyOf, isAssisted } from './store.js';
import { esc, openSheet, toast, confirmDialog } from './ui.js';
import { fmtNum, isoDate, parseDate, toNum, toField, uuid } from './calc.js';
import { openExercisePicker } from './picker.js';
import { locale } from './i18n.js';

export const goalsOf = (uid) => db.goals.filter((g) => g.user_id === uid);
export const canEditGoals = (uid) => uid === db.me || db.links.some((l) => l.coach_id === db.me && l.athlete_id === uid);

// Valeur actuelle : charge max sur l'exercice, ou dernier poids de corps
export function currentValue(goal) {
  if (goal.kind === 'poids_corps') {
    const m = bodyOf(goal.user_id).find((x) => x.weight_kg != null);
    return m ? Number(m.weight_kg) : null;
  }
  let best = null;
  const assisted = isAssisted(goal.exercise_id); // moins d'assistance = mieux
  for (const s of db.workout_sets) {
    if (s.user_id !== goal.user_id || s.exercise_id !== goal.exercise_id || s.is_warmup || !(s.reps > 0)) continue;
    const w = Number(s.weight_kg);
    best = best == null ? w : assisted ? Math.min(best, w) : Math.max(best, w);
  }
  return best;
}

// Avancement 0..1 (gère aussi un objectif de perte de poids : cible < départ)
export function progressOf(goal) {
  const cur = currentValue(goal);
  const target = Number(goal.target_value);
  const start = goal.start_value != null ? Number(goal.start_value) : (cur ?? 0);
  const down = target < start;
  const done = cur != null && (down ? cur <= target : cur >= target);
  let pct = 0;
  if (done) pct = 1;
  else if (cur != null && target !== start) pct = Math.max(0, Math.min(1, (down ? start - cur : cur - start) / Math.abs(target - start)));
  return { cur, start, target, pct, done, down };
}

export const goalTitle = (g) => (g.kind === 'charge' ? exerciseName(g.exercise_id) : 'Poids de corps');

function deadlineText(g, done) {
  if (!g.deadline) return '';
  const days = Math.round((parseDate(g.deadline) - parseDate(isoDate())) / 864e5);
  const date = parseDate(g.deadline).toLocaleDateString(locale(), { day: 'numeric', month: 'long' });
  if (done) return `avant le ${date}`;
  if (days < 0) return `échéance dépassée (${date})`;
  if (days === 0) return "aujourd'hui";
  return days <= 60 ? `dans ${days} jour${days > 1 ? 's' : ''} (${date})` : `avant le ${date}`;
}

export function goalCardHtml(g, { compact = false } = {}) {
  const p = progressOf(g);
  const by = g.created_by !== g.user_id ? `<small class="goal-by">fixé par ${esc(nameOf(g.created_by))}</small>` : '';
  return `<li class="goal ${p.done ? 'is-done' : ''}">
    <button class="goal-main" data-goal="${g.id}" ${canEditGoals(g.user_id) ? '' : 'disabled'}>
      <span class="goal-head"><b>${esc(goalTitle(g))}</b><span class="goal-target">${p.done ? '🎉 ' : ''}${fmtNum(p.target, 2)} kg</span></span>
      <span class="goal-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(p.pct * 100)}"
        aria-label="Avancement ${Math.round(p.pct * 100)} %"><i style="width:${Math.max(p.cur != null ? 3 : 0, Math.round(p.pct * 100))}%"></i></span>
      <small>${p.done ? 'Atteint !' : p.cur != null ? `Actuel : ${fmtNum(p.cur, 2)} kg, encore ${fmtNum(Math.abs(p.target - p.cur), 2)} kg ${p.down ? 'à perdre' : ''}`.trim() : 'Pas encore de mesure'}${g.deadline ? `, ${deadlineText(g, p.done)}` : ''}</small>
      ${!compact && g.note ? `<small class="goal-note" data-noi18n>${esc(g.note)}</small>` : ''}
      ${by}
    </button></li>`;
}

// Section complète (onglet Stats)
export function goalsSectionHtml(uid) {
  const list = goalsOf(uid).sort((a, b) => progressOf(a).done - progressOf(b).done || (a.deadline || '9').localeCompare(b.deadline || '9'));
  const edit = canEditGoals(uid);
  if (db.extrasReady === false) {
    return `<section class="card stack-tight"><h2>Objectifs</h2>
      <p class="muted">Les objectifs seront disponibles une fois le script « 04 » collé dans Supabase.</p></section>`;
  }
  return `<section class="card stack-tight">
    <h2>Objectifs</h2>
    ${list.length ? `<ul class="goal-list">${list.map((g) => goalCardHtml(g)).join('')}</ul>`
      : `<p class="muted">${edit ? 'Fixe-toi un objectif : une charge à atteindre sur une machine, ou un poids de corps.' : 'Aucun objectif pour le moment.'}</p>`}
    ${edit ? `<button class="btn btn-ghost" id="add-goal">＋ ${uid === db.me ? 'Nouvel objectif' : `Fixer un objectif à ${esc(nameOf(uid))}`}</button>` : ''}
  </section>`;
}

export function bindGoals(root, uid, rerender) {
  root.querySelector('#add-goal')?.addEventListener('click', () => openGoalSheet({ uid, onDone: rerender }));
  root.querySelectorAll('[data-goal]').forEach((b) => b.addEventListener('click', () =>
    openGoalSheet({ uid, goal: db.goals.find((g) => g.id === b.dataset.goal), onDone: rerender })));
}

export function openGoalSheet({ uid, goal = null, onDone }) {
  const g = goal ? { ...goal } : { kind: 'charge', exercise_id: null, target_value: '', deadline: '', note: '' };
  const sheet = openSheet(`
    <form class="stack" id="goal-form">
      <h2>${goal ? "Modifier l'objectif" : uid === db.me ? 'Nouvel objectif' : `Objectif pour ${esc(nameOf(uid))}`}</h2>
      <div class="segmented" role="tablist">
        <button type="button" role="tab" data-kind="charge" aria-selected="${g.kind === 'charge'}">Charge sur une machine</button>
        <button type="button" role="tab" data-kind="poids_corps" aria-selected="${g.kind === 'poids_corps'}">Poids de corps</button>
      </div>
      <div class="field" id="goal-ex-field">Exercice
        <button type="button" class="btn btn-ghost goal-ex">${g.exercise_id ? esc(exerciseName(g.exercise_id)) : 'Choisir un exercice'}</button>
      </div>
      <label class="field">Objectif (kg)
        <input name="target" type="text" inputmode="decimal" required value="${toField(g.target_value)}" placeholder="ex. 120">
        <small class="muted" id="goal-cur"></small>
      </label>
      <label class="field">À atteindre avant le (facultatif)
        <input name="deadline" type="date" value="${g.deadline || ''}" min="${isoDate()}">
      </label>
      <label class="field">Note (facultatif)
        <input name="note" maxlength="300" value="${esc(g.note || '')}" placeholder="ex. en gardant une bonne position">
      </label>
      <p class="form-error" role="alert"></p>
      <button class="btn btn-primary btn-xl">${goal ? 'Enregistrer' : "Créer l'objectif"}</button>
      ${goal ? '<button type="button" class="btn-link danger-link" id="goal-del">Supprimer cet objectif</button>' : ''}
    </form>`);
  const el = sheet.el;
  const err = el.querySelector('.form-error');
  const showCur = () => {
    const cur = g.kind === 'charge' && !g.exercise_id ? null : currentValue({ ...g, user_id: uid });
    el.querySelector('#goal-cur').textContent = cur != null ? `Actuellement : ${fmtNum(cur, 2)} kg` : '';
    el.querySelector('#goal-ex-field').hidden = g.kind !== 'charge';
  };
  showCur();
  el.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => {
    g.kind = b.dataset.kind;
    el.querySelectorAll('[data-kind]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    showCur();
  }));
  el.querySelector('.goal-ex').addEventListener('click', () => openExercisePicker({
    title: "Exercice de l'objectif",
    onPick: (ex) => { g.exercise_id = ex.id; el.querySelector('.goal-ex').textContent = ex.name; showCur(); },
  }));
  el.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const target = toNum(f.get('target'));
    if (g.kind === 'charge' && !g.exercise_id) { err.textContent = 'Choisis un exercice.'; return; }
    if (!(target > 0)) { err.textContent = "Indique l'objectif en kg."; return; }
    const cur = currentValue({ ...g, user_id: uid });
    const row = {
      id: goal?.id || uuid(), user_id: uid, kind: g.kind,
      exercise_id: g.kind === 'charge' ? g.exercise_id : null,
      target_value: target, deadline: f.get('deadline') || null, note: f.get('note').trim() || null,
    };
    if (!goal) { row.created_by = db.me; row.start_value = cur; }
    else if (goal.kind !== g.kind || goal.exercise_id !== row.exercise_id) row.start_value = cur;
    save('goals', row);
    sheet.close();
    toast(goal ? 'Objectif modifié ✔' : 'Objectif créé ✔', 'ok');
    onDone?.();
  });
  el.querySelector('#goal-del')?.addEventListener('click', async () => {
    if (!(await confirmDialog('Supprimer cet objectif ?', { ok: 'Supprimer', danger: true }))) return;
    remove('goals', goal.id);
    sheet.close();
    toast('Objectif supprimé', 'ok');
    onDone?.();
  });
}
