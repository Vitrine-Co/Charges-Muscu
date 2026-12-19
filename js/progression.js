// Charge conseillée (« double progression ») :
//  - toutes les séries réussies en haut de la fourchette de reps  -> on monte la charge
//  - séries faites mais pas toutes en haut de la fourchette       -> même charge, une rép de plus
//  - séries ratées (sous le bas de la fourchette)                 -> même charge ; ratée 2 fois de suite -> on baisse de ~10 %
import { db, lastPerformance, isAssisted, isTimed } from './store.js';
import { adjust, progressUp, snap } from './loads.js';
import { fmtNum } from './calc.js';

// « 8-10 » -> { min: 8, max: 10 } ; « 12 » -> { min: 12, max: 12 }
export function repRange(text) {
  const n = String(text || '').match(/\d+/g)?.map(Number) || [];
  if (!n.length) return null;
  return { min: Math.min(...n), max: Math.max(...n) };
}

const kg = (w) => `${fmtNum(w, 2)} kg`;
const work = (sets) => sets.filter((s) => !s.is_warmup && !s.is_dropset && s.reps > 0);

// Bilan d'une séance passée sur un exercice
// (machine assistée : la série la plus dure est celle avec le MOINS d'assistance)
function verdict(sets, range, targetSets, assisted = false) {
  const ws = sets.map((s) => Number(s.weight_kg));
  const top = assisted ? Math.min(...ws) : Math.max(...ws);
  const atTop = sets.filter((s) => Number(s.weight_kg) === top);
  const minReps = Math.min(...atTop.map((s) => s.reps));
  const enoughSets = atTop.length >= targetSets;
  if (enoughSets && minReps >= range.max) return { kind: 'up', top, atTop, minReps };
  if (minReps >= range.min) return { kind: 'keep', top, atTop, minReps };
  return { kind: 'fail', top, atTop, minReps };
}

// Séance précédente à celle donnée, sur cet exercice (pour repérer 2 échecs de suite)
function previousPerformance(uid, exId, beforeWorkout) {
  const wById = new Map(db.workouts.map((w) => [w.id, w]));
  let best = null;
  for (const s of db.workout_sets) {
    if (s.user_id !== uid || s.exercise_id !== exId) continue;
    const w = wById.get(s.workout_id);
    if (!w || w.id === beforeWorkout.id) continue;
    const older = w.performed_on < beforeWorkout.performed_on
      || (w.performed_on === beforeWorkout.performed_on && w.created_at < beforeWorkout.created_at);
    if (older && (!best || w.performed_on > best.performed_on)) best = w;
  }
  return best ? db.workout_sets.filter((s) => s.workout_id === best.id && s.exercise_id === exId) : null;
}

/**
 * Conseil pour la prochaine séance d'un exercice.
 * @returns {{ w, r, kind: 'first'|'up'|'keep'|'down'|'reps', text }}
 */
export function advise(uid, exId, plan, excludeWorkoutId) {
  const last = lastPerformance(uid, exId, excludeWorkoutId);
  const lastWork = last ? work(last.sets) : [];
  if (!lastWork.length) {
    const r = repRange(plan?.target_reps);
    return {
      w: Number(plan?.target_weight_kg || 0), r: r?.min || (isTimed(exId) ? 30 : 8), kind: 'first',
      text: plan?.target_weight_kg ? `Première fois : commence à ${kg(plan.target_weight_kg)}.` : 'Première fois : prends une charge que tu peux faire proprement.',
    };
  }
  // Fourchette visée : celle du programme, sinon les reps faites la dernière fois
  const range = repRange(plan?.target_reps) || { min: Math.max(...lastWork.map((s) => s.reps)), max: Math.max(...lastWork.map((s) => s.reps)) };
  const targetSets = plan?.target_sets || lastWork.length;
  const assisted = isAssisted(exId);
  const v = verdict(lastWork, range, targetSets, assisted);
  const reps = v.atTop.map((x) => x.reps);
  const same = reps.every((r) => r === reps[0]);
  const timed = isTimed(exId);
  const unit = timed ? ' s' : '';
  const done = (same ? `${reps.length} × ${reps[0]}${unit}` : `${reps.join(', ')}${timed ? ' secondes' : ' répétitions'}`) + (v.top ? ` à ${kg(v.top)}` : '');

  if (v.top === 0) { // poids du corps : on ajoute des répétitions (ou 5 secondes pour un exercice tenu)
    const r = v.kind === 'fail' ? v.minReps : v.minReps + (timed ? 5 : 1);
    return { w: 0, r, kind: 'reps', text: `La dernière fois : ${done}. ${timed ? `Tiens ${r} secondes` : `Vise ${r} répétitions`} par série.` };
  }
  if (v.kind === 'up' && assisted) {
    const w = adjust(exId, v.top, -1);
    return { w, r: range.min, kind: 'up', text: `Réussi la dernière fois (${done}). Baisse l'assistance à ${kg(w)}, vise ${range.min} répétitions.` };
  }
  if (v.kind === 'up') {
    const w = progressUp(exId, v.top);
    return { w, r: range.min, kind: 'up', text: `Réussi la dernière fois (${done}). Monte à ${kg(w)}, vise ${range.min} répétitions.` };
  }
  if (v.kind === 'keep') {
    const r = Math.min(range.max, v.minReps + 1);
    return { w: v.top, r, kind: 'keep', text: `La dernière fois : ${done}. Garde ${kg(v.top)}, vise ${r} répétitions.` };
  }
  // Échec : deux fois de suite à la même charge -> on redescend de ~10 %
  const prev = previousPerformance(uid, exId, last.workout);
  const prevWork = prev ? work(prev) : [];
  if (prevWork.length) {
    const pv = verdict(prevWork, range, targetSets, assisted);
    if (pv.kind === 'fail' && pv.top === v.top && assisted) {
      const w = adjust(exId, v.top, +1);
      return { w, r: range.min, kind: 'down', text: `Bloqué 2 fois à ${kg(v.top)} d'assistance. Remets ${kg(w)} pour repartir proprement.` };
    }
    if (pv.kind === 'fail' && pv.top === v.top) {
      let w = snap(exId, v.top * 0.9);
      if (w >= v.top) w = adjust(exId, v.top, -1);
      if (w <= 0) w = adjust(exId, 0, +1);
      return { w, r: range.min, kind: 'down', text: `Bloqué 2 fois à ${kg(v.top)}. Redescends à ${kg(w)} pour repartir proprement.` };
    }
  }
  return { w: v.top, r: range.min, kind: 'keep', text: `La dernière fois : ${done}, sous les ${range.min} répétitions. Retente ${kg(v.top)}.` };
}

export const ADVICE_ICON = { first: '👋', up: '⬆️', keep: '➡️', down: '⬇️', reps: '➕' };
