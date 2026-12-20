// Barre de recherche « machine / exercice » : on tape quelques lettres et on voit
// tout de suite à quel poids on était la dernière fois, le record et l'historique.
import { db, exerciseName, exerciseOf, isAssisted, isTimed, fmtSet, nameOf } from './store.js';
import { esc, openSheet } from './ui.js';
import { setSubject } from './views/people.js';
import { thumb, photoStrip } from './exo-img.js';
import { advise, ADVICE_ICON } from './progression.js';
import { fmtShort, fmtNum, e1rm } from './calc.js';

const norm = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// raccourcis de salle : « dc » = développé couché, « sdt » = soulevé de terre…
const ALIASES = { dc: 'developpe couche', di: 'developpe incline', sdt: 'souleve de terre', rdl: 'souleve de terre roumain' };

// Séances (par date, de la plus récente à la plus ancienne) où l'exercice a été fait
function sessionsOf(uid, exId) {
  const byW = new Map();
  for (const s of db.workout_sets) {
    if (s.user_id !== uid || s.exercise_id !== exId || s.is_warmup || !(s.reps > 0)) continue;
    if (!byW.has(s.workout_id)) byW.set(s.workout_id, []);
    byW.get(s.workout_id).push(s);
  }
  const wById = new Map(db.workouts.map((w) => [w.id, w]));
  return [...byW].map(([wid, sets]) => ({ w: wById.get(wid), sets: sets.sort((a, b) => a.set_number - b.set_number) }))
    .filter((x) => x.w)
    .sort((a, b) => b.w.performed_on.localeCompare(a.w.performed_on) || (b.w.created_at || '').localeCompare(a.w.created_at || ''));
}

// La « meilleure » série d'une liste : charge max (min pour l'assistance), puis le plus de reps
function topSet(exId, sets) {
  const work = sets.filter((s) => !s.is_dropset);
  const list = work.length ? work : sets;
  const asc = isAssisted(exId);
  return list.reduce((best, s) => {
    if (!best) return s;
    const w = Number(s.weight_kg), bw = Number(best.weight_kg);
    if (w !== bw) return (asc ? w < bw : w > bw) ? s : best;
    return s.reps > best.reps ? s : best;
  }, null);
}

function recordOf(exId, sessions) {
  const all = sessions.flatMap((x) => x.sets.filter((s) => !s.is_dropset));
  if (!all.length) return null;
  if (isTimed(exId) || all.every((s) => !(Number(s.weight_kg) > 0))) return all.reduce((b, s) => (s.reps > b.reps ? s : b));
  if (isAssisted(exId)) return topSet(exId, all);
  return all.reduce((b, s) => (e1rm(s.weight_kg, s.reps) > e1rm(b.weight_kg, b.reps) ? s : b));
}

// « 140 kg × 9 » (ou « 45 s », « 12 reps » au poids du corps)
const fmt = (s) => (!s ? '' : isTimed(s.exercise_id) || !(Number(s.weight_kg) > 0) ? (isTimed(s.exercise_id) ? fmtSet(s) : `${s.reps} reps`) : `${fmtNum(s.weight_kg, 2)} kg × ${s.reps}`);

const ago = (d) => {
  const days = Math.round((new Date(new Date().toDateString()) - new Date(d + 'T00:00')) / 864e5);
  return days <= 0 ? "aujourd'hui" : days === 1 ? 'hier' : days < 7 ? `il y a ${days} j` : days < 60 ? `il y a ${Math.round(days / 7)} sem.` : `il y a ${Math.round(days / 30)} mois`;
};

export function search(uid, query, limit = 8) {
  const words = norm(query).trim().split(/\s+/).filter(Boolean).map((w) => ALIASES[w] || w);
  if (!words.length) return [];
  return db.exercises
    .filter((e) => !e.owner_id || e.owner_id === uid || e.owner_id === db.me)
    .map((e) => {
      const hay = norm(`${e.name} ${e.muscle_group || ''} ${e.equipment || ''}`);
      if (!words.every((w) => w.split(' ').every((p) => hay.includes(p)))) return null;
      const sessions = sessionsOf(uid, e.id);
      const startsWith = norm(e.name).startsWith(words[0]);
      return { e, sessions, score: (sessions.length ? 2 : 0) + (startsWith ? 1 : 0), last: sessions[0]?.w.performed_on || '' };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score || b.last.localeCompare(a.last) || a.e.name.localeCompare(b.e.name, 'fr'))
    .slice(0, limit);
}

function resultHtml(uid, { e, sessions }) {
  const last = sessions[0];
  const top = last && topSet(e.id, last.sets);
  return `<li><button class="xs-item" data-xs="${e.id}">
      ${thumb(e.id, uid)}
      <span class="xs-main"><b>${esc(e.name)}</b>
        ${last ? `<small>Dernière fois : <strong>${esc(fmt(top))}</strong> · ${esc(ago(last.w.performed_on))}</small>`
          : '<small class="muted">Jamais fait</small>'}</span>
      <span class="xs-go" aria-hidden="true">›</span></button></li>`;
}

export function searchHtml(placeholder = 'Chercher une machine, un exercice…') {
  return `<div class="xs" role="search">
      <label class="xs-field"><span class="sr-only">Rechercher un exercice</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input type="search" class="xs-input" placeholder="${esc(placeholder)}" autocomplete="off" enterkeyhint="search"></label>
      <ul class="xs-results" aria-live="polite"></ul>
    </div>`;
}

let lastQuery = '', lastTyped = 0;
export function bindSearch(root, uidOf) {
  const box = root.querySelector('.xs');
  if (!box) return;
  const input = box.querySelector('.xs-input'), list = box.querySelector('.xs-results');
  const draw = () => {
    lastQuery = input.value;
    const q = input.value.trim();
    if (!q) { list.innerHTML = ''; return; }
    const uid = uidOf();
    const res = search(uid, q);
    list.innerHTML = res.length ? res.map((r) => resultHtml(uid, r)).join('')
      : `<li class="muted small xs-empty">Aucun exercice pour « ${esc(q)} »</li>`;
    list.querySelectorAll('[data-xs]').forEach((b) => b.addEventListener('click', () => openExerciseHistory(uid, b.dataset.xs)));
  };
  input.addEventListener('input', () => { lastTyped = Date.now(); draw(); });
  if (lastQuery) { input.value = lastQuery; draw(); } // on retrouve sa recherche en revenant sur la page
  // page redessinée pendant la frappe (synchro) : on garde le clavier ouvert
  if (Date.now() - lastTyped < 8000) { input.focus({ preventScroll: true }); input.setSelectionRange(input.value.length, input.value.length); }
}

// Fiche d'un exercice : dernière fois, record, conseil, et les séances précédentes
export function openExerciseHistory(uid, exId) {
  const sessions = sessionsOf(uid, exId);
  const rec = recordOf(exId, sessions);
  const mine = uid === db.me;
  const a = sessions.length && mine ? advise(uid, exId) : null;
  const ex = exerciseOf(exId);
  const what = a && (a.w ? `${fmtNum(a.w, 2)} kg × ${a.r}${isTimed(exId) ? ' s' : ''}` : isTimed(exId) ? `${a.r} secondes` : `${a.r} répétitions`);
  const sheet = openSheet(`
    <div class="stack">
      <h2>${esc(exerciseName(exId))}</h2>
      ${!mine ? `<p class="muted small">Séances de ${esc(nameOf(uid))}</p>` : ''}
      ${photoStrip(exId, uid)}
      ${sessions.length ? `
        <div class="xs-kpis">
          <div class="kpi"><span>${esc(fmt(topSet(exId, sessions[0].sets)))}</span><small>dernière fois · ${esc(fmtShort(sessions[0].w.performed_on))}</small></div>
          <div class="kpi"><span>${esc(fmt(rec))}</span><small>${isAssisted(exId) ? 'moins d\'assistance' : 'record'}</small></div>
        </div>
        ${a && a.kind !== 'first' ? `<p class="advice-inline advice-${a.kind}">${ADVICE_ICON[a.kind]} Conseil pour la prochaine fois : <b>${esc(what)}</b></p>` : ''}
        <h3 class="sub">Séances précédentes</h3>
        <ol class="xs-hist">${sessions.slice(0, 12).map(({ w, sets }) => `
          <li><a href="#/workout/${w.id}">
            <span class="xs-date">${esc(fmtShort(w.performed_on))}<small>${esc(w.split_label || '')}</small></span>
            <span class="xs-sets">${sets.map((s) => `<span class="${s.is_dropset ? 'drop' : ''}">${s.is_dropset ? '↘ ' : ''}${esc(fmt(s))}</span>`).join('')}</span></a></li>`).join('')}</ol>
        ${sessions.length > 12 ? `<p class="muted small">+ ${sessions.length - 12} séances plus anciennes</p>` : ''}
        <a class="btn btn-ghost" href="#/stats" data-stats="${exId}">📈 Voir la courbe de progression</a>`
      : `<p class="muted">${mine ? 'Tu n\'as encore jamais fait cet exercice.' : 'Pas encore fait.'}${ex?.muscle_group ? ` · ${esc(ex.muscle_group)}` : ''}</p>`}
    </div>`);
  sheet.el.querySelector('[data-stats]')?.addEventListener('click', () => { sessionStorage.setItem('charge-stats-ex', exId); setSubject(uid); });
  sheet.el.querySelectorAll('a[href^="#/"]').forEach((l) => l.addEventListener('click', () => sheet.close()));
}
