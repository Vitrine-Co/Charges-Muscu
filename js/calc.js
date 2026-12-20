import { locale } from './i18n.js';
// Calculs : 1RM, volume, semaines, records... (aucun accès réseau ici)

// 1RM estimé, formule d'Epley : charge × (1 + reps / 30). Fiable jusqu'à ~12 reps.
export function e1rm(weight, reps) {
  const w = Number(weight) || 0, r = Number(reps) || 0;
  if (!w || !r) return 0;
  return r === 1 ? w : w * (1 + r / 30);
}

export const round1 = (n) => Math.round(n * 10) / 10;
export const round = (n) => Math.round(n);

// Formatage français : 82.5 -> "82,5"
export const fmtNum = (n, digits = 1) =>
  Number(n || 0).toLocaleString(locale(), { maximumFractionDigits: digits });
export const fmtKg = (n) => `${fmtNum(n, 2)} kg`;

// Volume d'une série = charge × répétitions (échauffements exclus)
export const setVolume = (s) => (s.is_warmup ? 0 : (Number(s.weight_kg) || 0) * (Number(s.reps) || 0));

// Date locale "AAAA-MM-JJ" (sans décalage UTC)
export function isoDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

// Jour ISO : 1 = lundi ... 7 = dimanche
export const isoWeekday = (d = new Date()) => ((d.getDay() + 6) % 7) + 1;
export const WEEKDAYS = ['', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];

// Lundi de la semaine d'une date
export function mondayOf(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - (isoWeekday(x) - 1));
  return x;
}

export const fmtShort = (s) => parseDate(s).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
export const fmtDay = (s) => parseDate(s).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
export const fmtMonth = (s) => parseDate(s).toLocaleDateString(locale(), { month: 'long', year: 'numeric' });

// Trie les séances du plus récent au plus ancien
export const byDateDesc = (a, b) =>
  (b.performed_on || b.measured_on).localeCompare(a.performed_on || a.measured_on) ||
  (b.created_at || '').localeCompare(a.created_at || '');

// Records personnels de chaque exercice
// Renvoie Map(exercise_id -> { maxWeight, maxWeightSet, best1rm, best1rmSet, bestVolumeSet })
// + Set des id de séries qui ont été un record au moment où elles ont été faites.
export function computeRecords(sets, workoutsById) {
  const sorted = sets
    .filter((s) => !s.is_warmup && s.reps > 0)
    .map((s) => ({ ...s, _date: workoutsById.get(s.workout_id)?.performed_on || '' }))
    .sort((a, b) => a._date.localeCompare(b._date) || a.set_number - b.set_number);
  const records = new Map();
  const prSetIds = new Set();
  for (const s of sorted) {
    const w = Number(s.weight_kg), est = e1rm(w, s.reps);
    let r = records.get(s.exercise_id);
    if (!r) { r = { maxWeight: 0, best1rm: 0 }; records.set(s.exercise_id, r); }
    let isPr = false;
    if (w > r.maxWeight) { r.maxWeight = w; r.maxWeightSet = s; isPr = w > 0; }
    if (est > r.best1rm) { r.best1rm = est; r.best1rmSet = s; isPr = isPr || est > 0; }
    if (isPr) prSetIds.add(s.id);
  }
  return { records, prSetIds };
}

// Génère un identifiant unique (créé sur le téléphone => marche hors-ligne)
export const uuid = () =>
  crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (crypto.getRandomValues(new Uint8Array(1))[0] & 15);
        return (c === 'x' ? r : (r & 3) | 8).toString(16);
      });

// Saisie des nombres : accepte « 62,5 » comme « 62.5 » (clavier français des téléphones)
export const toNum = (v) => {
  if (v == null) return null;
  const s = String(v).trim().replace(/\s/g, '').replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};
// Affichage dans un champ : 62.5 -> "62,5"
export const toField = (v) => (v == null || v === '' ? '' : String(v).replace('.', ','));
