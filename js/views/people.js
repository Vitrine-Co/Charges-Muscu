// Sélecteur "de qui je regarde les données" : moi / mon athlète / mon coach (s'il partage)
import { db, readableUserIds, nameOf, linkedPeople } from '../store.js';
import { esc } from '../ui.js';

const KEY = 'charge-subject';

export function currentSubject() {
  const id = sessionStorage.getItem(KEY);
  return id && readableUserIds().includes(id) ? id : db.me;
}
export const setSubject = (id) => sessionStorage.setItem(KEY, id);

export function subjectChipsHtml(selected) {
  const ids = readableUserIds();
  if (ids.length < 2) return '';
  const rel = Object.fromEntries(linkedPeople().map((p) => [p.id, p.relation]));
  return `<div class="chips subject-chips" role="group" aria-label="Voir les données de">
    ${ids.map((id) => `<button class="chip chip-lg ${rel[id] === 'coach' ? 'is-coach' : ''}" data-subject="${id}" aria-pressed="${id === selected}">
      ${id === db.me ? 'Moi' : esc(nameOf(id))}${rel[id] ? ` <small>${{ coach: 'coach', athlete: 'athlète', friend: 'ami' }[rel[id]]}</small>` : ''}</button>`).join('')}
  </div>`;
}

export function bindSubjectChips(root, rerender) {
  root.querySelectorAll('[data-subject]').forEach((b) => b.addEventListener('click', () => {
    setSubject(b.dataset.subject); rerender();
  }));
}
