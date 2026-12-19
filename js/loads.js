// Crans de charge par machine : de combien monter ou descendre, et quelles charges existent vraiment.
// Une machine = une grille : départ + n × pas (+ un poids d'appoint éventuel, ex. la petite plaque de 2,5 kg).
// Ordre de priorité : réglage fait par l'utilisateur > détection d'après l'historique > valeur par défaut du type d'équipement.
import { db, exerciseOf, exerciseName } from './store.js';
import { getSettings } from './settings.js';
import { esc, openSheet, toast } from './ui.js';
import { fmtNum, toNum, toField } from './calc.js';

const KEY = 'charge-machines';
const HEAVY = /presse|hack|squat|souleve|hip thrust/;
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const r2 = (n) => Math.round(n * 100) / 100;

function saved() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
function store(all) { localStorage.setItem(KEY, JSON.stringify(all)); }

// Valeur par défaut selon l'équipement
function defaults(ex) {
  const general = getSettings().weightStep;
  switch (ex?.equipment) {
    case 'machine': return { step: 5, base: 0, extra: 0, label: 'machine à plaques' };
    case 'poulie': return { step: 5, base: 0, extra: 0, label: 'poulie' };
    case 'halteres': return { step: 2, base: 0, extra: 0, label: 'haltères' };
    case 'kettlebell': return { step: 4, base: 0, extra: 0, label: 'kettlebells (4, 8, 12, 16…)' };
    default: return { step: general, base: 0, extra: 0, label: 'réglage général' };
  }
}

// Détection : plus grand diviseur commun des charges déjà utilisées (au quart de kg près)
export function detect(exId, uid = db.me) {
  const ws = [...new Set(db.workout_sets
    .filter((s) => s.exercise_id === exId && s.user_id === uid && Number(s.weight_kg) > 0)
    .map((s) => Math.round(Number(s.weight_kg) * 4)))].sort((a, b) => a - b);
  if (ws.length < 3) return null;
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  let g = 0;
  for (let i = 1; i < ws.length; i++) g = gcd(g, ws[i] - ws[0]);
  if (g < 4 || g > 40) return null; // entre 1 et 10 kg, sinon ce n'est pas un vrai cran
  return { step: g / 4, base: (ws[0] % g) / 4, extra: 0 };
}

// Réglage effectif d'un exercice : { step, base, extra, source }
export function machineOf(exId) {
  const own = saved()[exId];
  if (own) return { ...own, source: 'manuel' };
  const d = detect(exId);
  if (d) return { ...d, source: 'détecté' };
  return { ...defaults(exerciseOf(exId)), source: 'défaut' };
}

// Toutes les charges possibles autour de w
function around(cfg, w) {
  const n0 = Math.floor((w - cfg.base) / cfg.step);
  const out = [];
  for (let n = n0 - 3; n <= n0 + 3; n++) {
    const v = cfg.base + n * cfg.step;
    if (v >= 0) out.push(r2(v));
    if (cfg.extra && v + cfg.extra >= 0) out.push(r2(v + cfg.extra));
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

// Charge possible la plus proche
export function snap(exId, w) {
  const cfg = machineOf(exId);
  return around(cfg, Number(w) || 0).reduce((best, v) => (Math.abs(v - w) < Math.abs(best - w) ? v : best), 0);
}

// Charge suivante (dir = +1) ou précédente (dir = -1) sur la grille de la machine
export function adjust(exId, w, dir) {
  const cur = Number(w) || 0;
  const list = around(machineOf(exId), cur);
  if (dir > 0) return list.find((v) => v > cur + 0.001) ?? r2(cur + machineOf(exId).step);
  const lower = list.filter((v) => v < cur - 0.001);
  return lower.length ? lower[lower.length - 1] : 0;
}

// Saut conseillé pour progresser : un cran (2 sur les gros exercices de jambes si le cran est petit)
export function progressUp(exId, w) {
  const ex = exerciseOf(exId);
  let next = adjust(exId, w, +1);
  if (ex && HEAVY.test(norm(ex.name)) && next - w < 5) next = adjust(exId, next, +1);
  return next;
}
export const progressStep = (exId) => machineOf(exId).step;

export function stepLabel(exId) {
  const c = machineOf(exId);
  return `crans ${fmtNum(c.step, 2)} kg${c.extra ? ` + ${fmtNum(c.extra, 2)}` : ''}`;
}

// ---------- Fenêtre de réglage ----------
const STEPS = [1, 1.25, 2, 2.5, 4, 4.5, 5, 7, 10];
const EXTRAS = [0, 1, 1.25, 2, 2.5];

export function openMachineSheet(exId, { onSaved } = {}) {
  const cur = machineOf(exId);
  const det = detect(exId);
  const { close, el: sheet } = openSheet(`
    <h2>Crans de la machine</h2>
    <p class="muted">${esc(exerciseName(exId))}</p>
    <form class="stack" id="mach-form">
      <fieldset class="field"><legend>Écart entre deux plaques</legend>
        <div class="chips">${STEPS.map((v) => `<label class="chip-radio"><input type="radio" name="step" value="${v}" ${cur.step === v ? 'checked' : ''}><span>${fmtNum(v, 2)} kg</span></label>`).join('')}</div>
        <input name="stepOther" type="text" inputmode="decimal" placeholder="Autre (kg)" value="${STEPS.includes(cur.step) ? '' : toField(cur.step)}">
      </fieldset>
      <label class="field">Charge de la 1re plaque (ou à vide)
        <input name="base" type="text" inputmode="decimal" value="${toField(cur.base)}" placeholder="0">
        <small class="muted">Ex. : si la machine affiche 4, 9, 14… mets 4 et un écart de 5.</small></label>
      <fieldset class="field"><legend>Poids d'appoint (petite plaque à ajouter)</legend>
        <div class="chips">${EXTRAS.map((v) => `<label class="chip-radio"><input type="radio" name="extra" value="${v}" ${Number(cur.extra || 0) === v ? 'checked' : ''}><span>${v ? `${fmtNum(v, 2)} kg` : 'Aucun'}</span></label>`).join('')}</div>
      </fieldset>
      <p class="mach-preview" aria-live="polite"></p>
      ${det ? `<p class="small muted">Détecté d'après tes séances : écart de ${fmtNum(det.step, 2)} kg${det.base ? `, départ ${fmtNum(det.base, 2)} kg` : ''}.</p>` : ''}
      <button class="btn btn-primary btn-xl">Enregistrer pour cette machine</button>
      ${cur.source === 'manuel' ? '<button type="button" class="btn-link" id="mach-reset">Revenir au réglage automatique</button>' : ''}
    </form>`);
  const form = sheet.querySelector('#mach-form');
  const read = () => {
    const other = toNum(form.stepOther.value);
    const step = other > 0 ? other : Number(form.querySelector('[name=step]:checked')?.value || cur.step);
    return { step, base: Math.max(0, toNum(form.base.value) || 0) % step, extra: Number(form.querySelector('[name=extra]:checked')?.value || 0) };
  };
  const preview = () => {
    const c = read();
    const list = [];
    for (let n = 0; list.length < 8; n++) {
      const v = c.base + n * c.step; if (v > 0) list.push(fmtNum(v, 2));
      if (c.extra && list.length < 8) list.push(fmtNum(v + c.extra, 2));
    }
    form.querySelector('.mach-preview').textContent = `Charges possibles : ${list.join(' · ')} …`;
  };
  form.addEventListener('input', preview);
  form.stepOther.addEventListener('input', () => { if (form.stepOther.value) form.querySelectorAll('[name=step]').forEach((r) => { r.checked = false; }); });
  preview();
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const c = read();
    if (!(c.step > 0 && c.step <= 50)) return toast('Écart invalide', 'error');
    const all = saved(); all[exId] = c; store(all);
    close(); toast('Crans enregistrés ✔', 'ok'); onSaved?.();
  });
  sheet.querySelector('#mach-reset')?.addEventListener('click', () => {
    const all = saved(); delete all[exId]; store(all);
    close(); toast('Réglage automatique', 'ok'); onSaved?.();
  });
}
