// Photos des exercices :
//  1. la photo de LA machine, prise par l'utilisateur (table machine_photos)
//  2. sinon, les photos de la bibliothèque (positions de départ et d'arrivée,
//     free-exercise-db, domaine public, copiées dans img/exos/ pour le hors-ligne)
import { db, save, remove } from './store.js';
import { supa } from './supa.js';
import * as idb from './idb.js';
import { esc, openSheet, toast, confirmDialog } from './ui.js';
import { uuid } from './calc.js';
import { PHOTOS } from './exo-photos.js';

const exById = (id) => db.exercises.find((e) => e.id === id);

// ---------- Bibliothèque ----------
export function photosOf(exId) {
  const ex = exById(exId);
  const key = ex && !ex.owner_id && PHOTOS[ex.name.toLowerCase()];
  return key ? [`img/exos/${key}-0.webp`, `img/exos/${key}-1.webp`] : null;
}

// ---------- Photo de la machine ----------
// Celle de la personne demandée, sinon la mienne, sinon celle de la personne liée
export function machinePhotoOf(exId, uid = db.me) {
  const rows = db.machine_photos.filter((p) => p.exercise_id === exId);
  return rows.find((p) => p.user_id === uid) || rows.find((p) => p.user_id === db.me) || rows[0] || null;
}

// Les images sont gardées à part (clé = id de la photo : une nouvelle photo = un nouvel id)
const mem = new Map();
const loading = new Map();
function loadImage(row) {
  if (row.image) return Promise.resolve(row.image);
  if (mem.has(row.id)) return Promise.resolve(mem.get(row.id));
  if (!loading.has(row.id)) {
    loading.set(row.id, (async () => {
      let img = await idb.get('mp:' + row.id).catch(() => null);
      if (!img) {
        const { data } = await supa.from('machine_photos').select('image').eq('id', row.id).maybeSingle();
        img = data?.image || null;
        if (img) idb.set('mp:' + row.id, img).catch(() => {});
      }
      if (img) mem.set(row.id, img);
      loading.delete(row.id);
      return img;
    })().catch(() => { loading.delete(row.id); return null; }));
  }
  return loading.get(row.id);
}

// Remplit les <img data-mp> dès qu'ils apparaissent à l'écran
function hydrate(root) {
  const imgs = [...(root.querySelectorAll?.('img[data-mp]:not([data-ok])') || [])];
  if (root.matches?.('img[data-mp]:not([data-ok])')) imgs.push(root);
  imgs.forEach((img) => {
    img.dataset.ok = '1';
    const row = db.machine_photos.find((p) => p.id === img.dataset.mp);
    if (!row) return;
    loadImage(row).then((src) => { if (src) img.src = src; });
  });
}
new MutationObserver((muts) => muts.forEach((m) => m.addedNodes.forEach((n) => n.nodeType === 1 && hydrate(n))))
  .observe(document.documentElement, { childList: true, subtree: true });

const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
const mpImg = (row, cls, alt = '', extra = '') => `<img class="${cls}" ${extra} data-mp="${row.id}" src="${mem.get(row.id) || row.image || BLANK}" alt="${esc(alt)}">`;

// Vignette : photo de la machine > bibliothèque > initiales du muscle
export function thumb(exId, uid) {
  const tag = `data-tx="${exId}" data-tu="${uid || ''}"`;
  const mp = machinePhotoOf(exId, uid);
  if (mp) return mpImg(mp, 'thumb', '', tag);
  const ph = photosOf(exId);
  if (ph) return `<img class="thumb" ${tag} src="${ph[1]}" alt="" loading="lazy" decoding="async">`;
  const ex = exById(exId);
  return `<span class="thumb thumb-none" ${tag} aria-hidden="true">${esc((ex?.muscle_group || '?').slice(0, 2))}</span>`;
}

// Met à jour sur place les vignettes et bandeaux d'un exercice (écrans figés pendant la saisie)
function refreshDom(exId) {
  document.querySelectorAll(`[data-tx="${exId}"]`).forEach((el) => { el.outerHTML = thumb(exId, el.dataset.tu || undefined); });
  document.querySelectorAll(`.ex-photos[data-photo="${exId}"], .ex-photos-add[data-photo="${exId}"]`)
    .forEach((el) => { el.outerHTML = photoStrip(exId, el.dataset.uid || undefined); });
}

// Bandeau en haut de l'exercice en cours
export function photoStrip(exId, uid) {
  const mp = machinePhotoOf(exId, uid);
  const ph = photosOf(exId);
  const u = uid ? ` data-uid="${uid}"` : '';
  if (mp) return `<button class="ex-photos one" data-photo="${exId}"${u} aria-label="Voir les photos en grand">${mpImg(mp, '', 'Photo de la machine')}</button>`;
  if (ph) return `<button class="ex-photos" data-photo="${exId}"${u} aria-label="Voir les photos en grand">
      <img src="${ph[0]}" alt="Position de départ"><img src="${ph[1]}" alt="Position d'arrivée"></button>`;
  return `<button class="ex-photos-add" data-photo="${exId}"${u}>📷 Prendre la photo de la machine</button>`;
}

// ---------- Prise de photo ----------
// Réduit la photo (≈ 1000 px, JPEG) pour qu'elle reste légère à envoyer et à stocker
async function fileToJpeg(file, max = 1000, quality = 0.72) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  } finally { URL.revokeObjectURL(url); }
}

function storePhoto(exId, image) {
  const old = db.machine_photos.find((p) => p.user_id === db.me && p.exercise_id === exId);
  if (old) remove('machine_photos', old.id);
  const id = uuid();
  mem.set(id, image);
  idb.set('mp:' + id, image).catch(() => {});
  save('machine_photos', { id, user_id: db.me, exercise_id: exId, image, updated_at: new Date().toISOString() });
}

// ---------- Panneau photos ----------
export function openPhotos(exId, uid) {
  const ex = exById(exId);
  if (!ex) return;
  const lib = photosOf(exId);
  const mine = db.machine_photos.find((p) => p.user_id === db.me && p.exercise_id === exId);
  const shown = machinePhotoOf(exId, uid);
  const author = shown && shown.user_id !== db.me ? db.profiles.find((p) => p.id === shown.user_id)?.display_name : '';
  const sheet = openSheet(`
    <h2>${esc(ex.name)}</h2>
    ${shown ? `<figure class="photo-big">${mpImg(shown, '', 'Photo de la machine')}
      <figcaption>${author ? `Photo de ${esc(author)}` : 'Ta photo de la machine'}</figcaption></figure>` : ''}
    <label class="btn ${mine ? 'btn-ghost' : 'btn-primary'} btn-xl photo-take">
      ${mine ? 'Remplacer ma photo' : '📷 Prendre la photo de la machine'}
      <input type="file" accept="image/*" class="sr-only">
    </label>
    ${mine ? '<button class="btn-link danger-link photo-del">Supprimer ma photo</button>' : ''}
    ${db.photosReady === false ? `<p class="warn-text small">Les photos ne seront pas enregistrées tant que le SQL « 03_photos_machines » n'a pas été collé dans Supabase.</p>` : ''}
    ${lib ? `<h3 class="sub">Le mouvement</h3>
      <figure class="photo-big"><img src="${lib[0]}" alt="${esc(ex.name)}, position de départ"><figcaption>Départ</figcaption></figure>
      <figure class="photo-big"><img src="${lib[1]}" alt="${esc(ex.name)}, position d'arrivée"><figcaption>Arrivée</figcaption></figure>` : ''}`,
  { className: 'sheet-tall' });
  const input = sheet.el.querySelector('input[type=file]');
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const image = await fileToJpeg(file);
      storePhoto(exId, image);
      sheet.close();
      refreshDom(exId);
      toast('Photo enregistrée ✔', 'ok');
    } catch {
      toast("Impossible de lire cette photo. Réessaie avec l'appareil photo.", 'error');
    }
  });
  sheet.el.querySelector('.photo-del')?.addEventListener('click', async () => {
    if (!(await confirmDialog('Supprimer ta photo de cette machine ?', { ok: 'Supprimer', danger: true }))) return;
    remove('machine_photos', mine.id);
    idb.del('mp:' + mine.id).catch(() => {});
    sheet.close();
    refreshDom(exId);
    toast('Photo supprimée', 'ok');
  });
}

// Un clic sur un élément [data-photo] ouvre le panneau (data-uid : à qui est la séance / le programme)
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-photo]');
  if (!t) return;
  e.preventDefault(); e.stopPropagation();
  openPhotos(t.dataset.photo, t.dataset.uid || undefined);
}, true);
