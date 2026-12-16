// Lecture de notes de séance écrites « à la main » (appli Notes du téléphone, etc.)
//
//   16/12/2026 Full body          <- une date (et un nom de séance facultatif) ouvre une séance
//   Leg press 86kg                <- exercice + charge : séries et répétitions par défaut
//   Leg press 70.6 73 77.6kg      <- plusieurs charges : une série par charge, en montant
//   Lat machine 40kg 4 séries de 10
//   Traction 4x2                  <- sans charge = poids du corps
//   J'ai mal au bras              <- une ligne sans chiffre devient une note de séance
//
// Module sans DOM : testable tel quel avec Node.

export const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim();

// Noms courants (machines Basic-Fit, anglais, abréviations) -> nom dans la bibliothèque.
// Les plus précis d'abord.
const ALIASES = [
  [/(presse|press).*mollet|mollet.*presse|calf press/, 'Mollets à la presse'],
  [/mollet.*assis|seated calf/, 'Mollets assis machine'],
  [/mollet|calf/, 'Mollets debout machine'],
  [/hack/, 'Hack squat'],
  [/leg ?ext|extension (des )?jambes?/, 'Leg extension'],
  [/(leg ?curl|ischio).*(assis|seated)|seated leg curl/, 'Leg curl assis'],
  [/leg ?curl|lying leg|ischio/, 'Leg curl allongé'],
  [/abduc/, 'Abducteurs machine'],
  [/adduc/, 'Adducteurs machine'],
  [/leg ?press|presse a cuisses?|^presse$/, 'Presse à cuisses'],
  [/(incline|inclinee?).*(chest|press)|chest press incline/, 'Chest press incliné machine'],
  [/conver|chest ?press|press chest|presse pecto/, 'Chest press machine'],
  [/rear delt|reverse (fly|pec)|pec deck inverse/, 'Reverse pec deck'],
  [/pec ?(deck|fly)|peg ?fly|butterfly|papillon/, 'Pec deck (butterfly)'],
  [/seated dip|dips? (machine|assis)|tricep(s)? dip/, 'Dips machine'],
  [/larry|scott|pupitre|preacher|arm ?curl|biceps? curl machine/, 'Curl pupitre machine'],
  [/assist/, 'Tractions assistees machine'],
  [/traction|pull ?up|chin ?up/, 'Tractions'],
  [/lat ?(pull|machine|pulldown)|tirage vertical|poulie haute|barre longue.*assis|tirer haut/, 'Tirage vertical poulie haute'],
  [/tirage horizontal|cable row|low row|poulie basse.*tir/, 'Tirage horizontal poulie basse'],
  [/diverg|seated row|row(ing)? machine|tireuse/, 'Rowing machine'],
  [/shoulder press|epaules? machine/, 'Shoulder press machine'],
  [/lateral raise machine|elevations? laterales? machine/, 'Elevations laterales machine'],
  [/abdo.*crunch|crunch.*machine|ab crunch|abdominal/, 'Crunch machine'],
  [/back ext|lombaire|hyperext/, 'Extension lombaires'],
  [/hip thrust|glute/, 'Hip thrust machine'],
  [/^(alt|halt)eres?$|^dumbbells?$/, 'Curl haltères'],
];

const MONTHS = { janv: 1, jan: 1, fevr: 2, fev: 2, feb: 2, mars: 3, mar: 3, avr: 4, apr: 4, mai: 5, may: 5, juin: 6, jun: 6,
  juil: 7, jul: 7, aout: 8, aug: 8, sept: 9, sep: 9, oct: 10, nov: 11, dec: 12 };

const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

// Une date au début de la ligne ? -> { date, label } ou null
export function parseDateLine(line, today = new Date()) {
  const t = norm(line);
  let m = t.match(/^(\d{1,2}) (\d{1,2})(?: (\d{2,4}))?(?: (.*))?$/); // 16/12/2026, 16.12, 16-12-26
  let d, mo, y, rest;
  if (m) { [, d, mo, y, rest] = m; }
  else {
    m = t.match(/^(?:(?:lun|mar|mer|jeu|ven|sam|dim)[a-z]* )?(\d{1,2}) ([a-z]+)(?: (\d{4}))?(?: (.*))?$/); // 16 décembre 2026
    if (!m) return null;
    const key = Object.keys(MONTHS).find((k) => m[2].startsWith(k));
    if (!key) return null;
    [, d, , y, rest] = m; mo = MONTHS[key];
  }
  d = +d; mo = +mo;
  if (!(d >= 1 && d <= 31 && mo >= 1 && mo <= 12)) return null;
  if (rest && /\d/.test(rest)) return null; // « 12 3x10 » n'est pas une date
  if (y) { y = +y; if (y < 100) y += 2000; }
  else { y = today.getFullYear(); if (new Date(y, mo - 1, d) > today) y -= 1; }
  // libellé gardé avec ses accents : on le reprend dans la ligne d'origine
  const label = rest ? line.trim().replace(/^(?:(?:lun|mar|mer|jeu|ven|sam|dim)\S*\s+)?\d{1,2}(?:[/.\-]\d{1,2}(?:[/.\-]\d{2,4})?|\s+\S+(?:\s+\d{4})?)[\s,:\-–]*/i, '') : '';
  return { date: iso(y, mo, d), label };
}

// Trouve l'exercice de la bibliothèque (ou perso) correspondant à un nom écrit à la main
export function matchExercise(raw, exercises, me) {
  const n = norm(raw);
  if (!n) return null;
  const usable = exercises.filter((e) => !e.owner_id || e.owner_id === me);
  const byName = (name) => usable.find((e) => norm(e.name) === norm(name));
  const exact = byName(raw);
  if (exact) return exact;
  for (const [re, target] of ALIASES) if (re.test(n)) { const e = byName(target); if (e) return e; }
  // tous les mots d'un exercice présents dans la note -> on prend le plus précis
  const words = new Set(n.split(' '));
  let best = null;
  for (const e of usable) {
    const ew = norm(e.name).split(' ');
    if (ew.every((w) => words.has(w)) && (!best || ew.length > norm(best.name).split(' ').length)) best = e;
  }
  return best;
}

// Analyse une ligne d'exercice -> { name, weights[], sets, reps, comment } ou null si pas de chiffre
export function parseExerciseLine(line, defaults = { sets: 3, reps: 8 }) {
  if (!/\d/.test(line)) return null;
  let s = ' ' + line.replace(/(\d),(\d)/g, '$1.$2') + ' ';
  const remark = []; // ce qui est entre parenthèses est un commentaire, pas une charge
  s = s.replace(/\(([^)]*)\)/g, (_, c) => { remark.push(c.trim()); return ' '; });
  let sets = null, reps = null;
  const sr = s.match(/(\d+)\s*(?:x|×|\*|s[ée]ries?\s*(?:de|x)?)\s*(\d+)(?:\s*(?:reps?|r[ée]p[ée]titions?|fois))?/i);
  if (sr) { sets = +sr[1]; reps = +sr[2]; s = s.replace(sr[0], ' '); }
  const first = s.search(/\d/);
  const name = s.slice(0, first).replace(/[\s,;:\-–(]+$/, '').trim();
  const hasKg = /\d\s*kg/i.test(s);
  const weights = [...s.matchAll(/\d+(?:\.\d+)?/g)].map((m) => +m[0]);
  if (!name) return null;
  // commentaire : ce qui reste une fois retirés le nom, les charges et les séries (+ les parenthèses)
  const rest = s.slice(first).replace(/\d+(?:\.\d+)?\s*(?:kg)?/gi, ' ').replace(/[\s,;:\-–]+/g, ' ').trim();
  const comment = [...remark, /[a-z]{2,}/i.test(rest) ? rest : ''].filter(Boolean).join(' ; ');
  return { name, weights, hasKg, sets, reps, comment, defaults };
}

// Transforme le texte complet en séances prêtes à enregistrer
export function parseNotes(text, { exercises, me, defaults = { sets: 3, reps: 8 }, today = new Date() }) {
  const sessions = [];
  let cur = null;
  const open = (date, label) => { cur = { date, label: label || 'Séance', notes: [], items: [] }; sessions.push(cur); };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const dl = parseDateLine(line, today);
    if (dl) { open(dl.date, dl.label); continue; }
    if (!cur) open(iso(today.getFullYear(), today.getMonth() + 1, today.getDate()), '');
    const ex = parseExerciseLine(line, defaults);
    if (!ex) { cur.notes.push(line); continue; }
    const match = matchExercise(ex.name, exercises, me);
    const bodyweight = match?.equipment === 'poids_corps' && !ex.hasKg;
    let sets;
    if (bodyweight) {
      // « Traction 8 » = 8 répétitions ; « Traction 4x2 » = 4 séries de 2
      sets = ex.sets ? Array(ex.sets).fill({ w: 0, r: ex.reps }) : [{ w: 0, r: ex.weights[0] }];
    } else {
      const n = Math.max(ex.sets || defaults.sets, ex.weights.length);
      const r = ex.reps || defaults.reps;
      sets = Array.from({ length: n }, (_, i) => ({ w: ex.weights[Math.min(i, ex.weights.length - 1)] ?? 0, r }));
    }
    const key = match ? match.id : 'new:' + norm(ex.name);
    let item = cur.items.find((it) => it.key === key);
    if (!item) { item = { key, raw: ex.name, exercise: match, sets: [] }; cur.items.push(item); }
    item.sets.push(...sets);
    if (ex.comment) cur.notes.push(`${ex.name} : ${ex.comment}`);
  }
  return sessions.filter((s) => s.items.length);
}
