// Accueil du coach : un tableau de bord par athlète (séance en cours, semaine, dernière séance, raccourcis).
import { workoutsOf, setsOfWorkout, programOf, plannedDay, hasFixedDays, linkedPeople, cardioOf } from '../store.js';
import { t } from '../i18n.js';
import { esc } from '../ui.js';
import { isoDate, mondayOf, WEEKDAYS, fmtShort, fmtNum, setVolume } from '../calc.js';
import { setSubject } from './people.js';
import { unreadMessages } from './messages.js';
import { openPrepare } from './program.js';

const LIVE_MS = 90 * 60e3; // une série il y a moins de 1 h 30 => « en séance »

function status(uid) {
  const today = isoDate();
  const ws = workoutsOf(uid);
  for (const w of ws.filter((x) => x.performed_on === today)) {
    const sets = setsOfWorkout(w.id);
    const last = Math.max(0, ...sets.map((s) => Date.parse(s.created_at) || 0));
    if (sets.length && w.duration_min == null && w.rpe == null && Date.now() - last < LIVE_MS) {
      return { live: true, html: `<b class="live-dot">En séance maintenant</b> · ${esc(w.split_label || 'Séance')}, ${sets.length} série${sets.length > 1 ? 's' : ''}`, wid: w.id };
    }
  }
  const last = ws.find((w) => setsOfWorkout(w.id).length);
  if (!last) return { html: 'Pas encore de séance enregistrée' };
  const n = setsOfWorkout(last.id).length;
  return { html: `Dernière séance : ${esc(fmtShort(last.performed_on))} · ${esc(last.split_label || 'Séance')}, ${n} série${n > 1 ? 's' : ''}`, wid: last.id };
}

export function weekStripHtml(uid) {
  const monday = mondayOf(new Date()), today = isoDate();
  const prog = programOf(uid);
  const ws = workoutsOf(uid), cs = cardioOf(uid);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday); d.setDate(monday.getDate() + i);
    const ds = isoDate(d);
    const planned = !hasFixedDays(prog) ? null : prog?.days.find((x) => x.weekday === i + 1);
    const did = ws.some((w) => w.performed_on === ds && setsOfWorkout(w.id).length);
    const cardio = cs.some((c) => c.performed_on === ds);
    return `<li class="wd ${ds === today ? 'is-today' : ''} ${did ? 'did' : ''} ${cardio ? 'cardio' : ''}">
      <span class="wd-name">${t(WEEKDAYS[i + 1]).slice(0, 1)}</span>
      <span class="wd-dot" aria-hidden="true">${did ? '✔' : planned ? '•' : ''}</span>
      <span class="sr-only">${WEEKDAYS[i + 1]} : ${did ? 'séance faite' : planned ? 'prévu ' + esc(planned.label) : 'rien'}${cardio ? ', cardio' : ''}</span>
    </li>`;
  }).join('');
}

function athleteCard(p) {
  const st = status(p.id);
  const prog = programOf(p.id);
  const monday = isoDate(mondayOf(new Date()));
  const weekW = workoutsOf(p.id).filter((w) => w.performed_on >= monday && setsOfWorkout(w.id).length);
  const ton = weekW.reduce((t, w) => t + setsOfWorkout(w.id).reduce((s, x) => s + setVolume(x), 0), 0);
  const todayPlan = plannedDay(prog, p.id);
  const unread = unreadMessages(p.id);
  return `<section class="card athlete-card stack-tight">
    <div class="ath-head">
      <span class="avatar sm">${esc(p.name.charAt(0).toUpperCase())}</span>
      <div class="ath-main"><h2>${esc(p.name)}</h2>
        <p class="small ${st.live ? '' : 'muted'}">${st.html}</p></div>
    </div>
    <p class="small">Cette semaine : <b>${weekW.length}${hasFixedDays(prog) ? ` / ${prog.days.length}` : ''}</b> séance${weekW.length > 1 ? "s" : ""} · ${fmtNum(ton / 1000, 1)} t${todayPlan ? ` · aujourd'hui : ${esc(todayPlan.label)}` : ''}</p>
    <ol class="week-strip">${weekStripHtml(p.id)}</ol>
    <div class="ath-actions">
      ${st.wid ? `<a class="btn btn-ghost" href="#/workout/${st.wid}">${st.live ? 'Suivre la séance' : 'Dernière séance'}</a>` : ''}
      <button class="btn btn-ghost" data-ath-go="stats" data-ath="${p.id}">Stats</button>
      <button class="btn btn-ghost" data-ath-go="history" data-ath="${p.id}">Historique</button>
      <a class="btn btn-ghost" href="#/program/${p.id}">Programme</a>
      <a class="btn ${unread ? 'btn-primary' : 'btn-ghost'}" href="#/messages/${p.id}">Écrire${unread ? ` (${unread})` : ''}</a>
    </div>
    <button class="btn btn-ghost prep-btn" data-prepare="${p.id}">＋ Préparer une séance pour ${esc(p.name)}</button>
  </section>`;
}

export function coachBoardHtml() {
  const athletes = linkedPeople().filter((p) => p.relation === 'athlete');
  if (!athletes.length) {
    return `<section class="card hero">
      <p class="eyebrow">Coach</p>
      <h2 class="hero-title">Pas encore d'athlète</h2>
      <p class="muted">Ton athlète génère un code dans son Profil, puis tu le saisis dans le tien. Tu verras ici ses séances, sa semaine et ses messages.</p>
      <a class="btn btn-primary btn-xl" href="#/profile">Saisir un code</a>
    </section>`;
  }
  // athlète en séance d'abord
  return athletes.sort((a, b) => Number(!!status(b.id).live) - Number(!!status(a.id).live)).map(athleteCard).join('');
}

export function bindCoachBoard(root) {
  root.querySelectorAll('[data-ath-go]').forEach((b) => b.addEventListener('click', () => {
    setSubject(b.dataset.ath);
    location.hash = '#/' + b.dataset.athGo;
  }));
  root.querySelectorAll('[data-prepare]').forEach((b) => b.addEventListener('click', () => openPrepare(b.dataset.prepare)));
}
