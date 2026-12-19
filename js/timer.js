// Minuteur de repos : barre fixe au-dessus de la navigation.
// L'heure de fin est enregistrée => le décompte reste juste même si l'écran
// s'éteint ou si l'appli passe en arrière-plan.
import { getSettings } from './settings.js';
import { buzz } from './ui.js';
import { restPush, cancelRestPush } from './push.js';

const KEY = 'charge-rest-end';
let el, tick, audioCtx;

const fmt = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

function ensureEl() {
  if (el) return el;
  el = document.createElement('div');
  el.className = 'rest-timer';
  el.setAttribute('role', 'timer');
  el.innerHTML = `
    <button class="rt-btn" data-d="-15" aria-label="Retirer 15 secondes">−15</button>
    <div class="rt-main"><span class="rt-label">Repos</span><span class="rt-time" aria-live="off">0:00</span>
      <span class="rt-bar"><span></span></span></div>
    <button class="rt-btn" data-d="15" aria-label="Ajouter 15 secondes">+15</button>
    <button class="rt-btn rt-skip" aria-label="Arrêter le repos">✕</button>`;
  document.body.appendChild(el);
  el.querySelectorAll('[data-d]').forEach((b) => b.addEventListener('click', () => adjust(Number(b.dataset.d))));
  el.querySelector('.rt-skip').addEventListener('click', stop);
  return el;
}

// À appeler lors d'un geste utilisateur (clic) : débloque le son sur mobile
export function primeAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch {}
}

function beep() {
  if (!getSettings().sound || !audioCtx) return;
  try {
    [0, 0.25, 0.5].forEach((t) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = 880; o.type = 'square';
      g.gain.setValueAtTime(0.15, audioCtx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + t + 0.18);
      o.connect(g).connect(audioCtx.destination);
      o.start(audioCtx.currentTime + t); o.stop(audioCtx.currentTime + t + 0.2);
    });
  } catch {}
}

async function notifyEnd() {
  // Si l'appli est en arrière-plan, notification système (si autorisée)
  if (document.visibilityState === 'visible') return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    reg?.showNotification('Repos terminé 💪', { body: 'Série suivante !', tag: 'rest', vibrate: [400, 200, 400], renotify: true });
  } catch {}
}

function render() {
  const end = Number(localStorage.getItem(KEY) || 0);
  const total = Number(localStorage.getItem(KEY + '-total') || 1);
  if (!end) { el?.classList.remove('show', 'done'); clearInterval(tick); document.body.classList.remove('has-timer'); return; }
  ensureEl();
  const left = Math.max(0, Math.round((end - Date.now()) / 1000));
  el.querySelector('.rt-time').textContent = left ? fmt(left) : 'GO !';
  el.querySelector('.rt-label').textContent = left ? 'Repos' : 'Repos terminé';
  el.querySelector('.rt-bar span').style.transform = `scaleX(${Math.min(1, left / total)})`;
  el.classList.add('show');
  document.body.classList.add('has-timer');
  if (!left && !el.classList.contains('done')) {
    el.classList.add('done');
    buzz([400, 200, 400, 200, 400]);
    beep();
    notifyEnd();
    // appli au premier plan : elle a déjà sonné, pas besoin de la notification du serveur
    if (document.visibilityState === 'visible') cancelRestPush();
    setTimeout(() => { if (Number(localStorage.getItem(KEY)) === end) stop(); }, 6000);
  }
}

export function startRest(seconds) {
  const s = Math.max(5, Number(seconds) || getSettings().restSeconds);
  localStorage.setItem(KEY, String(Date.now() + s * 1000));
  localStorage.setItem(KEY + '-total', String(s));
  ensureEl().classList.remove('done');
  clearInterval(tick);
  tick = setInterval(render, 250);
  render();
  restPush(s);
}

function adjust(delta) {
  const end = Number(localStorage.getItem(KEY) || 0);
  if (!end) return;
  const newEnd = Math.max(Date.now() + 1000, end + delta * 1000);
  localStorage.setItem(KEY, String(newEnd));
  if (delta > 0) localStorage.setItem(KEY + '-total', String(Math.max(Number(localStorage.getItem(KEY + '-total')), Math.round((newEnd - Date.now()) / 1000))));
  el.classList.remove('done');
  render();
  restPush(Math.round((newEnd - Date.now()) / 1000));
}

export function stop() {
  if (localStorage.getItem(KEY) && Number(localStorage.getItem(KEY)) > Date.now()) cancelRestPush();
  localStorage.removeItem(KEY);
  render();
}

// Reprise après rechargement de la page
export function resumeTimer() {
  const end = Number(localStorage.getItem(KEY) || 0);
  if (end && end > Date.now() - 5000) { clearInterval(tick); tick = setInterval(render, 250); render(); }
  else localStorage.removeItem(KEY);
}
