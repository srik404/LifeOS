/**
 * Life OS bot core: its own Telegram bot and its own Apps Script project, separate from
 * the Time Log calendar bot. Its only calendar write is the sleep block (sleep.js).
 *
 * ONE trigger: poll() every CFG.pollMinutes. Each run:
 *   1. runs the schedule (morning sleep ask)
 *   2. reads Telegram messages and taps
 *
 * Setup: put BOT_TOKEN (from BotFather) in Script Properties, message the bot once,
 * then run setup() from the editor. Run checkSetup() if the bot goes quiet.
 */

const CFG = {
  firstHour: 5,       // morning sleep ask from this hour (local time)
  // Every 5 min, not 1: Google gives gmail.com accounts 90 min/day of trigger time,
  // shared with the Time Log bot, which already polls every minute.
  pollMinutes: 5,
};

const DAY = 86400000;
const TIME_RE = '(\\d{1,2}[:.]\\d{2}\\s?(?:am|pm)?|\\d{1,2}\\s?(?:am|pm)|\\d{3,4})';
const HELP = [
  'Life OS: log it in one line.',
  '',
  '/sleep 23:40 6:50   (or just send: 23:40 6:50)',
  '/lift bench 60x8x3, pullup bwx10x3   (kg x reps x sets)',
  '/run 5km 32min',
  '/med 15 4   (minutes, focus 1-5)',
  '/weight 68.5',
  '',
  '/ask <question>   ask the analyst (or just send the question)',
  '/debrief   this week\'s debrief now (also sent Sundays 21:00)',
  '',
  'Replies can take up to ' + CFG.pollMinutes + ' min (the bot checks in every few minutes).',
].join('\n');

// ---------- small helpers ----------

const prop = k => PropertiesService.getScriptProperties().getProperty(k);
const setProp = (k, v) => PropertiesService.getScriptProperties().setProperty(k, String(v));
const delProp = k => PropertiesService.getScriptProperties().deleteProperty(k);
const tz = () => Session.getScriptTimeZone();
const fmt = (ms, pattern) => Utilities.formatDate(new Date(ms), tz(), pattern);
const hhmm = ms => fmt(ms, 'HH:mm');
const today = () => fmt(Date.now(), 'yyyy-MM-dd');
const say = (text, extra) => tg('sendMessage', Object.assign({ chat_id: prop('CHAT_ID'), text: String(text).slice(0, 4000) }, extra || {}));
const typing = () => tg('sendChatAction', { chat_id: prop('CHAT_ID'), action: 'typing' });

function tg(method, body) {
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + prop('BOT_TOKEN') + '/' + method, {
    method: 'post', contentType: 'application/json',
    payload: JSON.stringify(body), muteHttpExceptions: true,
  });
  try { return JSON.parse(res.getContentText()); }
  catch (e) { return { ok: false, description: res.getContentText().slice(0, 200) }; }
}

// '14:00' '14.00' '1400' '2pm' '2:30pm' -> epoch ms on the day of `base`, or null
function parseTime(s, base) {
  const m = s.trim().match(/^(\d{1,2})[:.]?(\d{2})?\s*(am|pm)?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] || 0);
  const ap = (m[3] || '').toLowerCase();
  if (ap && (h < 1 || h > 12)) return null;
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  const d = new Date(base);
  d.setHours(h, min, 0, 0);
  return d.getTime();
}

// ---------- the one trigger ----------

function poll() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;  // the previous run is still busy: skip, never double-log
  try {
    AI_RAN = false;
    runSchedule();
    readTelegram();
    if (aiReady()) continueAiJob();   // an analysis that was cut off or paused
  } catch (err) {
    console.error(err);
  } finally {
    lock.releaseLock();
  }
}

function runSchedule() {
  if (!prop('CHAT_ID')) return;
  const day = today();
  const h = Number(fmt(Date.now(), 'H'));
  if (h >= CFG.firstHour && prop('SLEEP_ASK_DAY') !== day) {
    setProp('SLEEP_ASK_DAY', day);
    askSleep();
  }
  // Sunday 21:00: the analyst's weekly debrief (only once the AI is set up).
  if (Number(fmt(Date.now(), 'u')) === 7 && h >= 21 && aiReady() && prop('DEBRIEF_DAY') !== day) {
    setProp('DEBRIEF_DAY', day);
    say(weeklyDebrief());
  }
}

// Same pattern as the Time Log bot: no stored offset (Telegram re-numbers updates after a
// week of silence). Fetch unconfirmed updates, mark each seen before handling, then confirm.
function readTelegram() {
  if (!prop('CHAT_ID')) return false;
  const r = tg('getUpdates', { timeout: 0 });
  if (!r.ok) return false;
  if (!r.result.length) return true;
  const seen = JSON.parse(prop('SEEN') || '[]');
  let maxId = 0;
  r.result.forEach(u => {
    maxId = Math.max(maxId, u.update_id);
    if (seen.indexOf(u.update_id) >= 0) return;
    seen.push(u.update_id);
    setProp('SEEN', JSON.stringify(seen.slice(-50)));  // mark first, so a crash never re-logs
    handleUpdate(u);
  });
  tg('getUpdates', { offset: maxId + 1, timeout: 0, limit: 1 });
  return true;
}

function handleUpdate(u) {
  try {
    const q = u.callback_query, msg = u.message;
    const chat = q ? q.message.chat.id : (msg && msg.chat.id);
    if (String(chat) !== prop('CHAT_ID')) return;
    if (q) onTap(q);
    else if (msg && msg.text) onText(msg.text.trim());
  } catch (err) {
    console.error(err);
    say('⚠️ ' + err);
  }
}

function onTap(q) {
  tg('answerCallbackQuery', { callback_query_id: q.id });
  const p = q.data.split('|');
  if (p[0] === 'SL') return onSleepTap(q, p);
}

// 'how did I sleep this week', 'does running help my focus?', anything ending in '?'
function isQuestion(text) {
  const t = String(text).trim();
  return /[a-z]/i.test(t) && (/\?$/.test(t) || /^(how|what|why|when|which|who|where|whats|what's|does|do|did|is|are|am|was|were|can|could|should|will|would|has|have|any|compare|show|tell|summari[sz]e|explain|analy[sz]e)\b/i.test(t));
}

function onText(text) {
  const cmd = text.split(/\s/)[0].toLowerCase().replace(/@\w+$/, '');   // '/ask@MyBot' from the command menu
  if (cmd === '/ping') return say('pong');
  if (cmd === '/help' || cmd === '/start') return say(HELP);
  const life = lifeCommand(cmd, text);
  if (life) return say(life);
  if (isSleepPair(text)) return say(logSleep(text, 'bot'));
  if (cmd[0] !== '/' && isQuestion(text)) { typing(); return say(askAnalyst(text)); }  // plain question
  say('Not sure what that is.\n\n' + HELP);
}

// ---------- setup (run from the editor) ----------

// One run does everything: removes any webhook, finds your chat, creates the Sheet and
// tabs, creates API_SECRET, installs the one trigger, sends a test message.
function setup() {
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);   // re-opens Google's permission screen if a box was left unticked
  if (!prop('BOT_TOKEN')) return console.log('Add BOT_TOKEN (from BotFather) in Project Settings → Script properties, then run setup again.');
  tg('deleteWebhook', {});
  if (!prop('CHAT_ID')) {
    const r = tg('getUpdates', {});
    const u = (r.result || []).slice().reverse().find(x => x.message);
    if (!u) return console.log('No message found. Send your new Life OS bot any message in Telegram, then run setup again.');
    setProp('CHAT_ID', u.message.chat.id);
    console.log('CHAT_ID saved.');
  }
  setupLifeOS();
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('poll').timeBased().everyMinutes(CFG.pollMinutes).create();
  console.log('Trigger: poll every ' + CFG.pollMinutes + ' min. Time zone: ' + tz());
  const t = say('✅ Life OS bot is set up. Send /help');
  console.log('Test message sent: ' + !!t.ok);
}

function checkSetup() {
  console.log('BOT_TOKEN set: ' + !!prop('BOT_TOKEN'));
  console.log('CHAT_ID set: ' + !!prop('CHAT_ID'));
  console.log('SHEET_ID set: ' + !!prop('SHEET_ID') + '   API_SECRET set: ' + !!prop('API_SECRET'));
  console.log('Time zone: ' + tz() + ' (should be Asia/Kolkata)');
  console.log('Triggers: ' + (ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction()).join(', ') || 'none')
    + ' (should be just: poll)');
  let calendar;
  try { calendar = timelogCal() ? 'found' : 'NOT FOUND in this Google account'; }
  catch (e) { calendar = 'NO ACCESS: ' + (e.message || e); }
  console.log('Time Log calendar: ' + calendar);
  console.log('Webhook: ' + JSON.stringify(tg('getWebhookInfo', {})) + ' (url should be empty)');
  console.log('Test: ' + JSON.stringify(say('✅ Test message from Life OS').ok));
}
