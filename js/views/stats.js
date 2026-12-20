// Onglet Stats : régularité, volume, progression par exercice (1RM Epley), records, corps.
// Graphiques : Chart.js (copie locale dans vendor/).
import { db, save, remove, workoutsOf, setsOf, cardioOf, bodyOf, exerciseName, nameOf, readableUserIds, isAssisted, isTimed, fmtSet } from '../store.js';
import { esc, openSheet, toast, confirmDialog } from '../ui.js';
import { e1rm, round, fmtNum, setVolume, isoDate, mondayOf, parseDate, fmtDay, computeRecords, uuid, toNum, toField } from '../calc.js';
import { currentSubject, subjectChipsHtml, bindSubjectChips } from './people.js';
import { goalsSectionHtml, bindGoals } from '../goals.js';
import { statsRecapHtml, bindRecapNav } from '../recap.js';
import { badgesSectionHtml } from '../badges.js';
import { t, lang } from '../i18n.js';

// Couleurs des séries, validées (daltonisme + contraste) sur la surface sombre #1c2027.
// Une couleur suit TOUJOURS la même personne : moi = jaune, l'autre = bleu.
const SERIES = { me: '#f3c623', other: '#5aa2ea' };
const INK = '#a7aebb', GRID = '#2c323b', SURFACE = '#1c2027';

let charts = [];
let compare = false;
let selectedEx = null;

function destroyCharts() { charts.forEach((c) => c.destroy()); charts = []; }

function baseOptions({ legend = false, yTitle = '' } = {}) {
  return {
    responsive: true, maintainAspectRatio: false, animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: legend, labels: { color: '#eef0f2', boxWidth: 14, boxHeight: 14, font: { weight: '600' } } },
      tooltip: { backgroundColor: '#272c35', borderColor: '#333944', borderWidth: 1, titleColor: '#eef0f2', bodyColor: '#eef0f2', padding: 10, displayColors: true },
    },
    scales: {
      x: { ticks: { color: INK, maxRotation: 0, autoSkipPadding: 12 }, grid: { display: false }, border: { color: GRID } },
      y: { beginAtZero: false, ticks: { color: INK }, grid: { color: GRID }, border: { display: false },
        title: { display: !!yTitle, text: yTitle, color: INK } },
    },
  };
}

// --- Calculs par personne -------------------------------------------------
function weeklyVolume(uid, weeks = 12) {
  const start = mondayOf(new Date()); start.setDate(start.getDate() - 7 * (weeks - 1));
  const buckets = Array.from({ length: weeks }, (_, i) => { const d = new Date(start); d.setDate(d.getDate() + 7 * i); return { d, v: 0 }; });
  const wById = new Map(db.workouts.map((w) => [w.id, w]));
  for (const s of setsOf(uid)) {
    const w = wById.get(s.workout_id); if (!w) continue;
    const i = Math.floor((parseDate(w.performed_on) - start) / (7 * 864e5));
    if (i >= 0 && i < weeks) buckets[i].v += setVolume(s);
  }
  return buckets;
}

// Meilleur 1RM estimé et charge max, séance par séance, pour un exercice
function exerciseSeries(uid, exId) {
  const wById = new Map(db.workouts.map((w) => [w.id, w]));
  const per = new Map();
  for (const s of setsOf(uid)) {
    if (s.exercise_id !== exId || s.is_warmup || !s.reps) continue;
    const w = wById.get(s.workout_id); if (!w) continue;
    const p = per.get(w.performed_on) || { date: w.performed_on, best: 0, max: 0, best1: null, reps: 0, minW: Infinity };
    const est = e1rm(s.weight_kg, s.reps);
    if (est > p.best) { p.best = est; p.best1 = s; }
    p.max = Math.max(p.max, Number(s.weight_kg));
    p.minW = Math.min(p.minW, Number(s.weight_kg));
    if (s.reps > p.reps) { p.reps = s.reps; if (!p.best1 || est <= 0) p.best1 = s; }
    per.set(w.performed_on, p);
  }
  return [...per.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function workedDays(uid) {
  const set = new Map();
  workoutsOf(uid).forEach((w) => set.set(w.performed_on, 'w'));
  cardioOf(uid).forEach((c) => { if (!set.has(c.performed_on)) set.set(c.performed_on, 'c'); });
  return set;
}

// --- Rendu ------------------------------------------------------------------
export function renderStats(root) {
  destroyCharts();
  const uid = currentSubject();
  const other = readableUserIds().find((id) => id !== uid);
  const canCompare = !!other;
  const cmp = compare && canCompare;
  const colorOf = (id) => (id === db.me ? SERIES.me : SERIES.other);
  const labelOf = (id) => (id === db.me ? 'Moi' : nameOf(id));

  const workouts = workoutsOf(uid);
  const today = new Date();
  const monthStart = isoDate(new Date(today.getFullYear(), today.getMonth(), 1));
  const thisMonth = workouts.filter((w) => w.performed_on >= monthStart).length;
  const vol = weeklyVolume(uid, 8);
  const weeksWithData = (() => {
    const first = workouts[workouts.length - 1]?.performed_on;
    if (!first) return 0;
    return Math.min(8, Math.max(1, Math.ceil((today - mondayOf(parseDate(first))) / (7 * 864e5))));
  })();
  const start8 = mondayOf(today); start8.setDate(start8.getDate() - 49);
  const perWeek = weeksWithData ? workouts.filter((w) => parseDate(w.performed_on) >= start8).length / weeksWithData : 0;
  const wById = new Map(db.workouts.map((w) => [w.id, w]));
  const { records, prSetIds } = computeRecords(setsOf(uid).filter((s) => !isAssisted(s.exercise_id)), wById);
  const prMonth = setsOf(uid).filter((s) => prSetIds.has(s.id) && (wById.get(s.workout_id)?.performed_on || '') >= monthStart).length;

  // exercices avec des données (les plus pratiqués d'abord)
  const counts = new Map();
  setsOf(uid).forEach((s) => { if (!s.is_warmup) counts.set(s.exercise_id, (counts.get(s.exercise_id) || 0) + 1); });
  const exList = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const wanted = sessionStorage.getItem('charge-stats-ex'); // venu de la recherche d'exercice
  if (wanted) { sessionStorage.removeItem('charge-stats-ex'); if (exList.includes(wanted)) { selectedEx = wanted; setTimeout(() => root.querySelector('#ex-select')?.closest('section')?.scrollIntoView({ block: 'start' }), 60); } }
  if (!selectedEx || !exList.includes(selectedEx)) selectedEx = exList[0] || null;

  // calendrier : 18 dernières semaines
  const WEEKS = 18;
  const calStart = mondayOf(today); calStart.setDate(calStart.getDate() - 7 * (WEEKS - 1));
  const days = workedDays(uid);
  const cells = [];
  for (let wk = 0; wk < WEEKS; wk++) for (let d = 0; d < 7; d++) {
    const dt = new Date(calStart); dt.setDate(calStart.getDate() + wk * 7 + d);
    const ds = isoDate(dt), k = days.get(ds), future = dt > today;
    cells.push(`<span class="cal-cell ${k === 'w' ? 'cal-w' : k === 'c' ? 'cal-c' : ''} ${future ? 'cal-future' : ''}"
      style="grid-column:${wk + 1};grid-row:${d + 1}" title="${fmtDay(ds)}${k === 'w' ? ' · muscu' : k === 'c' ? ' · cardio' : ''}"></span>`);
  }

  const recRows = [...records.entries()]
    .filter(([, r]) => r.best1rmSet && r.maxWeightSet) // exercices au poids du corps (0 kg) : pas de record de charge
    .sort((a, b) => b[1].best1rm - a[1].best1rm)
    .map(([exId, r]) => `<tr>
      <th scope="row">${esc(exerciseName(exId))}</th>
      <td><b>${round(r.best1rm)}</b> kg<small>${fmtNum(r.best1rmSet.weight_kg, 2)}×${r.best1rmSet.reps}</small></td>
      <td>${fmtNum(r.maxWeight, 2)} kg<small>${fmtDay(wById.get(r.maxWeightSet.workout_id)?.performed_on || isoDate())}</small></td></tr>`).join('');

  const body = bodyOf(uid);
  const cardio = cardioOf(uid).filter((c) => parseDate(c.performed_on) >= new Date(today - 28 * 864e5));
  const cardioMin = cardio.reduce((t, c) => t + Number(c.duration_min || 0), 0);
  const cardioKm = cardio.reduce((t, c) => t + Number(c.distance_km || 0), 0);

  root.innerHTML = `
    <header class="page-head"><h1>Stats</h1></header>
    ${subjectChipsHtml(uid)}
    ${canCompare ? `<label class="switch-row"><span>Comparer avec ${esc(labelOf(other))}</span>
      <input type="checkbox" role="switch" id="cmp" ${cmp ? 'checked' : ''}><span class="switch" aria-hidden="true"></span></label>` : ''}

    ${statsRecapHtml(uid)}
    ${goalsSectionHtml(uid)}
    ${badgesSectionHtml(uid)}

    <section class="kpis">
      <div class="kpi"><span>${thisMonth}</span><small>séances ce mois</small></div>
      <div class="kpi"><span>${fmtNum(perWeek, 1)}</span><small>séances / sem.</small></div>
      <div class="kpi"><span>${fmtNum(vol[vol.length - 1].v / 1000, 1)}</span><small>tonnes cette sem.</small></div>
      <div class="kpi"><span>${prMonth}</span><small>records ce mois</small></div>
    </section>

    <section class="card">
      <h2>Régularité</h2>
      <div class="cal" role="img" aria-label="Calendrier des ${WEEKS} dernières semaines : ${days.size} jours d'entraînement">
        <div class="cal-days" aria-hidden="true"><span>L</span><span></span><span>M</span><span></span><span>V</span><span></span><span>D</span></div>
        <div class="cal-grid">${cells.join('')}</div>
      </div>
      <p class="legend-row"><span class="lg"><i class="cal-cell cal-w"></i>Muscu</span><span class="lg"><i class="cal-cell cal-c"></i>Cardio seul</span><span class="lg"><i class="cal-cell"></i>Repos</span></p>
    </section>

    <section class="card">
      <h2>Volume par semaine</h2>
      <p class="muted small">Charge × répétitions, échauffements exclus (en tonnes)</p>
      <div class="chart-box"><canvas id="ch-volume" aria-label="Volume par semaine"></canvas></div>
    </section>

    <section class="card">
      <h2>Progression</h2>
      ${exList.length ? `
        <label class="field"><span class="sr-only">Exercice</span>
          <select id="ex-select">${exList.map((id) => `<option value="${id}" ${id === selectedEx ? 'selected' : ''}>${esc(exerciseName(id))}</option>`).join('')}</select></label>
        <div class="chart-box"><canvas id="ch-ex" aria-label="Progression sur l'exercice"></canvas></div>
        <p class="muted small" id="ex-caption">1RM estimé (Epley) = charge × (1 + reps / 30), meilleure série de chaque séance.</p>
        <details class="data-table"><summary>Voir les données</summary><div id="ex-table"></div></details>`
        : '<p class="muted">Enregistre des séries pour voir ta progression.</p>'}
    </section>

    <section class="card">
      <h2>Records personnels 🏆</h2>
      ${recRows ? `<div class="table-wrap"><table class="rec-table"><thead><tr><th>Exercice</th><th>1RM estimé</th><th>Charge max</th></tr></thead><tbody>${recRows}</tbody></table></div>`
        : '<p class="muted">Pas encore de record.</p>'}
    </section>

    <section class="card">
      <h2>Cardio · 4 dernières semaines</h2>
      <div class="kpis kpis-3">
        <div class="kpi"><span>${cardio.length}</span><small>séances</small></div>
        <div class="kpi"><span>${fmtNum(cardioMin, 0)}</span><small>minutes</small></div>
        <div class="kpi"><span>${fmtNum(cardioKm, 1)}</span><small>km</small></div>
      </div>
    </section>

    <section class="card">
      <div class="row-between"><h2>Corps</h2>${uid === db.me ? '<button class="btn btn-primary btn-sm" id="add-body">＋ Mesure</button>' : ''}</div>
      ${body.filter((m) => m.weight_kg).length >= 2 ? '<div class="chart-box short"><canvas id="ch-body" aria-label="Évolution du poids"></canvas></div>' : ''}
      ${body.length ? bodyTable(body, uid === db.me) : `<p class="muted">${uid === db.me ? 'Ajoute ton poids et tes mensurations pour suivre leur évolution.' : 'Aucune mesure.'}</p>`}
    </section>
  `;

  bindSubjectChips(root, () => renderStats(root));
  bindGoals(root, uid, () => renderStats(root));
  bindRecapNav(root, () => renderStats(root));
  root.querySelector('#cmp')?.addEventListener('change', (e) => { compare = e.target.checked; renderStats(root); });
  root.querySelector('#ex-select')?.addEventListener('change', (e) => { selectedEx = e.target.value; renderStats(root); });
  root.querySelector('#add-body')?.addEventListener('click', () => openBodySheet(null, () => renderStats(root)));
  root.querySelectorAll('[data-body]').forEach((b) => b.addEventListener('click', () =>
    openBodySheet(db.body_measurements.find((m) => m.id === b.dataset.body), () => renderStats(root))));

  if (!window.Chart) return;
  const ids = cmp ? [uid, other] : [uid];

  // Volume hebdo (barres)
  const v12 = Object.fromEntries(ids.map((id) => [id, weeklyVolume(id, 12)]));
  const volChart = new window.Chart(root.querySelector('#ch-volume'), {
    type: 'bar',
    data: {
      labels: v12[uid].map((b) => fmtDay(isoDate(b.d))),
      datasets: ids.map((id) => ({
        label: labelOf(id), data: v12[id].map((b) => round(b.v / 100) / 10),
        backgroundColor: colorOf(id), borderRadius: { topLeft: 4, topRight: 4 }, borderSkipped: 'bottom',
        borderColor: SURFACE, borderWidth: { left: 1, right: 1 }, maxBarThickness: 28,
      })),
    },
    options: (() => {
      const o = baseOptions({ legend: cmp });
      o.scales.y.beginAtZero = true;
      o.plugins.tooltip.callbacks = { label: (c) => ` ${c.dataset.label}${lang === 'fr' ? ' :' : ':'} ${fmtNum(c.parsed.y, 1)} t` };
      return o;
    })(),
  });
  charts.push(volChart);

  // Progression d'un exercice (courbes)
  if (selectedEx) {
    const series = Object.fromEntries(ids.map((id) => [id, exerciseSeries(id, selectedEx)]));
    const dates = [...new Set(ids.flatMap((id) => series[id].map((p) => p.date)))].sort();
    const lookup = (id, key) => dates.map((d) => { const p = series[id].find((x) => x.date === d); return p ? round(p[key] * 10) / 10 : null; });
    // ce qu'on suit selon l'exercice : 1RM (charge), durée (gainage), répétitions (poids du corps), assistance
    const mode = isTimed(selectedEx) ? 'time' : isAssisted(selectedEx) ? 'assist'
      : ids.every((id) => series[id].every((p) => p.max === 0)) ? 'reps' : 'load';
    const M = {
      time: { key: 'reps', label: t('Durée max'), unit: 's' },
      reps: { key: 'reps', label: t('Répétitions max'), unit: 'reps' },
      assist: { key: 'minW', label: t('Assistance (plus bas = plus fort)'), unit: 'kg' },
      load: { key: 'best', label: t('1RM estimé'), unit: 'kg' },
    }[mode];
    const cap = root.querySelector('#ex-caption');
    if (cap && mode !== 'load') cap.textContent = { time: 'Durée la plus longue tenue à chaque séance.', reps: 'Plus grand nombre de répétitions en une série, à chaque séance.', assist: "Assistance la plus faible utilisée à chaque séance : plus c'est bas, plus tu es fort." }[mode];
    const datasets = [];
    ids.forEach((id) => {
      datasets.push({ label: cmp ? `${labelOf(id)} · ${M.label}` : M.label, data: lookup(id, M.key), borderColor: colorOf(id), backgroundColor: colorOf(id),
        borderWidth: 2, pointRadius: 4, pointHoverRadius: 7, pointBorderColor: SURFACE, pointBorderWidth: 2, spanGaps: true, tension: 0.2 });
      if (!cmp && mode === 'load') datasets.push({ label: t('Charge max'), data: lookup(id, 'max'), borderColor: colorOf(id), backgroundColor: colorOf(id),
        borderWidth: 2, borderDash: [6, 4], pointRadius: 0, pointHoverRadius: 5, spanGaps: true, tension: 0.2 });
    });
    const o = baseOptions({ legend: true, yTitle: M.unit });
    o.plugins.tooltip.callbacks = { label: (c) => c.parsed.y == null ? null : ` ${c.dataset.label}${lang === 'fr' ? ' :' : ':'} ${fmtNum(c.parsed.y, 1)} ${M.unit}` };
    charts.push(new window.Chart(root.querySelector('#ch-ex'), { type: 'line', data: { labels: dates.map(fmtDay), datasets }, options: o }));

    const mine = series[uid];
    root.querySelector('#ex-table').innerHTML = mode === 'load'
      ? `<table class="sets-table"><thead><tr><th>Date</th><th>Meilleure série</th><th>1RM est.</th><th>Max</th></tr></thead><tbody>
      ${mine.slice().reverse().map((p) => `<tr><td>${fmtDay(p.date)}</td><td>${fmtNum(p.best1.weight_kg, 2)}×${p.best1.reps}</td><td>${round(p.best)}</td><td>${fmtNum(p.max, 2)}</td></tr>`).join('')}
      </tbody></table>`
      : `<table class="sets-table"><thead><tr><th>Date</th><th>${esc(M.label)}</th><th>Meilleure série</th></tr></thead><tbody>
      ${mine.slice().reverse().map((p) => `<tr><td>${fmtDay(p.date)}</td><td>${fmtNum(p[M.key], 2)} ${M.unit}</td><td>${esc(fmtSet(p.best1))}</td></tr>`).join('')}
      </tbody></table>`;
  }

  // Poids de corps
  const bodyCanvas = root.querySelector('#ch-body');
  if (bodyCanvas) {
    const pts = body.filter((m) => m.weight_kg).slice().reverse();
    const o = baseOptions({ yTitle: 'kg' });
    o.plugins.tooltip.callbacks = { label: (c) => ` ${t('Poids :')} ${fmtNum(c.parsed.y, 1)} kg` };
    charts.push(new window.Chart(bodyCanvas, {
      type: 'line',
      data: { labels: pts.map((m) => fmtDay(m.measured_on)), datasets: [{ label: t('Poids'), data: pts.map((m) => Number(m.weight_kg)),
        borderColor: colorOf(uid), backgroundColor: colorOf(uid), borderWidth: 2, pointRadius: 4, pointBorderColor: SURFACE, pointBorderWidth: 2, tension: 0.2 }] },
      options: o,
    }));
  }
}

export function leaveStats() { destroyCharts(); }

// ---------------------------------------------------------------------
// Mensurations
// ---------------------------------------------------------------------
const BODY_FIELDS = [
  ['weight_kg', 'Poids', 'kg'], ['body_fat_pct', 'Masse grasse', '%'], ['neck_cm', 'Cou', 'cm'], ['shoulders_cm', 'Épaules', 'cm'],
  ['chest_cm', 'Poitrine', 'cm'], ['waist_cm', 'Taille', 'cm'], ['hips_cm', 'Hanches', 'cm'],
  ['arm_left_cm', 'Bras gauche', 'cm'], ['arm_right_cm', 'Bras droit', 'cm'],
  ['thigh_left_cm', 'Cuisse gauche', 'cm'], ['thigh_right_cm', 'Cuisse droite', 'cm'], ['calf_cm', 'Mollet', 'cm'],
];

function bodyTable(list, editable) {
  const last = list[0], prev = list[1];
  const rows = BODY_FIELDS.filter(([k]) => last[k] != null).map(([k, label, unit]) => {
    const diff = prev?.[k] != null ? Number(last[k]) - Number(prev[k]) : null;
    return `<tr><th scope="row">${label}</th><td>${fmtNum(last[k], 1)} ${unit}</td>
      <td class="${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}">${diff == null || diff === 0 ? '' : (diff > 0 ? '+' : '−') + fmtNum(Math.abs(diff), 1)}</td></tr>`;
  }).join('');
  return `<p class="muted small">Dernière mesure : ${fmtDay(last.measured_on)}${prev ? ` (écart vs ${fmtDay(prev.measured_on)})` : ''}</p>
    <div class="table-wrap"><table class="rec-table"><tbody>${rows}</tbody></table></div>
    <details class="data-table"><summary>Historique (${list.length})</summary>
      <ul class="body-hist">${list.map((m) => `<li>${editable ? `<button class="btn-link" data-body="${m.id}">` : '<span>'}
        ${fmtDay(m.measured_on)}${m.weight_kg ? ` · ${fmtNum(m.weight_kg, 1)} kg` : ''}${m.waist_cm ? ` · taille ${fmtNum(m.waist_cm, 1)}` : ''}
        ${editable ? '</button>' : '</span>'}</li>`).join('')}</ul></details>`;
}

function openBodySheet(existing, onSaved) {
  const m = existing || { measured_on: isoDate() };
  const last = bodyOf(db.me)[0] || {};
  const sheet = openSheet(`
    <form class="stack">
      <h2>${existing ? 'Modifier la mesure' : 'Nouvelle mesure'}</h2>
      <label class="field">Date<input type="date" name="measured_on" value="${m.measured_on}" max="${isoDate()}" required></label>
      <div class="grid-2">${BODY_FIELDS.map(([k, label, unit]) => `
        <label class="field">${label} (${unit})
          <input type="text" inputmode="decimal" autocomplete="off" name="${k}" value="${toField(m[k])}" placeholder="${last[k] != null ? fmtNum(last[k], 1) : '—'}"></label>`).join('')}
      </div>
      <label class="field">Notes<input name="notes" maxlength="300" value="${esc(m.notes || '')}"></label>
      <p class="form-error" role="alert"></p>
      <button class="btn btn-primary btn-xl">Enregistrer</button>
      ${existing ? '<button type="button" class="btn btn-danger" id="del-body">Supprimer</button>' : ''}
    </form>`, { className: 'sheet-tall' });
  sheet.el.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    const row = { id: existing?.id || uuid(), user_id: db.me, measured_on: f.measured_on, notes: f.notes.trim() || null };
    BODY_FIELDS.forEach(([k]) => { row[k] = toNum(f[k]); });
    if (BODY_FIELDS.some(([k]) => Number.isNaN(row[k]) || row[k] < 0)) { sheet.el.querySelector('.form-error').textContent = 'Un des nombres est invalide (ex. 80,5).'; return; }
    const err = sheet.el.querySelector('.form-error');
    if (BODY_FIELDS.every(([k]) => row[k] == null)) { err.textContent = 'Remplis au moins une mesure.'; return; }
    if (row.weight_kg != null && (row.weight_kg < 20 || row.weight_kg > 300)) { err.textContent = 'Poids entre 20 et 300 kg.'; return; }
    if (row.body_fat_pct != null && (row.body_fat_pct < 2 || row.body_fat_pct > 70)) { err.textContent = 'Masse grasse entre 2 et 70 %.'; return; }
    save('body_measurements', row);
    sheet.close();
    toast('Mesure enregistrée ✔', 'ok');
    onSaved();
  });
  sheet.el.querySelector('#del-body')?.addEventListener('click', async () => {
    sheet.close();
    if (!(await confirmDialog('Supprimer cette mesure ?', { ok: 'Supprimer', danger: true }))) return;
    remove('body_measurements', existing.id);
    onSaved();
  });
}

