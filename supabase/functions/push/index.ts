// Charge · fonction « push » (Supabase Edge Function)
// Envoie les notifications push (Web Push, chiffrement RFC 8291 + VAPID) :
//  - à chaque notification de l'appli (appelée par la base, avec un secret interne) ;
//  - à la fin du repos, même téléphone verrouillé (appelée par l'appli).
// Les clés VAPID sont créées au premier appel et rangées dans la table push_config :
// rien à configurer à la main. À déployer avec « Verify JWT » désactivé.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const URL_ = Deno.env.get('SUPABASE_URL');
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const SELF = `${URL_}/functions/v1/push`;
const SUBJECT = 'https://vitrine-co.github.io/Charges-Muscu/';
const db = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const later = (p) => { const e = globalThis.EdgeRuntime; if (e?.waitUntil) e.waitUntil(p); else p.catch(console.error); };

// ---------- outils base64url / octets ----------
const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const concat = (...arrs) => { const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0)); let i = 0; for (const a of arrs) { out.set(a, i); i += a.length; } return out; };
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

// ---------- configuration (clés VAPID + secret interne) ----------
let cfgCache = null;
async function config() {
  if (cfgCache?.public_key) return cfgCache;
  let { data } = await db.from('push_config').select('*').eq('id', 1).maybeSingle();
  if (!data?.public_key) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const pub = b64u(await crypto.subtle.exportKey('raw', pair.publicKey));
    const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    // ne remplace pas des clés créées entre-temps par un autre appel
    await db.from('push_config').update({ public_key: pub, private_jwk: jwk, function_url: SELF, updated_at: new Date().toISOString() })
      .eq('id', 1).is('public_key', null);
    ({ data } = await db.from('push_config').select('*').eq('id', 1).maybeSingle());
  } else if (data.function_url !== SELF) {
    await db.from('push_config').update({ function_url: SELF }).eq('id', 1);
  }
  cfgCache = data;
  return data;
}

// ---------- Web Push ----------
async function vapidHeader(endpoint, cfg) {
  const aud = new URL(endpoint).origin;
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SUBJECT })));
  const key = await crypto.subtle.importKey('jwk', cfg.private_jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${cfg.public_key}`;
}

// Chiffrement « aes128gcm » (RFC 8291 / RFC 8188), un seul bloc
export async function encrypt(payload, p256dh, authSecret) {
  const uaPub = unb64u(p256dh), auth = unb64u(authSecret);
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const prkKey = await hmac(auth, shared);
  const ikm = await hmac(prkKey, concat(enc.encode('WebPush: info\0'), uaPub, asPub, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const plain = concat(enc.encode(payload), new Uint8Array([2]));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, plain));
  const header = new Uint8Array(21); header.set(salt); new DataView(header.buffer).setUint32(16, 4096); header[20] = 65;
  return concat(header, asPub, cipher);
}

async function sendToUser(userId, message, { ttl = 86400 } = {}) {
  const cfg = await config();
  const { data: subs } = await db.from('push_subscriptions').select('*').eq('user_id', userId);
  let sent = 0;
  for (const s of subs || []) {
    try {
      const res = await fetch(s.endpoint, {
        method: 'POST',
        headers: {
          Authorization: await vapidHeader(s.endpoint, cfg),
          'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
          TTL: String(ttl), Urgency: 'high', ...(message.tag ? { Topic: message.tag } : {}),
        },
        body: await encrypt(JSON.stringify(message), s.p256dh, s.auth),
      });
      if (res.status === 404 || res.status === 410) await db.from('push_subscriptions').delete().eq('id', s.id); // abonnement expiré
      else if (res.ok) sent++;
      else console.warn('push refusé', res.status, await res.text());
    } catch (e) { console.warn('push en échec', e); }
  }
  return sent;
}

// ---------- notifications de l'appli ----------
function hrefOf(n) {
  if (n.workout_id) return `#/workout/${n.workout_id}`;
  if (n.kind === 'message' && n.actor_id) return `#/messages/${n.actor_id}`;
  if (n.kind === 'goal') return '#/stats';
  if (n.kind === 'program') return '#/program/me';
  return '#/';
}
async function notify(id) {
  const { data: n } = await db.from('notifications').select('*').eq('id', id).maybeSingle();
  if (!n) return 0;
  return sendToUser(n.recipient_id, { title: 'Charge', body: n.message || 'Nouvelle notification', url: hrefOf(n), tag: n.id });
}

// ---------- fin du repos ----------
const CHUNK = Number(Deno.env.get('PUSH_CHUNK_MS')) || 120_000; // une fonction ne peut pas tourner indéfiniment : au-delà, elle se relance
async function restLater(userId, token) {
  const { data: t } = await db.from('push_timers').select('*').eq('user_id', userId).maybeSingle();
  if (!t || t.token !== token) return; // annulé ou remplacé
  const left = new Date(t.fire_at).getTime() - Date.now();
  if (left > CHUNK) {
    await sleep(CHUNK * 0.9);
    const cfg = await config();
    await fetch(SELF, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'continue', user_id: userId, token, secret: cfg.secret }) });
    return;
  }
  await sleep(Math.max(0, left));
  const { data: again } = await db.from('push_timers').select('*').eq('user_id', userId).maybeSingle();
  if (!again || again.token !== token) return;
  await db.from('push_timers').delete().eq('user_id', userId).eq('token', token);
  await sendToUser(userId, { title: 'Repos terminé 💪', body: again.label ? `Prochaine série : ${again.label}` : 'Série suivante !', url: '#/', tag: 'rest' }, { ttl: 60 });
}

async function userOf(req) {
  const jwt = (req.headers.get('authorization') || '').replace(/^Bearer /i, '');
  if (!jwt) return null;
  const { data } = await db.auth.getUser(jwt);
  return data?.user?.id || null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
    const action = body.action || 'key';

    if (action === 'key') return json({ publicKey: (await config()).public_key });

    // appels internes (base de données, relance du minuteur)
    if (action === 'notify' || action === 'continue') {
      const cfg = await config();
      if (!body.secret || body.secret !== cfg.secret) return json({ error: 'forbidden' }, 403);
      if (action === 'notify') return json({ sent: await notify(body.id) });
      later(restLater(body.user_id, body.token));
      return json({ ok: true });
    }

    // appels de l'appli : utilisateur connecté
    const uid = await userOf(req);
    if (!uid) return json({ error: 'unauthorized' }, 401);
    if (action === 'test') return json({ sent: await sendToUser(uid, { title: 'Charge', body: 'Les notifications marchent sur ce téléphone ✔', url: '#/profile', tag: 'test' }) });
    if (action === 'rest') {
      const seconds = Math.max(5, Math.min(900, Number(body.seconds) || 90));
      const token = crypto.randomUUID();
      await db.from('push_timers').upsert({ user_id: uid, token, fire_at: new Date(Date.now() + seconds * 1000 + 1500).toISOString(), label: String(body.label || '').slice(0, 80) || null });
      later(restLater(uid, token));
      return json({ ok: true });
    }
    if (action === 'cancel') {
      await db.from('push_timers').delete().eq('user_id', uid);
      return json({ ok: true });
    }
    return json({ error: 'unknown action' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: String(e?.message || e) }, 500);
  }
});
