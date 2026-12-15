// Crée le client Supabase unique utilisé par toute l'appli.
// La librairie est chargée par <script src="vendor/supabase.js"> dans index.html
// (copie locale => fonctionne sans Internet et dans l'APK).
import { SUPABASE_URL as FILE_URL, SUPABASE_ANON_KEY as FILE_KEY } from './config.js';

// L'adresse et la clé viennent de config.js, ou à défaut de l'écran de configuration
// (enregistrées sur le téléphone) : pas besoin de modifier un fichier depuis un téléphone.
const valid = (url, key) => /^https?:\/\//.test(url || '') && !url.includes('TON-PROJET') && !!key && !key.includes('COLLE');
const saved = JSON.parse(localStorage.getItem('charge-config') || 'null');
const SUPABASE_URL = valid(FILE_URL, FILE_KEY) ? FILE_URL : saved?.url;
const SUPABASE_ANON_KEY = valid(FILE_URL, FILE_KEY) ? FILE_KEY : saved?.key;

export const isConfigured = valid(SUPABASE_URL, SUPABASE_ANON_KEY);

export function saveConfig(url, key) {
  localStorage.setItem('charge-config', JSON.stringify({ url: url.trim().replace(/\/+$/, ''), key: key.trim() }));
}

// Arrivée par le lien « mot de passe oublié » ? (à lire avant que Supabase nettoie l'adresse)
export const recoveryInUrl = /type=recovery/.test(location.hash + location.search);

export const supa = window.supabase.createClient(
  isConfigured ? SUPABASE_URL : 'https://exemple.supabase.co',
  isConfigured ? SUPABASE_ANON_KEY : 'cle-manquante',
  {
    auth: {
      persistSession: true,      // reste connecté après fermeture de l'appli
      autoRefreshToken: true,
      detectSessionInUrl: true,  // pour les liens "mot de passe oublié"
      storageKey: 'charge-auth',
    },
  }
);

// Traduit les messages d'erreur Supabase les plus courants
export function frError(err) {
  const msg = (err && (err.message || err.error_description || String(err))) || 'Erreur inconnue';
  const map = [
    [/invalid login credentials/i, 'Email ou mot de passe incorrect.'],
    [/user already registered|already been registered/i, 'Un compte existe déjà avec cet email.'],
    [/password should be at least|password.*(short|length)/i, 'Le mot de passe doit faire au moins 6 caractères.'],
    [/email not confirmed/i, "Ton email n'est pas encore confirmé : clique sur le lien reçu par mail."],
    [/unable to validate email|invalid.*email|email.*invalid/i, 'Adresse email invalide.'],
    [/rate limit|too many requests|security purposes/i, 'Trop de tentatives, réessaie dans une minute.'],
    [/failed to fetch|network|load failed/i, 'Pas de connexion Internet.'],
    [/jwt expired/i, 'Session expirée, reconnecte-toi.'],
    [/should be different/i, "Le nouveau mot de passe doit être différent de l'ancien."],
    [/reauthentication|reauthenticate/i, 'Par sécurité, déconnecte-toi puis reconnecte-toi avant de changer le mot de passe.'],
  ];
  for (const [re, fr] of map) if (re.test(msg)) return fr;
  return msg;
}
