// Préférences enregistrées sur le téléphone (pas dans Supabase)
const KEY = 'charge-settings';
const DEFAULTS = {
  restSeconds: 90,   // repos par défaut si le programme n'en indique pas
  weightStep: 2.5,   // pas des boutons +/- de charge
  sound: true,       // bip à la fin du repos
};
export function getSettings() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
  catch { return { ...DEFAULTS }; }
}
export function setSetting(key, value) {
  const s = getSettings(); s[key] = value;
  localStorage.setItem(KEY, JSON.stringify(s));
  return s;
}
