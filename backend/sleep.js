/**
 * Sleep: "23:40 6:50" (bed, wake). Typed as /sleep 23:40 6:50, as a bare pair of times,
 * from the web, or by tapping "Same as last" on the morning ask.
 * One row per wake date: re-sending replaces that night.
 */

// Built on call, not at load: Apps Script may load this file before Code.js (TIME_RE).
const sleepRe = () => new RegExp('^' + TIME_RE + '\\s*(?:[-–—]|to)?\\s*' + TIME_RE + '$', 'i');

// -> { date, bed, wake, hours } | { error } | null (not a pair of times)
function parseSleep(text) {
  const m = String(text || '').trim().match(sleepRe());
  if (!m) return null;
  const now = Date.now();
  let wake = parseTime(m[2], new Date(now));
  if (wake === null) return { error: 'Could not read the wake time.' };
  if (wake > now + 60000) wake -= DAY;               // a wake time later than now = yesterday
  let bed = parseTime(m[1], new Date(wake));
  if (bed === null) return { error: 'Could not read the bed time.' };
  if (bed >= wake) bed -= DAY;                       // went to bed the evening before
  const hours = Math.round((wake - bed) / 36000) / 100;
  if (hours < 0.5 || hours > 16) return { error: hours + ' h does not look right. Check the times (am/pm?).' };
  return { date: fmt(wake, 'yyyy-MM-dd'), bed: hhmm(bed), wake: hhmm(wake), hours: hours };
}

const isSleepPair = text => { const p = parseSleep(text); return !!(p && !p.error); };

function logSleep(text, source) {
  const p = parseSleep(text);
  if (!p) return '⚠️ Send bed and wake time, e.g. /sleep 23:40 6:50';
  if (p.error) return '⚠️ ' + p.error;
  const replaced = deleteRows('Sleep', r => r.date === p.date);
  addRow('Sleep', { date: p.date, bed: p.bed, wake: p.wake, hours: p.hours, source: source || 'bot', loggedAt: stamp() });
  setProp('SLEEP_LAST', p.bed + '|' + p.wake);
  clearSleepAsk();
  const st = settings();
  const inRange = p.hours >= Number(st.sleepMin) && p.hours <= Number(st.sleepMax);
  const when = p.date === today() ? '' : ' (' + fmt(new Date(p.date + 'T12:00:00').getTime(), 'EEE d MMM') + ')';
  return '😴 Sleep ' + p.bed + ' → ' + p.wake + when + ' = ' + p.hours.toFixed(1) + ' h'
    + (inRange ? ' ✓' : '') + '  (target ' + st.sleepMin + '–' + st.sleepMax + ' h)'
    + (replaced ? '\nReplaced the earlier entry for that night.' : '');
}

// Morning ask, from runSchedule once a day. Skipped if tonight is already logged
// or setupLifeOS() has not been run yet.
function askSleep() {
  if (!prop('SHEET_ID')) return;
  if (readRows('Sleep', today()).some(r => r.date === today())) return;
  const last = (prop('SLEEP_LAST') || '').split('|');
  const rows = [];
  if (last.length === 2) {
    rows.push([{ text: '↻ Same as last (' + last[0] + ' → ' + last[1] + ')',
      callback_data: 'SL|' + last[0].replace(':', '') + '|' + last[1].replace(':', '') }]);
  }
  const r = say('😴 Morning. Bed → wake?\nReply like: 23:40 6:50', rows.length ? { reply_markup: { inline_keyboard: rows } } : {});
  if (r.ok) setProp('SLEEP_ASK_MSG', r.result.message_id);
}

function clearSleepAsk() {
  const id = prop('SLEEP_ASK_MSG');
  if (!id) return;
  delProp('SLEEP_ASK_MSG');
  tg('editMessageReplyMarkup', { chat_id: prop('CHAT_ID'), message_id: Number(id), reply_markup: { inline_keyboard: [] } });
}

// "SL|2340|0650": the tap means "last night, same times as last time".
function onSleepTap(q, p) {
  const text = p[1].slice(0, 2) + ':' + p[1].slice(2) + ' ' + p[2].slice(0, 2) + ':' + p[2].slice(2);
  const parsed = parseSleep(text);
  if (parsed && parsed.date !== today()) {
    return say('⚠️ ' + parsed.wake + ' has not happened yet today. Tap again after you wake, or type the times.');
  }
  say(logSleep(text, 'tap'));
}
