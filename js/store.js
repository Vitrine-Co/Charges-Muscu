// =====================================================================
//  STORE : données en mémoire + copie hors-ligne + synchronisation
//
//  Principe "hors-ligne d'abord" :
//   1. Toute modification est appliquée tout de suite dans la mémoire locale
//      (l'écran se met à jour instantanément, même sans réseau)
//   2. Elle est ajoutée à une file d'attente ("outbox") sauvegardée sur le téléphone
//   3. La file est envoyée à Supabase dès que le réseau est là, dans l'ordre
//   4. Régulièrement, on recharge tout depuis Supabase (pour voir les données
//      de l'autre personne), puis on ré-applique ce qui n'est pas encore envoyé
// =====================================================================
import { supa } from './supa.js';
import * as idb from './idb.js';
import { byDateDesc, fmtNum, isoDate, isoWeekday, parseDate } from './calc.js';

const TABLES = ['workouts', 'workout_sets', 'cardio_sessions', 'body_measurements',
  'exercises', 'comments', 'programs', 'program_days', 'program_exercises', 'machine_photos', 'goals', 'messages'];

export const db = {
  me: null,
  profiles: [],
  links: [],
  notifications: [],
  outbox: [],
  lastSync: null,
  online: navigator.onLine,
  syncing: false,
  photosReady: null, // false = la table des photos n'existe pas encore dans Supabase
  extrasReady: null, // false = objectifs / messages pas encore installés (SQL 04 pas collé)
  friendships: [], // amis (deux athlètes qui voient leurs séances)
  friendsReady: null, // false = table des amis pas encore installée (SQL 05 pas recollé)
  v5: false, // true = script 05 collé (superset, dégressive, rotation…)
  appVersion: 0, // numéro renvoyé par app_version() : 6 = séances préparées
};
TABLES.forEach((t) => { db[t] = []; });

// ---------- Événements (les écrans s'y abonnent) -----------------------
const bus = new EventTarget();
export const on = (name, fn) => {
  const h = (e) => fn(e.detail);
  bus.addEventListener(name, h);
  return () => bus.removeEventListener(name, h);
};
const emit = (name, detail) => bus.dispatchEvent(new CustomEvent(name, { detail }));

// ---------- Sauvegarde locale -------------------------------------------
let persistTimer;
function persistCache() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const snap = { lastSync: db.lastSync, profiles: db.profiles, links: db.links, friendships: db.friendships, notifications: db.notifications, v5: db.v5, appVersion: db.appVersion };
    TABLES.forEach((t) => { snap[t] = db[t]; });
    idb.set('cache:' + db.me, snap).catch(console.warn);
  }, 300);
}
const persistOutbox = () => idb.set('outbox:' + db.me, db.outbox).catch(console.warn);

export async function initStore(uid) {
  db.me = uid;
  const [cache, outbox] = await Promise.all([idb.get('cache:' + uid), idb.get('outbox:' + uid)]);
  if (cache) {
    Object.assign(db, { lastSync: cache.lastSync, profiles: cache.profiles || [], links: cache.links || [], friendships: cache.friendships || [], notifications: cache.notifications || [], v5: !!cache.v5, appVersion: cache.appVersion || 0 });
    TABLES.forEach((t) => { db[t] = cache[t] || []; });
  }
  db.outbox = outbox || [];
  db.outbox.forEach((o) => { o.sending = false; }); // envoi interrompu => sera renvoyé
  startBackgroundSync();
  return !!cache;
}

// Compte supprimé : on efface aussi la file d'attente de ce téléphone
export async function wipeLocal() {
  db.outbox = [];
  if (db.me) await Promise.all([idb.del('cache:' + db.me), idb.del('outbox:' + db.me)]).catch(() => {});
}

export async function clearStore() {
  stopBackgroundSync();
  lastStamp = null;
  if (db.me) await Promise.all([idb.del('cache:' + db.me)]).catch(() => {});
  // la file d'attente est gardée : rien n'est perdu si on se reconnecte
  db.me = null;
  TABLES.forEach((t) => { db[t] = []; });
  Object.assign(db, { profiles: [], links: [], friendships: [], notifications: [], outbox: [], lastSync: null });
}

// ---------- Modification locale -----------------------------------------
// Supprime en cascade localement (comme la base le fera) et renvoie les id supprimés
function cascadeDelete(table, id) {
  const removed = [[table, id]];
  const drop = (t, pred) => {
    const gone = db[t].filter(pred);
    db[t] = db[t].filter((r) => !pred(r));
    return gone;
  };
  drop(table, (r) => r.id === id);
  if (table === 'workouts') {
    drop('workout_sets', (s) => s.workout_id === id).forEach((s) => removed.push(['workout_sets', s.id]));
    drop('comments', (c) => c.workout_id === id).forEach((c) => removed.push(['comments', c.id]));
    db.cardio_sessions.forEach((c) => { if (c.workout_id === id) c.workout_id = null; });
  }
  if (table === 'programs') {
    db.program_days.filter((d) => d.program_id === id).forEach((d) => removed.push(...cascadeDelete('program_days', d.id)));
  }
  if (table === 'program_days') {
    drop('program_exercises', (x) => x.program_day_id === id).forEach((x) => removed.push(['program_exercises', x.id]));
  }
  return removed;
}

function applyLocal(op) {
  if (op.op === 'upsert') {
    const list = db[op.table];
    const i = list.findIndex((r) => r.id === op.row.id);
    if (i >= 0) list[i] = { ...list[i], ...op.row };
    else list.push({ created_at: new Date().toISOString(), ...op.row });
    return [];
  }
  return cascadeDelete(op.table, op.rowId);
}

// Ajoute / modifie une ligne (row.id obligatoire, généré avec uuid())
export function save(table, row) {
  const op = { op: 'upsert', table, row: { ...row } };
  applyLocal(op);
  // si une modification de cette ligne attend déjà, on fusionne (garde l'ordre d'envoi)
  const pending = db.outbox.find((o) => !o.sending && o.op === 'upsert' && o.table === table && o.row.id === row.id);
  if (pending) pending.row = { ...pending.row, ...row };
  else db.outbox.push(op);
  afterChange();
  return db[table].find((r) => r.id === row.id);
}

export function remove(table, id) {
  const removed = applyLocal({ op: 'delete', table, rowId: id });
  const ids = new Set(removed.map(([t, i]) => t + ':' + i));
  // inutile d'envoyer des créations/modifs pour des lignes qu'on supprime
  db.outbox = db.outbox.filter((o) => o.sending || !(o.op === 'upsert' && ids.has(o.table + ':' + o.row.id)));
  // on envoie quand même la suppression (sans effet si la ligne n'a jamais atteint le serveur)
  db.outbox.push({ op: 'delete', table, rowId: id });
  afterChange();
}

function afterChange() {
  persistOutbox();
  persistCache();
  emit('change', { local: true });
  scheduleFlush();
}

// ---------- Envoi de la file d'attente ---------------------------------
let flushing = null;
let flushTimer;
const scheduleFlush = () => { clearTimeout(flushTimer); flushTimer = setTimeout(flush, 400); };

const isNetworkError = (res) => res.status === 0 || /fetch|network|load failed/i.test(res.error?.message || '');

function clean(row) {
  const out = {};
  for (const [k, v] of Object.entries(row)) if (!k.startsWith('_')) out[k] = v;
  return out;
}

export function flush() {
  if (flushing) return flushing;
  if (!db.outbox.length) return Promise.resolve(true);
  flushing = (async () => {
    setSyncing(true);
    try {
      while (db.outbox.length) {
        const op = db.outbox[0];
        op.sending = true;
        const res = op.op === 'upsert'
          ? await supa.from(op.table).upsert(clean(op.row), { onConflict: 'id' })
          : await supa.from(op.table).delete().eq('id', op.rowId);
        if (res.error) {
          if (isNetworkError(res)) { op.sending = false; setOnline(false); return false; }
          if (res.status === 401) { op.sending = false; await supa.auth.refreshSession().catch(() => {}); return false; }
          // Erreur définitive (donnée refusée) : on l'écarte pour ne pas bloquer la file
          console.warn('Synchro refusée', op, res.error);
          emit('sync-error', { op, error: res.error });
        }
        db.outbox = db.outbox.filter((o) => o !== op);
        await persistOutbox();
      }
      setOnline(true);
      return true;
    } finally {
      flushing = null;
      setSyncing(false);
    }
  })();
  return flushing;
}

function setOnline(v) {
  if (db.online !== v) { db.online = v; emit('status'); }
}
function setSyncing(v) { db.syncing = v; emit('status'); }

// ---------- Rechargement complet depuis Supabase -----------------------
async function fetchAll(table, filter, cols = '*') {
  const out = [];
  const size = 1000; // limite par requête chez Supabase
  for (let from = 0; ; from += size) {
    const { data, error, status } = await filter(supa.from(table).select(cols)).order('id').range(from, from + size - 1);
    if (error) { error.status = status; throw error; }
    out.push(...data);
    if (data.length < size) break;
  }
  return out;
}

export const friendIds = () => (db.friendships || []).map((f) => (f.user_a === db.me ? f.user_b : f.user_a));

// Personnes dont je peux voir les séances : moi + mes athlètes + mon coach s'il partage + mes amis
export function readableUserIds() {
  const ids = new Set([db.me]);
  friendIds().forEach((id) => ids.add(id));
  for (const l of db.links) {
    if (l.coach_id === db.me) ids.add(l.athlete_id);
    if (l.athlete_id === db.me && l.coach_shares_data) ids.add(l.coach_id);
  }
  return [...ids];
}

let refreshing = null;
let queued = null;
// quick : on demande d'abord l'empreinte des données au serveur (quelques octets)
// et on ne recharge tout que si elle a changé depuis la dernière fois.
let lastStamp = null;
export function refresh({ quick = false } = {}) {
  // déjà en cours ? on en relance un juste après (les données ont pu changer entre-temps)
  if (refreshing) {
    queued = queued || refreshing.then(() => { queued = null; return refresh(); });
    return queued;
  }
  refreshing = (async () => {
    try {
      await flush();
      if (db.outbox.length) return false; // encore hors-ligne
      let stamp = null;
      if (db.v5) {
        const r = await supa.rpc('sync_stamp');
        if (r.error && isNetworkError({ status: r.status, error: r.error })) throw Object.assign(r.error, { status: r.status });
        stamp = r.error ? null : r.data;
        if (quick && stamp && stamp === lastStamp) { setOnline(true); return true; }
      }
      setSyncing(true);
      const [{ data: links, error: e1, status: s1 }, { data: profiles, error: e2 }, fr] = await Promise.all([
        supa.from('links').select('*'),
        supa.from('profiles').select('*'),
        supa.from('friendships').select('*'),
      ]);
      if (e1 || e2) { const e = e1 || e2; e.status = s1; throw e; }
      if (fr.error && isNetworkError({ status: fr.status, error: fr.error })) throw Object.assign(fr.error, { status: fr.status });
      db.friendsReady = !fr.error;
      db.links = links; db.profiles = profiles; db.friendships = fr.error ? [] : fr.data;
      const ids = readableUserIds();

      const byUser = (q) => q.in('user_id', ids);
      const [workouts, sets, cardio, body, exercises, comments, programs, notifs] = await Promise.all([
        fetchAll('workouts', byUser),
        fetchAll('workout_sets', byUser),
        fetchAll('cardio_sessions', byUser),
        fetchAll('body_measurements', byUser),
        fetchAll('exercises', (q) => q),
        fetchAll('comments', (q) => q.in('workout_owner_id', ids)),
        fetchAll('programs', (q) => q.in('owner_id', ids)),
        supa.from('notifications').select('*').eq('recipient_id', db.me).order('created_at', { ascending: false }).limit(50),
      ]);
      const linked = [db.me, ...db.links.map((l) => (l.coach_id === db.me ? l.athlete_id : l.coach_id)), ...friendIds()];
      // Tables ajoutées après coup : si le SQL n'a pas encore été collé, l'appli continue sans.
      const optional = (promise, flag) => promise
        .then((rows) => { db[flag] = true; return rows; })
        .catch((e) => { if (isNetworkError({ status: e.status, error: e })) throw e; db[flag] = false; return []; });
      // Photos des machines : sans l'image (chargée à la demande, voir exo-img.js)
      const [ver, photos, goals, messages] = await Promise.all([
        optional(supa.rpc('app_version').then((r) => { if (r.error) throw Object.assign(r.error, { status: r.status }); return r.data; }), 'v5'),
        optional(fetchAll('machine_photos', (q) => q.in('user_id', linked), 'id,user_id,exercise_id,updated_at'), 'photosReady'),
        optional(fetchAll('goals', (q) => q.in('user_id', linked)), 'extrasReady'),
        optional(fetchAll('messages', (q) => q.or(`sender_id.eq.${db.me},recipient_id.eq.${db.me}`)), 'extrasReady'),
      ]);
      db.appVersion = Number(ver) || 0;
      const progIds = programs.map((p) => p.id);
      const days = progIds.length ? await fetchAll('program_days', (q) => q.in('program_id', progIds)) : [];
      const dayIds = days.map((d) => d.id);
      const items = dayIds.length ? await fetchAll('program_exercises', (q) => q.in('program_day_id', dayIds)) : [];

      Object.assign(db, {
        workouts, workout_sets: sets, cardio_sessions: cardio, body_measurements: body,
        exercises, comments, programs, program_days: days, program_exercises: items, machine_photos: photos, goals, messages,
        notifications: notifs.data || db.notifications,
        lastSync: new Date().toISOString(),
      });
      lastStamp = stamp;
      // ré-applique ce qui aurait été saisi pendant le rechargement
      db.outbox.forEach(applyLocal);
      persistCache();
      setOnline(true);
      emit('change', { remote: true });
      return true;
    } catch (err) {
      if (isNetworkError({ status: err.status, error: err })) setOnline(false);
      else console.warn('Rechargement impossible', err);
      return false;
    } finally {
      refreshing = null;
      setSyncing(false);
    }
  })();
  return refreshing;
}

// ---------- Temps réel + synchro en arrière-plan -----------------------
let channel, pollTimer;
const onOnline = () => { setOnline(true); refresh(); };
const onOffline = () => setOnline(false);
const onVisible = () => { if (document.visibilityState === 'visible') refresh({ quick: true }); };

function startBackgroundSync() {
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  document.addEventListener('visibilitychange', onVisible);
  clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (document.visibilityState === 'visible') db.outbox.length ? flush() : refresh({ quick: true });
  }, 60_000);
  try {
    channel = supa.channel('notif-' + db.me)
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `recipient_id=eq.${db.me}` },
        (payload) => {
          const n = payload.new;
          if (!db.notifications.some((x) => x.id === n.id)) db.notifications.unshift(n);
          emit('notification', n);
          refresh();
        })
      .subscribe();
  } catch (e) { console.warn('Temps réel indisponible', e); }
}

function stopBackgroundSync() {
  window.removeEventListener('online', onOnline);
  window.removeEventListener('offline', onOffline);
  document.removeEventListener('visibilitychange', onVisible);
  clearInterval(pollTimer);
  if (channel) { supa.removeChannel(channel); channel = null; }
}

// ---------- Lecture pratique -------------------------------------------
export const profileOf = (id) => db.profiles.find((p) => p.id === id);
export const nameOf = (id) => profileOf(id)?.display_name || '…';
export const exerciseOf = (id) => db.exercises.find((e) => e.id === id);
export const exerciseName = (id) => exerciseOf(id)?.name || 'Exercice supprimé';
// Machine assistée (tractions / dips assistés) : moins de kilos = plus dur
export const isAssisted = (id) => /assist/i.test(exerciseOf(id)?.name || '');
// Exercice tenu (gainage, chaise…) : le champ « reps » contient des SECONDES
export const isTimed = (id) => /gainage|planche|plank|chaise|isom|hollow|wall ?sit/i.test(exerciseOf(id)?.name || '');
// « 52,5×8 » ou « 45 s » / « 45 s +10 kg » pour un exercice tenu
export function fmtSet(s) {
  const w = Number(s.weight_kg) || 0;
  return isTimed(s.exercise_id) ? `${s.reps} s${w ? ` +${fmtNum(w, 2)} kg` : ''}` : `${fmtNum(w, 2)}×${s.reps}`;
}
// Objectif de reps affiché : « 8-12 » ou « 30-60 s »
export const fmtReps = (exId, text) => `${text}${isTimed(exId) && /\d$/.test(String(text)) ? ' s' : ''}`;

export const workoutsOf = (uid) => db.workouts.filter((w) => w.user_id === uid).sort(byDateDesc);
export const setsOfWorkout = (wid) =>
  db.workout_sets.filter((s) => s.workout_id === wid).sort((a, b) => a.set_number - b.set_number || (a.created_at || '').localeCompare(b.created_at || ''));
export const setsOf = (uid) => db.workout_sets.filter((s) => s.user_id === uid);
export const cardioOf = (uid) => db.cardio_sessions.filter((c) => c.user_id === uid).sort(byDateDesc);
export const bodyOf = (uid) => db.body_measurements.filter((m) => m.user_id === uid).sort(byDateDesc);
export const commentsOf = (wid) => db.comments.filter((c) => c.workout_id === wid).sort((a, b) => a.created_at.localeCompare(b.created_at));
export const unreadCount = () => db.notifications.filter((n) => !n.read_at).length;
export const pendingCount = () => db.outbox.length;

// Programme actif d'une personne : { program, days: [{...day, items: [...]}] } ou null
export function programOf(ownerId) {
  const program = db.programs.find((p) => p.owner_id === ownerId && p.is_active);
  if (!program) return null;
  const days = db.program_days
    .filter((d) => d.program_id === program.id)
    .sort((a, b) => a.weekday - b.weekday)
    .map((d) => ({
      ...d,
      items: db.program_exercises.filter((x) => x.program_day_id === d.id).sort((a, b) => a.position - b.position),
    }));
  return { program, days };
}

export const isRotation = (prog) => prog?.program.mode === 'rotation';
// Séances au choix : pas de jour fixe, l'athlète choisit parmi les séances préparées
export const isFreeChoice = (prog) => prog?.program.mode === 'free';
export const hasFixedDays = (prog) => !!prog && !isRotation(prog) && !isFreeChoice(prog);

// Séance prévue à une date : le jour fixe (programme à la semaine) ou,
// en rotation (ex. Push / Pull / Legs), celle qui suit la dernière faite.
export function plannedDay(prog, ownerId, date = isoDate()) {
  if (!prog?.days.length || isFreeChoice(prog)) return null;
  if (!isRotation(prog)) return prog.days.find((d) => d.weekday === isoWeekday(parseDate(date))) || null;
  const dayOfW = (w) => prog.days.find((d) => d.id === w.program_day_id) || prog.days.find((d) => d.label === w.split_label);
  const done = workoutsOf(ownerId)
    .filter((w) => w.performed_on <= date && dayOfW(w) && db.workout_sets.some((s) => s.workout_id === w.id))
    .sort((a, b) => (a.performed_on + (a.created_at || '')).localeCompare(b.performed_on + (b.created_at || '')));
  const last = done[done.length - 1];
  if (!last) return prog.days[0];
  if (last.performed_on === date) return dayOfW(last); // déjà faite aujourd'hui
  return prog.days[(prog.days.indexOf(dayOfW(last)) + 1) % prog.days.length];
}

// Séries de la dernière séance (hors séance en cours) contenant cet exercice
export function lastPerformance(uid, exerciseId, excludeWorkoutId) {
  const sets = db.workout_sets.filter((s) => s.user_id === uid && s.exercise_id === exerciseId && s.workout_id !== excludeWorkoutId);
  if (!sets.length) return null;
  const wById = new Map(db.workouts.map((w) => [w.id, w]));
  let best = null;
  for (const s of sets) {
    const w = wById.get(s.workout_id);
    if (!w) continue;
    if (!best || w.performed_on > best.performed_on || (w.performed_on === best.performed_on && w.created_at > best.created_at)) best = w;
  }
  if (!best) return null;
  return { workout: best, sets: sets.filter((s) => s.workout_id === best.id).sort((a, b) => a.set_number - b.set_number) };
}

// Personnes liées : [{ id, name, relation: 'athlete' | 'coach', link }]
export function linkedPeople() {
  return db.links.map((l) => {
    const isCoach = l.coach_id === db.me;
    const id = isCoach ? l.athlete_id : l.coach_id;
    return { id, name: nameOf(id), relation: isCoach ? 'athlete' : 'coach', link: l };
  }).concat((db.friendships || []).map((f) => {
    const id = f.user_a === db.me ? f.user_b : f.user_a;
    return { id, name: nameOf(id), relation: 'friend', friendship: f };
  }).filter((p) => !db.links.some((l) => [l.coach_id, l.athlete_id].includes(p.id)))); // déjà lié comme coach : une seule fois
}

// ---------- Actions qui exigent le réseau ------------------------------
// Sauvegarde le cache et rafraîchit l'écran après une modification locale non synchronisée par la file
export function persistNow() { persistCache(); emit('change', { local: true }); }

export async function markNotificationsRead() {
  const now = new Date().toISOString();
  db.notifications.forEach((n) => { if (!n.read_at) n.read_at = now; });
  persistCache();
  emit('change', { local: true });
  await supa.from('notifications').update({ read_at: now }).eq('recipient_id', db.me).is('read_at', null);
}
