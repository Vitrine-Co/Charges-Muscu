// Éditeur de programme : utilisable par l'athlète ET par son coach.
import { db, save, remove, programOf, exerciseName, nameOf, isTimed } from '../store.js';
import { esc, toast, confirmDialog, openSheet } from '../ui.js';
import { thumb } from '../exo-img.js';
import { uuid, WEEKDAYS, toNum, toField } from '../calc.js';
import { openExercisePicker } from '../picker.js';

// Split de départ de Dimitri : mardi pecs-bras, jeudi dos, samedi jambes
const DEFAULT_SPLIT = [
  { weekday: 2, label: 'Pecs-Bras', items: [
    ['Développé couché barre', 4, '8-10', 120], ['Développé incliné haltères', 3, '10-12', 90],
    ['Pec deck (butterfly)', 3, '12-15', 60], ['Curl barre EZ', 3, '10-12', 75],
    ['Curl marteau', 3, '12', 60], ['Extension triceps poulie corde', 3, '12-15', 60], ['Barre au front', 3, '10', 75]] },
  { weekday: 4, label: 'Dos', items: [
    ['Tirage vertical poulie haute', 4, '10', 90], ['Rowing barre', 4, '8-10', 120],
    ['Tirage horizontal poulie basse', 3, '10-12', 90], ['Rowing haltère un bras', 3, '10', 75],
    ['Pull-over poulie', 3, '12-15', 60], ['Face pull', 3, '15', 60]] },
  { weekday: 6, label: 'Jambes', items: [
    ['Squat barre', 4, '6-8', 150], ['Presse à cuisses', 3, '10-12', 120], ['Leg extension', 3, '12-15', 60],
    ['Leg curl assis', 3, '12', 60], ['Soulevé de terre roumain', 3, '10', 90], ['Mollets debout machine', 4, '12-15', 60]] },
];

export function createDefaultProgram(ownerId) {
  const pid = uuid();
  save('programs', { id: pid, owner_id: ownerId, name: 'Split 3 jours', is_active: true });
  for (const d of DEFAULT_SPLIT) {
    const did = uuid();
    save('program_days', { id: did, program_id: pid, weekday: d.weekday, label: d.label });
    d.items.forEach(([name, sets, reps, rest], i) => {
      const ex = db.exercises.find((e) => !e.owner_id && e.name === name);
      if (!ex) return;
      save('program_exercises', { id: uuid(), program_day_id: did, exercise_id: ex.id, position: i,
        target_sets: sets, target_reps: reps, target_weight_kg: null, rest_seconds: rest });
    });
  }
}

// ---------------------------------------------------------------------
// Séances préparées : le coach envoie une séance dans le programme de son athlète.
// Sans programme actif, on lui crée un programme « Séances au choix ».
// items : [{ exercise_id, target_sets, target_reps, target_weight_kg, rest_seconds, notes }]
export function addPreparedSession(ownerId, label, items) {
  const prog = programOf(ownerId);
  const used = new Set((prog?.days || []).map((d) => d.weekday));
  const wd = [1, 2, 3, 4, 5, 6, 7].find((n) => !used.has(n));
  if (!wd) return { error: 'full' };
  let pid = prog?.program.id;
  if (!pid) {
    pid = uuid();
    save('programs', { id: pid, owner_id: ownerId, name: 'Séances préparées', notes: null, is_active: true,
      updated_at: new Date().toISOString(),
      ...(db.appVersion >= 6 ? { mode: 'free' } : db.v5 ? { mode: 'rotation' } : {}) });
  }
  const did = uuid();
  save('program_days', { id: did, program_id: pid, weekday: wd, label: String(label || 'Séance').trim().slice(0, 40) || 'Séance' });
  items.forEach((it, i) => save('program_exercises', {
    id: uuid(), program_day_id: did, exercise_id: it.exercise_id, position: i,
    target_sets: Math.max(1, Math.min(20, Number(it.target_sets) || 3)),
    target_reps: String(it.target_reps || '8-12').slice(0, 10),
    target_weight_kg: Number(it.target_weight_kg) > 0 ? Number(it.target_weight_kg) : null,
    rest_seconds: Math.max(0, Math.min(900, Number(it.rest_seconds) || 90)),
    ...(it.notes ? { notes: String(it.notes).slice(0, 200) } : {}),
  }));
  return { dayId: did, created: !prog, mode: prog ? prog.program.mode || 'week' : (db.appVersion >= 6 ? 'free' : 'rotation'), weekday: wd };
}

// Message de confirmation après un envoi
export function preparedToast(res, ownerId) {
  if (res.error === 'full') return toast(`Le programme de ${nameOf(ownerId)} a déjà 7 séances : supprimes-en une d'abord.`, 'error');
  const where = res.mode === 'week' ? ` (le ${WEEKDAYS[res.weekday].toLowerCase()})` : '';
  toast(`Envoyé ✔ ${nameOf(ownerId)} la voit sur son accueil${where}`, 'ok');
}

// Les athlètes de ce coach
export const myAthletes = () => db.links.filter((l) => l.coach_id === db.me).map((l) => l.athlete_id);

// Ouvre l'éditeur du programme de l'athlète avec une nouvelle séance prête à remplir
export function openPrepare(ownerId) {
  loadDraft(ownerId);
  if (draft._new) {
    draft.name = 'Séances préparées';
    draft.mode = db.appVersion >= 6 ? 'free' : db.v5 ? 'rotation' : 'week';
  }
  const used = new Set(draft.days.map((d) => d.weekday));
  const wd = [1, 2, 3, 4, 5, 6, 7].find((n) => !used.has(n));
  if (wd) {
    const id = uuid();
    draft.days.push({ id, program_id: draft.id, weekday: wd, label: 'Nouvelle séance', items: [] });
    draft._focus = id;
  }
  location.hash = '#/program/' + ownerId;
}

// Brouillon en cours d'édition (copie modifiable, enregistrée d'un coup)
let draft = null;
let draftOwner = null;

function loadDraft(ownerId) {
  const p = programOf(ownerId);
  draftOwner = ownerId;
  draft = p ? JSON.parse(JSON.stringify({ ...p.program, days: p.days }))
    : { id: uuid(), owner_id: ownerId, name: 'Mon programme', notes: '', is_active: true, days: [], _new: true };
}

export function renderProgram(root, ownerId) {
  if (ownerId === 'me') ownerId = db.me;
  const isMine = ownerId === db.me;
  const isCoachOf = db.links.some((l) => l.coach_id === db.me && l.athlete_id === ownerId);
  if (!isMine && !isCoachOf) {
    root.innerHTML = `<a class="back" href="#/profile">‹ Profil</a><section class="card empty"><p class="big">Accès refusé</p></section>`;
    return;
  }
  if (!draft || draftOwner !== ownerId) loadDraft(ownerId);
  const used = new Set(draft.days.map((d) => d.weekday));
  const rot = draft.mode === 'rotation';
  const free = draft.mode === 'free';
  const canFree = db.appVersion >= 6 || free;
  const athletes = isMine ? myAthletes() : [];
  const sendable = athletes.length > 0;

  root.innerHTML = `
    <a class="back" href="#/profile" id="back">‹ Profil</a>
    <header class="page-head">
      <p class="eyebrow">${isMine ? 'Mon programme' : `Programme de ${esc(nameOf(ownerId))}`}</p>
      <h1>${draft._new ? 'Nouveau programme' : esc(draft.name)}</h1>
    </header>
    ${draft._new && !programOf(ownerId) ? `<section class="card stack">
      <p class="muted">Pars du split mardi pecs-bras / jeudi dos / samedi jambes, ou compose jour par jour.</p>
      <button class="btn btn-ghost" id="use-default">Utiliser le split de départ</button></section>` : ''}
    <section class="card stack">
      <label class="field">Nom du programme<input id="p-name" maxlength="60" value="${esc(draft.name)}"></label>
      ${db.v5 ? `<fieldset class="field"><legend>Organisation</legend><div class="chips">
        <label class="chip-radio"><input type="radio" name="p-mode" value="week" ${rot || free ? '' : 'checked'}><span>Jours fixes</span></label>
        <label class="chip-radio"><input type="radio" name="p-mode" value="rotation" ${rot ? 'checked' : ''}><span>Rotation</span></label>
        ${canFree ? `<label class="chip-radio"><input type="radio" name="p-mode" value="free" ${free ? 'checked' : ''}><span>Séances au choix</span></label>` : ''}</div>
        <small class="muted">${free ? `Des séances préparées, sans jour fixe : ${isMine ? 'tu choisis' : `${esc(nameOf(ownerId))} choisit`} laquelle faire depuis l'accueil.` : rot ? "Les séances s'enchaînent dans l'ordre (ex. Push → Pull → Legs → Push…), quel que soit le jour." : 'Chaque séance a son jour de la semaine.'}</small></fieldset>` : ''}
      <label class="field">Consignes générales<textarea id="p-notes" rows="2" maxlength="1000" placeholder="ex. +2,5 kg quand toutes les séries sont réussies">${esc(draft.notes || '')}</textarea></label>
    </section>
    ${draft.days.sort((a, b) => a.weekday - b.weekday).map((d) => `
      <section class="card day-card" data-day="${d.id}">
        <div class="${free ? '' : 'row-2'}">
          ${free ? '' : `<label class="field">${rot ? 'Ordre' : 'Jour'}
            <select class="d-weekday">${WEEKDAYS.slice(1).map((n, i) =>
              `<option value="${i + 1}" ${d.weekday === i + 1 ? 'selected' : ''} ${used.has(i + 1) && d.weekday !== i + 1 ? 'disabled' : ''}>${rot ? `Séance ${i + 1}` : n}</option>`).join('')}</select>
          </label>`}
          <label class="field">Séance<input class="d-label" maxlength="40" value="${esc(d.label)}"></label>
        </div>
        <ol class="prog-items">${d.items.sort((a, b) => a.position - b.position).map((it, i) => `
          <li class="prog-item" data-item="${it.id}">
            <div class="prog-head"><button class="plan-pic" data-photo="${it.exercise_id}" data-uid="${ownerId}" aria-label="Photos : ${esc(exerciseName(it.exercise_id))}">${thumb(it.exercise_id, ownerId)}</button><b>${esc(exerciseName(it.exercise_id))}</b>
              <span class="item-actions">
                <button class="icon-btn sm" data-move="-1" ${i === 0 ? 'disabled' : ''} aria-label="Monter">↑</button>
                <button class="icon-btn sm" data-move="1" ${i === d.items.length - 1 ? 'disabled' : ''} aria-label="Descendre">↓</button>
                <button class="icon-btn sm danger" data-del-item aria-label="Retirer">✕</button>
              </span></div>
            <div class="item-grid">
              <label>Séries<input type="number" inputmode="numeric" min="1" max="20" data-f="target_sets" value="${it.target_sets}"></label>
              <label>${isTimed(it.exercise_id) ? 'Secondes' : 'Reps'}<input data-f="target_reps" maxlength="10" value="${esc(it.target_reps)}"></label>
              <label>Kg<input type="text" inputmode="decimal" autocomplete="off" data-f="target_weight_kg" value="${toField(it.target_weight_kg)}" placeholder="—"></label>
              <label>Repos (s)<input type="number" inputmode="numeric" min="0" max="900" step="15" data-f="rest_seconds" value="${it.rest_seconds}"></label>
            </div>
            <input class="item-note" data-f="notes" maxlength="200" value="${esc(it.notes || '')}" placeholder="Consigne (ex. tempo 3-1-1)" aria-label="Consigne">
            ${db.v5 && i < d.items.length - 1 ? `<label class="chip-toggle ss-toggle"><input type="checkbox" data-f="superset_next" ${it.superset_next ? 'checked' : ''}><span>🔗 Superset avec le suivant</span></label>` : ''}
          </li>`).join('')}</ol>
        <div class="row-2">
          <button class="btn btn-ghost" data-add-item>＋ Exercice</button>
          ${sendable ? `<button class="btn btn-ghost" data-send-day>📤 Envoyer à ${esc(nameOf(athletes[0]))}${athletes.length > 1 ? '…' : ''}</button>` : ''}
          <button class="btn btn-ghost danger-text" data-del-day>Supprimer ${free ? 'la séance' : 'le jour'}</button>
        </div>
      </section>`).join('')}
    ${used.size < 7 ? `<button class="btn btn-ghost btn-xl" id="add-day">＋ Ajouter ${free ? 'une séance' : 'un jour'}</button>` : ''}
    <div class="sticky-actions">
      <button class="btn btn-primary btn-xl" id="save-prog">Enregistrer le programme</button>
    </div>
    ${!draft._new ? '<button class="btn-link danger-link" id="del-prog">Supprimer ce programme</button>' : ''}
  `;

  const rerender = () => renderProgram(root, ownerId);
  if (draft._focus) {
    const el = root.querySelector(`[data-day="${draft._focus}"]`);
    delete draft._focus;
    if (el) setTimeout(() => { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); el.querySelector('.d-label')?.select(); }, 50);
  }
  const dayOf = (el) => draft.days.find((d) => d.id === el.closest('[data-day]').dataset.day);
  const itemOf = (el) => { const d = dayOf(el); return d.items.find((x) => x.id === el.closest('[data-item]').dataset.item); };

  root.querySelector('#p-name').addEventListener('input', (e) => { draft.name = e.target.value; });
  root.querySelector('#p-notes').addEventListener('input', (e) => { draft.notes = e.target.value; });
  root.querySelectorAll('[name=p-mode]').forEach((r) => r.addEventListener('change', () => {
    draft.mode = r.value;
    // en rotation, on numérote les séances 1, 2, 3… dans l'ordre actuel
    if (r.value !== 'week') draft.days.sort((x, y) => x.weekday - y.weekday).forEach((d, i) => { d.weekday = i + 1; });
    rerender();
  }));
  root.querySelectorAll('.d-weekday').forEach((s) => s.addEventListener('change', () => { dayOf(s).weekday = Number(s.value); rerender(); }));
  root.querySelectorAll('.d-label').forEach((i) => i.addEventListener('input', () => { dayOf(i).label = i.value; }));
  root.querySelectorAll('[data-f]').forEach((inp) => inp.addEventListener('input', () => {
    const it = itemOf(inp), f = inp.dataset.f;
    it[f] = inp.type === 'checkbox' ? inp.checked
      : ['target_sets', 'rest_seconds'].includes(f) ? Number(inp.value)
      : f === 'target_weight_kg' ? toNum(inp.value) : inp.value;
  }));
  root.querySelectorAll('[data-move]').forEach((b) => b.addEventListener('click', () => {
    const d = dayOf(b); const it = itemOf(b);
    const arr = d.items.sort((x, y) => x.position - y.position);
    const i = arr.indexOf(it), j = i + Number(b.dataset.move);
    [arr[i], arr[j]] = [arr[j], arr[i]];
    arr.forEach((x, k) => { x.position = k; });
    rerender();
  }));
  root.querySelectorAll('[data-del-item]').forEach((b) => b.addEventListener('click', () => {
    const d = dayOf(b); d.items = d.items.filter((x) => x !== itemOf(b)); rerender();
  }));
  root.querySelectorAll('[data-del-day]').forEach((b) => b.addEventListener('click', async () => {
    const d = dayOf(b);
    if (d.items.length && !(await confirmDialog(`Supprimer le jour « ${d.label} » ?`, { ok: 'Supprimer', danger: true }))) return;
    draft.days = draft.days.filter((x) => x !== d); rerender();
  }));
  root.querySelectorAll('[data-add-item]').forEach((b) => b.addEventListener('click', () => {
    const d = dayOf(b);
    openExercisePicker({ onPick: (ex) => {
      d.items.push({ id: uuid(), program_day_id: d.id, exercise_id: ex.id, position: d.items.length,
        target_sets: 3, target_reps: isTimed(ex.id) ? '30-60' : '8-12', target_weight_kg: null, rest_seconds: isTimed(ex.id) ? 60 : 90, notes: '' });
      rerender();
    }, uid: ownerId, exclude: d.items.map((x) => x.exercise_id) });
  }));
  root.querySelectorAll('[data-send-day]').forEach((b) => b.addEventListener('click', async () => {
    const d = dayOf(b);
    if (!d.items.length) { toast('Ajoute au moins un exercice à cette séance', 'error'); return; }
    const to = athletes.length > 1 ? await pickPerson(athletes) : athletes[0];
    if (!to) return;
    if (!(await confirmDialog(`Envoyer « ${d.label} » à ${nameOf(to)} ? Elle apparaîtra dans ses séances préparées.`, { ok: 'Envoyer' }))) return;
    preparedToast(addPreparedSession(to, d.label, d.items), to);
  }));
  root.querySelector('#add-day')?.addEventListener('click', () => {
    const wd = [1, 2, 3, 4, 5, 6, 7].find((n) => !used.has(n));
    draft.days.push({ id: uuid(), program_id: draft.id, weekday: wd, label: 'Nouvelle séance', items: [] });
    rerender();
  });
  root.querySelector('#use-default')?.addEventListener('click', () => {
    createDefaultProgram(ownerId);
    loadDraft(ownerId);
    toast('Split de départ créé ✔', 'ok');
    rerender();
  });
  root.querySelector('#save-prog').addEventListener('click', () => {
    if (!draft.name.trim()) { toast('Donne un nom au programme', 'error'); return; }
    if (draft.days.some((d) => !d.label.trim())) { toast(draft.mode === 'free' ? 'Chaque séance doit avoir un nom' : 'Chaque jour doit avoir un nom', 'error'); return; }
    if (new Set(draft.days.map((d) => d.weekday)).size !== draft.days.length) { toast(draft.mode !== 'week' && draft.mode ? 'Deux séances au même rang' : 'Deux séances le même jour', 'error'); return; }
    saveDraft();
    toast(isMine ? 'Programme enregistré ✔' : `Programme de ${nameOf(ownerId)} enregistré ✔`, 'ok');
    draft = null;
    location.hash = '#/profile';
  });
  root.querySelector('#del-prog')?.addEventListener('click', async () => {
    if (!(await confirmDialog('Supprimer ce programme ? Les séances passées sont conservées.', { ok: 'Supprimer', danger: true }))) return;
    remove('programs', draft.id);
    draft = null;
    location.hash = '#/profile';
  });
  root.querySelector('#back').addEventListener('click', () => { draft = null; });
}

// Choisir l'athlète destinataire (si le coach en a plusieurs)
export function pickPerson(ids) {
  return new Promise((resolve) => {
    let done = false;
    const sheet = openSheet(`<h2>Envoyer à…</h2><div class="stack-tight">${ids.map((id) =>
      `<button class="btn btn-ghost" data-to="${id}">${esc(nameOf(id))}</button>`).join('')}</div>`, { onClose: () => { if (!done) resolve(null); } });
    sheet.el.querySelectorAll('[data-to]').forEach((b) => b.addEventListener('click', () => { done = true; resolve(b.dataset.to); sheet.close(); }));
  });
}

// Enregistre le brouillon : crée / modifie / supprime ce qui a changé
function saveDraft() {
  const current = programOf(draftOwner);
  const before = current ? current.days : [];
  save('programs', { id: draft.id, owner_id: draftOwner, name: draft.name.trim(), notes: draft.notes?.trim() || null,
    is_active: true, updated_at: new Date().toISOString(), ...(db.v5 ? { mode: draft.mode === 'free' && db.appVersion >= 6 ? 'free' : draft.mode === 'rotation' ? 'rotation' : 'week' } : {}) });

  const keepDays = new Set(draft.days.map((d) => d.id));
  before.filter((d) => !keepDays.has(d.id)).forEach((d) => remove('program_days', d.id));
  // Jour déplacé (ex. mardi -> mercredi) : on le supprime puis on le recrée,
  // pour éviter tout conflit avec la règle "un seul jour par jour de la semaine"
  draft.days.filter((d) => before.some((b) => b.id === d.id && b.weekday !== d.weekday)).forEach((d) => {
    remove('program_days', d.id);
    d.id = uuid();
    d.items.forEach((it) => { it.id = uuid(); });
  });
  for (const d of draft.days) {
    save('program_days', { id: d.id, program_id: draft.id, weekday: d.weekday, label: d.label.trim() });
    const prev = before.find((b) => b.id === d.id);
    d.items.forEach((it) => { it.program_day_id = d.id; });
    const keepItems = new Set(d.items.map((x) => x.id));
    prev?.items.filter((x) => !keepItems.has(x.id)).forEach((x) => remove('program_exercises', x.id));
    d.items.sort((a, b) => a.position - b.position).forEach((it, i) => save('program_exercises', {
      id: it.id, program_day_id: d.id, exercise_id: it.exercise_id, position: i,
      target_sets: Math.max(1, Math.min(20, Number(it.target_sets) || 3)),
      target_reps: String(it.target_reps || '8-12').slice(0, 10),
      target_weight_kg: it.target_weight_kg == null || Number.isNaN(it.target_weight_kg) || it.target_weight_kg < 0 ? null : Number(it.target_weight_kg),
      rest_seconds: Math.max(0, Math.min(900, Number(it.rest_seconds) || 0)), notes: it.notes?.trim() || null,
      ...(db.v5 ? { superset_next: !!it.superset_next && i < d.items.length - 1 } : {}),
    }));
  }
}

