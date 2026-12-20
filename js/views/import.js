// « Importer des notes » : coller ses notes de séance, vérifier l'aperçu, enregistrer.
import { db, save } from '../store.js';
import { esc, openSheet, toast } from '../ui.js';
import { fmtNum, parseDate } from '../calc.js';
import { parseNotes } from '../notes-parser.js';
import { locale } from '../i18n.js';

// Identifiant stable (même note importée deux fois = pas de doublon)
async function stableId(...parts) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('|')));
  const h = [...new Uint8Array(buf)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const dateLong = (iso) => parseDate(iso).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

// Charges d'un exercice, groupées : « 3 × 8 à 70,6 kg, puis 1 × 8 à 73 kg »
function setsText(sets) {
  const groups = [];
  for (const s of sets) {
    const g = groups[groups.length - 1];
    if (g && g.w === s.w && g.r === s.r) g.n++; else groups.push({ ...s, n: 1 });
  }
  return groups.map((g) => `${g.n} × ${g.r}${g.w ? ` à ${fmtNum(g.w, 2)} kg` : ''}`).join(', puis ');
}

export function openImportSheet() {
  let parsed = [];
  const sheet = openSheet(`
    <h2>Importer des notes</h2>
    <p class="muted">Colle tes notes de séance. Une date ouvre une séance ; chaque ligne avec une charge devient un exercice ; une ligne sans chiffre devient une note.</p>
    <textarea id="imp-text" rows="9" spellcheck="false" aria-label="Notes à importer" placeholder="16/12/2026 Full body&#10;Leg press 86kg&#10;Seated dip 59kg&#10;Traction 4x2&#10;Bonne séance"></textarea>
    <div class="row-2">
      <label class="field">Séries par défaut<input id="imp-sets" type="number" inputmode="numeric" min="1" max="20" value="3"></label>
      <label class="field">Répétitions par défaut<input id="imp-reps" type="number" inputmode="numeric" min="1" max="100" value="8"></label>
    </div>
    <button class="btn btn-ghost btn-xl" id="imp-read">Voir l'aperçu</button>
    <div id="imp-preview" class="stack-tight" aria-live="polite"></div>`, { className: 'sheet-tall' });
  const el = sheet.el;
  const preview = el.querySelector('#imp-preview');

  const read = () => {
    const defaults = { sets: +el.querySelector('#imp-sets').value || 3, reps: +el.querySelector('#imp-reps').value || 8 };
    parsed = parseNotes(el.querySelector('#imp-text').value, { exercises: db.exercises, me: db.me, defaults });
    if (!parsed.length) {
      preview.innerHTML = `<p class="warn-text">Aucun exercice trouvé. Écris une ligne par exercice avec sa charge, par exemple « Leg press 86kg ».</p>`;
      return;
    }
    const nSets = parsed.reduce((t, s) => t + s.items.reduce((u, it) => u + it.sets.length, 0), 0);
    const unknown = parsed.flatMap((s) => s.items.filter((it) => !it.exercise).map((it) => it.raw));
    preview.innerHTML = `
      ${parsed.map((s) => `<section class="imp-session">
        <h3>${esc(dateLong(s.date))}</h3>
        <p class="muted small">${esc(s.label)}</p>
        <ul class="imp-items">${s.items.map((it) => `<li>
          <span class="${it.exercise ? '' : 'warn-text'}">${esc(it.exercise ? it.exercise.name : it.raw)}${it.exercise ? '' : ' (nouvel exercice perso)'}</span>
          ${it.exercise && it.raw.toLowerCase() !== it.exercise.name.toLowerCase() ? `<small>noté « ${esc(it.raw)} »</small>` : ''}
          <small>${setsText(it.sets)}</small></li>`).join('')}</ul>
        ${s.notes.length ? `<p class="imp-notes">${s.notes.map(esc).join('<br>')}</p>` : ''}
      </section>`).join('')}
      ${unknown.length ? `<p class="warn-text small">Pas trouvé dans la bibliothèque : ${unknown.map(esc).join(', ')}. Ils seront créés comme exercices perso.</p>` : ''}
      <button class="btn btn-primary btn-xl" id="imp-go">Importer ${parsed.length} séance${parsed.length > 1 ? 's' : ''} (${nSets} séries)</button>`;
    preview.querySelector('#imp-go').addEventListener('click', doImport);
    preview.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const doImport = async () => {
    const btn = preview.querySelector('#imp-go');
    btn.disabled = true;
    const created = new Map(); // nom normalisé -> exercice perso créé pendant cet import
    let nW = 0, nS = 0;
    for (const s of parsed) {
      const wid = await stableId('import', db.me, s.date, s.label);
      save('workouts', {
        id: wid, user_id: db.me, performed_on: s.date, split_label: s.label,
        notes: s.notes.join('\n') || null, created_at: new Date(`${s.date}T18:00:00`).toISOString(),
      });
      nW++;
      let t = 0;
      for (const it of s.items) {
        let ex = it.exercise;
        if (!ex) {
          const key = it.raw.toLowerCase();
          ex = created.get(key) || db.exercises.find((e) => e.owner_id === db.me && e.name.toLowerCase() === key);
          if (!ex) {
            ex = save('exercises', { id: await stableId('ex', db.me, key), owner_id: db.me, name: it.raw.slice(0, 60), muscle_group: 'Autre', equipment: 'autre', is_unilateral: false });
          }
          created.set(key, ex);
        }
        for (let k = 0; k < it.sets.length; k++) {
          t++;
          save('workout_sets', {
            id: await stableId('set', wid, ex.id, k + 1), workout_id: wid, user_id: db.me, exercise_id: ex.id,
            set_number: k + 1, reps: it.sets[k].r, weight_kg: it.sets[k].w, is_warmup: false,
            created_at: new Date(new Date(`${s.date}T18:00:00`).getTime() + t * 60000).toISOString(),
          });
          nS++;
        }
      }
    }
    sheet.close();
    toast(`${nW} séance${nW > 1 ? 's' : ''} et ${nS} séries importées ✔`, 'ok');
    location.hash = '#/history';
  };

  el.querySelector('#imp-read').addEventListener('click', read);
}
