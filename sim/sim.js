#!/usr/bin/env node
/**
 * Simulator for both Apps Script projects. Runs the real code inside a fake Apps Script
 * world (Calendar, Sheets, Telegram, Script Properties, clock) and checks behaviour.
 *
 *   TZ=Asia/Kolkata node sim/sim.js                      both projects
 *   TZ=Asia/Kolkata node sim/sim.js timelog              Time Log calendar bot only
 *   TZ=Asia/Kolkata node sim/sim.js backend              Life OS only
 *   TZ=Asia/Kolkata node sim/sim.js timelog x/Code.js    x/Code.js in place of timelog/Code.js
 *
 * Like Apps Script, all .js files of one project share one global scope; the two projects
 * never share anything. No network, no Google account. Each scenario starts clean.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RealDate = Date;
if (new RealDate(2026, 0, 1).getTimezoneOffset() !== -330) {
  console.error('Run with TZ=Asia/Kolkata (the script time zone). Current offset: '
    + new RealDate(2026, 0, 1).getTimezoneOffset());
  process.exit(2);
}

const ROOT = path.join(__dirname, '..');
const PROJECTS = ['timelog', 'backend'];
const args = process.argv.slice(2);
const override = args.filter(a => /\.js$/.test(a)).map(a => path.resolve(a))[0] || null;
const picked = args.filter(a => PROJECTS.indexOf(a) >= 0);
const RUN = picked.length ? picked : PROJECTS;

// Files load alphabetically. Files must not use each other at load time, so the order
// should not matter; LOAD_ORDER=reverse checks that.
function loadSources(project) {
  const dir = path.join(ROOT, project);
  let names = fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort((a, b) => (a < b ? -1 : 1));
  if (process.env.LOAD_ORDER === 'reverse') names = names.reverse();
  return names.map(n => ({ name: n,
    code: fs.readFileSync(override && n === path.basename(override) ? override : path.join(dir, n), 'utf8') }));
}
let SOURCES = [];
const CHAT = '111';

// ---------- the fake world ----------

function at(s) {                       // '2026-12-10 16:00' -> epoch ms, local (IST)
  const m = s.match(/^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)$/);
  return new RealDate(+m[1], m[2] - 1, +m[3], +m[4], +m[5]).getTime();
}

function makeWorld(nowStr, props) {
  const w = { now: at(nowStr), props: Object.assign({ BOT_TOKEN: 'x', CHAT_ID: CHAT }, props || {}),
    events: [], sent: [], updates: [], nextId: 1, nextMsg: 100, nextUpd: 1 };

  class FakeDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(w.now); }
    static now() { return w.now; }
  }

  function makeEvent(title, s, e, opts) {
    const ev = { id: 'ev' + w.nextId++, title, s: s.getTime(), e: e.getTime(),
      desc: (opts && opts.description) || '', color: '', deleted: false };
    const api = {
      getId: () => ev.id, getTitle: () => ev.title, setTitle: t => { ev.title = t; return api; },
      getStartTime: () => new FakeDate(ev.s), getEndTime: () => new FakeDate(ev.e),
      setTime: (a, b) => { ev.s = a.getTime(); ev.e = b.getTime(); return api; },
      getColor: () => ev.color, setColor: c => { ev.color = String(c); return api; },
      getDescription: () => ev.desc,
      deleteEvent: () => { ev.deleted = true; },
      _raw: ev,
    };
    w.events.push(api);
    return api;
  }
  const live = () => w.events.filter(x => !x._raw.deleted);
  const calendar = {
    getId: () => 'cal1', getName: () => 'Time Log',
    createEvent: makeEvent,
    getEvents: (a, b) => live().filter(x => x._raw.s < b.getTime() && x._raw.e > a.getTime())
      .sort((x, y) => x._raw.s - y._raw.s),
    getEventById: id => live().find(x => x._raw.id === id) || null,
  };

  function telegram(method, body) {
    w.sent.push({ method, body });
    if (method === 'getUpdates') {
      if (body.offset) w.updates = w.updates.filter(u => u.update_id >= body.offset);
      const out = w.updates.slice();
      if (!out.length && body.timeout) w.now += body.timeout * 1000;  // long poll waits
      return { ok: true, result: out };
    }
    if (method === 'sendMessage') return { ok: true, result: { message_id: w.nextMsg++ } };
    return { ok: true, result: true };
  }

  const pad = n => String(n).padStart(2, '0');
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function formatDate(d, tz, p) {
    const t = new RealDate(d.getTime());
    return p.replace(/yyyy|MMM|MM|dd|EEE|HH|H|mm|u|d/g, k => ({
      yyyy: t.getFullYear(), MMM: MONTHS[t.getMonth()], MM: pad(t.getMonth() + 1), dd: pad(t.getDate()),
      EEE: DAYS[t.getDay()], HH: pad(t.getHours()), H: t.getHours(), mm: pad(t.getMinutes()),
      u: t.getDay() || 7, d: t.getDate(),
    })[k]);
  }

  // Sheets: like the real thing, a cell not formatted as text turns '2026-12-10' or '06:50' into a Date.
  w.sheets = {};
  function makeSheet(name) {
    const rows = [], fmtCol = {};
    const conv = (x, col) => {
      if (fmtCol[col] === '@' || typeof x !== 'string') return x;
      let m = x.match(/^(\d{4})-(\d\d)-(\d\d)$/);
      if (m) return new FakeDate(+m[1], m[2] - 1, +m[3]);
      m = x.match(/^(\d{1,2}):(\d\d)$/);
      if (m) return new FakeDate(1899, 11, 30, +m[1], +m[2]);
      return x;
    };
    const sh = {
      getName: () => name, getMaxRows: () => 1000, setFrozenRows() {},
      getRange: (r, c, nr, nc) => ({
        setNumberFormat: f => { for (let i = 0; i < (nc || 1); i++) fmtCol[c + i] = f; },
        setValues: v => v.forEach((row, i) => { rows[r - 1 + i] = rows[r - 1 + i] || []; row.forEach((x, j) => { rows[r - 1 + i][c - 1 + j] = x; }); }),
        setValue: x => { rows[r - 1][c - 1] = conv(x, c); },
      }),
      appendRow: row => { rows.push(row.map((x, j) => conv(x, j + 1))); },
      getDataRange: () => ({ getValues: () => {
        const width = rows.reduce((a, r) => Math.max(a, r.length), 0);
        return rows.map(r => Array.from({ length: width }, (_, j) => (r[j] === undefined ? '' : r[j])));
      } }),
      deleteRow: r => { rows.splice(r - 1, 1); },
      _rows: rows,
    };
    return (w.sheets[name] = sh);
  }
  w.ssCreated = 0;
  const spreadsheet = { getId: () => 'ss1', getUrl: () => 'https://sheets/ss1',
    getSheetByName: n => w.sheets[n] || null, insertSheet: makeSheet };
  const SpreadsheetApp = {
    openById: id => { if (id !== 'ss1') throw new Error('not found'); return spreadsheet; },
    create: () => { w.ssCreated++; return spreadsheet; },
  };

  const store = {
    getProperty: k => (k in w.props ? w.props[k] : null),
    setProperty: (k, v) => { w.props[k] = String(v); },
    deleteProperty: k => { delete w.props[k]; },
  };
  w.logs = [];
  let uuid = 0;
  const ctx = {
    Date: FakeDate, console: { log: s => w.logs.push(String(s)), error: e => w.errors.push(String(e)) },
    JSON, Math, Object, Number, String, RegExp, Array,
    PropertiesService: { getScriptProperties: () => store },
    CacheService: { getScriptCache: () => ({
      get: k => (k in w.cache ? w.cache[k] : null),
      put: (k, v) => { if (String(v).length > 100000) throw new Error('Argument too large'); w.cache[k] = String(v); },
      remove: k => { delete w.cache[k]; },
    }) },
    SpreadsheetApp,
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: s => ({ setMimeType: () => ({ getContent: () => s }) }),
    },
    CalendarApp: { getCalendarById: () => calendar, getCalendarsByName: () => [calendar], createCalendar: () => calendar },
    UrlFetchApp: { fetch: (url, o) => {
      if (/chat\/completions/.test(url)) {           // fake AI service: scenarios script its replies
        const body = JSON.parse(o.payload);
        w.aiCalls.push({ url, auth: o.headers && o.headers.Authorization, body });
        const scripted = w.aiReplies.shift();
        if (!scripted) return { getResponseCode: () => 500, getContentText: () => 'no scripted reply' };
        const next = typeof scripted === 'function' ? scripted(body) : scripted;
        if (next.status) return { getResponseCode: () => next.status, getContentText: () => next.text || '' };
        const message = next;
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ choices: [{ message }] }) };
      }
      const r = telegram(url.split('/').pop(), JSON.parse(o.payload));
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(r) };
    } },
    Utilities: { formatDate, sleep: () => {}, getUuid: () => 'aaaaaaaa-bbbb-cccc-dddd-' + String(++uuid).padStart(12, '0') },
    Session: { getScriptTimeZone: () => 'Asia/Kolkata' },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ScriptApp: {
      AuthMode: { FULL: 'FULL' }, requireAllScopes: () => { w.scopesAsked = true; },
      getProjectTriggers: () => w.triggers.map(t => ({ getHandlerFunction: () => t.fn, _t: t })),
      deleteTrigger: x => { w.triggers = w.triggers.filter(t => t !== x._t); },
      newTrigger: fn => ({ timeBased: () => ({ everyMinutes: n => ({ create: () => { w.triggers.push({ fn: fn, every: n }); } }) }) }),
    },
  };
  w.errors = []; w.triggers = []; w.aiCalls = []; w.aiReplies = []; w.cache = {};
  vm.createContext(ctx);
  SOURCES.forEach(s => vm.runInContext(s.code, ctx, { filename: s.name }));

  // helpers for scenarios
  w.ctx = ctx;
  w.run = expr => vm.runInContext(expr, ctx);
  w.setNow = s => { w.now = at(s); };
  w.text = t => w.updates.push({ update_id: w.nextUpd++, message: { chat: { id: +CHAT }, text: t } });
  w.textFrom = (chat, t) => w.updates.push({ update_id: w.nextUpd++, message: { chat: { id: chat }, text: t } });
  w.tap = (data, msgId) => w.updates.push({ update_id: w.nextUpd++,
    callback_query: { id: 'q' + w.nextUpd, data, message: { message_id: msgId || 1, chat: { id: +CHAT } } } });
  w.poll = () => { const n = w.sent.length; ctx.poll(); return w.sent.slice(n); };
  w.replies = list => list.filter(c => c.method === 'sendMessage' || c.method === 'editMessageText')
    .map(c => c.body.text);
  w.live = () => live().map(x => x._raw);
  w.addEvent = (title, s, e, color, desc) => {
    const ev = makeEvent(title, new FakeDate(at(s)), new FakeDate(at(e)), { description: desc || '' });
    if (color !== undefined) ev.setColor(color);
    return ev._raw;
  };
  w.rows = name => (w.sheets[name] ? w.run('strip(readRows(' + JSON.stringify(name) + '))') : []);
  w.say = t => { w.text(t); return w.replies(w.poll()).join('\n'); };
  w.api = body => JSON.parse(ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).getContent());
  return w;
}

// A Life OS world where setupLifeOS() has run (Sheets authorized, API_SECRET set).
function lifeWorld(nowStr, props) {
  const w = makeWorld(nowStr, Object.assign({ SLEEP_ASK_DAY: nowStr.slice(0, 10) }, props || {}));
  w.ctx.setupLifeOS();
  return w;
}

// ---------- tiny test runner ----------

const groups = { timelog: [], backend: [] };
let group = 'timelog';
const project = p => { group = p; };            // following scenarios belong to project p
function scenario(name, fn) { groups[group].push([name, fn]); }
function ok(cond, msg) { if (!cond) throw new Error(msg); }
function eq(a, b, msg) { if (a !== b) throw new Error(msg + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
const hm = ms => { const d = new RealDate(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const has = (list, re) => list.some(t => re.test(t));

// ---------- scenarios ----------

scenario('parseTime accepts 14:00, 14.00, 1400, 2pm, 2:30pm, 12am; rejects 13pm, 25:00', () => {
  const w = makeWorld('2026-12-10 16:00');
  const base = at('2026-12-10 00:00');
  const p = s => { const v = w.ctx.parseTime(s, new w.ctx.Date(base)); return v === null ? null : hm(v); };
  eq(p('14:00'), '14:00', '14:00'); eq(p('14.00'), '14:00', '14.00'); eq(p('1400'), '14:00', '1400');
  eq(p('2pm'), '14:00', '2pm'); eq(p('2:30pm'), '14:30', '2:30pm'); eq(p('12am'), '00:00', '12am');
  eq(p('13pm'), null, '13pm'); eq(p('25:00'), null, '25:00');
});

scenario('tierOf: colour is the data (Sage = Fixed, Peacock = plan, default+code, unknown colour = ?)', () => {
  const w = makeWorld('2026-12-10 16:00');
  const tier = raw => w.ctx.tierOf(w.ctx.CalendarApp.getCalendarById().getEventById(raw.id));
  eq(tier(w.addEvent('a', '2026-12-10 09:00', '2026-12-10 10:00', '3')), 'F', 'Grape');
  eq(tier(w.addEvent('b', '2026-12-10 09:00', '2026-12-10 10:00', '2')), 'X', 'Sage');
  eq(tier(w.addEvent('c', '2026-12-10 09:00', '2026-12-10 10:00', '7')), null, 'Peacock');
  eq(tier(w.addEvent('d', '2026-12-10 09:00', '2026-12-10 10:00', '', 'K')), 'K', 'default colour + code');
  eq(tier(w.addEvent('e', '2026-12-10 09:00', '2026-12-10 10:00', '', '')), null, 'default colour, no code');
  eq(tier(w.addEvent('f', '2026-12-10 09:00', '2026-12-10 10:00', '4')), '?', 'Flamingo');
});

scenario('custom entry "F 14:00-15:30 md revision" logs a Grape block and replies', () => {
  const w = makeWorld('2026-12-10 16:00');
  w.text('F 14:00-15:30 md revision');
  const r = w.replies(w.poll());
  const ev = w.live()[0];
  ok(ev, 'no event created');
  eq(ev.title, 'md revision', 'title'); eq(ev.color, '3', 'colour'); eq(ev.desc, 'F', 'description');
  eq(hm(ev.s) + '-' + hm(ev.e), '14:00-15:30', 'times');
  ok(has(r, /✅ .*Flow\s+14:00–15:30\s+"md revision"/), 'reply: ' + r);
  eq(Number(w.props.LAST_END), at('2026-12-10 15:30'), 'LAST_END');
});

scenario('"T 21:00 youtube" logs from 21:00 until now', () => {
  const w = makeWorld('2026-12-10 22:07');
  w.text('T 21:00 youtube');
  w.poll();
  const ev = w.live()[0];
  eq(hm(ev.s) + '-' + hm(ev.e), '21:00-22:07', 'times'); eq(ev.color, '5', 'Banana');
});

scenario('"R 23:00-5:00" in the morning logs last night, and the reply names the date', () => {
  const w = makeWorld('2026-12-10 07:00');
  w.text('R 23:00-5:00');
  const r = w.replies(w.poll());
  const ev = w.live()[0];
  eq(ev.s, at('2026-12-09 23:00'), 'start yesterday'); eq(ev.e, at('2026-12-10 05:00'), 'end today');
  ok(has(r, /\(Wed 9 Dec\)/), 'date note missing: ' + r);
});

scenario('a block ending in the future is refused with a reply, nothing created', () => {
  const w = makeWorld('2026-12-10 10:00');
  w.text('F 9:00-11:00');
  const r = w.replies(w.poll());
  eq(w.live().length, 0, 'events'); ok(has(r, /ends in the future/), 'reply: ' + r);
});

scenario('a malformed tier line gets the format hint, not the naming fallback', () => {
  const w = makeWorld('2026-12-10 10:00');
  w.text('S 18:00-99');
  const r = w.replies(w.poll());
  ok(has(r, /Could not read that/), 'reply: ' + r);
  ok(!has(r, /No block is waiting/), 'fell through to naming');
});

scenario('overlapping custom entries warn but delete nothing', () => {
  const w = makeWorld('2026-12-10 16:00');
  w.text('F 14:00-15:00'); w.poll();
  w.text('K 14:30-15:30');
  const r = w.replies(w.poll());
  eq(w.live().length, 2, 'both blocks kept'); ok(has(r, /Overlaps 1 logged block/), 'reply: ' + r);
});

scenario('hourly ask: once per hour, gap from LAST_END, buttons under 64 bytes', () => {
  const w = makeWorld('2026-12-10 10:02', { LAST_END: String(at('2026-12-10 09:00')), LAST_TIER: 'F' });
  const out = w.poll();
  const ask = out.find(c => c.method === 'sendMessage');
  ok(ask, 'no ask sent');
  ok(/09:00 → 10:00/.test(ask.body.text), 'ask text: ' + ask.body.text);
  const datas = ask.body.reply_markup.inline_keyboard.flat().map(b => b.callback_data);
  ok(datas.length === 10, 'expected 8 tiers + Same + Skip, got ' + datas.length);
  datas.forEach(d => ok(Buffer.byteLength(d) < 64, 'callback_data too long: ' + d));
  w.setNow('2026-12-10 10:30');
  ok(!w.poll().some(c => c.method === 'sendMessage'), 'asked twice in one hour');
});

scenario('no hourly ask outside the 5-23h window', () => {
  const w = makeWorld('2026-12-10 03:00', { LAST_END: String(at('2026-12-10 02:00')) });
  ok(!w.poll().some(c => c.method === 'sendMessage'), 'asked at 03:00');
});

scenario('tap logs the block; a second tap on the same stretch says already logged', () => {
  const w = makeWorld('2026-12-10 10:05', { ASKED_HOUR: '2026-12-10 10' });
  const sm = at('2026-12-10 09:00') / 60000, em = at('2026-12-10 10:00') / 60000;
  w.tap('L|S|' + sm + '|' + em);
  const r1 = w.replies(w.poll());
  eq(w.live().length, 1, 'events'); eq(w.live()[0].color, '1', 'Lavender');
  ok(has(r1, /✅ .*Shallow\s+09:00–10:00/), 'reply: ' + r1);
  eq(w.props.LAST_TIER, 'S', 'LAST_TIER');
  w.tap('L|K|' + sm + '|' + em);
  const r2 = w.replies(w.poll());
  eq(w.live().length, 1, 'double-logged'); ok(has(r2, /Already logged/), 'reply: ' + r2);
});

scenario('tap only fills the uncovered part of the gap', () => {
  const w = makeWorld('2026-12-10 11:05', { ASKED_HOUR: '2026-12-10 11' });
  w.addEvent('x', '2026-12-10 09:00', '2026-12-10 10:00', '3');
  w.tap('L|T|' + at('2026-12-10 09:00') / 60000 + '|' + at('2026-12-10 11:00') / 60000);
  w.poll();
  const ev = w.live().find(e => e.color === '5');
  eq(hm(ev.s) + '-' + hm(ev.e), '10:00-11:00', 'filled part');
});

scenario('skip moves LAST_END without creating a block', () => {
  const w = makeWorld('2026-12-10 10:05', { ASKED_HOUR: '2026-12-10 10' });
  w.tap('skip|' + at('2026-12-10 09:00') / 60000 + '|' + at('2026-12-10 10:00') / 60000);
  const r = w.replies(w.poll());
  eq(w.live().length, 0, 'events'); eq(Number(w.props.LAST_END), at('2026-12-10 10:00'), 'LAST_END');
  ok(has(r, /Skipped/), 'reply: ' + r);
});

scenario('plain text within 30 min of a tap renames it; after 30 min it explains', () => {
  const w = makeWorld('2026-12-10 10:05', { ASKED_HOUR: '2026-12-10 10' });
  w.tap('L|F|' + at('2026-12-10 09:00') / 60000 + '|' + at('2026-12-10 10:00') / 60000);
  w.poll();
  w.setNow('2026-12-10 10:20'); w.props.ASKED_HOUR = '2026-12-10 10';
  w.text('battery SOH notes');
  const r1 = w.replies(w.poll());
  eq(w.live()[0].title, 'battery SOH notes', 'renamed'); ok(has(r1, /Named/), 'reply: ' + r1);
  w.tap('L|S|' + at('2026-12-10 10:00') / 60000 + '|' + at('2026-12-10 10:15') / 60000);
  w.poll();
  w.setNow('2026-12-10 10:55');
  w.text('too late');
  const r2 = w.replies(w.poll());
  ok(has(r2, /No block is waiting/), 'reply: ' + r2);
});

scenario('/plan plans tomorrow; a real block takes the plan title and the rest of the plan stays', () => {
  const w = makeWorld('2026-12-10 20:00');
  w.text('/plan\n05:30-06:30 run\n09:00-12:00 exam');
  const r = w.replies(w.poll());
  ok(has(r, /Planned 2 block\(s\) for Fri 11 Dec/), 'reply: ' + r);
  const plans = w.live().filter(e => e.color === '7');
  eq(plans.length, 2, 'plan blocks');
  w.setNow('2026-12-11 07:00');
  w.text('G 05:30-06:00');
  w.poll();
  const real = w.live().find(e => e.color === '9');
  eq(real.title, 'run', 'took plan title');
  const runPlan = w.live().find(e => e.color === '7' && e.title === 'run');
  ok(runPlan && hm(runPlan.s) + '-' + hm(runPlan.e) === '06:00-06:30', 'leftover plan should be 06:00-06:30');
});

scenario('plan leftovers under 10 minutes are dropped', () => {
  const w = makeWorld('2026-12-11 07:00');
  w.addEvent('run', '2026-12-11 05:30', '2026-12-11 06:30', '7');
  w.text('G 05:30-06:25');
  w.poll();
  ok(!w.live().some(e => e.color === '7'), '5-minute plan leftover was kept');
});

scenario('/plan today replaces today\'s earlier plan', () => {
  const w = makeWorld('2026-12-10 08:00');
  w.text('/plan today\n10:00-11:00 a'); w.poll();
  w.text('/plan today\n12:00-13:00 b'); w.poll();
  const plans = w.live().filter(e => e.color === '7');
  eq(plans.length, 1, 'plans'); eq(plans[0].title, 'b', 'title');
});

scenario('nightly plan prompt at 22:30, once', () => {
  const w = makeWorld('2026-12-10 22:31', { ASKED_HOUR: '2026-12-10 22' });
  ok(has(w.replies(w.poll()), /Plan tomorrow/), 'no prompt');
  w.setNow('2026-12-10 22:50');
  ok(!has(w.replies(w.poll()), /Plan tomorrow/), 'prompted twice');
});

scenario('Sunday 21:00 review: hours per tier, flow by day, neutral wording', () => {
  const w = makeWorld('2026-12-13 21:05', { ASKED_HOUR: '2026-12-13 21' });   // a Sunday
  w.addEvent('deep', '2026-12-12 09:00', '2026-12-12 12:00', '3');
  w.addEvent('scroll', '2026-12-12 12:00', '2026-12-12 13:00', '11');
  w.addEvent('sleep', '2026-12-12 23:00', '2026-12-13 06:00', '8');
  w.addEvent('plan', '2026-12-13 15:00', '2026-12-13 16:00', '7');
  const r = w.replies(w.poll()).join('\n');
  ok(/📊 Last 7 days/.test(r), 'no review: ' + r);
  ok(/Flow\s+3\.0h/.test(r), 'flow hours: ' + r);
  ok(/Brain-killer\s+1\.0h/.test(r), 'K hours');
  ok(/Brain-killer usually follows: 🟣 Flow ×1/.test(r), 'domino line');
  ok(!/fail|bad|lazy|should/i.test(r), 'guilt wording in review');
});

scenario('messages from another chat are ignored', () => {
  const w = makeWorld('2026-12-10 16:00', { ASKED_HOUR: '2026-12-10 16' });
  w.textFrom(999, 'F 14:00-15:00');
  const out = w.poll();
  eq(w.live().length, 0, 'logged a stranger\'s message');
  ok(!out.some(c => c.method === 'sendMessage'), 'replied to stranger');
});

scenario('every command gets a reply (/ping, /help, /log, unknown text)', () => {
  const w = makeWorld('2026-12-10 16:00', { ASKED_HOUR: '2026-12-10 16', LAST_END: String(at('2026-12-10 16:00')) });
  ['/ping', '/help', '/log', 'hello there'].forEach(t => {
    w.text(t);
    ok(w.replies(w.poll()).length > 0, 'no reply to ' + t);
  });
});

scenario('a Calendar error during a tap is reported, not swallowed', () => {
  const w = makeWorld('2026-12-10 10:05', { ASKED_HOUR: '2026-12-10 10' });
  w.ctx.CalendarApp.getCalendarById().createEvent = () => { throw new Error('quota'); };
  w.tap('L|F|' + at('2026-12-10 09:00') / 60000 + '|' + at('2026-12-10 10:00') / 60000);
  const r = w.replies(w.poll());
  ok(has(r, /Not saved: Error: quota/), 'reply: ' + r);
  ok(!w.props.LAST_END, 'LAST_END moved although nothing was saved');
});

scenario('the calendar bot has no Life OS code: /lift is not a command here', () => {
  const w = makeWorld('2026-12-10 16:00', { ASKED_HOUR: '2026-12-10 16' });
  ok(w.run('typeof lifeCommand') === 'undefined' && w.run('typeof askSleep') === 'undefined', 'Life OS code loaded');
  ok(!/lift/.test(w.say('/help')), '/help mentions /lift');
  ok(/No block is waiting/.test(w.say('/lift bench 60x8x3')), '/lift handled');
});

// ---------- Life OS (separate project, separate Telegram bot) ----------
project('backend');

scenario('setup(): needs BOT_TOKEN, then a message; then saves chat, Sheet, secret, one 5-min trigger', () => {
  const w = makeWorld('2026-12-10 09:00', { BOT_TOKEN: '', CHAT_ID: '' });
  delete w.props.BOT_TOKEN; delete w.props.CHAT_ID;
  w.ctx.setup();
  ok(/Add BOT_TOKEN/.test(w.logs.join('\n')), 'no BOT_TOKEN hint');
  w.props.BOT_TOKEN = 'x';
  w.ctx.setup();
  ok(/No message found/.test(w.logs.join('\n')), 'no "message the bot" hint');
  eq(w.triggers.length, 0, 'trigger installed before chat known');
  w.text('hi');
  w.ctx.setup();
  eq(w.props.CHAT_ID, CHAT, 'CHAT_ID');
  ok(w.props.SHEET_ID && /^[0-9a-f]{64}$/.test(w.props.API_SECRET), 'Sheet or secret missing');
  eq(JSON.stringify(w.triggers), JSON.stringify([{ fn: 'poll', every: 5 }]), 'triggers');
  ok(has(w.sent.filter(c => c.method === 'sendMessage').map(c => c.body.text), /Life OS bot is set up/), 'no test message');
  ok(w.sent.some(c => c.method === 'deleteWebhook'), 'webhook not removed');
});

scenario('setup() reuses a SHEET_ID copied from the old project', () => {
  const w = makeWorld('2026-12-10 09:00', { SHEET_ID: 'ss1' });
  w.ctx.setup();
  eq(w.ssCreated, 0, 'created a new spreadsheet');
});

scenario('Life OS bot: /ping, /help, unknown text all get a reply; other chats are ignored', () => {
  const w = lifeWorld('2026-12-10 16:00');
  eq(w.say('/ping'), 'pong', '/ping');
  ok(/\/lift bench 60x8x3/.test(w.say('/help')), '/help');
  ok(/Not sure what that is/.test(w.say('hello')), 'unknown text');
  w.textFrom(999, '/weight 70');
  ok(!w.poll().some(c => c.method === 'sendMessage'), 'replied to a stranger');
  eq(w.rows('Weight').length, 0, 'logged a stranger\'s message');
});

scenario('sleep is the only Life OS log that touches the calendar', () => {
  const w = lifeWorld('2026-12-10 07:30');
  ['/lift bench 60x8x3', '/run 5 30', '/med 10', '/weight 70'].forEach(w.say);
  eq(w.events.length, 0, 'calendar events created');
  ok(w.run('typeof cal') === 'undefined', 'calendar code loaded');
});

scenario('setupLifeOS: one spreadsheet, all tabs, default settings, API_SECRET never printed', () => {
  const w = makeWorld('2026-12-10 09:00');
  w.ctx.setupLifeOS();
  w.ctx.setupLifeOS();                                  // running it twice changes nothing
  eq(w.ssCreated, 1, 'spreadsheets created');
  ['Sleep', 'Workout', 'Run', 'Meditation', 'Weight', 'Settings'].forEach(t => ok(w.sheets[t], 'missing tab ' + t));
  const st = w.rows('Settings');
  eq(st.length, 6, 'settings rows');
  eq(st.find(r => r.key === 'codename').value, 'NIGHTJAR', 'codename');
  ok(/^[0-9a-f]{64}$/.test(w.props.API_SECRET), 'API_SECRET: ' + w.props.API_SECRET);
  ok(!w.logs.some(l => l.indexOf(w.props.API_SECRET) >= 0), 'secret printed in log');
});

scenario('/sleep 23:40 6:50 logs one row with text date/times; re-sending replaces it', () => {
  const w = lifeWorld('2026-12-10 07:30');
  const r = w.say('/sleep 23:40 6:50');
  ok(/😴 Sleep 23:40 → 06:50 = 7\.2 h ✓\s+\(target 7–9 h\)/.test(r), 'reply: ' + r);
  let rows = w.rows('Sleep');
  eq(rows.length, 1, 'rows');
  eq(rows[0].date, '2026-12-10', 'date stays text'); eq(rows[0].bed, '23:40', 'bed stays text');
  eq(rows[0].hours, 7.17, 'hours'); eq(rows[0].source, 'bot', 'source');
  ok(/Replaced/.test(w.say('/sleep 0:30 6:45')), 'no replace note');
  rows = w.rows('Sleep');
  eq(rows.length, 1, 'rows after re-send'); eq(rows[0].bed, '00:30', 'new bed');
});

scenario('a bare "23:40 6:50" logs sleep', () => {
  const w = lifeWorld('2026-12-10 07:05');
  ok(/😴 Sleep/.test(w.say('23:40 6:50')), 'no sleep reply');
  eq(w.rows('Sleep').length, 1, 'sleep rows');
});

scenario('sleep: wake time later than now means last night; nonsense hours refused', () => {
  const w = lifeWorld('2026-12-10 05:30');
  const r = w.say('/sleep 23:40 6:50');
  eq(w.rows('Sleep')[0].date, '2026-12-09', 'date'); ok(/\(Wed 9 Dec\)/.test(r), 'date note: ' + r);
  ok(/does not look right/.test(w.say('/sleep 1:00 1:10')), '10-minute sleep accepted');
  ok(/e\.g\. \/sleep 23:40 6:50/.test(w.say('/sleep')), 'empty /sleep gave no example');
  eq(w.rows('Sleep').length, 1, 'bad entries were saved');
});

scenario('morning sleep ask: once a day from 05:00, "same as last" button, skipped if logged or not set up', () => {
  const none = makeWorld('2026-12-10 05:01', { SLEEP_LAST: '23:40|06:50' });
  ok(!none.poll().some(c => c.method === 'sendMessage'), 'asked before setupLifeOS');
  const w = lifeWorld('2026-12-10 05:01', { SLEEP_ASK_DAY: '', SLEEP_LAST: '23:40|06:50' });
  const ask = w.poll().find(c => c.method === 'sendMessage' && /Bed → wake/.test(c.body.text));
  ok(ask, 'no sleep ask');
  const btn = ask.body.reply_markup.inline_keyboard[0][0];
  eq(btn.callback_data, 'SL|2340|0650', 'button data'); ok(/23:40 → 06:50/.test(btn.text), 'button text');
  w.setNow('2026-12-10 09:00');
  ok(!w.poll().some(c => c.method === 'sendMessage' && /Bed → wake/.test(c.body.text)), 'asked twice');
  const done = lifeWorld('2026-12-11 04:50');
  done.setNow('2026-12-11 04:55'); done.say('23:00 4:30');
  done.props.SLEEP_ASK_DAY = ''; done.setNow('2026-12-11 05:02');
  ok(!done.poll().some(c => c.method === 'sendMessage' && /Bed → wake/.test(c.body.text)), 'asked although logged');
});

scenario('"same as last" tap logs after waking, removes the buttons; refuses before the wake time', () => {
  const early = lifeWorld('2026-12-10 05:30', { SLEEP_ASK_MSG: '77' });
  early.tap('SL|2340|0650', 77);
  ok(/has not happened yet/.test(early.replies(early.poll()).join('\n')), 'no refusal');
  eq(early.rows('Sleep').length, 0, 'logged too early');
  const w = lifeWorld('2026-12-10 07:10', { SLEEP_ASK_MSG: '77' });
  w.tap('SL|2340|0650', 77);
  const out = w.poll();
  eq(w.rows('Sleep')[0].source, 'tap', 'source');
  ok(out.some(c => c.method === 'editMessageReplyMarkup' && c.body.message_id === 77), 'buttons not removed');
  ok(!w.props.SLEEP_ASK_MSG, 'SLEEP_ASK_MSG kept');
});

scenario('/lift: several exercises, volume, Epley e1RM, bodyweight, PR, bad items reported', () => {
  const w = lifeWorld('2026-12-10 18:00');
  const r1 = w.say('/lift bench 60x8x3, squat 80x5x5, pullup bwx10x3, curls heavy');
  const rows = w.rows('Workout');
  eq(rows.length, 3, 'rows');
  eq(rows[0].volume, 1440, 'bench volume'); eq(rows[0].e1rm, 76, 'bench e1RM');
  eq(rows[1].e1rm, 93.3, 'squat e1RM'); eq(rows[2].kg, 0, 'bodyweight kg');
  ok(/first log/.test(r1) && /Skipped: curls heavy/.test(r1), 'reply: ' + r1);
  ok(/bench 65×8×3 .*🏆 PR/.test(w.say('/lift bench 65x8x3')), 'no PR');
  ok(!/PR/.test(w.say('/lift bench 50x8x3')), 'PR on a lighter set');
  ok(/Try: \/lift/.test(w.say('/lift')), 'empty /lift gave no example');
});

scenario('/run: pace, pace PR against similar distances, longest run, nonsense refused', () => {
  const w = lifeWorld('2026-12-10 07:00');
  ok(/5 km in 32:00 · pace 6:24 \/km$/.test(w.say('/run 5km 32min')), 'first run reply');
  ok(/pace 6:00 \/km 🏆 pace PR/.test(w.say('/run 5 30:00')), 'no pace PR');
  ok(!/pace PR/.test(w.say('/run 2 10')), 'short run compared with longer runs');
  ok(/10 km in 1:10:00 .*🏆 longest run/.test(w.say('/run 10 1:10:00')), 'no longest run');
  ok(/does not look right/.test(w.say('/run 5 5')), '1 min/km accepted');
  eq(w.rows('Run').length, 4, 'rows');
});

scenario('/med: minutes, optional focus rating, today total', () => {
  const w = lifeWorld('2026-12-10 07:00');
  ok(/🧘 15 min · focus 4\/5$/.test(w.say('/med 15 4')), 'first reply');
  ok(/🧘 10 min\s+\(today: 25 min\)/.test(w.say('/med 10')), 'total');
  ok(/between 1 and 300/.test(w.say('/med 0')), '0 min accepted');
  eq(w.rows('Meditation')[1].rating, null, 'no rating stored as empty');
});

scenario('/weight sets the protein target (1.6 g/kg, 100 g before any weight); one per day', () => {
  const w = lifeWorld('2026-12-10 07:00');
  eq(w.ctx.proteinTarget(), 100, 'default target');
  ok(/Protein target: 112 g\/day/.test(w.say('/weight 70')), 'target from weight');
  ok(/replaced/.test(w.say('/weight 71')), 'no replace note');
  eq(w.rows('Weight').length, 1, 'rows'); eq(w.ctx.proteinTarget(), 114, 'updated target');
  ok(/does not look right/.test(w.say('/weight 7')), '7 kg accepted');
});

scenario('a Sheets error during a Life OS command is reported to the user', () => {
  const w = lifeWorld('2026-12-10 07:00');
  w.sheets.Workout.appendRow = () => { throw new Error('sheets down'); };
  ok(/⚠️ Error: sheets down/.test(w.say('/lift bench 60x8x3')), 'error swallowed');
});

scenario('API: secret required (missing, wrong, or unset on the server)', () => {
  const w = lifeWorld('2026-12-10 07:00');
  eq(w.api({ action: 'ping' }).error, 'unauthorized', 'no secret');
  eq(w.api({ secret: 'nope', action: 'ping' }).error, 'unauthorized', 'wrong secret');
  eq(w.api('not json').error, 'bad json', 'bad json');
  delete w.props.API_SECRET;
  eq(w.api({ secret: '', action: 'ping' }).error, 'unauthorized', 'unset secret');
  const get = JSON.parse(w.ctx.doGet().getContent());
  ok(get.ok && !get.data, 'GET leaks data');
});

scenario('API: log through the same parsers as the bot; snapshot returns recent rows and settings', () => {
  const w = lifeWorld('2026-12-10 07:00');
  const S = w.props.API_SECRET;
  eq(w.api({ secret: S, action: 'ping' }).ok, true, 'ping');
  const a = w.api({ secret: S, action: 'log', type: 'sleep', text: '23:40 6:50' });
  ok(a.ok && /😴/.test(a.message), 'sleep log: ' + JSON.stringify(a));
  eq(w.rows('Sleep')[0].source, 'web', 'source');
  eq(w.api({ secret: S, action: 'log', type: 'run', text: 'fast' }).ok, false, 'bad run accepted');
  eq(w.api({ secret: S, action: 'log', type: 'dance', text: '1' }).error, 'unknown type', 'unknown type');
  eq(w.api({ secret: S, action: 'fly' }).error, 'unknown action', 'unknown action');
  w.api({ secret: S, action: 'log', type: 'lift', text: 'bench 60x8x3' });
  w.setNow('2026-12-20 07:00');
  w.api({ secret: S, action: 'log', type: 'weight', text: '70' });
  const snap = w.api({ secret: S, action: 'snapshot', days: 5 });
  ok(snap.ok, 'snapshot failed: ' + JSON.stringify(snap));
  eq(snap.data.sleep.length, 0, 'old sleep included'); eq(snap.data.weight.length, 1, 'weight');
  eq(snap.data.settings.codename, 'NIGHTJAR', 'codename'); eq(snap.data.proteinTarget, 112, 'protein');
  ok(snap.data.weight[0]._row === undefined, 'internal _row leaked');
  eq(w.api({ secret: S, action: 'snapshot' }).data.workout.length, 1, '30-day default');
});

// ---------- AI analyst ----------

// A set-up Life OS world with the AI configured and a small known dataset:
// nights of 5,6,7,8,6,7 h (Dec 1-6) and Flow the next day of 1,2,3,4,2,3 h (Dec 2-7): r = 1 at lag 1.
function aiWorld(nowStr, props) {
  const w = lifeWorld(nowStr || '2026-12-08 10:00', Object.assign({ AI_API_KEY: 'k-secret', AI_MODEL: 'm1' }, props || {}));
  const sleep = [5, 6, 7, 8, 6, 7], flow = [1, 2, 3, 4, 2, 3];
  sleep.forEach((h, i) => w.ctx.addRow('Sleep', { date: '2026-12-0' + (i + 1), bed: '23:00', wake: '06:00', hours: h }));
  flow.forEach((h, i) => w.addEvent('secret diary ' + i, '2026-12-0' + (i + 2) + ' 09:00', '2026-12-0' + (i + 2) + ' ' + String(9 + h).padStart(2, '0') + ':00', '3'));
  w.addEvent('plan only', '2026-12-03 15:00', '2026-12-03 16:00', '7');               // plan: ignored
  w.addEvent('late scroll', '2026-12-04 23:00', '2026-12-05 01:00', '11');              // Brain-killer across midnight
  w.ctx.addRow('Workout', { date: '2026-12-03', exercise: 'bench', kg: 60, reps: 8, sets: 3, volume: 1440, e1rm: 76 });
  w.ctx.addRow('Workout', { date: '2026-12-03', exercise: 'squat', kg: 80, reps: 5, sets: 3, volume: 1200, e1rm: 93.3 });
  return w;
}
const toolCall = (name, args, id) => ({ content: null, tool_calls: [{ id: id || 'c1', type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
const say = text => ({ content: text });

scenario('daily_table: merges sheets and calendar; plans skipped; blocks split at midnight; 0 vs null', () => {
  const w = aiWorld();
  const t = w.ctx.runTool('daily_table', { from: '2026-12-01', to: '2026-12-07' });
  const d = date => t.rows.find(r => r.date === date);
  eq(t.rows.length, 7, 'days');
  eq(d('2026-12-03').lift_volume, 2640, 'lift volume summed'); eq(d('2026-12-03').lift_sets, 6, 'sets');
  eq(d('2026-12-03').flow_h, 2, 'flow (plan block skipped)'); eq(d('2026-12-03').logged_h, 2, 'logged hours');
  eq(d('2026-12-04').brainkiller_h, 1, 'K before midnight'); eq(d('2026-12-05').brainkiller_h, 1, 'K after midnight');
  eq(d('2026-12-01').flow_h, null, 'no calendar that day = null');
  eq(d('2026-12-07').sleep_h, null, 'no sleep logged = null'); eq(d('2026-12-07').run_km, null, 'runs never logged = unknown');
  eq(d('2026-12-02').lift_volume, null, 'before the first lift = unknown'); eq(d('2026-12-04').lift_volume, 0, 'after the first lift = not done');
  eq(t.logging_since.Workout, '2026-12-03', 'first lift date'); eq(t.logging_since.Run, null, 'no runs yet');
  eq(t.summary.lift_volume.n, 5, 'average covers only days since the first lift'); eq(t.summary.lift_volume.mean, 528, 'average lift');
  eq(w.ctx.runTool('daily_table', { from: '2026-12-05', to: '2026-12-07' }).rows[0].lift_volume, 0, 'first lift before the range = not done');
  eq(d('2026-12-01').bed_h, 23, 'bed hour');
});

scenario('logging sleep adds one Recovery block; re-logging replaces it; nothing else is touched', () => {
  const w = lifeWorld('2026-12-08 10:00');
  w.addEvent('dinner', '2026-12-07 21:00', '2026-12-07 22:00', '10');
  w.addEvent('sleep', '2026-12-07 23:00', '2026-12-08 05:00', '7');                       // a plan
  w.addEvent('md revision', '2026-12-08 08:00', '2026-12-08 09:00', '3');
  const others = () => JSON.stringify(w.live().filter(e => e.desc !== 'Life OS sleep'));
  const mine = () => w.live().filter(e => e.desc === 'Life OS sleep');
  const before = others();
  ok(/Added to the calendar/.test(w.say('23:40 6:50')), 'no confirmation');
  eq(mine().length, 1, 'blocks'); eq(mine()[0].color, '8', 'colour');
  eq(mine()[0].s, at('2026-12-07 23:40'), 'start'); eq(mine()[0].e, at('2026-12-08 06:50'), 'end');
  w.say('00:30 7:00');
  eq(mine().length, 1, 'one block per night'); eq(mine()[0].s, at('2026-12-08 00:30'), 'corrected start');
  eq(others(), before, 'other events changed');
  const t = w.ctx.runTool('daily_table', { from: '2026-12-08', to: '2026-12-08' });
  eq(t.rows[0].sleep_h, 6.5, 'sleep from the Sheet, once'); eq(t.rows[0].recovery_h, 0, 'sleep counted as Recovery');
  eq(t.rows[0].logged_h, 1, 'logged hours');
});

scenario('sleep block: skipped on a clash, edited or removed blocks left alone, calendar failure keeps the log', () => {
  const w = lifeWorld('2026-12-08 10:00');
  const film = w.addEvent('film', '2026-12-07 23:00', '2026-12-08 00:00', '5');
  ok(/"film" \(23:00–00:00\) is already logged/.test(w.say('23:40 6:50')), 'clash not reported');
  eq(w.live().length, 1, 'block added over a logged one'); eq(w.rows('Sleep').length, 1, 'log lost on clash');
  film.deleted = true;
  w.say('23:40 6:50');
  w.live()[0].desc = 'my own note';                                                        // the owner took it over
  ok(/already logged/.test(w.say('23:50 6:50')), 'edited block ignored');
  eq(w.live().length, 1, 'edited block deleted');
  w.live()[0].deleted = true;                                                              // deleted by hand
  ok(/Added/.test(w.say('23:50 6:50')), 'hand-deleted block blocks a new one'); eq(w.live().length, 1, 'blocks');
  w.ctx.CalendarApp.getCalendarById = w.ctx.CalendarApp.getCalendarsByName = () => { throw new Error('no permission'); };
  ok(/Sleep is saved, but not added to the calendar: no permission/.test(w.say('22:50 6:50')), 'failure not reported');
  eq(w.rows('Sleep')[0].bed, '22:50', 'log lost on calendar failure');
});

scenario('calendar access denied: sleep data, averages and correlations still work', () => {
  const w = aiWorld();
  w.ctx.CalendarApp.getCalendarById = w.ctx.CalendarApp.getCalendarsByName = () => { throw new Error('no calendar permission'); };
  const rg = { from: '2026-12-01', to: '2026-12-07' };
  const t = w.ctx.runTool('daily_table', rg);
  eq(t.calendar_error, 'no calendar permission', 'calendar error reported');
  eq(t.summary.sleep_h.n, 6, 'nights'); eq(t.summary.sleep_h.mean, 6.5, 'mean sleep');
  eq(t.summary.bed_h.mean_clock, '23:00', 'mean bedtime'); eq(t.summary.flow_h, undefined, 'flow summary');
  eq(t.rows[0].flow_h, null, 'flow unknown, not 0');
  const c = w.ctx.runTool('correlate', Object.assign({ x: 'sleep_h', y: 'sleep_h' }, rg));
  eq(c.n, 6, 'pairs'); eq(c.r, 1, 'r');
  eq(w.ctx.runTool('compare_groups', Object.assign({ metric: 'sleep_h', split_by: 'sleep_h', threshold: 7 }, rg)).below.n, 3, 'groups');
  w.aiReplies.push(say('ok')); w.say('/ask sleep?');
  ok(/"sleep_h":5/.test(w.aiCalls[0].body.messages[1].content), 'sleep data not sent with the question');
});

scenario('average bedtime works across midnight', () => {
  const w = lifeWorld('2026-12-08 10:00');
  [['2026-12-01', '23:00'], ['2026-12-02', '02:00']].forEach(p => w.ctx.addRow('Sleep', { date: p[0], bed: p[1], wake: '07:00', hours: 6 }));
  eq(w.ctx.runTool('daily_table', {}).summary.bed_h.mean_clock, '00:30', 'mean of 23:00 and 02:00');
});

scenario('correlate and compare_groups: code computes r, n and group means', () => {
  const w = aiWorld();
  const c = w.ctx.runTool('correlate', { x: 'sleep_h', y: 'flow_h', lag_days: 1, from: '2026-12-01', to: '2026-12-07' });
  eq(c.n, 6, 'pairs'); eq(c.r, 1, 'r'); ok(/small sample/.test(c.note), 'no small-sample note');
  const g = w.ctx.runTool('compare_groups', { metric: 'flow_h', split_by: 'sleep_h', threshold: 7, lag_days: 1, from: '2026-12-01', to: '2026-12-07' });
  eq(g.below.n, 3, 'below n'); eq(g.below.mean, 1.67, 'below mean');
  eq(g.at_or_above.n, 3, 'above n'); eq(g.at_or_above.mean, 3.33, 'above mean'); eq(g.difference, 1.67, 'difference');
  ok(/unknown metric/.test(w.ctx.runTool('correlate', { x: 'vibes', y: 'flow_h' }).error), 'bad metric not reported');
});

scenario('calendar_blocks: tier, times and titles; plans skipped; range capped at 180 days', () => {
  const w = aiWorld();
  const b = w.ctx.runTool('calendar_blocks', { from: '2026-12-01', to: '2026-12-07' });
  eq(b.count, 8, 'blocks (6 flow + K split in two)');
  ok(b.blocks.some(x => x.title === 'late scroll' && x.tier === 'brainkiller'), 'title missing');
  ok(!/plan only/.test(JSON.stringify(b)), 'plan block included');
  const r = w.ctx.runTool('daily_table', { from: '2020-01-01', to: '2026-12-07' });
  eq(r.rows.length, 180, 'range not capped');
});

scenario('analyst loop: calls a tool, answers with its numbers; key sent only as auth', () => {
  const w = aiWorld();
  w.aiReplies.push(toolCall('correlate', { x: 'sleep_h', y: 'flow_h', lag_days: 1, from: '2026-12-01', to: '2026-12-07' }));
  w.aiReplies.push(say('Across 6 nights, more sleep lined up with more Flow the next day (r 1). Small sample: a hint only.'));
  const r = w.say('/ask does sleep change my flow?');
  ok(/r 1\)/.test(r) && !/Not traced/.test(r), 'reply: ' + r);
  eq(w.aiCalls.length, 2, 'AI calls');
  eq(w.aiCalls[0].auth, 'Bearer k-secret', 'auth header'); eq(w.aiCalls[0].body.model, 'm1', 'model');
  ok(w.aiCalls[0].body.tools.length === 5, 'tools offered');
  const second = w.aiCalls[1].body.messages;
  ok(second.some(m => m.role === 'tool' && /"r":1/.test(m.content)), 'tool result not passed back');
  ok(!w.aiCalls.some(c => /k-secret/.test(JSON.stringify(c.body))), 'key inside the request body');
  ok(w.sent.some(c => c.method === 'sendChatAction'), 'no typing indicator');
});

scenario('number check: an invented number triggers one correction; if it stays, it is flagged', () => {
  const w = aiWorld();
  w.aiReplies.push(toolCall('compare_groups', { metric: 'flow_h', split_by: 'sleep_h', threshold: 7, lag_days: 1, from: '2026-12-01', to: '2026-12-07' }));
  w.aiReplies.push(say('After 7+ h nights you average 4.7 h of Flow.'));
  w.aiReplies.push(say('After 7+ h nights: 3.33 h of Flow vs 1.67 h after shorter nights (3 days each).'));
  const r = w.say('/ask sleep vs flow');
  ok(/3\.33/.test(r) && !/4\.7/.test(r) && !/Not traced/.test(r), 'reply: ' + r);
  ok(/do not appear in the data or any tool result: 4\.7/.test(JSON.stringify(w.aiCalls[2].body.messages)), 'no correction request');
  const w2 = aiWorld();
  w2.aiReplies.push(say('You slept 58.5 hours this week.'), say('You slept 58.5 hours this week.'));
  ok(/⚠️ Not traced to your data: 58\.5/.test(w2.say('/ask how much did I sleep?')), 'unflagged invented number');
});

scenario('analyst: not set up, empty question, AI error and runaway loops all get clear replies', () => {
  const off = lifeWorld('2026-12-08 10:00');
  ok(/AI is not set up/.test(off.say('/ask anything')), 'no setup hint');
  const w = aiWorld();
  ok(/Ask about your own data/.test(w.say('/ask')), 'no examples for empty /ask');
  w.aiReplies.push({ status: 401, text: 'bad key' });
  const r = w.say('/ask hi');
  ok(/AI request failed: AI service answered 401/.test(r) && !/k-secret/.test(r), 'reply: ' + r);
  eq(w.aiCalls.length, 1, 'retried a non-busy error');
  w.aiCalls.length = 0;
  for (let i = 0; i < 9; i++) w.aiReplies.push(toolCall('daily_table', {}));
  ok(/too many steps/.test(w.say('/ask loop forever')), 'loop not stopped');
});

scenario('weekly debrief: Sunday 21:00 once, only with AI set up; stored for the website', () => {
  const off = lifeWorld('2026-12-13 21:05');
  off.props.SLEEP_ASK_DAY = '2026-12-13';
  ok(!off.poll().some(c => c.method === 'sendMessage'), 'debrief without AI');
  const w = aiWorld('2026-12-13 21:05');                                  // Sunday
  w.aiReplies.push(say('Steady week. Flow held at 2 h on most days.'));
  const sent = w.replies(w.poll());
  ok(has(sent, /📋 Weekly debrief\n\nSteady week/), 'no debrief: ' + sent);
  w.setNow('2026-12-13 22:00');
  ok(!w.replies(w.poll()).some(t => /Weekly debrief/.test(t)), 'sent twice');
  const snap = w.api({ secret: w.props.API_SECRET, action: 'snapshot' });
  ok(snap.data.aiReady && /Steady week/.test(snap.data.debrief.text), 'debrief not in snapshot');
});

scenario('questions reach the analyst: /ask@Bot from the menu, and plain text ending in ?', () => {
  const w = aiWorld();
  w.aiReplies.push(say('Answer one.'), say('Answer two.'));
  eq(w.say('/ask@LifeOSBot how did I sleep?'), 'Answer one.', 'menu form');
  eq(w.say('how did I sleep this week?'), 'Answer two.', 'plain question');
  ok(/Not sure what that is/.test(w.say('hello there')), 'non-question sent to AI');
  eq(w.aiCalls.length, 2, 'AI calls');
});

scenario('AI_MODEL is cleaned: spaces, quotes, models/ prefix, display name', () => {
  ['gemini-3.8-flash', ' gemini-3.8-flash ', '"gemini-3.8-flash"', 'models/gemini-3.8-flash', 'Gemini 3.8 Flash'].forEach(v => {
    const w = aiWorld(null, { AI_MODEL: v });
    w.aiReplies.push(say('ok'));
    w.say('/ask hi');
    eq(w.aiCalls[0].body.model, 'gemini-3.8-flash', 'from ' + JSON.stringify(v));
  });
});

scenario('busy AI: retries, then falls back to Flash-Lite and keeps it for the rest of the answer', () => {
  const w = aiWorld(null, { AI_MODEL: 'gemini-3.8-flash' });
  w.aiReplies.push({ status: 503, text: 'high demand' }, { status: 503, text: 'high demand' }, { status: 503, text: 'high demand' });
  w.aiReplies.push(toolCall('daily_table', {}), say('Fine.'));
  eq(w.say('/ask hi'), 'Fine.', 'answer');
  eq(w.aiCalls.map(c => c.body.model).join(','), 'gemini-3.8-flash,gemini-3.8-flash,gemini-3.8-flash,gemini-3.5-flash-lite,gemini-3.5-flash-lite', 'models tried');
  const w2 = aiWorld(null, { AI_MODEL: 'gemini-3.8-flash' });
  w2.aiReplies.push({ status: 503 }, say('Recovered.'));
  eq(w2.say('/ask hi'), 'Recovered.', 'one retry was enough');
  const w3 = aiWorld(null, { AI_MODEL: 'gemini-3.8-flash' });
  for (let i = 0; i < 6; i++) w3.aiReplies.push({ status: 503, text: 'high demand' });
  const b = w3.api({ secret: w3.props.API_SECRET, action: 'ask', question: 'hi' });
  ok(/busy right now \(tried gemini-3\.8-flash and gemini-3\.5-flash-lite/.test(b.answer), 'no friendly busy message: ' + b.answer);
  const w5 = aiWorld(null, { AI_MODEL: 'gemini-3.8-flash' });
  for (let i = 0; i < 6; i++) w5.aiReplies.push({ status: 503 });
  ok(/^⏳/.test(w5.say('/ask hi')) && w5.cache.AI_JOB, 'bot did not keep the busy job for later');
  const w4 = aiWorld(null, { AI_MODEL: 'gemini-3.8-flash', AI_FALLBACK_MODEL: 'none' });
  for (let i = 0; i < 3; i++) w4.aiReplies.push({ status: 503 });
  w4.say('/ask hi'); eq(w4.aiCalls.length, 3, 'fallback used despite none');
});

scenario('slow AI in the bot: says it is still working, then a later poll sends the answer', () => {
  const w = aiWorld('2026-12-08 10:00');
  let min = 0;
  const slowTool = () => { min += 1; w.setNow('2026-12-08 10:0' + min); return toolCall('correlate', { x: 'sleep_h', y: 'flow_h' }); };   // each call takes a minute
  for (let i = 0; i < 3; i++) w.aiReplies.push(slowTool);
  const r = w.say('/ask hi');
  ok(/^⏳ The AI service is slow/.test(r) && !/\n/.test(r.split('20 min).')[1] || ''), 'reply: ' + r);
  eq(w.aiCalls.length, 3, 'calls in the first run (no new call after 2.5 min)');
  ok(w.cache.AI_JOB, 'job not saved');
  w.aiReplies.push(say('Sleep was steady.'));
  w.setNow('2026-12-08 10:10');
  const later = w.replies(w.poll());
  ok(has(later, /^Sleep was steady\.$/), 'answer not sent later: ' + later);
  ok(!w.cache.AI_JOB, 'job not cleared');
  ok(/"tool_call_id"/.test(JSON.stringify(w.aiCalls[3].body.messages)), 'resumed without earlier tool results');
  eq(w.aiCalls[0].body.reasoning_effort, 'low', 'thinking level');
});

scenario('a run cut off mid-call resumes from the saved step; after 4 runs it gives up and says why', () => {
  const w = aiWorld('2026-12-08 10:00');
  let saved = null;   // what the cache holds while the AI call is in flight = what a killed run leaves behind
  w.aiReplies.push(() => { saved = w.cache.AI_JOB; return say('lost answer'); });
  w.say('/ask how did I sleep?');
  ok(saved && JSON.parse(saved).q === 'how did I sleep?', 'job not saved before the call');
  w.cache.AI_JOB = saved;                                  // the run was killed during that call
  w.aiReplies.push(say('You slept well.'));
  w.setNow('2026-12-08 10:05');
  ok(has(w.replies(w.poll()), /^You slept well\.$/), 'not resumed');
  const w2 = aiWorld('2026-12-08 10:00');
  w2.cache.AI_JOB = JSON.stringify(Object.assign(w2.ctx.newJob('how did I sleep?', 'ask'), { runs: 4, log: [{ what: 'gemini', ms: 97000, code: 200 }] }));
  const gaveUp = w2.replies(w2.poll()).join('\n');
  ok(/gave up on "how did I sleep\?".*1 AI call: 97s/.test(gaveUp), 'reply: ' + gaveUp);
  ok(!w2.cache.AI_JOB, 'job kept after giving up');
});

scenario('the last 30 days go with the question, so simple questions need one AI call', () => {
  const w = aiWorld('2026-12-08 10:00');
  w.aiReplies.push(say('Lifting volume on Dec 3 was 2640.'));
  eq(w.say('/ask how much did I lift?'), 'Lifting volume on Dec 3 was 2640.', 'answer flagged or changed');
  eq(w.aiCalls.length, 1, 'calls');
  const user = w.aiCalls[0].body.messages[1].content;
  ok(/daily_table/.test(user) && /"lift_volume":2640/.test(user) && /Question: how much did I lift\?/.test(user), 'data not sent');
  ok(!/"run_km":0/.test(user), 'zero fields not dropped');
});

scenario('website ask and debrief still answer in one run', () => {
  const w = aiWorld('2026-12-13 21:05');
  w.aiReplies.push(say('Good week.'));
  const a = w.api({ secret: w.props.API_SECRET, action: 'ask', question: 'x', debrief: true });
  ok(a.ok && /^📋 Weekly debrief\n\nGood week\.$/.test(a.answer), JSON.stringify(a));
  ok(/Good week/.test(JSON.parse(w.props.LAST_DEBRIEF).text), 'debrief not stored');
});

scenario('a model that rejects reasoning_effort is retried without it', () => {
  const w = aiWorld();
  w.aiReplies.push({ status: 400, text: 'reasoning_effort is not supported' }, say('ok'));
  eq(w.say('/ask hi'), 'ok', 'answer');
  ok(w.aiCalls[0].body.reasoning_effort && !w.aiCalls[1].body.reasoning_effort, 'not retried without it');
});

scenario('plain questions without ? are recognised by their first word', () => {
  const w = aiWorld();
  w.aiReplies.push(say('A1'), say('A2'));
  eq(w.say('how did I sleep this week'), 'A1', 'how');
  eq(w.say('Does running help my focus'), 'A2', 'does');
  ok(/Not sure/.test(w.say('pizza tonight')), 'non-question sent to AI');
  ok(/Sleep/.test(w.say('23:40 6:50')), 'sleep pair broken');
});

scenario('API ask: needs the secret, returns the analyst answer', () => {
  const w = aiWorld();
  eq(w.api({ action: 'ask', question: 'x' }).error, 'unauthorized', 'no secret');
  eq(w.api({ secret: w.props.API_SECRET, action: 'ask', question: ' ' }).error, 'empty question', 'empty');
  w.aiReplies.push(say('Not enough data to say yet.'));
  const a = w.api({ secret: w.props.API_SECRET, action: 'ask', question: 'how am I doing?' });
  ok(a.ok && a.answer === 'Not enough data to say yet.', JSON.stringify(a));
});

// ---------- run and report ----------

let fail = 0, total = 0;
RUN.forEach(p => {
  SOURCES = loadSources(p);
  console.log('\n' + p + '/  (' + SOURCES.map(s => s.name).join(', ') + ')');
  groups[p].forEach(([name, fn]) => {
    total++;
    try { fn(); console.log('  ✓ ' + name); }
    catch (e) { fail++; console.log('  ✗ ' + name + '\n      ' + e.message); }
  });
});
console.log('\n' + (total - fail) + '/' + total + ' scenarios passed');
process.exit(fail ? 1 : 0);
