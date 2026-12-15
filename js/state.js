// État global : qui est connecté, et son profil (nom + rôle).
import { supa } from './supa.js';

export const state = {
  session: null,   // session Supabase (contient user.id, email...)
  profile: null,   // ligne de la table profiles
};

const PROFILE_CACHE = 'charge-profile';

export async function loadProfile() {
  const uid = state.session?.user?.id;
  if (!uid) { state.profile = null; return null; }

  const { data, error } = await supa.from('profiles').select('*').eq('id', uid).single();
  if (error) {
    // Hors-ligne : on reprend le dernier profil connu
    const cached = JSON.parse(localStorage.getItem(PROFILE_CACHE) || 'null');
    if (cached?.id === uid) { state.profile = cached; return cached; }
    throw error;
  }
  state.profile = data;
  localStorage.setItem(PROFILE_CACHE, JSON.stringify(data));
  return data;
}

export async function updateProfile(changes) {
  const { data, error } = await supa
    .from('profiles').update(changes).eq('id', state.session.user.id).select().single();
  if (error) throw error;
  state.profile = data;
  localStorage.setItem(PROFILE_CACHE, JSON.stringify(data));
  return data;
}

export function clearLocalUserData() {
  localStorage.removeItem(PROFILE_CACHE);
  state.session = null;
  state.profile = null;
}
