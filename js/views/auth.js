// Écrans : connexion, création de compte, mot de passe oublié, nouveau mot de passe.
import { supa, frError, isConfigured, saveConfig } from '../supa.js';
import { esc, $, toast, withBusy } from '../ui.js';
import { APP_NAME } from '../config.js';
import { langPickerHTML, bindLangPicker } from '../i18n.js';

let mode = 'login'; // 'login' | 'signup' | 'forgot'

const logo = () => `
  <div class="brand">
    <div class="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 48 48"><rect x="4" y="18" width="6" height="12" rx="1.5"/><rect x="11" y="13" width="6" height="22" rx="1.5"/><rect x="18" y="22" width="12" height="4"/><rect x="31" y="13" width="6" height="22" rx="1.5"/><rect x="38" y="18" width="6" height="12" rx="1.5"/></svg>
    </div>
    <h1>${esc(APP_NAME)}</h1>
    <p class="muted">Ton carnet de muscu, partagé avec ton coach.</p>
  </div>`;

export function renderAuth(root) {
  if (!isConfigured) {
    root.innerHTML = `<main class="auth">${logo()}
      <form id="cfg-form" class="card stack">
        <h2>Connexion à ton projet Supabase</h2>
        <p class="muted small">Dans Supabase : ⚙️ <b>Project Settings</b> → <b>API</b> (ou <b>Data API</b> / <b>API Keys</b>).</p>
        <label class="field">Project URL
          <input name="url" type="url" inputmode="url" autocomplete="off" required placeholder="https://xxxx.supabase.co"></label>
        <label class="field">Clé « anon public » (ou « publishable »)
          <input name="key" autocomplete="off" autocapitalize="off" spellcheck="false" required placeholder="eyJhbGciOi… ou sb_publishable_…"></label>
        <p class="muted small">⚠️ Jamais la clé « service_role » ou « secret ».</p>
        <p class="form-error" role="alert"></p>
        <button class="btn btn-primary btn-xl">Enregistrer</button>
      </form></main>`;
    $('#cfg-form', root).addEventListener('submit', (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.currentTarget));
      const err = $('.form-error', root);
      const url = f.url.trim();
      const key = f.key.trim();
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url)) { err.textContent = "L'adresse doit ressembler à https://xxxx.supabase.co"; return; }
      let payload = '';
      try { payload = atob((key.split('.')[1] || '').replace(/-/g, '+').replace(/_/g, '/')); } catch {}
      if (/sb_secret_/i.test(key) || /service_role/.test(payload)) {
        err.textContent = "C'est la clé secrète ! Prends la clé « anon public » / « publishable »."; return;
      }
      if (key.length < 20) { err.textContent = 'Clé trop courte : copie-la en entier.'; return; }
      saveConfig(url, key);
      location.reload();
    });
    return;
  }

  root.innerHTML = `
    <main class="auth">
      ${logo()}
      ${mode !== 'forgot' ? `
      <div class="segmented" role="tablist">
        <button role="tab" data-mode="login" aria-selected="${mode === 'login'}">Connexion</button>
        <button role="tab" data-mode="signup" aria-selected="${mode === 'signup'}">Créer un compte</button>
      </div>` : ''}
      <form id="auth-form" class="stack" novalidate>
        ${mode === 'signup' ? `
          <label class="field">Prénom
            <input name="display_name" autocomplete="given-name" required maxlength="40" placeholder="Dimitri">
          </label>
          <fieldset class="role-pick">
            <legend>Je suis</legend>
            <label class="role-card">
              <input type="radio" name="role" value="athlete" checked>
              <span><b>Athlète</b><small>Je note mes séances</small></span>
            </label>
            <label class="role-card">
              <input type="radio" name="role" value="coach">
              <span><b>Coach</b><small>J'accompagne un athlète, et je m'entraîne aussi</small></span>
            </label>
          </fieldset>` : ''}
        ${mode === 'forgot' ? `<h2>Mot de passe oublié</h2>
          <p class="muted">Tu vas recevoir un lien par email pour en choisir un nouveau.</p>` : ''}
        <label class="field">Email
          <input name="email" type="email" inputmode="email" autocomplete="email" required placeholder="toi@exemple.fr">
        </label>
        ${mode !== 'forgot' ? `
        <label class="field">Mot de passe
          <input name="password" type="password" minlength="6" required
                 autocomplete="${mode === 'signup' ? 'new-password' : 'current-password'}" placeholder="6 caractères minimum">
        </label>` : ''}
        <p class="form-error" id="auth-error" role="alert"></p>
        <button class="btn btn-primary btn-xl" type="submit">
          ${mode === 'login' ? 'Se connecter' : mode === 'signup' ? 'Créer mon compte' : 'Envoyer le lien'}
        </button>
        ${mode === 'login' ? `<button type="button" class="btn-link" data-mode="forgot">Mot de passe oublié ?</button>` : ''}
        ${mode === 'forgot' ? `<button type="button" class="btn-link" data-mode="login">← Retour à la connexion</button>` : ''}
      </form>
      ${matchMedia('(display-mode: standalone)').matches || navigator.standalone ? '' : '<a class="btn-link center" href="./installer.html">📲 Installer l\'appli sur ton téléphone</a>'}
      <div class="auth-lang">${langPickerHTML()}</div>
    </main>`;
  bindLangPicker(root);

  root.querySelectorAll('[data-mode]').forEach((b) =>
    b.addEventListener('click', () => { mode = b.dataset.mode; renderAuth(root); }));

  $('#auth-form', root).addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = Object.fromEntries(new FormData(form));
    const errEl = $('#auth-error', root);
    errEl.textContent = '';

    if (!f.email || !/^\S+@\S+\.\S+$/.test(f.email)) { errEl.textContent = 'Adresse email invalide.'; return; }
    if (mode !== 'forgot' && (f.password || '').length < 6) { errEl.textContent = 'Le mot de passe doit faire au moins 6 caractères.'; return; }
    if (mode === 'signup' && !f.display_name?.trim()) { errEl.textContent = 'Indique ton prénom.'; return; }

    await withBusy(form.querySelector('[type=submit]'), async () => {
      try {
        if (mode === 'login') {
          const { error } = await supa.auth.signInWithPassword({ email: f.email.trim(), password: f.password });
          if (error) throw error;
          // la suite est gérée par onAuthStateChange dans app.js
        } else if (mode === 'signup') {
          const { data, error } = await supa.auth.signUp({
            email: f.email.trim(),
            password: f.password,
            options: {
              data: { display_name: f.display_name.trim(), role: f.role },
              emailRedirectTo: location.origin + location.pathname,
            },
          });
          if (error) throw error;
          if (!data.session) {
            mode = 'login';
            renderAuth(root);
            toast('Compte créé ! Confirme ton email via le lien reçu, puis connecte-toi.', 'ok');
          }
        } else {
          const { error } = await supa.auth.resetPasswordForEmail(f.email.trim(), {
            redirectTo: location.origin + location.pathname,
          });
          if (error) throw error;
          toast('Email envoyé. Ouvre le lien depuis ce téléphone.', 'ok');
          mode = 'login';
          renderAuth(root);
        }
      } catch (err) {
        errEl.textContent = frError(err);
      }
    });
  });
}

// Affiché quand on arrive via le lien "mot de passe oublié"
export function renderNewPassword(root, onDone) {
  root.innerHTML = `
    <main class="auth">
      ${logo()}
      <form id="pw-form" class="stack">
        <h2>Nouveau mot de passe</h2>
        <p class="muted">Choisis ton nouveau mot de passe.</p>
        <label class="field">Nouveau mot de passe
          <input name="password" type="password" minlength="6" required autocomplete="new-password">
        </label>
        <label class="field">Confirme-le
          <input name="password2" type="password" minlength="6" required autocomplete="new-password">
        </label>
        <label class="check"><input type="checkbox" id="pw-show"> Afficher</label>
        <p class="form-error" id="pw-error" role="alert"></p>
        <button class="btn btn-primary btn-xl" type="submit">Enregistrer</button>
      </form>
    </main>`;
  $('#pw-show', root).addEventListener('change', (e) =>
    root.querySelectorAll('#pw-form input[name^=password]').forEach((i) => { i.type = e.target.checked ? 'text' : 'password'; }));
  $('#pw-form', root).addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const password = fd.get('password');
    if (password.length < 6) { $('#pw-error', root).textContent = '6 caractères minimum.'; return; }
    if (password !== fd.get('password2')) { $('#pw-error', root).textContent = 'Les deux mots de passe ne sont pas identiques.'; return; }
    await withBusy(e.currentTarget.querySelector('button'), async () => {
      const { error } = await supa.auth.updateUser({ password });
      if (error) { $('#pw-error', root).textContent = frError(error); return; }
      toast('Mot de passe modifié ✔', 'ok');
      onDone();
    });
  });
}
