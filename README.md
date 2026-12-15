# Charge — suivi muscu athlète & coach

PWA (HTML / CSS / JavaScript sans framework) + Supabase + Chart.js.
Fonctionne hors-ligne, s'installe sur le téléphone, peut devenir un APK Android.

---

## 1. Mise en place (≈ 15 min, une seule fois)

### a) Supabase
1. Sur **supabase.com** : *New project*, région **West EU (Paris)**.
2. **SQL Editor → New query** : colle tout `supabase/01_schema.sql` → **Run**.
   Puis pareil avec `supabase/02_exercices.sql`.
   Vérifie : **Table Editor → exercises** contient 80 lignes.
   ⚠️ Ne relance plus `01_schema.sql` une fois que tu as de vraies données : il efface tout.
3. **Authentication → Sign In / Providers → Email** : décoche **Confirm email** → *Save*
   (plus simple pour 2 personnes).
4. **Project Settings → API** : copie la *Project URL* et la clé **anon / publishable**.
5. Colle-les dans `js/config.js`. **Jamais** la clé `service_role` / `secret`.

### b) Mettre l'appli en ligne (obligatoire pour le téléphone et l'APK)
Une PWA doit être servie en **HTTPS**. Le plus simple, gratuit :

**Netlify Drop** : va sur https://app.netlify.com/drop, glisse le dossier `muscu-app`.
Tu obtiens une adresse du type `https://charge-xxxx.netlify.app`.
(Crée un compte Netlify pour garder le site et pouvoir le mettre à jour en re-glissant le dossier.)

Puis dans Supabase : **Authentication → URL Configuration** → *Site URL* = ton adresse Netlify
(sert au lien « mot de passe oublié »).

### c) Installer sur le téléphone
Ouvre l'adresse dans **Chrome Android** → menu ⋮ → **Installer l'application**.
L'icône « Charge » apparaît sur l'écran d'accueil, l'appli s'ouvre en plein écran.

### d) Tester sur ton PC (facultatif)
Dans le dossier : `python -m http.server 8000` puis http://localhost:8000
(F12 puis Ctrl+Maj+M pour la vue téléphone). Ne pas ouvrir `index.html` en double-cliquant.

---

## 2. Check-list de test (à faire en rentrant)

| # | Qui | Action | Résultat attendu |
|---|-----|--------|------------------|
| 1 | Dimitri | Créer un compte « Athlète » | Écran « Salut Dimitri » |
| 2 | Dimitri | « Créer mon programme de départ » | Mardi Pecs-Bras, jeudi Dos, samedi Jambes |
| 3 | Dimitri | Le mardi : « Commencer la séance » (ou un autre jour : puce « Pecs-Bras ») | 1er exercice ouvert, gros boutons − / + |
| 4 | Dimitri | Valider une série | Minuteur de repos + vibration à la fin |
| 5 | Dimitri | Séance suivante sur le même exercice | Charges et reps de la dernière fois pré-remplies |
| 6 | Dimitri | « Terminer la séance », RPE, notes | Détail de la séance avec 1RM et 🏆 records |
| 7 | Dimitri | Profil → « Générer un code » | Code à 6 caractères |
| 8 | Xavien | Créer un compte « Coach », Profil → saisir le code → « Lier » | Dimitri apparaît dans « Mes athlètes » |
| 9 | Xavien | Historique → puce « Dimitri » → séance → commenter | Dimitri reçoit une notification 🔔 |
| 10 | Xavien | Profil → « Modifier le programme de Dimitri » | Dimitri le retrouve le jour J |
| 11 | Xavien | Activer « Partager mes séances » | Dimitri peut comparer dans Stats |
| 12 | Dimitri | Mode avion, saisir une série, couper/rouvrir l'appli | Tout est là ; bandeau « Hors-ligne » |
| 13 | Dimitri | Réactiver le réseau | Bandeau disparaît, données envoyées |
| 14 | Dimitri | Profil → Exporter « Séries » | Fichier CSV lisible dans Excel |

---

## 3. Fonctionnement des fichiers

```
muscu-app/
├─ index.html              La page unique : charge le style, les librairies, puis js/app.js
├─ manifest.webmanifest    Carte d'identité de l'appli (nom, icônes, couleurs) => installable
├─ sw.js                   Service worker : garde l'appli sur le téléphone pour l'ouvrir sans réseau
├─ css/app.css             Tout le design (thème sombre, gros boutons, barre du bas)
├─ icons/                  Icônes de l'appli
├─ vendor/                 Copies locales de Supabase (v2.120) et Chart.js (v4.6) — pas de CDN
├─ supabase/
│  ├─ 01_schema.sql        Tables, sécurité RLS, notifications automatiques, code d'invitation
│  └─ 02_exercices.sql     Les 80 exercices de la bibliothèque commune
└─ js/
   ├─ config.js            ⭐ L'URL et la clé Supabase (seul fichier à remplir)
   ├─ app.js               Chef d'orchestre : connexion, navigation, bandeau hors-ligne, notifications
   ├─ supa.js              Connexion à Supabase + traduction des erreurs en français
   ├─ state.js             Qui est connecté + son profil
   ├─ store.js             ⭐ Données + hors-ligne : copie locale, file d'attente, synchro
   ├─ idb.js               Petit stockage sur le téléphone (IndexedDB)
   ├─ calc.js              Calculs : 1RM Epley, volume, records, dates
   ├─ timer.js             Minuteur de repos (vibration, bip, notification si écran éteint)
   ├─ picker.js            Choix / création d'exercice
   ├─ export.js            Export CSV (format Excel français)
   ├─ settings.js          Préférences locales (repos par défaut, pas de charge, son)
   ├─ ui.js                Outils d'affichage (messages, panneaux, confirmations)
   └─ views/               Un fichier par écran
      ├─ auth.js           Connexion, inscription, mot de passe oublié
      ├─ today.js          Onglet Séance : programme du jour, semaine, cardio, notifications
      ├─ session.js        ⭐ Saisie pendant la séance
      ├─ history.js        Historique + détail d'une séance + commentaires
      ├─ stats.js          Graphiques, records, régularité, suivi corporel
      ├─ program.js        Éditeur de programme (athlète et coach)
      ├─ profile.js        Profil, lien coach, réglages, synchro, export
      └─ people.js         Sélecteur « Moi / mon athlète / mon coach »
```

### Comment marche le hors-ligne
1. Chaque saisie est enregistrée **d'abord sur le téléphone** (écran instantané, même sans réseau).
2. Elle part dans une **file d'attente** sauvegardée sur le téléphone.
3. Dès que le réseau revient, la file est envoyée à Supabase dans l'ordre.
4. Toutes les 90 s (et à chaque ouverture), l'appli recharge les données pour voir celles de l'autre.

### Sécurité
Toutes les règles sont dans la base (RLS) : même en trafiquant l'appli, le coach ne peut pas
modifier une séance de l'athlète, et un inconnu ne voit rien. Testé.

### Mettre à jour l'appli après une modification
Change `VERSION` en haut de `sw.js` (`charge-v1` → `charge-v2`), puis re-glisse le dossier sur Netlify.
Les téléphones récupèrent la nouvelle version à la 2ᵉ ouverture.

### Limites connues
- **Notifications** : elles arrivent en direct quand l'appli est ouverte ou en arrière-plan récent,
  et à chaque ouverture (pastille rouge sur l'onglet Séance). Une notification quand l'appli est
  **complètement fermée** nécessiterait un serveur « Web Push » en plus (faisable plus tard avec
  une Edge Function Supabase).
- En cas de modification de la **même** séance sur deux téléphones hors-ligne, la dernière envoyée gagne.

---

## 4. Générer l'APK Android

### Option recommandée : PWABuilder (sans rien installer)
Prérequis : l'appli est en ligne en HTTPS (étape 1b).

1. Va sur **https://www.pwabuilder.com**, colle ton adresse Netlify → **Start**.
   Il analyse le manifeste et le service worker (tout est déjà prêt).
2. **Package for stores → Android → Generate Package**.
   - *Package ID* : par ex. `fr.charge.muscu`
   - *App name* : Charge
   - *Signing key* : laisse « Create new » (garde précieusement le fichier de clé fourni :
     il est indispensable pour publier des mises à jour de l'APK).
3. Télécharge le ZIP. Il contient :
   - un fichier **`.apk`** → à installer directement sur les téléphones ;
   - un `.aab` → seulement si un jour tu publies sur le Play Store ;
   - **`assetlinks.json`** + la clé de signature.
4. **Supprimer la barre d'adresse** dans l'APK : crée le dossier `muscu-app/.well-known/`,
   mets-y `assetlinks.json`, re-glisse le dossier sur Netlify. Vérifie que
   `https://ton-site.netlify.app/.well-known/assetlinks.json` s'affiche.
   Si ce n'est pas le cas (certains navigateurs ignorent les dossiers commençant par un point
   lors du glisser-déposer), mets le fichier dans `muscu-app/well-known/assetlinks.json` et crée un
   fichier `muscu-app/_redirects` contenant la ligne :
   `/.well-known/assetlinks.json  /well-known/assetlinks.json  200`
5. Envoie l'`.apk` sur ton téléphone (et celui de Xavien) : ouvre-le, autorise
   « installer des applis inconnues » pour ton navigateur / gestionnaire de fichiers → Installer.

Bonus : l'APK affiche toujours la dernière version mise en ligne sur Netlify,
pas besoin de regénérer l'APK à chaque modification.

### Option avancée : Capacitor (appli 100 % embarquée)
Plus lourd (Node.js + Android Studio, ~5 Go). À réserver si tu veux une appli sans site web.
```bash
npm init -y
npm i @capacitor/core @capacitor/cli @capacitor/android
npx cap init Charge fr.charge.muscu --web-dir .
npx cap add android
npx cap copy android
npx cap open android      # Android Studio : Build > Build APK(s)
```
Attention : dans Capacitor, le téléchargement du CSV et les notifications demandent des plugins
supplémentaires (`@capacitor/filesystem`, `@capacitor/local-notifications`). C'est pour ça que
PWABuilder est recommandé ici.
