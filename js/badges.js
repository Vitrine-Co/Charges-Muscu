// Badges : calculés à partir des séances (rien à installer dans Supabase).
// Chaque badge donne : obtenu ou non, la date d'obtention, et l'avancement pour ceux qui restent.
import { db, isAssisted, workoutsOf, setsOfWorkout, cardioOf, programOf, on } from './store.js';
import { esc, toast } from './ui.js';
import { fmtNum, isoDate, mondayOf, parseDate, setVolume } from './calc.js';
import { goalsOf, progressOf } from './goals.js';
import { locale } from './i18n.js';

const fmtDate = (d) => parseDate(d).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });

// Données utiles, dans l'ordre chronologique
function timeline(uid) {
  const ws = workoutsOf(uid).slice().reverse()
    .map((w) => ({ w, sets: setsOfWorkout(w.id).filter((s) => !s.is_warmup && s.reps > 0) }))
    .filter((x) => x.sets.length);
  return ws;
}

// Première date où un compteur atteint n
const nth = (dates, n) => (dates.length >= n ? dates[n - 1] : null);

function streakInfo(uid, tl) {
  // semaines complètes d'affilée : au moins autant de séances que de jours au programme (2 sans programme)
  const need = Math.max(1, programOf(uid)?.days.length || 2);
  if (!tl.length) return { best: 0, cur: 0, hits: {} };
  const per = new Map();
  tl.forEach(({ w }) => { const k = isoDate(mondayOf(parseDate(w.performed_on))); per.set(k, (per.get(k) || 0) + 1); });
  const thisWeek = isoDate(mondayOf(new Date()));
  let d = mondayOf(parseDate(tl[0].w.performed_on)), run = 0, best = 0;
  const hits = {};
  while (isoDate(d) <= thisWeek) {
    const k = isoDate(d), n = per.get(k) || 0;
    if (n >= need) {
      run++; best = Math.max(best, run);
      const end = new Date(d); end.setDate(end.getDate() + 6);
      [4, 8, 12].forEach((t) => { if (run === t && !hits[t]) hits[t] = isoDate(end); });
    } else if (k !== thisWeek) run = 0; // la semaine en cours n'est pas encore ratée
    d.setDate(d.getDate() + 7);
  }
  return { best, cur: run, hits, need };
}

export function computeBadges(uid) {
  const tl = timeline(uid);
  // machines assistées : leurs kilos d'assistance ne comptent ni pour les charges ni pour les records
  const loaded = (s) => !isAssisted(s.exercise_id);
  const sessionDates = tl.map((x) => x.w.performed_on);
  // charges, records, tonnage
  const firstAt = (kg) => tl.find((x) => x.sets.some((s) => loaded(s) && Number(s.weight_kg) >= kg))?.w.performed_on || null;
  const maxW = Math.max(0, ...tl.flatMap((x) => x.sets.filter(loaded).map((s) => Number(s.weight_kg) || 0)));
  const best = new Map(); const prDates = [];
  let cumul = 0; const cumulHit = {}; let bigSession = null, maxSession = 0;
  const exSeen = new Set(); const exDates = [];
  for (const { w, sets } of tl) {
    let sessionTon = 0;
    for (const s of sets) {
      const kg = Number(s.weight_kg) || 0;
      if (loaded(s) && best.has(s.exercise_id) && kg > best.get(s.exercise_id) && kg > 0) prDates.push(w.performed_on);
      best.set(s.exercise_id, Math.max(best.get(s.exercise_id) ?? 0, kg));
      if (!exSeen.has(s.exercise_id)) { exSeen.add(s.exercise_id); exDates.push(w.performed_on); }
      sessionTon += setVolume(s);
    }
    cumul += sessionTon;
    [10e3, 100e3, 1e6].forEach((t) => { if (cumul >= t && !cumulHit[t]) cumulHit[t] = w.performed_on; });
    if (sessionTon >= 10e3 && !bigSession) bigSession = w.performed_on;
    maxSession = Math.max(maxSession, sessionTon);
  }
  const cardio = cardioOf(uid).map((c) => c.performed_on).sort();
  const st = streakInfo(uid, tl);
  const goalsDone = goalsOf(uid).filter((g) => progressOf(g).done).map((g) => (g.updated_at || '').slice(0, 10)).sort();

  const count = (id, icon, title, desc, dates, n, unit) => ({
    id, icon, title, desc, date: nth(dates, n), progress: Math.min(1, dates.length / n), left: `${Math.min(dates.length, n)} / ${n}${unit ? ' ' + unit : ''}` });
  const reach = (id, icon, title, desc, date, cur, target, unit) => ({
    id, icon, title, desc, date, progress: date ? 1 : Math.min(1, cur / target), left: `${fmtNum(cur, 1)} / ${fmtNum(target, 0)} ${unit}` });

  return [
    count('s1', '🔑', 'Première séance', 'Ta toute première séance enregistrée', sessionDates, 1),
    count('s10', '💪', '10 séances', '10 séances de muscu', sessionDates, 10),
    count('s25', '🥉', '25 séances', '25 séances de muscu', sessionDates, 25),
    count('s50', '🥈', '50 séances', '50 séances de muscu', sessionDates, 50),
    count('s100', '🥇', '100 séances', '100 séances : un vrai pilier de la salle', sessionDates, 100),
    { id: 'w4', icon: '📅', title: '4 semaines sans rater', desc: `${st.need || 2} séances ou plus chaque semaine, 4 semaines d'affilée`, date: st.hits[4] || null, progress: Math.min(1, st.best / 4), left: `${Math.min(st.best, 4)} / 4 semaines` },
    { id: 'w12', icon: '🔥', title: '12 semaines sans rater', desc: 'Trois mois sans manquer une semaine', date: st.hits[12] || null, progress: Math.min(1, st.best / 12), left: `${Math.min(st.best, 12)} / 12 semaines` },
    reach('kg100', '🏋️', 'Premier 100 kg', 'Une série à 100 kg ou plus', firstAt(100), maxW, 100, 'kg'),
    reach('kg150', '🦍', 'Club des 150', 'Une série à 150 kg ou plus', firstAt(150), maxW, 150, 'kg'),
    reach('kg200', '🐘', 'Club des 200', 'Une série à 200 kg ou plus', firstAt(200), maxW, 200, 'kg'),
    count('pr1', '🏆', 'Premier record', 'Battre sa charge max sur un exercice', prDates, 1),
    count('pr10', '📈', '10 records', '10 records de charge battus', prDates, 10),
    count('pr50', '🚀', '50 records', '50 records de charge battus', prDates, 50),
    reach('t10', '🧱', '10 tonnes en une séance', 'Charge × répétitions sur une seule séance', bigSession, maxSession / 1000, 10, 't'),
    reach('t100', '🏗️', '100 tonnes soulevées', 'Au total, depuis le début', cumulHit[100e3] || null, cumul / 1000, 100, 't'),
    reach('t1000', '⛰️', '1 000 tonnes', 'Au total : une montagne', cumulHit[1e6] || null, cumul / 1000, 1000, 't'),
    count('ex20', '🧭', 'Touche-à-tout', '20 exercices différents essayés', exDates, 20, 'exercices'),
    count('c10', '🫀', 'Cardio x10', '10 séances de cardio', cardio, 10),
    count('g1', '🎯', 'Objectif atteint', 'Atteindre un objectif fixé', goalsDone.length ? goalsDone : [], 1),
  ];
}

// ---------- Section dans Stats ----------
export function badgesSectionHtml(uid) {
  const list = computeBadges(uid);
  const got = list.filter((b) => b.date).sort((a, b) => b.date.localeCompare(a.date));
  const todo = list.filter((b) => !b.date).sort((a, b) => b.progress - a.progress);
  const card = (b) => `<li class="bdg ${b.date ? 'is-earned' : ''}">
    <span class="badge-icon" aria-hidden="true">${b.icon}</span>
    <b>${esc(b.title)}</b>
    <small>${b.date ? fmtDate(b.date) : esc(b.left)}</small>
    ${b.date ? '' : `<span class="badge-bar" aria-hidden="true"><i style="width:${Math.round(b.progress * 100)}%"></i></span>`}
    <span class="sr-only">${esc(b.desc)}</span></li>`;
  return `<section class="card stack-tight">
    <div class="row-between"><h2>Badges</h2><span class="muted small">${got.length} / ${list.length}</span></div>
    <ul class="badge-grid">${got.map(card).join('')}${todo.slice(0, 3).map(card).join('')}</ul>
    ${todo.length > 3 ? `<details class="more-badges"><summary>Voir les ${todo.length - 3} autres badges</summary>
      <ul class="badge-grid">${todo.slice(3).map(card).join('')}</ul></details>` : ''}
  </section>`;
}

// ---------- Toast quand un nouveau badge tombe ----------
const SEEN = () => 'charge-badges-' + db.me;
let timer;
export function checkNewBadges({ silent = false } = {}) {
  if (!db.me) return;
  const earned = computeBadges(db.me).filter((b) => b.date);
  const raw = localStorage.getItem(SEEN());
  const seen = new Set(raw ? JSON.parse(raw) : []);
  const fresh = earned.filter((b) => !seen.has(b.id));
  localStorage.setItem(SEEN(), JSON.stringify(earned.map((b) => b.id)));
  if (!raw || silent || !fresh.length) return; // première fois : on ne fête pas l'historique déjà là
  toast(fresh.length === 1 ? `🏅 Badge débloqué : ${fresh[0].icon} ${fresh[0].title}` : `🏅 ${fresh.length} badges débloqués !`, 'ok');
}

export function watchBadges() {
  checkNewBadges();
  // données arrivées du serveur : on les compte comme déjà vues (pas de fête pour l'historique)
  return on('change', (d) => {
    clearTimeout(timer); timer = setTimeout(() => checkNewBadges({ silent: !d?.local }), 800);
  });
}
