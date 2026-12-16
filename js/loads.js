// Pas de charge : de combien monter ou descendre sur un exercice.
// (Étape 6 : les vrais crans de chaque machine viendront ici.)
import { db } from './store.js';
import { getSettings } from './settings.js';

const HEAVY = /presse|hack|squat|souleve|hip thrust|mollets a la presse/;
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Pas conseillé pour progresser : double sur les gros exercices de jambes
export function progressStep(exId) {
  const ex = db.exercises.find((e) => e.id === exId);
  const base = getSettings().weightStep;
  return ex && HEAVY.test(norm(ex.name)) ? base * 2 : base;
}

// Charge suivante (dir = +1) ou précédente (dir = -1), arrondie au centième
export function adjust(exId, w, dir, step = progressStep(exId)) {
  return Math.max(0, Math.round((Number(w) + dir * step) * 100) / 100);
}
