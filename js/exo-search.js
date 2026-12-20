// Barre de recherche « machine / exercice » : on tape quelques lettres et on voit
// tout de suite à quel poids on était la dernière fois, le record et l'historique.
import { db, exerciseName, exerciseOf, isAssisted, isTimed, fmtSet, nameOf } from './store.js';
import { esc, openSheet } from './ui.js';
import { setSubject } from './views/people.js';
import { thumb, photoStrip } from './exo-img.js';
import { advise, ADVICE_ICON } from './progression.js';
import { fmtShort, fmtNum, e1rm } from './calc.js';
import { PHOTOS } from './exo-photos.js';

const norm = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// raccourcis de salle : « dc » = développé couché, « sdt » = soulevé de terre…
const ALIASES = { dc: 'developpe couche', di: 'developpe incline', sdt: 'souleve de terre', rdl: 'souleve de terre roumain', ohp: 'developpe militaire' };

// Noms anglais et jargon de salle : si le nom français contient la clé, on accepte aussi ces mots
const SYNONYMS = [
  ['presse a cuisses', 'leg press presse jambes'],
  ['developpe couche', 'bench press couche bench'],
  ['developpe incline', 'incline press incline bench'],
  ['developpe militaire', 'military press overhead press shoulder press'],
  ['developpe epaule', 'shoulder press overhead press'],
  ['chest press', 'presse pectoraux developpe machine'],
  ['pec deck', 'butterfly fly machine pec fly'],
  ['reverse pec deck', 'rear delt fly oiseau machine'],
  ['ecarte', 'fly flyes chest fly'],
  ['vis-a-vis', 'cable crossover'],
  ['tractions', 'pull up pullup chin up traction barre fixe'],
  ['tirage vertical', 'lat pulldown pulldown tirage poitrine tirage nuque'],
  ['lat pulldown', 'tirage vertical'],
  ['tirage horizontal', 'seated row cable row rowing assis'],
  ['rowing', 'row'],
  ['pull-over', 'pullover straight arm pulldown'],
  ['souleve de terre', 'deadlift'],
  ['roumain', 'romanian deadlift rdl'],
  ['jambes tendues', 'stiff leg deadlift'],
  ['extension lombaires', 'back extension hyperextension lombaire banc a lombaires'],
  ['shrugs', 'haussement epaules trapezes'],
  ['elevations laterales', 'lateral raise side raise'],
  ['elevations frontales', 'front raise'],
  ['oiseau', 'rear delt reverse fly'],
  ['face pull', 'tirage visage'],
  ['curl marteau', 'hammer curl'],
  ['curl pupitre', 'preacher curl larry scott'],
  ['curl concentre', 'concentration curl'],
  ['curl', 'biceps curl'],
  ['extension triceps', 'triceps pushdown pushdown triceps extension'],
  ['barre au front', 'skull crusher lying triceps extension'],
  ['extension nuque', 'overhead triceps extension'],
  ['kickback haltere', 'triceps kickback'],
  ['dips', 'dip'],
  ['dips machine', 'seated dip seated dips dips assis triceps dip machine triceps press'],
  ['assis', 'seated'],
  ['allonge', 'lying'],
  ['debout', 'standing'],
  ['poulie haute', 'high cable'],
  ['poulie basse', 'low cable'],
  ['crunch machine', 'ab crunch abdominal crunch'],
  ['tractions assistees', 'assisted pull up assisted chin up gravitron'],
  ['rowing machine', 'seated row machine row'],
  ['shoulder press', 'developpe epaules machine'],
  ['chest press incline', 'incline chest press'],
  ['pompes', 'push up pushup'],
  ['squat bulgare', 'bulgarian split squat'],
  ['hack squat', 'hack'],
  ['leg extension', 'extension quadriceps extension jambes quadri'],
  ['leg curl', 'ischio ischios hamstring curl jambes'],
  ['fentes', 'lunge lunges'],
  ['hip thrust', 'pont fessier glute bridge'],
  ['abducteurs', 'abductor abduction'],
  ['adducteurs', 'adductor adduction'],
  ['kickback fessier', 'glute kickback'],
  ['mollets', 'calf calves calf raise'],
  ['crunch', 'abs abdos'],
  ['releve de jambes', 'leg raise hanging leg raise'],
  ['gainage', 'plank planche'],
  ['roulette', 'ab wheel ab roller'],
  ['rotation du buste', 'torso rotation oblique'],
  ['swing', 'kettlebell swing'],
  ['goblet', 'goblet squat'],
  ['chaise', 'wall sit'],
  ['smith', 'multipower cadre guide barre guidee'],
  ['poulie', 'cable'],
  ['halteres', 'dumbbell db'],
  ['haltere', 'dumbbell db'],
  ['barre', 'barbell'],
  ['kettlebell', 'kb'],
];

// Tout ce qui permet de retrouver un exercice, du plus sûr au moins sûr :
// 1. son nom, 2. muscle / matériel / synonymes, 3. le nom anglais de sa photo
const hayCache = new Map();
function hayOf(e) {
  const key = e.id + e.name;
  if (hayCache.has(key)) return hayCache.get(key);
  const n = norm(e.name);
  const extra = SYNONYMS.filter(([k]) => n.includes(k)).map(([, v]) => v).join(' ');
  const slug = (PHOTOS[e.name.toLowerCase()] || '').replace(/[_-]+/g, ' ');
  const levels = [n, norm(`${e.name} ${e.muscle_group || ''} ${e.equipment || ''} ${extra}`), norm(`${e.name} ${extra} ${slug}`)];
  const res = { levels, tokens: norm(`${e.name} ${extra}`).split(/[^a-z0-9]+/).filter(Boolean) };
  hayCache.set(key, res);
  return res;
}

// une faute de frappe tolérée (deux pour les mots longs)
function close(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return false;
  const prev = Array.from({ length: b.length + 1 }, (_, k) => k);
  for (let x = 1; x <= a.length; x++) {
    let diag = prev[0]; prev[0] = x; let rowMin = prev[0];
    for (let y = 1; y <= b.length; y++) {
      const tmp = prev[y];
      prev[y] = Math.min(prev[y] + 1, prev[y - 1] + 1, diag + (a[x - 1] === b[y - 1] ? 0 : 1));
      diag = tmp; rowMin = Math.min(rowMin, prev[y]);
    }
    if (rowMin > max) return false;
  }
  return prev[b.length] <= max;
}
const fuzzyWord = (w, tokens) => w.length >= 4 && tokens.some((t) => {
  const max = w.length >= 7 ? 2 : 1;
  return close(w, t, max) || close(w, t.slice(0, w.length), max);
});

// Niveau de correspondance : 3 = nom, 2 = synonymes, 1 = nom anglais, 0.5 = avec faute de frappe, 0 = non
function matchLevel(parts, h, fuzzy) {
  for (let k = 0; k < 3; k++) if (parts.every((p) => h.levels[k].includes(p))) return 3 - k;
  if (fuzzy && parts.every((p) => h.levels[2].includes(p) || fuzzyWord(p, h.tokens))) return 0.5;
  return 0;
}

// Séances (par date, de la plus récente à la plus ancienne) où l'exercice a été fait
export function sessionsOf(uid, exId) {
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
export function topSet(exId, sets) {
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

export function recordOf(exId, sessions) {
  const all = sessions.flatMap((x) => x.sets.filter((s) => !s.is_dropset));
  if (!all.length) return null;
  if (isTimed(exId) || all.every((s) => !(Number(s.weight_kg) > 0))) return all.reduce((b, s) => (s.reps > b.reps ? s : b));
  if (isAssisted(exId)) return topSet(exId, all);
  return all.reduce((b, s) => (e1rm(s.weight_kg, s.reps) > e1rm(b.weight_kg, b.reps) ? s : b));
}

// « 140 kg × 9 » (ou « 45 s », « 12 reps » au poids du corps)
export const fmt = (s) => (!s ? '' : isTimed(s.exercise_id) || !(Number(s.weight_kg) > 0) ? (isTimed(s.exercise_id) ? fmtSet(s) : `${s.reps} reps`) : `${fmtNum(s.weight_kg, 2)} kg × ${s.reps}`);

export const ago = (d) => {
  const days = Math.round((new Date(new Date().toDateString()) - new Date(d + 'T00:00')) / 864e5);
  return days <= 0 ? "aujourd'hui" : days === 1 ? 'hier' : days < 7 ? `il y a ${days} j` : days < 60 ? `il y a ${Math.round(days / 7)} sem.` : `il y a ${Math.round(days / 30)} mois`;
};

export function search(uid, query, limit = 8) {
  const words = norm(query).trim().split(/\s+/).filter(Boolean).map((w) => ALIASES[w] || w);
  if (!words.length) return [];
  const parts = words.flatMap((w) => w.split(' '));
  const pool = db.exercises.filter((e) => !e.owner_id || e.owner_id === uid || e.owner_id === db.me);
  const run = (fuzzy) => pool.map((e) => {
    const level = matchLevel(parts, hayOf(e), fuzzy);
    if (!level) return null;
    const sessions = sessionsOf(uid, e.id);
    const startsWith = norm(e.name).startsWith(parts[0]);
    // d'abord la qualité de la correspondance, puis ce que tu as déjà fait, puis le nom qui commence pareil
    return { e, sessions, score: level * 10 + (sessions.length ? 5 : 0) + (startsWith ? 1 : 0), last: sessions[0]?.w.performed_on || '' };
  }).filter(Boolean);
  let res = run(false);
  if (!res.length) res = run(true); // aucune correspondance exacte : on tolère les fautes de frappe
  if (!res.length && parts.length > 1) {
    // un mot inconnu (« seated »…) ne doit pas tout bloquer : on garde ceux qui ont le plus de mots en commun
    res = pool.map((e) => {
      const h = hayOf(e);
      const hits = parts.filter((p) => p.length >= 3 && (h.levels[2].includes(p) || fuzzyWord(p, h.tokens))).length;
      if (!hits) return null;
      const sessions = sessionsOf(uid, e.id);
      return { e, sessions, score: hits * 10 + (sessions.length ? 5 : 0), last: sessions[0]?.w.performed_on || '' };
    }).filter(Boolean);
  }
  return res
    .sort((x, y) => y.score - x.score || y.last.localeCompare(x.last) || x.e.name.localeCompare(y.e.name, 'fr'))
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

export function searchHtml(placeholder = 'Machine ou exercice (ex. leg press)…') {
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

// Résumé d'un exercice : dernière fois (meilleure série), record, nombre de séances
export function exerciseSummary(uid, exId) {
  const sessions = sessionsOf(uid, exId);
  if (!sessions.length) return null;
  return { sessions, lastDate: sessions[0].w.performed_on, last: topSet(exId, sessions[0].sets), record: recordOf(exId, sessions) };
}

// Pour chaque groupe musculaire : date de la dernière séance qui l'a travaillé (full body / rotation)
export function muscleRecency(uid) {
  const wById = new Map(db.workouts.map((w) => [w.id, w]));
  const last = new Map();
  for (const st of db.workout_sets) {
    if (st.user_id !== uid || st.is_warmup || !(st.reps > 0)) continue;
    const m = exerciseOf(st.exercise_id)?.muscle_group, w = wById.get(st.workout_id);
    if (!m || !w) continue;
    if (!last.has(m) || w.performed_on > last.get(m)) last.set(m, w.performed_on);
  }
  return last;
}
