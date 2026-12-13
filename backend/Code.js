/**
 * Time Log bot v2: Telegram -> Google Calendar.
 *
 * ONE trigger: poll() runs every minute. Each run:
 *   1. runs the schedule (hourly ask, nightly plan prompt, Sunday review) at exact times
 *   2. reads your Telegram taps and messages
 *
 * After pasting this file: run install() once.
 * Script properties needed: BOT_TOKEN, CHAT_ID (run getChatId() if CHAT_ID is missing).
 */

const CFG = {
  calName: 'Time Log',
  firstHour: 5, lastHour: 23,       // hourly asks only in this window (local time)
  planAt: '22:30',                  // nightly "plan tomorrow" prompt
  reviewDay: 7, reviewAt: '21:00',  // 1 = Monday ... 7 = Sunday
  flowTarget: 3, trainTarget: 1, sleepMin: 5,
  maxGapHours: 18,                  // a longer unlogged gap is not offered as one block
  nameWindowMin: 30,                // how long after a tap a plain message renames the block
  // Fast mode: right after an ask or a tap, hold the line to Telegram open so taps land in
  // ~2 s instead of up to 60 s. Google gives gmail.com accounts 90 min/day of trigger time;
  // listening is capped well below that.
  listenAfterAskMin: 2, listenAfterUseMin: 2, listenBudgetMin: 40,
};

// The colour is the data. Calendar colour ids: 1 Lavender, 2 Sage, 3 Grape, 4 Flamingo,
// 5 Banana, 6 Tangerine, 7 Peacock, 8 Graphite, 9 Blueberry, 10 Basil, 11 Tomato.
const TIERS = {
  F: { name: 'Flow',         icon: '🟣', color: '3'  },
  S: { name: 'Shallow',      icon: '🔵', color: '1'  },
  X: { name: 'Fixed',        icon: '🟢', color: '10' },
  T: { name: 'Time-pass',    icon: '🟡', color: '5'  },
  D: { name: 'Drainer',      icon: '🟠', color: '6'  },
  K: { name: 'Brain-killer', icon: '🔴', color: '11' },
  R: { name: 'Recovery',     icon: '⚫', color: '8'  },
  G: { name: 'Training',     icon: '🏃', color: '9'  },
};
const PLAN_COLOR = '7';             // Peacock = planned, not yet logged
const COLOR_TO_CODE = { '2': 'X' }; // Sage also counts as Fixed
Object.keys(TIERS).forEach(c => { COLOR_TO_CODE[TIERS[c].color] = c; });

const DAY = 86400000;
const TIME_RE = '(\\d{1,2}[:.]\\d{2}\\s?(?:am|pm)?|\\d{1,2}\\s?(?:am|pm)|\\d{3,4})';
const HELP = [
  'Tap a button when I ask, or type a block:',
  'F 14:00-15:30 md revision',
  'K 2pm-3pm',
  'T 21:00 youtube   (21:00 until now)',
  '',
  'Codes: F flow · S shallow · X fixed · T time-pass · D drainer · K brain-killer · R recovery · G training',
  '',
  '/log   ask me now (up to the current time)',
  '/plan  plan tomorrow, one block per line (/plan today for today)',
  '/review  last 7 days',
  'After a tap, any plain message renames that block.',
  '',
  'Life OS:',
  '/sleep 23:40 6:50   (or just send: 23:40 6:50)',
  '/lift bench 60x8x3, pullup bwx10x3',
  '/run 5km 32min',
  '/med 15 4   (minutes, focus 1-5)',
  '/weight 68.5',
  'You can also recolour events in the Google Calendar app; colour is what counts.',
].join('\n');

// ---------- small helpers ----------

const prop = k => PropertiesService.getScriptProperties().getProperty(k);
const setProp = (k, v) => PropertiesService.getScriptProperties().setProperty(k, String(v));
const delProp = k => PropertiesService.getScriptProperties().deleteProperty(k);
const tz = () => Session.getScriptTimeZone();
const fmt = (ms, pattern) => Utilities.formatDate(new Date(ms), tz(), pattern);
const hhmm = ms => fmt(ms, 'HH:mm');
const toMin = s => { const p = s.split(':'); return Number(p[0]) * 60 + Number(p[1]); };
const label = c => (TIERS[c] ? TIERS[c].icon + ' ' + TIERS[c].name : '❔ Uncategorized');
const say = (text, extra) => tg('sendMessage', Object.assign({ chat_id: prop('CHAT_ID'), text: text }, extra || {}));

function tg(method, body) {
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + prop('BOT_TOKEN') + '/' + method, {
    method: 'post', contentType: 'application/json',
    payload: JSON.stringify(body), muteHttpExceptions: true,
  });
  try { return JSON.parse(res.getContentText()); }
  catch (e) { return { ok: false, description: res.getContentText().slice(0, 200) }; }
}

let calCache = null;
function cal() {                    // cached by id: finding a calendar by name is slow
  if (calCache) return calCache;
  const id = prop('CAL_ID');
  let c = id ? CalendarApp.getCalendarById(id) : null;
  if (!c) {
    const found = CalendarApp.getCalendarsByName(CFG.calName);
    c = found.length ? found[0] : CalendarApp.createCalendar(CFG.calName);
    setProp('CAL_ID', c.getId());
  }
  return (calCache = c);
}

// Tier comes from the colour, so recolouring an event in the Calendar app counts.
// null = a plan block (Peacock, or default colour with no tier code).
function tierOf(ev) {
  const c = ev.getColor();
  if (COLOR_TO_CODE[c]) return COLOR_TO_CODE[c];
  if (c === PLAN_COLOR) return null;
  if (c === '') return TIERS[ev.getDescription()] ? ev.getDescription() : null;
  return '?';
}
const isPlan = ev => tierOf(ev) === null;
const eventsIn = (s, e) => cal().getEvents(new Date(s), new Date(e));
const overlaps = (ev, s, e) => ev.getStartTime().getTime() < e && ev.getEndTime().getTime() > s;
// `list` (optional) = events already read for a wider range: saves a slow Calendar call.
const pick = (s, e, list) => (list || eventsIn(s, e)).filter(ev => overlaps(ev, s, e));

// Moves s forward past real blocks that already cover the start of [s, e).
function coveredUntil(s, e, list) {
  const real = pick(s, e, list).filter(ev => !isPlan(ev))
    .map(ev => [ev.getStartTime().getTime(), ev.getEndTime().getTime()])
    .sort((a, b) => a[0] - b[0]);
  let t = s;
  real.forEach(r => { if (r[0] <= t + 60000) t = Math.max(t, r[1]); });
  return t;
}

function createBlock(code, title, s, e, list) {
  const ev = cal().createEvent(title, new Date(s), new Date(e), { description: code });
  ev.setColor(TIERS[code].color);
  settlePlans(s, e, list);
  return ev;
}

// ---------- the one trigger ----------

function poll() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;  // the previous run is still busy: skip, never double-log
  const began = Date.now();
  try {
    runSchedule();
    readTelegram(0);
    const t0 = Date.now();          // fast mode: long-poll for up to ~50 s of this run
    try {
      while (listening()) {
        const left = Math.floor((began + 50000 - Date.now()) / 1000);
        if (left < 5 || !readTelegram(Math.min(20, left))) break;
      }
    } finally {
      if (Date.now() > t0) addListenMs(Date.now() - t0);
    }
  } catch (err) {
    console.error(err);
  } finally {
    lock.releaseLock();
  }
}

function runSchedule() {
  if (!prop('CHAT_ID')) return;
  const now = Date.now();
  const nowMin = toMin(fmt(now, 'HH:mm'));
  const h = Math.floor(nowMin / 60);
  const day = fmt(now, 'yyyy-MM-dd');
  const hourKey = fmt(now, 'yyyy-MM-dd HH');
  if (h >= CFG.firstHour && h <= CFG.lastHour && prop('ASKED_HOUR') !== hourKey) {
    setProp('ASKED_HOUR', hourKey);
    askNow(false);
  }
  if (h >= CFG.firstHour && prop('SLEEP_ASK_DAY') !== day) {   // Life OS: morning sleep ask
    setProp('SLEEP_ASK_DAY', day);
    askSleep();
  }
  if (nowMin >= toMin(CFG.planAt) && prop('PLAN_PROMPT_DAY') !== day) {
    setProp('PLAN_PROMPT_DAY', day);
    sendPlanPrompt();
  }
  if (Number(fmt(now, 'u')) === CFG.reviewDay && nowMin >= toMin(CFG.reviewAt)
      && prop('REVIEW_DAY') !== day) {
    setProp('REVIEW_DAY', day);
    sendReview();
  }
}

const today = () => fmt(Date.now(), 'yyyy-MM-dd');
const listenUsedMs = () => (prop('LISTEN_DAY') === today() ? Number(prop('LISTEN_MS') || 0) : 0);
function addListenMs(ms) { const used = listenUsedMs(); setProp('LISTEN_DAY', today()); setProp('LISTEN_MS', used + ms); }
function listening() {
  return Number(prop('HOT_UNTIL') || 0) > Date.now() && listenUsedMs() < CFG.listenBudgetMin * 60000;
}
function hot(min) {                 // keep fast mode on for the next `min` minutes
  const until = Date.now() + min * 60000;
  if (until > Number(prop('HOT_UNTIL') || 0)) setProp('HOT_UNTIL', until);
}

// No stored offset: Telegram re-numbers updates after a week of silence, and a stored
// offset would then make the bot deaf forever. Fetch unconfirmed updates, then confirm.
// wait > 0: Telegram holds the request open until something arrives (long polling).
// Returns false when Telegram could not be reached, so fast mode stops instead of spinning.
function readTelegram(wait) {
  if (!prop('CHAT_ID')) return false;   // leave messages for getChatId()
  const r = tg('getUpdates', { timeout: wait || 0 });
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
    hot(CFG.listenAfterUseMin);      // you're active: answer the next tap or name fast
    if (q) onTap(q);
    else if (msg && msg.text) onText(msg.text.trim());
  } catch (err) {
    console.error(err);
    say('⚠️ ' + err);
  }
}

// ---------- asking and tapping ----------

function askNow(manual) {
  let end;
  if (manual) {
    end = Math.floor(Date.now() / 300000) * 300000;   // /log: up to now (5-min steps)
  } else {
    const e = new Date();
    e.setMinutes(0, 0, 0);                            // hourly: up to the top of the hour
    end = e.getTime();
  }
  let start = Number(prop('LAST_END')) || end - 3600000;
  let note = '';
  if (end - start > CFG.maxGapHours * 3600000) {
    start = end - 3600000;
    note = '\n(Older unlogged time skipped.)';
  }
  const list = eventsIn(start, end);
  start = coveredUntil(start, end, list);
  if (start >= end) {
    if (manual) say('✅ All logged up to ' + hhmm(start) + '.');
    return;
  }
  const old = prop('PING_MSG');
  if (old) tg('deleteMessage', { chat_id: prop('CHAT_ID'), message_id: Number(old) });
  const sm = Math.round(start / 60000), em = Math.round(end / 60000);
  const btn = c => ({ text: label(c), callback_data: ['L', c, sm, em].join('|') });
  const rows = [['F', 'S'], ['X', 'T'], ['D', 'K'], ['R', 'G']].map(r => r.map(btn));
  const last = prop('LAST_TIER');
  const extra = [];
  if (TIERS[last]) extra.push({ text: '↻ Same (' + TIERS[last].name + ')', callback_data: ['L', last, sm, em].join('|') });
  extra.push({ text: '⏭ Skip', callback_data: ['skip', sm, em].join('|') });
  rows.push(extra);
  const planned = planTitle(start, end, list);
  const r = say('What was ' + hhmm(start) + ' → ' + hhmm(end) + '?'
    + (planned ? '\n📋 Planned: ' + planned : '') + note,
    { reply_markup: { inline_keyboard: rows } });
  if (r.ok) setProp('PING_MSG', r.result.message_id);
  hot(CFG.listenAfterAskMin);
}

function onTap(q) {
  tg('answerCallbackQuery', { callback_query_id: q.id });
  const p = q.data.split('|');
  if (p[0] === 'SL') return onSleepTap(q, p);         // Life OS: "same sleep as last"
  const sm = Number(p[p.length - 2]) * 60000, em = Number(p[p.length - 1]) * 60000;
  const edit = text => tg('editMessageText', { chat_id: q.message.chat.id, message_id: q.message.message_id, text: text });
  if (String(q.message.message_id) === prop('PING_MSG')) delProp('PING_MSG');
  if (p[0] === 'skip') {
    if (em > Number(prop('LAST_END') || 0)) setProp('LAST_END', em);
    return edit('⏭ Skipped ' + hhmm(sm) + '–' + hhmm(em));
  }
  const code = p[1];
  if (!TIERS[code]) return;
  const list = eventsIn(sm, em);                      // one Calendar read for the whole tap
  const start = coveredUntil(sm, em, list);          // never double-log a covered stretch
  if (start >= em) return edit('✅ Already logged up to ' + hhmm(em) + '.');
  const title = planTitle(start, em, list) || TIERS[code].name;
  edit('✅ ' + label(code) + '  ' + hhmm(start) + '–' + hhmm(em) + '  "' + title + '"\nReply with a name to rename it.');
  let ev;
  try {
    ev = createBlock(code, title, start, em, list);  // the slow part runs after you see ✅
  } catch (err) {
    return edit('⚠️ Not saved: ' + err + '\nTap /log to try again.');
  }
  if (em > Number(prop('LAST_END') || 0)) setProp('LAST_END', em);
  setProp('LAST_TIER', code);
  setProp('PENDING_EVENT', ev.getId());
  setProp('PENDING_AT', Date.now());
}

// ---------- typed messages ----------

function onText(text) {
  const cmd = text.split(/\s/)[0].toLowerCase();
  if (cmd === '/ping') return say('pong');
  if (cmd === '/review') return sendReview();
  if (cmd === '/log') return askNow(true);
  if (cmd === '/plan') return savePlan(text);
  if (cmd === '/help' || cmd === '/start') return say(HELP);
  const life = lifeCommand(cmd, text);                // Life OS: /sleep /lift /run /med /weight
  if (life) return say(life);
  if (customLog(text)) return;
  if (/^[FSXTDKRG]\s+\d/i.test(text)) return say('⚠️ Could not read that. Try: S 18:00-18:30 bot revision');
  if (isSleepPair(text)) return say(logSleep(text, 'bot'));  // bare "23:40 6:50" = sleep
  renamePending(text);
}

function renamePending(text) {
  const id = prop('PENDING_EVENT');
  const fresh = id && Date.now() - Number(prop('PENDING_AT')) < CFG.nameWindowMin * 60000;
  const ev = fresh ? cal().getEventById(id) : null;
  if (!ev) return say('No block is waiting for a name (names work within '
    + CFG.nameWindowMin + ' min of a tap).\nTo log with a name: F 14:00-15:30 md revision\n/help for more.');
  ev.setTitle(text);
  delProp('PENDING_EVENT');
  say('📝 Named "' + text + '"');
}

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

// "F 14:00-15:30 md revision" | "K 2pm-3pm" | "T 21:00 youtube" (21:00 until now)
function customLog(text) {
  const re = new RegExp('^([FSXTDKRG])\\s+' + TIME_RE + '(?:\\s*[-–—]\\s*' + TIME_RE + ')?(?:\\s+(.*))?$', 'i');
  const m = text.match(re);
  if (!m) return false;
  const code = m[1].toUpperCase();
  const now = Date.now(), base = new Date(now);
  let s = parseTime(m[2], base);
  let e = m[3] ? parseTime(m[3], base) : Math.floor(now / 60000) * 60000;
  if (s === null || e === null) { say('⚠️ Could not read that time. Example: F 14:00-15:30 md revision'); return true; }
  if (s > now) { s -= DAY; if (m[3]) e -= DAY; }     // a start later than now means yesterday
  if (e <= s) e += DAY;                              // crosses midnight
  if (e > now + 60000) { say('⚠️ That block ends in the future. Log it after it happens.'); return true; }
  if (e - s > 12 * 3600000) { say('⚠️ That is over 12 hours. Check the times (am/pm?).'); return true; }
  const list = eventsIn(s, e);
  const title = (m[4] || '').trim() || planTitle(s, e, list) || TIERS[code].name;
  const clash = list.filter(x => !isPlan(x)).length;
  createBlock(code, title, s, e, list);
  if (e > Number(prop('LAST_END') || 0)) { setProp('LAST_END', e); setProp('LAST_TIER', code); }
  delProp('PENDING_EVENT');           // the name was given here; don't rename an older block
  const when = fmt(s, 'yyyy-MM-dd') === fmt(now, 'yyyy-MM-dd') ? '' : ' (' + fmt(s, 'EEE d MMM') + ')';
  say('✅ ' + label(code) + '  ' + hhmm(s) + '–' + hhmm(e) + when + '  "' + title + '"'
    + (clash ? '\n⚠️ Overlaps ' + clash + ' logged block(s). Delete the wrong one in Calendar.' : ''));
  return true;
}

// ---------- planning ----------

function plansIn(s, e, list) { return pick(s, e, list).filter(isPlan); }

function planTitle(s, e, list) {
  const names = [];
  plansIn(s, e, list).forEach(ev => {
    const t = ev.getTitle();
    if (t && names.indexOf(t) < 0) names.push(t);
  });
  return names.join(' / ');
}

// A real block replaces the plan under it; the uncovered part of the plan stays.
function settlePlans(s, e, list) {
  plansIn(s, e, list).forEach(ev => {
    const ps = ev.getStartTime().getTime(), pe = ev.getEndTime().getTime();
    const keep = [s > ps ? [ps, s] : null, e < pe ? [e, pe] : null]
      .filter(r => r && r[1] - r[0] >= 600000);      // drop leftovers under 10 min
    if (!keep.length) return ev.deleteEvent();
    ev.setTime(new Date(keep[0][0]), new Date(keep[0][1]));
    if (keep[1]) cal().createEvent(ev.getTitle(), new Date(keep[1][0]), new Date(keep[1][1])).setColor(PLAN_COLOR);
  });
}

function sendPlanPrompt() {
  say('🗓 Plan tomorrow. Send ONE message, one block per line:\n\n/plan\n05:30-06:30 run\n09:00-12:00 exam\n23:00-05:00 sleep');
}

function savePlan(text) {
  const rows = text.split('\n');
  const lines = rows.slice(1).map(l => l.trim()).filter(Boolean);
  if (!lines.length) return sendPlanPrompt();
  const day = new Date();
  const hourNow = Number(fmt(Date.now(), 'H'));
  if (!/today/i.test(rows[0]) && hourNow >= 4) day.setDate(day.getDate() + 1);  // after midnight, "tomorrow" is today
  day.setHours(0, 0, 0, 0);
  const from = day.getTime(), to = from + DAY;
  plansIn(from, to).forEach(ev => {                  // re-sending replaces that day's plan
    const st = ev.getStartTime().getTime();
    if (st >= from && st < to) ev.deleteEvent();
  });
  const re = new RegExp('^' + TIME_RE + '\\s*[-–—]\\s*' + TIME_RE + '\\s*(.*)$', 'i');
  let ok = 0;
  const bad = [];
  lines.forEach(l => {
    const m = l.match(re);
    const s = m ? parseTime(m[1], day) : null;
    let e = m ? parseTime(m[2], day) : null;
    if (s === null || e === null) return bad.push(l);
    if (e <= s) e += DAY;
    cal().createEvent(m[3].trim() || 'planned', new Date(s), new Date(e)).setColor(PLAN_COLOR);
    ok++;
  });
  say('🗓 Planned ' + ok + ' block(s) for ' + fmt(from, 'EEE d MMM') + '.'
    + (bad.length ? '\n⚠️ Could not read:\n' + bad.join('\n') : ''));
}

// ---------- weekly review ----------

function sendReview() {
  const end = Date.now(), start = end - 7 * DAY;
  const evs = eventsIn(start, end).filter(ev => !isPlan(ev)).map(ev => ({
    code: tierOf(ev),
    s: Math.max(ev.getStartTime().getTime(), start),
    e: Math.min(ev.getEndTime().getTime(), end),
  })).filter(x => x.e > x.s).sort((a, b) => a.s - b.s);
  if (!evs.length) return say('No logged blocks in the last 7 days.');

  const hrs = x => (x.e - x.s) / 3600000;
  const tot = {}, perDay = {}, badHours = {};
  evs.forEach(x => {
    tot[x.code] = (tot[x.code] || 0) + hrs(x);
    const d = fmt(x.s, 'yyyy-MM-dd');
    const p = perDay[d] = perDay[d] || { name: fmt(x.s, 'EEE'), F: 0, G: 0, sleep: 0 };
    if (x.code === 'F') p.F += hrs(x);
    if (x.code === 'G') p.G += hrs(x);
    if (x.code === 'R' && hrs(x) >= 3) p.sleep += hrs(x);
    if (x.code === 'D' || x.code === 'K') {
      for (let t = x.s; t < x.e; t += 3600000) {
        const h = fmt(t, 'HH') + ':00';
        badHours[h] = (badHours[h] || 0) + 1;
      }
    }
  });

  // domino: what came right before (within 15 min), ignoring blocks of the same kind
  const before = targets => {
    const c = {};
    evs.forEach((x, i) => {
      const prev = evs[i - 1];
      if (!prev || targets.indexOf(x.code) < 0 || targets.indexOf(prev.code) >= 0) return;
      if (x.s - prev.e > 900000) return;
      c[prev.code] = (c[prev.code] || 0) + 1;
    });
    return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([k, n]) => label(k) + ' ×' + n).join(', ') || 'not enough data';
  };

  const days = Object.keys(perDay).sort().map(k => perDay[k]);
  const sum = k => days.reduce((a, d) => a + d[k], 0);
  const sleepDays = days.filter(d => d.sleep > 0);
  const total = Object.values(tot).reduce((a, b) => a + b, 0);
  const codes = Object.keys(TIERS).concat(tot['?'] ? ['?'] : []);
  const weak = Object.entries(badHours).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const lines = [
    '📊 Last 7 days',
    codes.map(c => label(c) + '  ' + (tot[c] || 0).toFixed(1) + 'h').join('\n'),
    '',
    'Flow by day: ' + days.map(d => d.name + ' ' + d.F.toFixed(1) + (d.F >= CFG.flowTarget ? '✓' : '')).join(' · '),
    'Flow avg: ' + (sum('F') / 7).toFixed(1) + 'h/day (target ' + CFG.flowTarget + ')',
    'Training: ' + days.filter(d => d.G >= CFG.trainTarget).length + ' of 7 days hit ' + CFG.trainTarget + 'h',
    'Sleep: ' + (sleepDays.length ? (sum('sleep') / sleepDays.length).toFixed(1) + 'h avg' : 'no sleep blocks ≥3h')
      + ' (min ' + CFG.sleepMin + ')',
    '',
    'Drainer/Brain-killer usually follows: ' + before(['D', 'K']),
    'Flow usually follows: ' + before(['F']),
    'Weak hours: ' + (weak.map(([h, n]) => h + ' ×' + n).join(', ') || 'none'),
    'Logged: ' + Math.round(total / 168 * 100) + '% of the week',
  ];
  say(lines.join('\n'));
}

// ---------- setup (run from the editor) ----------

function install() {                // run once after pasting this file
  console.log('Webhook removed: ' + JSON.stringify(tg('deleteWebhook', {})));
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('poll').timeBased().everyMinutes(1).create();
  ['LAST_UPDATE', 'WEBAPP_URL'].forEach(delProp);   // v1 leftovers
  console.log('Calendar: ' + cal().getName());
  console.log('Done. One trigger: poll, every minute. Time zone: ' + tz());
}

function getChatId() {              // run once, after sending your own bot a message
  const r = tg('getUpdates', {});
  const u = (r.result || []).slice().reverse().find(x => x.message);
  if (!u) return console.log('No message found. Send your bot (not BotFather) a message, then run this again.');
  setProp('CHAT_ID', u.message.chat.id);
  console.log('CHAT_ID saved.');
}

function checkSetup() {
  console.log('BOT_TOKEN set: ' + !!prop('BOT_TOKEN'));
  console.log('CHAT_ID set: ' + !!prop('CHAT_ID'));
  console.log('Time zone: ' + tz() + ' (should be Asia/Kolkata)');
  console.log('Triggers: ' + (ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction()).join(', ') || 'none')
    + ' (should be just: poll)');
  console.log('Webhook: ' + JSON.stringify(tg('getWebhookInfo', {})) + ' (url should be empty)');
  console.log('Calendar: ' + cal().getName());
  console.log('Fast mode used today: ' + Math.round(listenUsedMs() / 60000) + ' of ' + CFG.listenBudgetMin + ' min');
  console.log('Test: ' + JSON.stringify(say('✅ Test message from your script')));
}

// v1 trigger names. They do nothing now; install() deletes those old triggers.
function ping() {}
function planPrompt() {}
function weeklyReview() {}