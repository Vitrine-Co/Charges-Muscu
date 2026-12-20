// Choix d'un exercice dans la bibliothèque (recherche + filtre muscle + création)
import { db, save } from './store.js';
import { esc, openSheet, toast } from './ui.js';
import { uuid } from './calc.js';
import { thumb } from './exo-img.js';
import { search, exerciseSummary, fmt, ago } from './exo-search.js';

export const MUSCLES = ['Pectoraux', 'Dos', 'Épaules', 'Biceps', 'Triceps', 'Avant-bras',
  'Quadriceps', 'Ischios', 'Fessiers', 'Mollets', 'Abdos', 'Autre'];
export const EQUIPMENT = { machine: 'Machine', poulie: 'Poulie', barre: 'Barre', halteres: 'Haltères',
  smith: 'Smith', poids_corps: 'Poids du corps', kettlebell: 'Kettlebell', autre: 'Autre' };

export function openExercisePicker({ onPick, title = 'Ajouter un exercice', uid = db.me, exclude = [] }) {
  let muscle = '';
  let query = '';
  const sheet = openSheet(`
    <h2>${esc(title)}</h2>
    <input class="picker-search" type="search" placeholder="Rechercher (ex. leg press, curl…)" aria-label="Rechercher un exercice">
    <div class="chips picker-muscles" role="group" aria-label="Filtrer par muscle">
      <button class="chip" aria-pressed="true" data-m="">Tous</button>
      ${MUSCLES.map((m) => `<button class="chip" aria-pressed="false" data-m="${esc(m)}">${esc(m)}</button>`).join('')}
    </div>
    <ul class="picker-list" role="list"></ul>
    <button class="btn btn-ghost picker-new">＋ Créer un exercice</button>`, { className: 'sheet-tall' });
  const el = sheet.el;
  const list = el.querySelector('.picker-list');

  const inSession = new Set(exclude);
  const itemHtml = (e) => {
    const sum = exerciseSummary(uid, e.id);
    const info = sum
      ? `Dernière : <strong>${esc(fmt(sum.last))}</strong> · ${esc(ago(sum.lastDate))}${sum.record && fmt(sum.record) !== fmt(sum.last) ? ` · max ${esc(fmt(sum.record))}` : ''}`
      : `${esc(e.muscle_group)}, ${esc((EQUIPMENT[e.equipment] || e.equipment).toLowerCase())}`;
    return `<li><button class="picker-item ${inSession.has(e.id) ? 'is-in' : ''}" data-id="${e.id}">${thumb(e.id, uid)}
      <span>${esc(e.name)}${e.owner_id ? ' <small class="tag">perso</small>' : ''}${inSession.has(e.id) ? ' <small class="tag">✓ dans la séance</small>' : ''}</span>
      <small>${info}</small></button></li>`;
  };
  const visible = (e) => !e.owner_id || e.owner_id === uid || e.owner_id === db.me;
  const draw = () => {
    const q = query.trim();
    let html = '';
    if (q) {
      // même recherche que la barre de l'accueil (noms anglais, fautes de frappe…)
      const res = search(uid, q, 40).map((r) => r.e).filter((e) => !muscle || e.muscle_group === muscle);
      html = res.map(itemHtml).join('');
    } else {
      const pool = db.exercises.filter((e) => visible(e) && (!muscle || e.muscle_group === muscle));
      const done = pool.map((e) => ({ e, sum: exerciseSummary(uid, e.id) })).filter((x) => x.sum)
        .sort((x, y) => y.sum.lastDate.localeCompare(x.sum.lastDate));
      const doneIds = new Set(done.map((x) => x.e.id));
      const rest = pool.filter((e) => !doneIds.has(e.id))
        .sort((a, b) => a.muscle_group.localeCompare(b.muscle_group) || a.name.localeCompare(b.name, 'fr'));
      if (done.length) html += `<li class="picker-sep">Tes exercices · ${done.length}</li>${done.map((x) => itemHtml(x.e)).join('')}`;
      if (rest.length) html += `<li class="picker-sep">${done.length ? 'Jamais faits' : 'Tous les exercices'}</li>${rest.map(itemHtml).join('')}`;
    }
    list.innerHTML = html || `<li class="muted picker-empty">Aucun exercice trouvé.</li>`;
  };
  draw();

  el.querySelector('.picker-search').addEventListener('input', (e) => { query = e.target.value; draw(); });
  el.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => {
    muscle = b.dataset.m;
    el.querySelectorAll('[data-m]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    draw();
  }));
  list.addEventListener('click', (e) => {
    const b = e.target.closest('.picker-item');
    if (!b) return;
    sheet.close();
    onPick(db.exercises.find((x) => x.id === b.dataset.id));
  });
  el.querySelector('.picker-new').addEventListener('click', () => {
    sheet.close();
    openNewExercise({ name: query.trim(), muscle, onCreated: onPick });
  });
}

export function openNewExercise({ name = '', muscle = '', onCreated }) {
  const sheet = openSheet(`
    <form class="stack" id="new-ex">
      <h2>Nouvel exercice</h2>
      <label class="field">Nom
        <input name="name" required maxlength="60" value="${esc(name)}" placeholder="ex. Rowing poulie unilatéral">
      </label>
      <label class="field">Muscle principal
        <select name="muscle_group">${MUSCLES.map((m) => `<option ${m === muscle ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>
      </label>
      <label class="field">Matériel
        <select name="equipment">${Object.entries(EQUIPMENT).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>
      </label>
      <label class="check"><input type="checkbox" name="is_unilateral"> Unilatéral (un bras / une jambe)</label>
      <button class="btn btn-primary btn-xl">Créer</button>
    </form>`);
  sheet.el.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const nameVal = f.get('name').trim();
    if (!nameVal) return;
    if (db.exercises.some((x) => x.name.toLowerCase() === nameVal.toLowerCase() && (!x.owner_id || x.owner_id === db.me))) {
      toast('Cet exercice existe déjà', 'error'); return;
    }
    const ex = save('exercises', {
      id: uuid(), owner_id: db.me, name: nameVal,
      muscle_group: f.get('muscle_group'), equipment: f.get('equipment'),
      is_unilateral: f.get('is_unilateral') === 'on',
    });
    sheet.close();
    toast('Exercice créé ✔', 'ok');
    onCreated?.(ex);
  });
}
