// Onglet Profil : identité, lien coach/athlète, programme, réglages, synchro, export, déconnexion.
import { supa, frError } from '../supa.js';
import { state, updateProfile } from '../state.js';
import { db, save, refresh, flush, wipeLocal, linkedPeople, pendingCount, programOf, readableUserIds, nameOf } from '../store.js';
import { esc, $, toast, withBusy, confirmDialog, openSheet, ROLE_LABEL } from '../ui.js';
import { getSettings, setSetting } from '../settings.js';
import { exportSets, exportCardio, exportBody } from '../export.js';
import { WEEKDAYS } from '../calc.js';
import { openImportSheet } from './import.js';
import { reminderSectionHtml, bindReminder } from '../reminder.js';
import { pushState, enablePush, disablePush, testPush, isIos } from '../push.js';
import { locale, lang, langPickerHTML, bindLangPicker } from '../i18n.js';

let lastCode = null; // dernier code généré (affiché tant qu'on reste sur l'écran)
let lastFriendCode = null;

export function renderProfile(root) {
  const p = state.profile;
  const email = state.session.user.email;
  const people = linkedPeople();
  const athletes = people.filter((x) => x.relation === 'athlete');
  const coaches = people.filter((x) => x.relation === 'coach');
  const friends = people.filter((x) => x.relation === 'friend');
  const myProg = programOf(db.me);
  const pausedProg = !myProg && db.programs.find((x) => x.owner_id === db.me && !x.is_active);
  const s = getSettings();
  const pending = pendingCount();
  const isCoach = p.role === 'coach';
  const sharing = db.links.some((l) => l.coach_id === db.me && l.coach_shares_data);
  const notifState = !('Notification' in window) ? 'unsupported' : Notification.permission;

  const progSummary = (prog) => prog
    ? (prog.program.mode === 'free' ? `Séances au choix : ${prog.days.map((d) => esc(d.label)).join(' · ') || 'aucune pour l’instant'}`
      : prog.days.map((d) => (prog.program.mode === 'rotation' ? esc(d.label) : `${WEEKDAYS[d.weekday].slice(0, 3)}. ${esc(d.label)}`)).join(prog.program.mode === 'rotation' ? ' → ' : ' · '))
    : 'Séances libres (full body), sans programme';

  root.innerHTML = `
    <header class="page-head"><h1>Profil</h1></header>

    <section class="card profile-id">
      <div class="avatar" aria-hidden="true">${esc((p.display_name || '?').charAt(0).toUpperCase())}</div>
      <div><p class="profile-name">${esc(p.display_name)}</p><p class="muted small">${esc(email)}</p></div>
      <span class="badge badge-${p.role}">${ROLE_LABEL[p.role]}</span>
    </section>

    <!-- Lien athlète / coach -->
    ${!isCoach ? `
    <section class="card stack">
      <h2>Mon coach</h2>
      ${coaches.map((c) => `<div class="person-row">
          <span class="avatar sm coach">${esc(c.name.charAt(0).toUpperCase())}</span>
          <span><b>${esc(c.name)}</b><br><small class="muted">${c.link.coach_shares_data ? 'Partage ses séances avec toi (comparaison possible)' : 'Ne partage pas ses séances'}</small></span>
          <button class="btn-link danger-link" data-unlink="${c.link.id}">Retirer</button></div>`).join('')}
      ${!coaches.length ? '<p class="muted">Génère un code et donne-le à ton coach : il le saisit dans son profil.</p>' : ''}
      ${lastCode ? `<div class="invite-code" aria-live="polite"><span>Code d'invitation</span><b>${esc(lastCode)}</b><small>Valable 48 h, utilisable une fois</small></div>
        <button class="btn btn-ghost" id="share-code">Partager le code</button>` : ''}
      <button class="btn ${coaches.length ? 'btn-ghost' : 'btn-primary'}" id="gen-code">${lastCode ? 'Générer un nouveau code' : 'Générer un code d’invitation'}</button>
    </section>` : `
    <section class="card stack">
      <h2>Mes athlètes</h2>
      ${athletes.map((a) => { const prog = programOf(a.id); return `<div class="person-row">
          <span class="avatar sm">${esc(a.name.charAt(0).toUpperCase())}</span>
          <span><b>${esc(a.name)}</b><br><small class="muted">${progSummary(prog)}</small></span>
          <button class="btn-link danger-link" data-unlink="${a.link.id}">Retirer</button></div>
        <a class="btn btn-ghost" href="#/program/${a.id}">${prog ? 'Modifier' : 'Créer'} le programme de ${esc(a.name)}</a>`; }).join('')}
      ${!athletes.length ? '<p class="muted">Demande à ton athlète de générer un code dans son profil, puis saisis-le ici.</p>' : ''}
      <form id="redeem" class="inline-form">
        <input name="code" maxlength="6" autocomplete="off" autocapitalize="characters" placeholder="CODE" aria-label="Code d'invitation" class="code-input">
        <button class="btn btn-primary">Lier</button>
      </form>
      ${athletes.length ? `<label class="switch-row"><span>Partager mes séances avec mes athlètes<small>Ils pourront comparer leurs progressions avec les tiennes</small></span>
        <input type="checkbox" role="switch" id="share" ${sharing ? 'checked' : ''}><span class="switch" aria-hidden="true"></span></label>` : ''}
    </section>`}

    <section class="card stack">
      <h2>Mes amis</h2>
      ${db.friendsReady === false ? `<p class="muted small">Pour ajouter des amis, recolle une fois le script de la <a href="./maj.html">page de mise à jour</a> dans Supabase.</p>` : `
      ${friends.map((f) => `<div class="person-row">
          <span class="avatar sm friend">${esc(f.name.charAt(0).toUpperCase())}</span>
          <span><b>${esc(f.name)}</b><br><small class="muted">Vous voyez vos séances et vos records</small></span>
          <button class="btn-link danger-link" data-unfriend="${f.friendship.id}" data-name="${esc(f.name)}">Retirer</button></div>`).join('')}
      ${!friends.length ? '<p class="muted">Ajoute un ami (ta copine, un pote de salle…) : vous verrez chacun les séances et les records de l\'autre. Aucun des deux ne peut modifier les séances de l\'autre.</p>' : ''}
      ${lastFriendCode ? `<div class="invite-code" aria-live="polite"><span>Mon code ami</span><b>${esc(lastFriendCode)}</b><small>Valable 48 h, utilisable une fois</small></div>
        <button class="btn btn-ghost" id="share-fcode">Envoyer le code</button>` : ''}
      <button class="btn btn-ghost" id="gen-fcode">${lastFriendCode ? 'Générer un nouveau code' : 'Générer mon code ami'}</button>
      <form id="redeem-friend" class="inline-form">
        <input name="code" maxlength="6" autocomplete="off" autocapitalize="characters" placeholder="CODE" aria-label="Code ami reçu" class="code-input">
        <button class="btn btn-primary">Ajouter</button>
      </form>
      <p class="muted small">Ton ami génère son code dans son profil et te l'envoie, ou l'inverse.</p>`}
    </section>

    <section class="card stack">
      <h2>Mon programme</h2>
      <p class="muted">${progSummary(myProg)}</p>
      <a class="btn btn-ghost" href="#/program/me">${myProg ? 'Modifier mon programme' : 'Créer mon programme'}</a>
      ${myProg ? '<button class="btn btn-ghost" id="go-free">Passer en séances libres (full body)</button>'
        : pausedProg ? `<button class="btn btn-ghost" id="resume-prog">Reprendre « ${esc(pausedProg.name)} »</button>` : ''}
      ${!myProg ? '<p class="muted small">Mode séances libres : tu démarres quand tu veux et tu ajoutes tes exercices au fur et à mesure.</p>' : ''}
    </section>

    ${reminderSectionHtml()}

    <form id="profile-form" class="card stack">
      <h2>Mes infos</h2>
      <label class="field">Prénom<input name="display_name" value="${esc(p.display_name)}" maxlength="40" required></label>
      <fieldset class="field"><legend>Rôle</legend>
        <div class="segmented">
          <label><input type="radio" name="role" value="athlete" ${!isCoach ? 'checked' : ''}><span>Athlète</span></label>
          <label><input type="radio" name="role" value="coach" ${isCoach ? 'checked' : ''}><span>Coach</span></label>
        </div></fieldset>
      <button class="btn btn-primary" type="submit">Enregistrer</button>
    </form>

    <section class="card stack">
      <h2>Réglages</h2>
      <div class="field"><span data-noi18n>Langue · Language · Idioma</span>
        ${langPickerHTML()}</div>
      <label class="field">Repos par défaut
        <select id="set-rest">${[45, 60, 75, 90, 120, 150, 180, 240].map((v) => `<option value="${v}" ${s.restSeconds === v ? 'selected' : ''}>${Math.floor(v / 60)} min ${String(v % 60).padStart(2, '0')}</option>`).join('')}</select></label>
      <label class="field">Pas de charge par défaut (barres, Smith…)
        <select id="set-step">${[0.5, 1, 1.25, 2, 2.5, 5].map((v) => `<option value="${v}" ${s.weightStep === v ? 'selected' : ''}>${String(v).replace('.', ',')} kg</option>`).join('')}</select>
        <small class="muted">Les machines ont leurs propres crans : règle-les pendant la séance avec ⚙ à côté de « Charge ».</small></label>
      <label class="switch-row"><span>Bip à la fin du repos</span>
        <input type="checkbox" role="switch" id="set-sound" ${s.sound ? 'checked' : ''}><span class="switch" aria-hidden="true"></span></label>
      ${db.v5 ? '<div id="push-box" class="stack-tight"></div>' : notifState === 'unsupported' ? '' : notifState === 'granted'
        ? '<p class="muted small">🔔 Notifications activées</p>'
        : `<button class="btn btn-ghost" id="notif">🔔 Activer les notifications</button>`}
    </section>

    <section class="card stack">
      <h2>Données</h2>
      <p class="${pending ? 'warn-text' : 'muted'}">${pending
        ? `⏳ ${pending} modification${pending > 1 ? 's' : ''} en attente d'envoi${db.online ? '' : ' (hors-ligne)'}`
        : `✔ Tout est synchronisé${db.lastSync ? ` · ${new Date(db.lastSync).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}` : ''}`}</p>
      <button class="btn btn-ghost" id="sync">Synchroniser maintenant</button>
      <button class="btn btn-ghost" id="import-notes">Importer des notes de séance</button>
      <h3 class="sub">Exporter en CSV (Excel)</h3>
      ${readableUserIds().length > 1 ? `<label class="field"><span class="sr-only">Données de</span>
        <select id="exp-who">${readableUserIds().map((id) => `<option value="${id}">${id === db.me ? 'Mes données' : 'Données de ' + esc(nameOf(id))}</option>`).join('')}</select></label>` : ''}
      <div class="grid-3">
        <button class="btn btn-ghost" data-exp="sets">Séries</button>
        <button class="btn btn-ghost" data-exp="cardio">Cardio</button>
        <button class="btn btn-ghost" data-exp="body">Corps</button>
      </div>
    </section>

    <a class="btn btn-ghost btn-xl" href="./installer.html">📲 Installer l'appli sur un téléphone</a>
    <button id="change-pw" class="btn btn-ghost btn-xl">Changer mon mot de passe</button>
    <button id="logout" class="btn btn-ghost btn-xl">Se déconnecter</button>
    ${db.v5 ? '<button id="del-account" class="btn-link danger-link">Supprimer mon compte</button>' : ''}
    <p class="muted small center">Charge · Basic-Fit Castres 💪<br><span id="app-version"></span></p>
  `;

  // ---- Lien coach ----
  $('#gen-code', root)?.addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
    const { data, error } = await supa.rpc('create_invite');
    if (error) { toast(frError(error), 'error'); return; }
    lastCode = data;
    renderProfile(root);
  }));
  $('#share-code', root)?.addEventListener('click', async () => {
    const text = { fr: `Mon code coach sur Charge : ${lastCode} (valable 48 h)`, en: `My coach code on Charge: ${lastCode} (valid 48 h)`, es: `Mi código de entrenador en Charge: ${lastCode} (válido 48 h)` }[lang];
    try {
      if (navigator.share) await navigator.share({ text });
      else { await navigator.clipboard.writeText(lastCode); toast('Code copié ✔', 'ok'); }
    } catch {}
  });
  $('#redeem', root)?.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = new FormData(e.currentTarget).get('code').trim().toUpperCase();
    if (code.length !== 6) { toast('Le code fait 6 caractères', 'error'); return; }
    withBusy(e.currentTarget.querySelector('button'), async () => {
      const { error } = await supa.rpc('redeem_invite', { p_code: code });
      if (error) { toast(frError(error), 'error'); return; }
      toast('Compte lié ✔', 'ok');
      await refresh();
      renderProfile(root);
    });
  });
  root.querySelectorAll('[data-unlink]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmDialog('Retirer ce lien ? Vous ne verrez plus les données l’un de l’autre.', { ok: 'Retirer', danger: true }))) return;
    const { error } = await supa.from('links').delete().eq('id', b.dataset.unlink);
    if (error) { toast(frError(error), 'error'); return; }
    await refresh();
    renderProfile(root);
  }));
  $('#share', root)?.addEventListener('change', async (e) => {
    const { error } = await supa.rpc('set_coach_sharing', { p_share: e.target.checked });
    if (error) { toast(frError(error), 'error'); e.target.checked = !e.target.checked; return; }
    toast(e.target.checked ? 'Tes séances sont partagées ✔' : 'Partage désactivé', 'ok');
    refresh();
  });

  // ---- Profil ----
  $('#profile-form', root).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    if (!f.display_name.trim()) { toast('Le prénom est obligatoire', 'error'); return; }
    await withBusy(e.currentTarget.querySelector('[type=submit]'), async () => {
      try {
        await updateProfile({ display_name: f.display_name.trim(), role: f.role });
        toast('Profil enregistré ✔', 'ok');
        renderProfile(root);
      } catch (err) { toast(frError(err), 'error'); }
    });
  });

  // ---- Réglages ----
  bindLangPicker(root);
  $('#set-rest', root).addEventListener('change', (e) => setSetting('restSeconds', Number(e.target.value)));
  $('#set-step', root).addEventListener('change', (e) => setSetting('weightStep', Number(e.target.value)));
  $('#set-sound', root).addEventListener('change', (e) => setSetting('sound', e.target.checked));
  $('#notif', root)?.addEventListener('click', async () => {
    const r = await Notification.requestPermission();
    toast(r === 'granted' ? 'Notifications activées ✔' : 'Notifications refusées (modifiable dans les réglages du téléphone)', r === 'granted' ? 'ok' : 'error');
    renderProfile(root);
  });

  fillPushBox(root);
  window.caches?.keys().then((k) => { const v = k.find((x) => x.startsWith('charge-')); if (v && $('#app-version', root)) $('#app-version', root).textContent = 'Version ' + v.replace('charge-v', ''); }).catch(() => {});

  // ---- Amis ----
  $('#gen-fcode', root)?.addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
    const { data, error } = await supa.rpc('create_friend_code');
    if (error) { toast(frError(error), 'error'); return; }
    lastFriendCode = data; renderProfile(root);
  }));
  $('#share-fcode', root)?.addEventListener('click', async () => {
    const text = {
      fr: `Ajoute-moi en ami sur Charge pour qu'on voie nos séances 💪\nMon code : ${lastFriendCode} (valable 48 h)\nProfil → Mes amis → saisis le code → Ajouter`,
      en: `Add me as a friend on Charge so we can see each other's workouts 💪\nMy code: ${lastFriendCode} (valid 48 h)\nProfile → My friends → enter the code → Add`,
      es: `Agrégame como amigo en Charge para ver nuestros entrenos 💪\nMi código: ${lastFriendCode} (válido 48 h)\nPerfil → Mis amigos → ingresa el código → Agregar`,
    }[lang] + '\nhttps://vitrine-co.github.io/Charges-Muscu/';
    try {
      if (navigator.share) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); toast('Message copié ✔', 'ok'); }
    } catch {}
  });
  $('#redeem-friend', root)?.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = e.currentTarget.code.value.trim().toUpperCase();
    if (code.length !== 6) { toast('Le code fait 6 caractères', 'error'); return; }
    withBusy(e.currentTarget.querySelector('button'), async () => {
      const { error } = await supa.rpc('redeem_friend_code', { p_code: code });
      if (error) { toast(frError(error), 'error'); return; }
      await refresh();
      toast('Ami ajouté ✔ Vous voyez maintenant vos séances', 'ok');
      renderProfile(root);
    });
  });
  root.querySelectorAll('[data-unfriend]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmDialog(`Retirer ${b.dataset.name} de tes amis ? Vous ne verrez plus vos séances.`, { ok: 'Retirer', danger: true }))) return;
    const { error } = await supa.from('friendships').delete().eq('id', b.dataset.unfriend);
    if (error) { toast(frError(error), 'error'); return; }
    await refresh(); renderProfile(root);
  }));

  // ---- Programme ou séances libres ----
  $('#go-free', root)?.addEventListener('click', async () => {
    if (!(await confirmDialog('Passer en séances libres ? Ton programme est mis de côté (rien n\'est effacé) : tu pourras le reprendre ici.', { ok: 'Passer en libre' }))) return;
    save('programs', { ...myProg.program, is_active: false, updated_at: new Date().toISOString() });
    toast('Mode séances libres ✔', 'ok'); renderProfile(root);
  });
  $('#resume-prog', root)?.addEventListener('click', () => {
    save('programs', { ...pausedProg, is_active: true, updated_at: new Date().toISOString() });
    toast('Programme repris ✔', 'ok'); renderProfile(root);
  });

  // ---- Données ----
  $('#sync', root).addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
    await flush();
    const ok = await refresh();
    toast(ok ? 'Synchronisé ✔' : 'Pas de connexion : réessaie plus tard', ok ? 'ok' : 'error');
    renderProfile(root);
  }));
  root.querySelectorAll('[data-exp]').forEach((b) => b.addEventListener('click', () => {
    const who = $('#exp-who', root)?.value || db.me;
    const n = { sets: exportSets, cardio: exportCardio, body: exportBody }[b.dataset.exp](who);
    toast(`${n} ligne${n > 1 ? 's' : ''} exportée${n > 1 ? 's' : ''}`, 'ok');
  }));

  bindReminder(root);
  $('#change-pw', root).addEventListener('click', () => openPasswordSheet());
  $('#del-account', root)?.addEventListener('click', openDeleteAccountSheet);
  $('#import-notes', root).addEventListener('click', openImportSheet);

  $('#logout', root).addEventListener('click', async () => {
    if (pendingCount() && !(await confirmDialog(`${pendingCount()} modification(s) ne sont pas encore envoyées. Elles seront envoyées à ta prochaine connexion sur ce téléphone. Se déconnecter quand même ?`, { ok: 'Se déconnecter' }))) return;
    lastCode = null;
    if (getSettings().push) await disablePush().catch(() => {}); // ce téléphone ne reçoit plus les notifs de ce compte
    await supa.auth.signOut({ scope: 'local' }); // marche aussi hors-ligne
  });
}

// Notifications push de ce téléphone (messages, séances, fin du repos écran verrouillé)
async function fillPushBox(root) {
  const box = $('#push-box', root);
  if (!box) return;
  const st = await pushState();
  const head = '<h3 class="sub">🔔 Notifications sur ce téléphone</h3>';
  box.innerHTML = head + ({
    install: `<p class="muted small">Sur iPhone, les notifications ne marchent que si l'appli est <b>ajoutée à l'écran d'accueil</b> (iOS 16.4 ou plus) et ouverte depuis son icône.</p>
      <a class="btn btn-ghost" href="./installer.html">Comment l'installer</a>`,
    unsupported: `<p class="muted small">Ce navigateur ne gère pas les notifications. ${isIos() ? 'Ouvre l\'appli depuis son icône sur l\'écran d\'accueil.' : 'Essaie avec Chrome.'}</p>`,
    denied: '<p class="warn-text small">Notifications bloquées. Autorise-les dans les réglages du téléphone (Notifications → Charge), puis reviens ici.</p>',
    off: `<p class="muted small">Messages du coach, séances terminées, fin du repos même écran verrouillé.</p>
      <button class="btn btn-primary" id="push-on">Activer les notifications</button>`,
    on: `<p class="ok-line">✔ Activées sur ce téléphone</p>
      <div class="row-2"><button class="btn btn-ghost" id="push-test">Tester</button><button class="btn btn-ghost" id="push-off">Désactiver</button></div>`,
  })[st];
  $('#push-on', box)?.addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
    try { await enablePush(); toast('Notifications activées ✔', 'ok'); } catch (err) { toast(err.message || frError(err), 'error'); }
    fillPushBox(root);
  }));
  $('#push-off', box)?.addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
    await disablePush(); toast('Notifications désactivées', 'ok'); fillPushBox(root);
  }));
  $('#push-test', box)?.addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
    try { const r = await testPush(); toast(r?.sent ? 'Envoyée : elle arrive dans quelques secondes' : 'Aucun téléphone abonné : réactive les notifications', r?.sent ? 'ok' : 'error'); }
    catch { toast("Le serveur de notifications ne répond pas (étape 3 de la page de mise à jour)", 'error'); }
  }));
}

// Suppression définitive du compte (exigée par le Play Store / RGPD)
function openDeleteAccountSheet() {
  const coach = state.profile?.role === 'coach';
  const sheet = openSheet(`
    <form class="stack" id="del-form">
      <h2>Supprimer mon compte</h2>
      <p>C'est <b>définitif</b>. Seront effacés : ton profil, ${coach ? 'tes commentaires, tes messages et les liens avec tes athlètes' : 'toutes tes séances, séries, cardio, mensurations, programmes, objectifs, photos, messages et le lien avec ton coach'}.</p>
      <p class="muted small">Pense à exporter tes données (CSV, plus haut) avant si tu veux les garder.</p>
      <label class="field">Écris <b>SUPPRIMER</b> pour confirmer<input name="confirm" autocomplete="off" autocapitalize="characters"></label>
      <button class="btn btn-danger btn-xl" disabled>Supprimer définitivement</button>
    </form>`);
  const form = sheet.el.querySelector('#del-form'), btn = form.querySelector('button');
  form.confirm.addEventListener('input', () => { btn.disabled = form.confirm.value.trim().toUpperCase() !== 'SUPPRIMER'; });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (btn.disabled) return;
    withBusy(btn, async () => {
      if (!navigator.onLine) { toast('Il faut du réseau pour supprimer le compte', 'error'); return; }
      const { error } = await supa.rpc('delete_my_account');
      if (error) { toast(frError(error), 'error'); return; }
      await wipeLocal();
      sheet.close();
      lastCode = null;
      await supa.auth.signOut({ scope: 'local' });
      toast('Ton compte a été supprimé. Au revoir 👋', 'ok');
    });
  });
}

// Changer son mot de passe (connecté, avec du réseau)
function openPasswordSheet() {
  const sheet = openSheet(`
    <form class="stack" id="pw-change">
      <h2>Nouveau mot de passe</h2>
      <label class="field">Nouveau mot de passe
        <input name="p1" type="password" minlength="6" required autocomplete="new-password"></label>
      <label class="field">Confirme-le
        <input name="p2" type="password" minlength="6" required autocomplete="new-password"></label>
      <label class="check"><input type="checkbox" id="pw-show"> Afficher</label>
      <p class="form-error" role="alert"></p>
      <button class="btn btn-primary btn-xl">Enregistrer</button>
    </form>`);
  const form = sheet.el.querySelector('form');
  const err = form.querySelector('.form-error');
  form.querySelector('#pw-show').addEventListener('change', (e) =>
    form.querySelectorAll('[type=password],[data-pw]').forEach((i) => { i.dataset.pw = '1'; i.type = e.target.checked ? 'text' : 'password'; }));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form));
    if (f.p1.length < 6) { err.textContent = '6 caractères minimum.'; return; }
    if (f.p1 !== f.p2) { err.textContent = 'Les deux mots de passe ne sont pas identiques.'; return; }
    withBusy(form.querySelector('.btn-primary'), async () => {
      const { error } = await supa.auth.updateUser({ password: f.p1 });
      if (error) { err.textContent = frError(error); return; }
      sheet.close();
      toast('Mot de passe modifié ✔', 'ok');
    });
  });
}
