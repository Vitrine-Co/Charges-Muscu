// Rappel de séance : un fichier agenda (.ics) avec un événement par jour du programme,
// répété chaque semaine, avec une alarme. L'alarme sonne même appli fermée, sans serveur.
import { db, programOf, exerciseName } from './store.js';
import { esc, toast } from './ui.js';
import { WEEKDAYS, isoWeekday } from './calc.js';
import { getSettings, setSetting } from './settings.js';

const BYDAY = ['', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
export const ALARMS = [[0, "À l'heure"], [15, '15 min avant'], [30, '30 min avant'], [60, '1 h avant'], [120, '2 h avant']];

const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`;
const local = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
// Texte iCalendar : échapper \ ; , et retours à la ligne
const txt = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// Lignes de 75 octets max (RFC 5545), coupées sans casser un caractère UTF-8
function fold(line) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out = []; let cur = '', size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; size = 0; }
    cur += ch; size += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

export const timeOf = (weekday) => getSettings().reminderTimes?.[weekday] || getSettings().reminderTime || '18:00';

// Prochaine date (aujourd'hui compris) qui tombe ce jour de semaine, à l'heure donnée
function nextOccurrence(weekday, hhmm, from = new Date()) {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate(), h, m);
  d.setDate(d.getDate() + ((weekday - isoWeekday(from) + 7) % 7));
  return d;
}

export function buildIcs(uid = db.me, { now = new Date() } = {}) {
  const prog = programOf(uid);
  if (!prog?.days.length) return null;
  const s = getSettings();
  const duration = Number(s.reminderDuration) || 75;
  const alarm = Number(s.reminderAlarm ?? 30);
  const appUrl = location.origin + location.pathname + '#/today';
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Charge//Rappels de seance//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:Muscu'];
  for (const day of prog.days) {
    const start = nextOccurrence(day.weekday, timeOf(day.weekday), now);
    const end = new Date(start.getTime() + duration * 60000);
    const list = day.items.map((it) => `• ${exerciseName(it.exercise_id)} ${it.target_sets}×${it.target_reps}`).join('\n');
    lines.push('BEGIN:VEVENT',
      `UID:charge-${day.id}@charge-muscu`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART:${local(start)}`, `DTEND:${local(end)}`,
      `RRULE:FREQ=WEEKLY;BYDAY=${BYDAY[day.weekday]}`,
      `SUMMARY:${txt(`💪 Muscu : ${day.label}`)}`,
      `LOCATION:${txt('Basic-Fit Castres')}`,
      `DESCRIPTION:${txt(`${list}\n\nOuvrir l'appli : ${appUrl}`)}`,
      `URL:${appUrl}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${txt(`Séance ${day.label}`)}`, `TRIGGER:-PT${alarm}M`, 'END:VALARM',
      'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

function deliver(ics) {
  const file = new File([ics], 'seances-muscu.ics', { type: 'text/calendar' });
  const url = URL.createObjectURL(file);
  const a = Object.assign(document.createElement('a'), { href: url, download: 'seances-muscu.ics' });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Bloc du Profil
export function reminderSectionHtml() {
  const prog = programOf(db.me);
  if (!prog?.days.length) return '';
  if (['rotation', 'free'].includes(prog.program.mode)) return `<section class="card stack-tight"><h2>Rappel de séance</h2>
    <p class="muted small">Ton programme ${prog.program.mode === 'free' ? 'est fait de séances au choix' : 'tourne en rotation'}, sans jour fixe : le rappel dans le calendrier n'est disponible que pour un programme à la semaine.</p></section>`;
  const s = getSettings();
  return `<section class="card stack" id="reminder">
    <h2>Rappel de séance</h2>
    <p class="muted small">Ajoute tes séances à l'agenda du téléphone : une alarme sonnera chaque jour d'entraînement, même appli fermée.</p>
    <div class="rem-days">${prog.days.map((d) => `<label class="rem-day"><span><b>${WEEKDAYS[d.weekday]}</b> ${esc(d.label)}</span>
      <input type="time" data-rem-day="${d.weekday}" value="${timeOf(d.weekday)}" step="300"></label>`).join('')}</div>
    <label class="field">Alarme
      <select id="rem-alarm">${ALARMS.map(([v, l]) => `<option value="${v}" ${Number(s.reminderAlarm ?? 30) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <button class="btn btn-primary" id="rem-ics">📅 Ajouter à mon agenda</button>
    <details class="small muted"><summary>Comment ça marche ?</summary>
      <p><b>iPhone</b> : touche le bouton, puis « Tout ajouter » (ou ouvre le fichier depuis Téléchargements).<br>
      <b>Android</b> : ouvre le fichier téléchargé, il s'ajoute à Google Agenda ou Samsung Calendar.<br>
      Si tu changes ton programme ou tes horaires, supprime les anciens rappels « 💪 Muscu » de l'agenda puis refais l'ajout.</p>
    </details>
  </section>`;
}

export function bindReminder(root) {
  const sec = root.querySelector('#reminder'); if (!sec) return;
  sec.querySelectorAll('[data-rem-day]').forEach((inp) => inp.addEventListener('change', () => {
    const times = { ...(getSettings().reminderTimes || {}) };
    if (inp.value) times[inp.dataset.remDay] = inp.value;
    setSetting('reminderTimes', times);
  }));
  sec.querySelector('#rem-alarm').addEventListener('change', (e) => setSetting('reminderAlarm', Number(e.target.value)));
  sec.querySelector('#rem-ics').addEventListener('click', () => {
    const ics = buildIcs();
    if (!ics) return toast('Crée d\'abord ton programme', 'error');
    deliver(ics);
    toast('Fichier agenda prêt : ouvre-le pour ajouter les rappels 📅', 'ok');
  });
}
