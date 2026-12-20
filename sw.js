// Service worker : garde une copie de l'appli sur le téléphone pour qu'elle
// s'ouvre sans réseau. Les DONNÉES, elles, sont gérées par js/store.js (IndexedDB).
// 👉 Après chaque mise en ligne d'une nouvelle version, change le numéro ci-dessous.
const VERSION = 'charge-v35';

const APP_FILES = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './vendor/supabase.js', './vendor/chart.umd.js',
  './js/app.js', './js/i18n.js', './js/i18n-dict.js', './js/config.js', './js/supa.js', './js/state.js', './js/store.js', './js/idb.js',
  './js/calc.js', './js/ui.js', './js/settings.js', './js/timer.js', './js/picker.js', './js/export.js',
  './js/views/auth.js', './js/views/today.js', './js/views/session.js', './js/views/history.js',
  './js/views/stats.js', './js/views/profile.js', './installation.html', './js/views/program.js', './js/views/people.js',
  './js/exo-img.js', './js/exo-photos.js', './js/notes-parser.js', './js/views/import.js', './js/progression.js', './js/loads.js', './js/goals.js', './js/recap.js', './js/reminder.js', './js/views/messages.js', './js/badges.js', './js/views/coach-home.js', './js/push.js', './js/exo-search.js', './installer.html',
  './vendor/fonts/bigshoulders.woff2', './vendor/fonts/barlow-400.woff2', './vendor/fonts/barlow-500.woff2',
  './vendor/fonts/barlow-600.woff2', './vendor/fonts/barlow-700.woff2',
  './icons/icon-192.png?v=2', './icons/icon-512.png?v=2', './icons/icon-maskable-512.png?v=2', './icons/apple-touch-icon.png?v=2',
];

// Photos des exercices : mises en cache en arrière-plan (la salle capte mal)
const PHOTO_FILES = [
  './img/exos/ab_crunch_machine-0.webp',
  './img/exos/ab_crunch_machine-1.webp',
  './img/exos/ab_roller-0.webp',
  './img/exos/ab_roller-1.webp',
  './img/exos/alternating_kettlebell_press-0.webp',
  './img/exos/alternating_kettlebell_press-1.webp',
  './img/exos/band_assisted_pull-up-0.webp',
  './img/exos/band_assisted_pull-up-1.webp',
  './img/exos/barbell_bench_press_-_medium_grip-0.webp',
  './img/exos/barbell_bench_press_-_medium_grip-1.webp',
  './img/exos/barbell_curl-0.webp',
  './img/exos/barbell_curl-1.webp',
  './img/exos/barbell_deadlift-0.webp',
  './img/exos/barbell_deadlift-1.webp',
  './img/exos/barbell_hip_thrust-0.webp',
  './img/exos/barbell_hip_thrust-1.webp',
  './img/exos/barbell_incline_bench_press_-_medium_grip-0.webp',
  './img/exos/barbell_incline_bench_press_-_medium_grip-1.webp',
  './img/exos/barbell_squat-0.webp',
  './img/exos/barbell_squat-1.webp',
  './img/exos/bent_over_barbell_row-0.webp',
  './img/exos/bent_over_barbell_row-1.webp',
  './img/exos/bodyweight_walking_lunge-0.webp',
  './img/exos/bodyweight_walking_lunge-1.webp',
  './img/exos/butterfly-0.webp',
  './img/exos/butterfly-1.webp',
  './img/exos/cable_crossover-0.webp',
  './img/exos/cable_crossover-1.webp',
  './img/exos/cable_crunch-0.webp',
  './img/exos/cable_crunch-1.webp',
  './img/exos/cable_seated_lateral_raise-0.webp',
  './img/exos/cable_seated_lateral_raise-1.webp',
  './img/exos/calf_press_on_the_leg_press_machine-0.webp',
  './img/exos/calf_press_on_the_leg_press_machine-1.webp',
  './img/exos/close-grip_barbell_bench_press-0.webp',
  './img/exos/close-grip_barbell_bench_press-1.webp',
  './img/exos/close-grip_front_lat_pulldown-0.webp',
  './img/exos/close-grip_front_lat_pulldown-1.webp',
  './img/exos/concentration_curls-0.webp',
  './img/exos/concentration_curls-1.webp',
  './img/exos/crunches-0.webp',
  './img/exos/crunches-1.webp',
  './img/exos/dip_machine-0.webp',
  './img/exos/dip_machine-1.webp',
  './img/exos/dips_-_chest_version-0.webp',
  './img/exos/dips_-_chest_version-1.webp',
  './img/exos/dumbbell_bench_press-0.webp',
  './img/exos/dumbbell_bench_press-1.webp',
  './img/exos/dumbbell_bicep_curl-0.webp',
  './img/exos/dumbbell_bicep_curl-1.webp',
  './img/exos/dumbbell_flyes-0.webp',
  './img/exos/dumbbell_flyes-1.webp',
  './img/exos/dumbbell_lunges-0.webp',
  './img/exos/dumbbell_lunges-1.webp',
  './img/exos/dumbbell_one-arm_triceps_extension-0.webp',
  './img/exos/dumbbell_one-arm_triceps_extension-1.webp',
  './img/exos/dumbbell_shoulder_press-0.webp',
  './img/exos/dumbbell_shoulder_press-1.webp',
  './img/exos/dumbbell_shrug-0.webp',
  './img/exos/dumbbell_shrug-1.webp',
  './img/exos/ez-bar_curl-0.webp',
  './img/exos/ez-bar_curl-1.webp',
  './img/exos/ez-bar_skullcrusher-0.webp',
  './img/exos/ez-bar_skullcrusher-1.webp',
  './img/exos/face_pull-0.webp',
  './img/exos/face_pull-1.webp',
  './img/exos/front_dumbbell_raise-0.webp',
  './img/exos/front_dumbbell_raise-1.webp',
  './img/exos/glute_kickback-0.webp',
  './img/exos/glute_kickback-1.webp',
  './img/exos/goblet_squat-0.webp',
  './img/exos/goblet_squat-1.webp',
  './img/exos/hack_squat-0.webp',
  './img/exos/hack_squat-1.webp',
  './img/exos/hammer_curls-0.webp',
  './img/exos/hammer_curls-1.webp',
  './img/exos/hanging_leg_raise-0.webp',
  './img/exos/hanging_leg_raise-1.webp',
  './img/exos/hyperextensions_back_extensions-0.webp',
  './img/exos/hyperextensions_back_extensions-1.webp',
  './img/exos/incline_dumbbell_curl-0.webp',
  './img/exos/incline_dumbbell_curl-1.webp',
  './img/exos/incline_dumbbell_press-0.webp',
  './img/exos/incline_dumbbell_press-1.webp',
  './img/exos/kettlebell_one-legged_deadlift-0.webp',
  './img/exos/kettlebell_one-legged_deadlift-1.webp',
  './img/exos/leg_extensions-0.webp',
  './img/exos/leg_extensions-1.webp',
  './img/exos/leg_press-0.webp',
  './img/exos/leg_press-1.webp',
  './img/exos/leverage_chest_press-0.webp',
  './img/exos/leverage_chest_press-1.webp',
  './img/exos/leverage_high_row-0.webp',
  './img/exos/leverage_high_row-1.webp',
  './img/exos/leverage_incline_chest_press-0.webp',
  './img/exos/leverage_incline_chest_press-1.webp',
  './img/exos/leverage_iso_row-0.webp',
  './img/exos/leverage_iso_row-1.webp',
  './img/exos/low_cable_crossover-0.webp',
  './img/exos/low_cable_crossover-1.webp',
  './img/exos/lying_leg_curls-0.webp',
  './img/exos/lying_leg_curls-1.webp',
  './img/exos/machine_preacher_curls-0.webp',
  './img/exos/machine_preacher_curls-1.webp',
  './img/exos/machine_shoulder_military_press-0.webp',
  './img/exos/machine_shoulder_military_press-1.webp',
  './img/exos/one-arm_dumbbell_row-0.webp',
  './img/exos/one-arm_dumbbell_row-1.webp',
  './img/exos/one-arm_kettlebell_row-0.webp',
  './img/exos/one-arm_kettlebell_row-1.webp',
  './img/exos/one-arm_kettlebell_swings-0.webp',
  './img/exos/one-arm_kettlebell_swings-1.webp',
  './img/exos/one-legged_cable_kickback-0.webp',
  './img/exos/one-legged_cable_kickback-1.webp',
  './img/exos/palms-up_barbell_wrist_curl_over_a_bench-0.webp',
  './img/exos/palms-up_barbell_wrist_curl_over_a_bench-1.webp',
  './img/exos/plank-0.webp',
  './img/exos/plank-1.webp',
  './img/exos/pullups-0.webp',
  './img/exos/pullups-1.webp',
  './img/exos/pushups-0.webp',
  './img/exos/pushups-1.webp',
  './img/exos/reverse_machine_flyes-0.webp',
  './img/exos/reverse_machine_flyes-1.webp',
  './img/exos/romanian_deadlift-0.webp',
  './img/exos/romanian_deadlift-1.webp',
  './img/exos/russian_twist-0.webp',
  './img/exos/russian_twist-1.webp',
  './img/exos/seated_bent-over_rear_delt_raise-0.webp',
  './img/exos/seated_bent-over_rear_delt_raise-1.webp',
  './img/exos/seated_cable_rows-0.webp',
  './img/exos/seated_cable_rows-1.webp',
  './img/exos/seated_calf_raise-0.webp',
  './img/exos/seated_calf_raise-1.webp',
  './img/exos/seated_leg_curl-0.webp',
  './img/exos/seated_leg_curl-1.webp',
  './img/exos/seated_side_lateral_raise-0.webp',
  './img/exos/seated_side_lateral_raise-1.webp',
  './img/exos/side_bridge-0.webp',
  './img/exos/side_bridge-1.webp',
  './img/exos/side_lateral_raise-0.webp',
  './img/exos/side_lateral_raise-1.webp',
  './img/exos/smith_machine_bench_press-0.webp',
  './img/exos/smith_machine_bench_press-1.webp',
  './img/exos/smith_machine_calf_raise-0.webp',
  './img/exos/smith_machine_calf_raise-1.webp',
  './img/exos/smith_machine_hip_raise-0.webp',
  './img/exos/smith_machine_hip_raise-1.webp',
  './img/exos/smith_machine_incline_bench_press-0.webp',
  './img/exos/smith_machine_incline_bench_press-1.webp',
  './img/exos/smith_machine_squat-0.webp',
  './img/exos/smith_machine_squat-1.webp',
  './img/exos/smith_single-leg_split_squat-0.webp',
  './img/exos/smith_single-leg_split_squat-1.webp',
  './img/exos/split_squat_with_dumbbells-0.webp',
  './img/exos/split_squat_with_dumbbells-1.webp',
  './img/exos/standing_biceps_cable_curl-0.webp',
  './img/exos/standing_biceps_cable_curl-1.webp',
  './img/exos/standing_calf_raises-0.webp',
  './img/exos/standing_calf_raises-1.webp',
  './img/exos/standing_military_press-0.webp',
  './img/exos/standing_military_press-1.webp',
  './img/exos/stiff-legged_dumbbell_deadlift-0.webp',
  './img/exos/stiff-legged_dumbbell_deadlift-1.webp',
  './img/exos/straight-arm_pulldown-0.webp',
  './img/exos/straight-arm_pulldown-1.webp',
  './img/exos/t-bar_row_with_handle-0.webp',
  './img/exos/t-bar_row_with_handle-1.webp',
  './img/exos/thigh_abductor-0.webp',
  './img/exos/thigh_abductor-1.webp',
  './img/exos/thigh_adductor-0.webp',
  './img/exos/thigh_adductor-1.webp',
  './img/exos/tricep_dumbbell_kickback-0.webp',
  './img/exos/tricep_dumbbell_kickback-1.webp',
  './img/exos/triceps_pushdown-0.webp',
  './img/exos/triceps_pushdown-1.webp',
  './img/exos/triceps_pushdown_-_rope_attachment-0.webp',
  './img/exos/triceps_pushdown_-_rope_attachment-1.webp',
  './img/exos/wide-grip_lat_pulldown-0.webp',
  './img/exos/wide-grip_lat_pulldown-1.webp',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' : on prend les fichiers sur le serveur, jamais une vieille copie du navigateur
  const fresh = (urls) => urls.map((u) => new Request(u, { cache: 'reload' }));
  e.waitUntil(caches.open(VERSION).then((c) => {
    c.addAll(PHOTO_FILES).catch(() => {}); // les photos ne changent pas : la copie du navigateur suffit
    return c.addAll(fresh(APP_FILES));
  }).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Fichiers de l'appli : réponse immédiate depuis le cache, puis mise à jour en arrière-plan.
// Appels à Supabase : jamais mis en cache ici (toujours le réseau).
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // Jamais de cache pour l'API Supabase (données toujours fraîches)
  if (/^\/(rest|auth|realtime|storage|functions)\/v1\//.test(url.pathname) || req.headers.has('apikey')) return;

  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((res) => {
      const copy = res.clone(); caches.open(VERSION).then((c) => c.put('./index.html', copy)); return res;
    }).catch(() => caches.match('./index.html')));
    return;
  }
  e.respondWith(caches.open(VERSION).then(async (cache) => {
    const cached = await cache.match(req, { ignoreSearch: true });
    const network = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => cached);
    return cached || network;
  }));
});

// Notification push envoyée par le serveur (fonction « push »)
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Charge', {
    body: d.body || '', tag: d.tag, renotify: !!d.tag, data: { url: d.url || '#/today' },
    icon: './icons/icon-192.png', badge: './icons/icon-192.png', vibrate: [400, 200, 400],
  }));
});

// Clic sur une notification : ouvre / ramène l'appli sur la bonne page
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = e.notification.data?.url || '#/today';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { c.postMessage({ type: 'navigate', url: target }); return c.focus(); }
    return self.clients.openWindow('./' + target);
  }));
});
