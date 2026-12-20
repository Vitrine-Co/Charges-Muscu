// Point d'entrée : démarre l'appli, écoute la connexion, gère la navigation.
import './i18n.js'; // en premier : traduit l'écran si une autre langue est choisie
import { supa, frError, recoveryInUrl } from './supa.js';
import { state, loadProfile, clearLocalUserData } from './state.js';
import { db, initStore, clearStore, refresh, on, unreadCount, pendingCount } from './store.js';
import { $, $$, toast } from './ui.js';
import { resumeTimer } from './timer.js';
import { getSettings } from './settings.js';
import { renderAuth, renderNewPassword } from './views/auth.js';
import { renderToday } from './views/today.js';
import { renderSession, leaveSession } from './views/session.js';
import { renderHistory, renderWorkout } from './views/history.js';
import { renderStats, leaveStats } from './views/stats.js';
import { renderMessages, unreadMessages } from './views/messages.js';
import { watchBadges } from './badges.js';
import { renderProfile } from './views/profile.js';
import { renderProgram } from './views/program.js';

const app = $('#app');

// Onglets de la barre du bas
const TABS = {
  today:   { label: 'Séance',     icon: '<path d="M6.5 6.5v11M17.5 6.5v11M3 9v6M21 9v6M6.5 12h11"/>' },
  history: { label: 'Historique', icon: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>' },
  stats:   { label: 'Stats',      icon: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>' },
  messages: { label: 'Messages',  icon: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.2-4.6A8 8 0 1 1 21 12z"/>' },
  profile: { label: 'Profil',     icon: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>' },
};

// Toutes les pages : #/today, #/session/<id>, #/history, #/workout/<id>, #/stats, #/profile, #/program/<id>, #/messages/<id>
const ROUTES = {
  today:   { tab: 'today',   render: (v) => renderToday(v) },
  session: { tab: 'today',   render: (v, id) => renderSession(v, id), live: false },
  history: { tab: 'history', render: (v) => renderHistory(v) },
  workout: { tab: 'history', render: (v, id) => renderWorkout(v, id) },
  stats:   { tab: 'stats',   render: (v) => renderStats(v) },
  profile: { tab: 'profile', render: (v) => renderProfile(v) },
  messages: { tab: 'messages', render: (v, id) => renderMessages(v, id) },
  program: { tab: 'profile', render: (v, id) => renderProgram(v, id), live: false },
};

function parseRoute() {
  const [name, param] = location.hash.replace(/^#\/?/, '').split('/');
  return ROUTES[name] ? { name, param } : { name: 'today' };
}

function renderShell() {
  app.innerHTML = `
    <div class="netbar" id="netbar" role="status" aria-live="polite"></div>
    <main id="view" class="view" tabindex="-1"></main>
    <nav class="tabbar" aria-label="Navigation principale">
      ${Object.entries(TABS).map(([key, t]) => `
        <a href="#/${key}" data-route="${key}">
          <span class="tab-icon"><svg viewBox="0 0 24 24" aria-hidden="true">${t.icon}</svg><span class="tab-dot" hidden></span></span>
          <span>${t.label}</span>
        </a>`).join('')}
    </nav>`;
  updateStatus();
}

let currentName = null;
function renderRoute({ keepScroll = false } = {}) {
  if (!state.session || !state.profile) return;
  if (!$('#view')) renderShell();
  const { name, param } = parseRoute();
  if (currentName === 'session' && name !== 'session') leaveSession();
  if (currentName === 'stats' && name !== 'stats') leaveStats();
  const changed = currentName !== name;
  currentName = name;
  $$('.tabbar a').forEach((a) => a.toggleAttribute('aria-current', a.dataset.route === ROUTES[name].tab));
  const y = window.scrollY;
  ROUTES[name].render($('#view'), param);
  if (keepScroll) window.scrollTo(0, y);
  else if (changed || param) window.scrollTo(0, 0);
  updateBadges();
}

window.addEventListener('hashchange', () => {
  document.querySelectorAll('.sheet-backdrop').forEach((s) => s.remove());
  document.body.classList.remove('no-scroll');
  renderRoute();
});

const unreadMessageNotifs = () => db.notifications.filter((x) => !x.read_at && x.kind === 'message').length;

// ---------- Mise à jour automatique quand les données changent ----------
let rerenderTimer;
function softRerender() {
  clearTimeout(rerenderTimer);
  rerenderTimer = setTimeout(() => {
    const { name } = parseRoute();
    if (ROUTES[name]?.live === false) return;                        // jamais pendant la saisie de séance ou du programme
    if (document.querySelector('.sheet-backdrop')) return;            // un panneau est ouvert
    const a = document.activeElement;
    if (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && a.value) return; // l'utilisateur est en train d'écrire
    renderRoute({ keepScroll: true });
  }, 150);
}

function updateBadges() {
  const n = unreadCount();
  const m = unreadMessages();
  const dot = $('.tabbar [data-route="today"] .tab-dot');
  if (dot) dot.hidden = !(n - unreadMessageNotifs());
  const tl = $('.tabbar [data-route="today"] > span:last-child');
  if (tl) tl.textContent = state.profile?.role === 'coach' ? 'Accueil' : TABS.today.label;
  const mdot = $('.tabbar [data-route="messages"] .tab-dot');
  if (mdot) mdot.hidden = !m;
}

function updateStatus() {
  const bar = $('#netbar');
  if (!bar) return;
  const pending = pendingCount();
  if (!db.online) {
    bar.textContent = `Hors-ligne · ${pending ? `${pending} modif. enregistrée${pending > 1 ? 's' : ''} sur le téléphone` : 'tes saisies sont gardées sur le téléphone'}`;
    bar.className = 'netbar show offline';
  } else if (pending && !db.syncing) {
    bar.textContent = `Synchronisation… (${pending})`;
    bar.className = 'netbar show';
  } else {
    bar.className = 'netbar';
  }
}

// ---------- Connexion / déconnexion -------------------------------------
let recovering = recoveryInUrl; // vrai tant que l'écran « Nouveau mot de passe » doit rester affiché
let recoveryShown = false;
let unsubs = [];

async function onSession(session) {
  state.session = session;
  if (!session) {
    unsubs.forEach((u) => u()); unsubs = [];
    await clearStore();
    clearLocalUserData();
    currentName = null;
    renderAuth(app);
    return;
  }
  if (recovering) return;
  try {
    await loadProfile();
    if (recovering) return;
  } catch (err) {
    renderAuth(app);
    toast('Impossible de charger le profil : ' + frError(err), 'error');
    return;
  }
  const hadCache = await initStore(session.user.id);
  if (recovering) return;
  unsubs.push(
    on('change', softRerender),
    watchBadges(),
    on('status', () => { updateStatus(); if (currentName === 'messages' && !db.syncing) softRerender(); }),
    on('change', updateStatus),
    on('notification', (n) => {
      toast('🔔 ' + n.message);
      updateBadges();
      showSystemNotification(n);
    }),
    on('sync-error', ({ error }) => toast('Une modification a été refusée par le serveur : ' + frError(error), 'error')),
  );
  renderRoute();
  if (!hadCache) $('#view').innerHTML = '<div class="boot"><span class="spinner"></span></div>';
  await refresh();
  if (!hadCache) renderRoute();
  resumeTimer();
}

async function showSystemNotification(n) {
  if (document.visibilityState === 'visible' || getSettings().push) return; // déjà envoyée en push par le serveur
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    reg?.showNotification('Charge', { body: n.message, tag: n.id, data: { url: n.workout_id ? `#/workout/${n.workout_id}` : '#/today' } });
  } catch {}
}

// On ne fait pas d'appel Supabase directement dans ce callback (recommandation Supabase)
supa.auth.onAuthStateChange((event, session) => {
  setTimeout(() => {
    // Lien « mot de passe oublié » : on affiche l'écran du nouveau mot de passe, et rien d'autre
    if (event === 'PASSWORD_RECOVERY' || (recovering && session && event !== 'SIGNED_OUT')) {
      recovering = true;
      state.session = session;
      if (!recoveryShown) {
        recoveryShown = true;
        renderNewPassword(app, async () => {
          recovering = false;
          history.replaceState(null, '', location.pathname + '#/today');
          const { data } = await supa.auth.getSession();
          onSession(data.session);
        });
      }
      return;
    }
    if (recovering && event !== 'SIGNED_OUT') return;
    if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN' || event === 'SIGNED_OUT') {
      if (event === 'SIGNED_IN' && state.profile && state.session?.user?.id === session?.user?.id) return;
      onSession(session);
    } else if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
      state.session = session;
    }
  }, 0);
});

// ---------- Service worker : appli installable + hors-ligne -------------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch((e) => console.warn('Service worker non installé', e));
  });
  // Appli rouverte (iPhone : elle reprend souvent sans se recharger) : on vérifie s'il y a une nouvelle version
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => {});
  });
  // Nouvelle version installée : on recharge pour l'utiliser tout de suite (les saisies sont déjà enregistrées)
  let hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) { hadController = true; return; } // toute première installation : rien à recharger
    if (reloading) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'navigate' && e.data.url) location.hash = e.data.url;
  });
}
