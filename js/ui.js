import { locale } from './i18n.js';
// Petits outils d'interface réutilisés partout.

// Échappe le texte avant de l'insérer dans du HTML (évite les injections)
export function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// Message temporaire en bas de l'écran
let toastTimer;
export function toast(message, type = 'info') {
  let el = $('#toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.className = `toast show ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

// Désactive un bouton pendant une action asynchrone et affiche "…"
export async function withBusy(button, fn) {
  const label = button.innerHTML;
  button.disabled = true;
  button.innerHTML = '<span class="spinner" aria-hidden="true"></span>';
  try { return await fn(); }
  finally { button.disabled = false; button.innerHTML = label; }
}

// Dates en français
export const fmtDateLong = (d = new Date()) =>
  d.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });

export const ROLE_LABEL = { athlete: 'Athlète', coach: 'Coach' };

// ---------- Panneau qui monte du bas (formulaires, choix d'exercice...) ----------
export function openSheet(html, { onClose, className = '' } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-backdrop';
  wrap.innerHTML = `<div class="sheet ${className}" role="dialog" aria-modal="true">
      <div class="sheet-grip" aria-hidden="true"></div>
      <button class="sheet-close" aria-label="Fermer">✕</button>
      <div class="sheet-body">${html}</div>
    </div>`;
  document.body.appendChild(wrap);
  document.body.classList.add('no-scroll');
  const prevFocus = document.activeElement;
  const close = () => {
    if (!wrap.isConnected) return;
    wrap.remove();
    if (!document.querySelector('.sheet-backdrop')) document.body.classList.remove('no-scroll');
    document.removeEventListener('keydown', onKey);
    prevFocus?.focus?.();
    onClose?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  wrap.querySelector('.sheet-close').addEventListener('click', close);
  requestAnimationFrame(() => wrap.classList.add('open'));
  const body = wrap.querySelector('.sheet-body');
  return { el: body, close };
}

// Confirmation (remplace confirm() du navigateur, plus lisible)
export function confirmDialog(message, { ok = 'Confirmer', danger = false } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const s = openSheet(`
      <p class="big confirm-msg">${esc(message)}</p>
      <div class="row-2">
        <button class="btn btn-ghost" data-a="no">Annuler</button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-a="yes">${esc(ok)}</button>
      </div>`, { onClose: () => { if (!answered) resolve(false); } });
    s.el.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => {
      answered = true; resolve(b.dataset.a === 'yes'); s.close();
    }));
  });
}

// Petite vibration de confirmation (si le téléphone le permet)
export const buzz = (pattern = 30) => { try { navigator.vibrate?.(pattern); } catch {} };
