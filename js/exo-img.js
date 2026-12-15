// Photos des exercices de la bibliothèque (position de départ et d'arrivée).
// Source : free-exercise-db (domaine public), copiées dans img/exos/ pour marcher hors-ligne.
import { db } from './store.js';
import { esc, openSheet } from './ui.js';
import { PHOTOS } from './exo-photos.js';

const exById = (id) => db.exercises.find((e) => e.id === id);

// Chemins des deux photos d'un exercice, ou null (exercice perso sans photo)
export function photosOf(exId) {
  const ex = exById(exId);
  const key = ex && !ex.owner_id && PHOTOS[ex.name.toLowerCase()];
  return key ? [`img/exos/${key}-0.webp`, `img/exos/${key}-1.webp`] : null;
}

// Vignette ; un exercice sans photo affiche les deux premières lettres de son muscle
export function thumb(exId, cls = '') {
  const ph = photosOf(exId);
  if (ph) return `<img class="thumb ${cls}" src="${ph[1]}" alt="" loading="lazy" decoding="async">`;
  const ex = exById(exId);
  return `<span class="thumb thumb-none ${cls}" aria-hidden="true">${esc((ex?.muscle_group || '?').slice(0, 2))}</span>`;
}

// Panneau : les deux positions en grand
export function openPhotos(exId) {
  const ex = exById(exId);
  const ph = photosOf(exId);
  if (!ex || !ph) return;
  openSheet(`
    <h2>${esc(ex.name)}</h2>
    <figure class="photo-big"><img src="${ph[0]}" alt="${esc(ex.name)}, position de départ"><figcaption>Départ</figcaption></figure>
    <figure class="photo-big"><img src="${ph[1]}" alt="${esc(ex.name)}, position d'arrivée"><figcaption>Arrivée</figcaption></figure>`,
  { className: 'sheet-tall' });
}

// Un clic sur un élément [data-photo] ouvre les photos (délégation globale)
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-photo]');
  if (!t) return;
  e.preventDefault(); e.stopPropagation();
  openPhotos(t.dataset.photo);
}, true);
