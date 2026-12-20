// Langue de l'appli : français (d'origine), anglais, espagnol (Colombie).
// Le code de l'appli reste écrit en français. Quand une autre langue est choisie,
// ce module traduit automatiquement tout ce qui s'affiche à l'écran (textes,
// boutons, champs, messages) grâce au dictionnaire de js/i18n-dict.js.
// Les contenus écrits par les utilisateurs (messages, notes, commentaires) ne sont
// jamais traduits : on les marque avec l'attribut data-noi18n.
import { DICT, RULES } from './i18n-dict.js';

const KEY = 'charge-lang';
export const LANGS = [
  { code: 'fr', label: 'Français', flag: '🇫🇷', locale: 'fr-FR' },
  { code: 'en', label: 'English', flag: '🇬🇧', locale: 'en-GB' },
  { code: 'es', label: 'Español (Colombia)', flag: '🇨🇴', locale: 'es-CO' },
];

function detect() {
  try {
    const saved = localStorage.getItem(KEY);
    if (LANGS.some((l) => l.code === saved)) return saved;
  } catch {}
  return 'fr';
}

export const lang = detect();
const IDX = lang === 'en' ? 0 : 1;
export const locale = () => LANGS.find((l) => l.code === lang).locale;

export function setLang(code) {
  if (code === lang || !LANGS.some((l) => l.code === code)) return;
  try { localStorage.setItem(KEY, code); } catch {}
  location.reload(); // tout l'écran est redessiné dans la nouvelle langue
}

// ---------- Traduction d'un texte ----------
const exact = new Map();
for (const [fr, tr] of Object.entries(DICT)) exact.set(norm(fr), tr);
function norm(s) { return s.replace(/\s+/g, ' ').trim(); }

// Morceaux de phrases (pour les textes qui mélangent du fixe et des chiffres)
const frags = Object.keys(DICT)
  .filter((k) => norm(k).length >= 3)
  .sort((a, b) => b.length - a.length)
  .map(norm);
const fragMap = new Map(frags.map((k) => [k, exact.get(k)]));
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Un morceau qui commence/finit par une lettre ne doit pas couper un mot en deux
const fragPattern = (f) => `${/^[\p{L}\p{N}]/u.test(f) ? '(?<![\\p{L}\\p{N}])' : ''}${escRe(f)}${/\p{L}$/u.test(f) ? '(?![\\p{L}])' : ''}`;
const fragRe = frags.length ? new RegExp(frags.map(fragPattern).join('|'), 'gu') : null;

const cache = new Map();
export function t(text) {
  if (lang === 'fr' || text == null) return text;
  const src = String(text);
  if (!/[A-Za-zÀ-ÿ]/.test(src)) return src;
  if (cache.has(src)) return cache.get(src);
  const lead = src.match(/^\s*/)[0];
  const trail = src.match(/\s*$/)[0];
  const core = norm(src);
  let out;
  const hit = exact.get(core);
  if (hit) out = hit[IDX];
  else {
    out = core;
    // 1) phrases avec nombres (protégées ensuite par \u0001…\u0002) 2) morceaux restants
    for (const [re, fn] of RULES) out = out.replace(re, (...m) => `\u0001${fn(IDX, ...m.slice(1, -2))}\u0002`);
    if (fragRe) out = out.split(/(\u0001[^\u0002]*\u0002)/).map((part) => (part.startsWith('\u0001')
      ? part : part.replace(fragRe, (m) => fragMap.get(m)?.[IDX] ?? m))).join('');
    out = out.replace(/[\u0001\u0002]/g, '');
  }
  // Typographie : « » et espaces avant ? ! : ; sont propres au français
  out = out.replace(/«\s*/g, '“').replace(/“\s+/g, '“').replace(/\s*»/g, '”').replace(/[\u00a0\u202f ]+([?!:;])(?=\s|$|[”)])/g, '$1');
  out = lead + out + trail;
  if (cache.size > 5000) cache.clear();
  cache.set(src, out);
  return out;
}

// ---------- Traduction automatique de l'écran ----------
const ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
const done = new WeakMap(); // nœud -> dernier texte traduit (évite de retraduire)

function skip(el) {
  return !el || el.closest?.('[data-noi18n], script, style, textarea, code, pre');
}

function translateText(node) {
  if (done.get(node) === node.data) return;
  if (skip(node.parentElement)) return;
  const tr = t(node.data);
  if (tr !== node.data) node.data = tr;
  done.set(node, node.data);
}

function translateEl(el) {
  if (skip(el)) return;
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (v) { const tr = t(v); if (tr !== v) el.setAttribute(a, tr); }
  }
  if (el.tagName === 'INPUT' && (el.type === 'button' || el.type === 'submit') && el.value) el.value = t(el.value);
}

function walk(root) {
  if (root.nodeType === 3) return translateText(root);
  if (root.nodeType !== 1) return;
  if (skip(root)) return;
  translateEl(root);
  const it = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.nodeType === 1 && n.matches('[data-noi18n], script, style, textarea, code, pre')
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  let n;
  while ((n = it.nextNode())) n.nodeType === 3 ? translateText(n) : translateEl(n);
}

if (lang !== 'fr') {
  document.documentElement.lang = lang === 'en' ? 'en' : 'es-CO';
  const start = () => {
    walk(document.body);
    new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'characterData') translateText(m.target);
        else if (m.type === 'attributes') translateEl(m.target);
        else m.addedNodes.forEach(walk);
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
}

// Sélecteur de langue réutilisable (connexion + profil)
export function langPickerHTML() {
  return `<div class="lang-picker chips" role="group" aria-label="Langue · Language · Idioma" data-noi18n>
    ${LANGS.map((l) => `<button type="button" class="chip" aria-pressed="${l.code === lang}" data-lang="${l.code}">${l.flag} ${l.label}</button>`).join('')}
  </div>`;
}
export function bindLangPicker(root) {
  root.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang)));
}
