#!/usr/bin/env node
/**
 * Simulator for the Apps Script backend. Runs the real backend file inside a fake
 * Apps Script world (Calendar, Telegram, Script Properties, clock) and checks behaviour.
 *
 *   TZ=Asia/Kolkata node sim/sim.js backend/Code.js
 *
 * No network, no Google account. Each scenario starts from a clean world.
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

const file = process.argv[2] || path.join(__dirname, '..', 'backend', 'Code.js');
const SOURCE = fs.readFileSync(file, 'utf8');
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

  const store = {
    getProperty: k => (k in w.props ? w.props[k] : null),
    setProperty: (k, v) => { w.props[k] = String(v); },
    deleteProperty: k => { delete w.props[k]; },
  };
  const ctx = {
    Date: FakeDate, console: { log() {}, error: e => w.errors.push(String(e)) }, JSON, Math, Object,
    Number, String, RegExp, Array,
    PropertiesService: { getScriptProperties: () => store },
    CalendarApp: { getCalendarById: () => calendar, getCalendarsByName: () => [calendar], createCalendar: () => calendar },
    UrlFetchApp: { fetch: (url, o) => {
      const r = telegram(url.split('/').pop(), JSON.parse(o.payload));
      return { getContentText: () => JSON.stringify(r) };
    } },
    Utilities: { formatDate },
    Session: { getScriptTimeZone: () => 'Asia/Kolkata' },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ScriptApp: { getProjectTriggers: () => [], deleteTrigger() {},
      newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create() {} }) }) }) },
  };
  w.errors = [];
  vm.createContext(ctx);
  vm.runInContext(SOURCE, ctx, { filename: path.basename(file) });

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
  return w;
}

// ---------- tiny test runner ----------

const results = [];
function scenario(name, fn) {
  try { fn(); results.push([true, name]); }
  catch (e) { results.push([false, name, e.message]); }
}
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

// ---------- report ----------

let fail = 0;
results.forEach(([pass, name, why]) => {
  console.log((pass ? '  ✓ ' : '  ✗ ') + name + (pass ? '' : '\n      ' + why));
  if (!pass) fail++;
});
console.log('\n' + (results.length - fail) + '/' + results.length + ' scenarios passed');
process.exit(fail ? 1 : 0);
