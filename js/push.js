// Notifications push : abonnement de ce téléphone + minuteur de repos côté serveur
// (la notification « Repos terminé » arrive même écran verrouillé).
import { supa } from './supa.js';
import { db } from './store.js';
import { getSettings, setSetting } from './settings.js';

export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// 'unsupported' | 'install' (iPhone : ajouter à l'écran d'accueil d'abord) | 'denied' | 'on' | 'off'
export async function pushState() {
  if (isIos() && !isStandalone()) return 'install';
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription().catch(() => null);
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

const u8 = (b64) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4)), (c) => c.charCodeAt(0));

async function call(body) {
  const { data, error } = await supa.functions.invoke('push', { body });
  if (error) throw error;
  return data;
}

export async function enablePush() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied'
    ? 'Notifications refusées. Autorise-les dans les réglages du téléphone (Notifications → Charge).'
    : 'Autorisation non donnée.');
  let key;
  try { key = (await call({ action: 'key' }))?.publicKey; } catch { key = null; }
  if (!key) throw new Error("Le serveur de notifications n'est pas encore installé (étape 3 de la page de mise à jour).");
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // clé serveur changée : on se réabonne
  if (sub && sub.options?.applicationServerKey) {
    const cur = new Uint8Array(sub.options.applicationServerKey);
    if (cur.join() !== u8(key).join()) { await sub.unsubscribe(); sub = null; }
  }
  if (!sub) {
    try { sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(key) }); }
    catch { throw new Error("Le téléphone a refusé l'abonnement. Vérifie que les notifications sont autorisées pour Charge dans les réglages."); }
  }
  const j = sub.toJSON();
  const { error } = await supa.rpc('save_push_subscription', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
  if (error) throw error;
  setSetting('push', true);
}

export async function disablePush() {
  setSetting('push', false);
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await supa.rpc('delete_push_subscription', { p_endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}

export const testPush = () => call({ action: 'test' });

// Minuteur de repos : sans effet si les notifications ne sont pas activées sur ce téléphone
const pushOn = () => db.v5 && getSettings().push && navigator.onLine && 'Notification' in window && Notification.permission === 'granted';
export function restPush(seconds, label) {
  if (pushOn()) call({ action: 'rest', seconds, label }).catch(() => {});
}
export function cancelRestPush() {
  if (pushOn()) call({ action: 'cancel' }).catch(() => {});
}
