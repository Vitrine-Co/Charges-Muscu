// Récap de la semaine : séances, tonnage, records, cardio, poids, comparé à la semaine d'avant.
// Visible sur l'accueil du lundi au mercredi (semaine écoulée) et à tout moment dans Stats.
import { db, isAssisted, workoutsOf, setsOfWorkout, cardioOf, bodyOf, exerciseName, nameOf, programOf, linkedPeople } from './store.js';
import { esc } from './ui.js';
import { fmtNum, isoDate, mondayOf, setVolume, isoWeekday } from './calc.js';
import { goalsOf, progressOf, goalTitle } from './goals.js';
import { locale } from './i18n.js';

const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

// Chiffres d'une semaine (lundi → dimanche) pour une personne
export function weekStats(uid, monday) {
  const from = isoDate(monday), to = isoDate(addDays(monday, 6));
  const inWeek = (d) => d >= from && d <= to;
  const workouts = workoutsOf(uid).filter((w) => inWeek(w.performed_on));
  const sets = workouts.flatMap((w) => setsOfWorkout(w.id)).filter((s) => !s.is_warmup && s.reps > 0);
  const tonnage = sets.reduce((t, s) => t + setVolume(s), 0);
  const cardio = cardioOf(uid).filter((c) => inWeek(c.performed_on));
  return {
    from, to,
    sessions: workouts.filter((w) => setsOfWorkout(w.id).length).length,
    sets: sets.length,
    reps: sets.reduce((t, s) => t + Number(s.reps || 0), 0),
    tonnage,
    cardioCount: cardio.length,
    cardioMin: cardio.reduce((t, c) => t + Number(c.duration_min || 0), 0),
    exercises: new Set(sets.map((s) => s.exercise_id)).size,
  };
}

// Records battus pendant la semaine : charge max supérieure à tout ce qui précède
function weekRecords(uid, from, to) {
  const wById = new Map(db.workouts.map((w) => [w.id, w]));
  const before = new Map(), during = new Map();
  for (const s of db.workout_sets) {
    if (s.user_id !== uid || s.is_warmup || !(s.reps > 0)) continue;
    const d = wById.get(s.workout_id)?.performed_on; if (!d) continue;
    const w = Number(s.weight_kg) || 0;
    // machine assistée : le record, c'est la plus petite assistance
    const pick = isAssisted(s.exercise_id) ? (a, b) => Math.min(a ?? Infinity, b) : (a, b) => Math.max(a ?? 0, b);
    if (d < from) before.set(s.exercise_id, pick(before.get(s.exercise_id), w));
    else if (d <= to) during.set(s.exercise_id, pick(during.get(s.exercise_id), w));
  }
  const prs = [], firsts = [];
  for (const [exId, best] of during) {
    if (!before.has(exId)) firsts.push(exId);
    else if (isAssisted(exId) ? best < before.get(exId) : best > before.get(exId) && best > 0) prs.push({ exId, from: before.get(exId), to: best });
  }
  return { prs: prs.sort((a, b) => (b.to - b.from) - (a.to - a.from)), firsts };
}

// Poids de corps : dernière mesure de la semaine comparée à la dernière mesure d'avant
function weightChange(uid, from, to) {
  const ms = bodyOf(uid).filter((m) => m.weight_kg != null);
  const end = ms.find((m) => m.measured_on <= to && m.measured_on >= from);
  const prev = ms.find((m) => m.measured_on < from);
  if (!end) return null;
  return { now: Number(end.weight_kg), delta: prev ? Number(end.weight_kg) - Number(prev.weight_kg) : null };
}

export function weekRecap(uid, monday) {
  const cur = weekStats(uid, monday);
  const prev = weekStats(uid, addDays(monday, -7));
  const planned = programOf(uid)?.days.length || 0;
  const { prs, firsts } = weekRecords(uid, cur.from, cur.to);
  const goalsDone = goalsOf(uid).filter((g) => progressOf(g).done && (g.updated_at || '').slice(0, 10) >= cur.from);
  return { ...cur, prev, planned, prs, firsts, weight: weightChange(uid, cur.from, cur.to), goalsDone };
}

// Une phrase qui résume la semaine
function verdict(r, current) {
  if (!r.sessions && !r.cardioCount) return current ? 'Pas encore de séance cette semaine.' : 'Semaine sans entraînement. On repart lundi !';
  if (r.planned && r.sessions >= r.planned && r.prs.length) return 'Semaine parfaite : programme complet et records battus 🔥';
  if (r.planned && r.sessions >= r.planned) return 'Programme complet, bravo 💪';
  if (r.prs.length >= 2) return `${r.prs.length} records battus, la progression est là 📈`;
  if (r.prev.tonnage && r.tonnage > r.prev.tonnage * 1.1) return 'Plus de charge soulevée que la semaine d\'avant 📈';
  if (current) return 'Semaine en cours, continue comme ça.';
  if (r.planned && r.sessions < r.planned) return `${r.sessions} séance${r.sessions > 1 ? 's' : ''} sur ${r.planned} prévues : on vise le programme complet cette semaine.`;
  return 'Semaine dans la boîte ✔';
}

function trend(cur, prev, { abs = false } = {}) {
  if (!prev && !cur) return '';
  const diff = cur - prev;
  if (abs) return diff ? `<small class="trend ${diff > 0 ? 'up' : 'down'}">${diff > 0 ? '▲ +' : '▼ −'}${Math.abs(diff)}</small>` : '<small class="trend">pareil</small>';
  if (!prev) return '<small class="trend up">nouveau</small>';
  if (Math.abs(diff) / prev < 0.02) return '<small class="trend">stable</small>';
  const pct = Math.round((diff / prev) * 100);
  return `<small class="trend ${diff > 0 ? 'up' : 'down'}">${diff > 0 ? '▲' : '▼'} ${Math.abs(pct)} %</small>`;
}

export function weekLabel(monday) {
  const end = addDays(monday, 6);
  const sameMonth = monday.getMonth() === end.getMonth();
  const a = monday.toLocaleDateString(locale(), sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'long' });
  const b = end.toLocaleDateString(locale(), { day: 'numeric', month: 'long' });
  return `du ${a} au ${b}`;
}

// Carte récap. opts : { title, nav (flèches ‹ ›), dismiss (bouton ✕), who }
export function recapCardHtml(uid, monday, { title = 'Récap de la semaine', nav = false, dismiss = '', who = '' } = {}) {
  const r = weekRecap(uid, monday);
  const current = isoDate(mondayOf(new Date())) === isoDate(monday);
  const nextDisabled = current ? 'disabled' : '';
  const kpi = (v, label, extra = '') => `<div class="kpi"><span>${v}</span><small>${label}</small>${extra}</div>`;
  const records = r.prs.slice(0, 5).map((p) => `<li><span>${esc(exerciseName(p.exId))}</span>
    <b>${fmtNum(p.from, 2)} → ${fmtNum(p.to, 2)} kg</b></li>`).join('');
  return `<section class="card recap stack-tight" data-recap="${isoDate(monday)}">
    <div class="row-between recap-head">
      <div><h2>${esc(title)}${who ? ` · <span class="coach-name">${esc(who)}</span>` : ''}</h2>
        <p class="muted small">${current ? 'Cette semaine, ' : ''}${weekLabel(monday)}</p></div>
      ${dismiss ? `<button class="icon-btn sm" data-recap-close="${esc(dismiss)}" aria-label="Fermer le récap">✕</button>` : ''}
      ${nav ? `<div class="recap-nav"><button class="icon-btn sm" data-recap-nav="-1" aria-label="Semaine précédente">‹</button>
        <button class="icon-btn sm" data-recap-nav="1" aria-label="Semaine suivante" ${nextDisabled}>›</button></div>` : ''}
    </div>
    <p class="recap-verdict">${esc(verdict(r, current))}</p>
    <div class="kpis kpis-3 recap-kpis">
      ${kpi(`${r.sessions}${r.planned ? `<small>/${r.planned}</small>` : ''}`, 'séances', trend(r.sessions, r.prev.sessions, { abs: true }))}
      ${kpi(fmtNum(r.tonnage / 1000, 1), 'tonnes', trend(r.tonnage, r.prev.tonnage))}
      ${kpi(r.sets, 'séries', trend(r.sets, r.prev.sets))}
    </div>
    ${records ? `<h3 class="recap-sub">🏆 Records battus</h3><ul class="recap-list">${records}</ul>` : ''}
    ${r.firsts.length ? `<p class="small muted">Nouveaux exercices : ${r.firsts.slice(0, 4).map((id) => esc(exerciseName(id))).join(', ')}${r.firsts.length > 4 ? '…' : ''}</p>` : ''}
    ${r.goalsDone.length ? `<p class="small">🎯 Objectif atteint : ${r.goalsDone.map((g) => esc(goalTitle(g))).join(', ')}</p>` : ''}
    <ul class="recap-facts">
      ${r.cardioCount ? `<li>Cardio : ${r.cardioCount} fois, ${fmtNum(r.cardioMin, 0)} min</li>` : ''}
      ${r.weight ? `<li>Poids : ${fmtNum(r.weight.now, 1)} kg${r.weight.delta != null && Math.abs(r.weight.delta) >= 0.1 ? ` (${r.weight.delta > 0 ? '+' : '−'}${fmtNum(Math.abs(r.weight.delta), 1)} kg)` : ''}</li>` : ''}
      ${r.prev.sessions || r.prev.tonnage ? `<li>Semaine d'avant : ${r.prev.sessions} séance${r.prev.sessions > 1 ? 's' : ''}, ${fmtNum(r.prev.tonnage / 1000, 1)} t</li>` : ''}
    </ul>
  </section>`;
}

// ---------- Accueil : récap de la semaine écoulée, du lundi au mercredi ----------
const SEEN_KEY = 'charge-recap-closed';
const closed = () => { try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'); } catch { return []; } };

export function todayRecapsHtml() {
  if (isoWeekday() > 3) return '';
  const lastMonday = addDays(mondayOf(new Date()), -7);
  const wk = isoDate(lastMonday), done = closed();
  // moi + les athlètes que je suis (pour un coach)
  const people = [{ id: db.me, who: '' }, ...linkedPeople().filter((p) => p.relation === 'athlete').map((p) => ({ id: p.id, who: nameOf(p.id) }))];
  return people.map(({ id, who }) => {
    const key = `${wk}:${id}`;
    if (done.includes(key)) return '';
    const s = weekStats(id, lastMonday);
    if (!s.sessions && !s.cardioCount && id !== db.me) return '';
    if (!s.sessions && !s.cardioCount && !workoutsOf(id).length) return '';
    return recapCardHtml(id, lastMonday, { title: who ? 'Semaine' : 'Ta semaine', who, dismiss: key });
  }).join('');
}

export function bindRecapClose(root, rerender) {
  root.querySelectorAll('[data-recap-close]').forEach((b) => b.addEventListener('click', () => {
    const list = closed(); list.push(b.dataset.recapClose);
    localStorage.setItem(SEEN_KEY, JSON.stringify(list.slice(-40)));
    rerender();
  }));
}

// ---------- Stats : navigation semaine par semaine ----------
let offset = null; // 0 = semaine en cours, -1 = semaine dernière…
export function statsRecapHtml(uid) {
  if (offset === null) offset = isoWeekday() <= 2 && !weekStats(uid, mondayOf(new Date())).sessions ? -1 : 0;
  return recapCardHtml(uid, addDays(mondayOf(new Date()), 7 * offset), { title: offset === -1 ? 'Semaine dernière' : 'Récap de la semaine', nav: true });
}
export function bindRecapNav(root, rerender) {
  root.querySelectorAll('[data-recap-nav]').forEach((b) => b.addEventListener('click', () => {
    offset = Math.min(0, offset + Number(b.dataset.recapNav));
    rerender();
  }));
}
