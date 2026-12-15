// Export CSV : format Excel français (séparateur « ; », virgule décimale, UTF-8 avec BOM)
import { db, workoutsOf, setsOf, cardioOf, bodyOf, exerciseOf, nameOf } from './store.js';
import { e1rm, isoDate } from './calc.js';

const num = (v) => (v == null || v === '' ? '' : String(Math.round(Number(v) * 100) / 100).replace('.', ','));
const cell = (v) => {
  const s = v == null ? '' : String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
const toCsv = (header, rows) => '﻿' + [header, ...rows].map((r) => r.map(cell).join(';')).join('\r\n');

function download(filename, content) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function exportSets(uid = db.me) {
  const wById = new Map(workoutsOf(uid).map((w) => [w.id, w]));
  const rows = setsOf(uid)
    .map((s) => ({ s, w: wById.get(s.workout_id) }))
    .filter((x) => x.w)
    .sort((a, b) => a.w.performed_on.localeCompare(b.w.performed_on) || a.s.exercise_id.localeCompare(b.s.exercise_id) || a.s.set_number - b.s.set_number)
    .map(({ s, w }) => {
      const ex = exerciseOf(s.exercise_id);
      return [w.performed_on, w.split_label, ex?.name, ex?.muscle_group, s.set_number, s.is_warmup ? 'oui' : 'non',
        num(s.weight_kg), s.reps, num(s.is_warmup ? null : e1rm(s.weight_kg, s.reps)), w.rpe, w.duration_min, w.notes];
    });
  download(`charge-series-${slug(uid)}-${isoDate()}.csv`, toCsv(
    ['date', 'seance', 'exercice', 'muscle', 'serie', 'echauffement', 'charge_kg', 'reps', '1rm_estime_kg', 'rpe_seance', 'duree_min', 'notes_seance'], rows));
  return rows.length;
}

export function exportCardio(uid = db.me) {
  const rows = cardioOf(uid).slice().reverse().map((c) =>
    [c.performed_on, c.machine, num(c.duration_min), num(c.distance_km), c.avg_hr, c.max_hr, c.calories, c.notes]);
  download(`charge-cardio-${slug(uid)}-${isoDate()}.csv`, toCsv(
    ['date', 'machine', 'duree_min', 'distance_km', 'fc_moy', 'fc_max', 'calories', 'notes'], rows));
  return rows.length;
}

export function exportBody(uid = db.me) {
  const cols = ['weight_kg', 'body_fat_pct', 'neck_cm', 'shoulders_cm', 'chest_cm', 'waist_cm', 'hips_cm',
    'arm_left_cm', 'arm_right_cm', 'thigh_left_cm', 'thigh_right_cm', 'calf_cm'];
  const rows = bodyOf(uid).slice().reverse().map((m) => [m.measured_on, ...cols.map((k) => num(m[k])), m.notes]);
  download(`charge-mensurations-${slug(uid)}-${isoDate()}.csv`, toCsv(['date', ...cols, 'notes'], rows));
  return rows.length;
}

const slug = (uid) => (nameOf(uid) || 'moi').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
