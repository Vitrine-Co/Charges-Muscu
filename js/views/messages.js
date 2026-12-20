// Onglet Messages : discussion privée entre l'athlète et son coach.
// #/messages -> liste des conversations (ou directement la seule), #/messages/<id> -> discussion.
import { supa } from '../supa.js';
import { db, save, remove, linkedPeople, persistNow } from '../store.js';
import { esc, toast, confirmDialog } from '../ui.js';
import { isoDate, parseDate } from '../calc.js';
import { locale } from '../i18n.js';

const drafts = new Map(); // brouillon par conversation (survit aux rafraîchissements)

export const threadOf = (otherId) => db.messages
  .filter((m) => (m.sender_id === db.me && m.recipient_id === otherId) || (m.sender_id === otherId && m.recipient_id === db.me))
  .sort((a, b) => a.created_at.localeCompare(b.created_at));
export const unreadMessages = (fromId) => db.messages.filter((m) => m.recipient_id === db.me && !m.read_at && (!fromId || m.sender_id === fromId)).length;

// Marque la conversation comme lue (sur le téléphone tout de suite, puis sur Supabase)
async function markRead(otherId) {
  const now = new Date().toISOString();
  let changed = false;
  db.messages.forEach((m) => { if (m.sender_id === otherId && m.recipient_id === db.me && !m.read_at) { m.read_at = now; changed = true; } });
  db.notifications.forEach((n) => { if (n.kind === 'message' && n.actor_id === otherId && !n.read_at) { n.read_at = now; changed = true; } });
  if (!changed) return;
  persistNow();
  await Promise.all([
    supa.from('messages').update({ read_at: now }).eq('recipient_id', db.me).eq('sender_id', otherId).is('read_at', null),
    supa.from('notifications').update({ read_at: now }).eq('recipient_id', db.me).eq('kind', 'message').eq('actor_id', otherId).is('read_at', null),
  ]).catch(() => {});
}

const hhmm = (iso) => new Date(iso).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
function dayLabel(d) {
  const today = isoDate(), y = new Date(); y.setDate(y.getDate() - 1);
  if (d === today) return "Aujourd'hui";
  if (d === isoDate(y)) return 'Hier';
  return parseDate(d).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
}

export function renderMessages(root, param) {
  const people = linkedPeople();
  if (db.extrasReady === false) {
    root.innerHTML = `<header class="page-head"><h1>Messages</h1></header>
      <section class="card"><p class="muted">La messagerie sera disponible une fois le script de mise à jour collé dans Supabase (page « maj.html »).</p></section>`;
    return;
  }
  if (!people.length) {
    root.innerHTML = `<header class="page-head"><h1>Messages</h1></header>
      <section class="card empty stack-tight"><p class="big">Personne à qui écrire</p>
      <p class="muted">Relie-toi à ton coach (ou ton athlète) dans Profil avec un code d'invitation.</p>
      <a class="btn btn-primary" href="#/profile">Aller au profil</a></section>`;
    return;
  }
  const other = people.find((p) => p.id === param);
  if (!other) {
    if (people.length === 1 && !param) { location.replace('#/messages/' + people[0].id); return; }
    return renderList(root, people);
  }
  renderThread(root, other, people.length > 1);
}

function renderList(root, people) {
  root.innerHTML = `<header class="page-head"><h1>Messages</h1></header>
    <section class="stack-tight">${people.map((p) => {
      const t = threadOf(p.id), last = t[t.length - 1], n = unreadMessages(p.id);
      return `<a class="card peer" href="#/messages/${p.id}">
        <span class="avatar sm ${p.relation === 'coach' ? 'coach' : p.relation === 'friend' ? 'friend' : ''}">${esc(p.name.charAt(0).toUpperCase())}</span>
        <span class="peer-main"><b>${esc(p.name)}</b> <small class="muted">· ${{ coach: 'coach', athlete: 'athlète', friend: 'ami' }[p.relation]}</small><br>
        <small class="muted">${last ? `${last.sender_id === db.me ? 'Toi : ' : ''}<span data-noi18n>${esc(last.body.slice(0, 60))}</span>` : 'Aucun message'}</small></span>
        ${n ? `<span class="badge-count static">${n}</span>` : '<span aria-hidden="true">›</span>'}</a>`;
    }).join('')}</section>`;
}

function renderThread(root, other, showBack) {
  const msgs = threadOf(other.id);
  const wasFocused = document.activeElement?.id === 'chat-input';
  let lastDay = '';
  const items = msgs.map((m) => {
    const d = isoDate(new Date(m.created_at));
    const sep = d !== lastDay ? `<li class="chat-day">${esc(dayLabel(d))}</li>` : '';
    lastDay = d;
    const mine = m.sender_id === db.me;
    const pending = db.outbox.some((o) => o.table === 'messages' && o.row?.id === m.id);
    return `${sep}<li class="bubble ${mine ? 'mine' : `theirs ${other.relation === 'coach' ? 'is-coach' : ''}`}">
      ${mine ? `<button class="bubble-btn" data-del="${m.id}" aria-label="Message envoyé à ${hhmm(m.created_at)}, toucher pour supprimer">` : '<div>'}
        <p data-noi18n>${esc(m.body)}</p>
        <small>${hhmm(m.created_at)}${mine ? (pending ? ' · envoi…' : m.read_at ? ' · lu' : ' · envoyé') : ''}</small>
      ${mine ? '</button>' : '</div>'}</li>`;
  }).join('');

  root.innerHTML = `
    ${showBack ? '<a class="back" href="#/messages">‹ Conversations</a>' : ''}
    <header class="chat-head">
      <span class="avatar sm ${other.relation === 'coach' ? 'coach' : other.relation === 'friend' ? 'friend' : ''}">${esc(other.name.charAt(0).toUpperCase())}</span>
      <div><h1 class="chat-title">${esc(other.name)}</h1><p class="muted small">${{ coach: 'Ton coach', athlete: 'Ton athlète', friend: 'Ton ami' }[other.relation]}</p></div>
    </header>
    ${msgs.length ? `<ol class="chat" aria-live="polite">${items}</ol>`
      : `<section class="card empty"><p class="muted">Pas encore de message. ${{ coach: 'Pose ta question à ton coach, il reçoit une notification.', athlete: 'Envoie un conseil ou un encouragement à ton athlète.', friend: 'Envoie un encouragement 💪' }[other.relation]}</p></section>`}
    <form class="chat-form" id="chat-form">
      <textarea id="chat-input" rows="1" maxlength="2000" placeholder="Écrire à ${esc(other.name)}…" aria-label="Message">${esc(drafts.get(other.id) || '')}</textarea>
      <button class="btn btn-primary chat-send" aria-label="Envoyer">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l16-8-6 16-2.5-6.5z"/></svg></button>
    </form>`;

  const input = root.querySelector('#chat-input');
  const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 160) + 'px'; };
  grow();
  input.addEventListener('input', () => { drafts.set(other.id, input.value); grow(); });
  if (wasFocused) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  root.querySelector('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const body = input.value.trim();
    if (!body) return;
    drafts.delete(other.id);
    input.value = '';
    save('messages', { id: crypto.randomUUID(), sender_id: db.me, recipient_id: other.id, body, read_at: null, created_at: new Date().toISOString() });
    renderThread(root, other, showBack);
    root.querySelector('#chat-input').focus();
    scrollToEnd();
  });
  root.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    if (await confirmDialog('Supprimer ce message ?', { ok: 'Supprimer', danger: true })) {
      remove('messages', b.dataset.del); toast('Message supprimé');
    }
  }));
  scrollToEnd();
  markRead(other.id);
}

function scrollToEnd() { requestAnimationFrame(() => window.scrollTo(0, document.documentElement.scrollHeight)); }
