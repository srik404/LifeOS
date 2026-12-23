/**
 * The analyst's tools. Code does every count and statistic here; the AI only decides
 * which tools to call and what the results mean. Results are plain JSON.
 *
 * This file only reads the Time Log calendar (the one write is syncSleepBlock in sleep.js).
 * The owner chose to let the analyst read block titles too (what the time was spent on).
 */

const TIER_BY_COLOR = { '3': 'flow', '1': 'shallow', '10': 'fixed', '2': 'fixed', '5': 'timepass',
  '6': 'drainer', '11': 'brainkiller', '8': 'recovery', '9': 'training' };
const TIER_BY_CODE = { F: 'flow', S: 'shallow', X: 'fixed', T: 'timepass', D: 'drainer', K: 'brainkiller', R: 'recovery', G: 'training' };
const TIER_NAMES = ['flow', 'shallow', 'fixed', 'timepass', 'drainer', 'brainkiller', 'recovery', 'training'];

const METRICS = {
  sleep_h: 'hours slept, night ending that morning', bed_h: 'bedtime of the night ending that morning, as clock hour (00:30 = 24.5); the bedtime after a day\'s wake_h is bed_h at lag 1',
  wake_h: 'wake time as clock hour', lift_volume: 'kg x reps x sets total (0 = not done)',
  lift_sets: 'sets logged', run_km: 'km run (0 = not done)', med_min: 'meditation minutes (0 = not done)',
  med_focus: 'mean meditation focus 1-5', weight_kg: 'body weight',
  flow_h: 'calendar Flow hours', shallow_h: 'Shallow hours', fixed_h: 'Fixed hours', timepass_h: 'Time-pass hours',
  drainer_h: 'Drainer hours', brainkiller_h: 'Brain-killer hours', recovery_h: 'Recovery hours',
  training_h: 'Training hours', logged_h: 'total calendar hours logged',
};

const r2 = x => (x === null || x === undefined || isNaN(x) ? null : Math.round(x * 100) / 100);
const dayKey = ms => fmt(ms, 'yyyy-MM-dd');
const clockH = hhmmStr => { const p = String(hhmmStr).split(':'); return Number(p[0]) + Number(p[1]) / 60; };

// from/to as 'yyyy-MM-dd'; default the last 30 days; at most 180 days.
function range(from, to) {
  const ok = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  const toD = ok(to) ? to : today();
  const toMs = new Date(toD + 'T12:00:00').getTime();
  let fromD = ok(from) ? from : dayKey(toMs - 29 * DAY);
  if (new Date(fromD + 'T12:00:00').getTime() < toMs - 179 * DAY) fromD = dayKey(toMs - 179 * DAY);
  if (fromD > toD) fromD = toD;
  return { from: fromD, to: toD };
}
function daysIn(rg) {
  const out = [];
  for (let t = new Date(rg.from + 'T12:00:00').getTime(); dayKey(t) <= rg.to; t += DAY) out.push(dayKey(t));
  return out;
}

function timelogCal() {
  const id = prop('TIMELOG_CAL_ID');
  let c = null;
  try { c = id ? CalendarApp.getCalendarById(id) : null; } catch (e) { c = null; }
  if (!c) {
    const found = CalendarApp.getCalendarsByName('Time Log');
    c = found.length ? found[0] : null;
    if (c) setProp('TIMELOG_CAL_ID', c.getId());
  }
  return c;
}

// Same rule as the calendar bot: Peacock, or default colour without a tier code, is a plan.
function isPlanEvent(ev) {
  const c = ev.getColor();
  return c === '7' || (c === '' && !TIER_BY_CODE[ev.getDescription()]);
}

function tierOfEvent(ev) {
  if (ev.getDescription() === SLEEP_MARK) return 'sleep';   // our own copy of a logged night: not Recovery time
  const c = ev.getColor();
  if (TIER_BY_COLOR[c]) return TIER_BY_COLOR[c];
  if (c === '') return TIER_BY_CODE[ev.getDescription()] || null;   // default colour: tier code in description
  return null;                                                      // Peacock = plan, other = unknown: skipped
}

// Real (non-plan) blocks, split at midnight, with their titles.
function calendarBlocks(rg) {
  const c = timelogCal();
  if (!c) return null;
  const start = new Date(rg.from + 'T00:00:00').getTime(), end = new Date(rg.to + 'T00:00:00').getTime() + DAY;
  const out = [];
  c.getEvents(new Date(start), new Date(end)).forEach(ev => {
    const tier = tierOfEvent(ev);
    if (!tier) return;
    let s = Math.max(ev.getStartTime().getTime(), start);
    const e = Math.min(ev.getEndTime().getTime(), end);
    while (s < e) {
      const midnight = new Date(dayKey(s) + 'T00:00:00').getTime() + DAY;
      const pe = Math.min(e, midnight);
      out.push({ date: dayKey(s), start: hhmm(s), end: pe === midnight ? '24:00' : hhmm(pe), tier: tier, hours: r2((pe - s) / 3600000),
        title: String(ev.getTitle() || '').slice(0, 80) });
      s = pe;
    }
  });
  return out.sort((a, b) => (a.date + a.start < b.date + b.start ? -1 : 1));
}

// { rows, logging_since, calendar_error? }: lifting, runs and meditation count as 0 (not done) only
// from the first day that activity was ever logged; before that they are null (unknown).
// a calendar failure leaves calendar hours null, never blocks the logged data.
function dailyTable(rg) {
  const days = daysIn(rg);
  const row = {};
  days.forEach(d => {
    row[d] = { date: d, sleep_h: null, bed_h: null, wake_h: null, lift_volume: null, lift_sets: null, run_km: null,
      med_min: null, med_focus: null, weight_kg: null };
    TIER_NAMES.forEach(t => { row[d][t + '_h'] = null; });
    row[d].logged_h = null;
  });
  const since = {};
  const activity = (table, metrics) => {   // zeroes the metrics from the first log on; returns the rows
    const all = readRows(table);
    const first = since[table] = all.map(r => r.date).filter(Boolean).sort()[0] || null;
    if (first) days.forEach(d => { if (d >= first) metrics.forEach(m => { row[d][m] = 0; }); });
    return all;
  };
  readRows('Sleep', rg.from).forEach(r => {
    if (!row[r.date]) return;
    const bed = clockH(r.bed);
    Object.assign(row[r.date], { sleep_h: r.hours, bed_h: r2(bed < 12 ? bed + 24 : bed), wake_h: r2(clockH(r.wake)) });
  });
  activity('Workout', ['lift_volume', 'lift_sets']).forEach(r => {
    if (!row[r.date]) return;
    row[r.date].lift_volume = r2(row[r.date].lift_volume + (r.volume || 0));
    row[r.date].lift_sets += r.sets || 0;
  });
  activity('Run', ['run_km']).forEach(r => { if (row[r.date]) row[r.date].run_km = r2(row[r.date].run_km + r.km); });
  const focus = {};
  activity('Meditation', ['med_min']).forEach(r => {
    if (!row[r.date]) return;
    row[r.date].med_min += r.minutes || 0;
    if (r.rating) (focus[r.date] = focus[r.date] || []).push(r.rating);
  });
  Object.keys(focus).forEach(d => { row[d].med_focus = r2(focus[d].reduce((a, b) => a + b, 0) / focus[d].length); });
  readRows('Weight', rg.from).forEach(r => { if (row[r.date]) row[r.date].weight_kg = r.kg; });
  let blocks = null, calendarError;
  try {
    blocks = calendarBlocks(rg);
    if (!blocks) calendarError = 'Time Log calendar not found';
  } catch (e) { calendarError = String(e.message || e); }
  (blocks || []).forEach(b => {
    const x = row[b.date];
    if (!x || b.tier === 'sleep') return;   // sleep hours come from the Sheet
    if (x.logged_h === null) { TIER_NAMES.forEach(t => { x[t + '_h'] = 0; }); x.logged_h = 0; }
    x[b.tier + '_h'] = r2(x[b.tier + '_h'] + b.hours);
    x.logged_h = r2(x.logged_h + b.hours);
  });
  return { rows: days.map(d => row[d]), logging_since: since, calendar_error: calendarError };
}

// Per metric: n days with a value, mean, min, max (bed/wake mean also as a clock time).
function summaryOf(rows) {
  const out = {};
  Object.keys(METRICS).forEach(m => {
    const xs = rows.map(r => r[m]).filter(v => v !== null);
    if (!xs.length) return;
    const avg = mean(xs);
    out[m] = { n: xs.length, mean: r2(avg), min: Math.min.apply(null, xs), max: Math.max.apply(null, xs) };
    if (m === 'bed_h' || m === 'wake_h') {
      const min = Math.round(avg * 60) % 1440;
      out[m].mean_clock = ('0' + Math.floor(min / 60)).slice(-2) + ':' + ('0' + min % 60).slice(-2);
    }
  });
  return out;
}

// Pairs (x on day d, y on day d + lag) where both are known.
function pairsOf(rows, x, y, lag) {
  const byDate = {};
  rows.forEach(r => { byDate[r.date] = r; });
  const out = [];
  rows.forEach(r => {
    const later = byDate[dayKey(new Date(r.date + 'T12:00:00').getTime() + lag * DAY)];
    if (later && r[x] !== null && later[y] !== null) out.push([r[x], later[y]]);
  });
  return out;
}

function pearson(pairs) {
  const n = pairs.length;
  if (n < 3) return null;
  const mx = pairs.reduce((a, p) => a + p[0], 0) / n, my = pairs.reduce((a, p) => a + p[1], 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  pairs.forEach(p => { sxy += (p[0] - mx) * (p[1] - my); sxx += (p[0] - mx) ** 2; syy += (p[1] - my) ** 2; });
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}

const mean = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const checkMetric = m => { if (!METRICS[m]) throw new Error('unknown metric ' + m + '. Known: ' + Object.keys(METRICS).join(', ')); };

// The analyst's tools: name -> { description, parameters, run }
function analystTools() {
  const dates = {
    from: { type: 'string', description: 'yyyy-MM-dd, default 29 days before "to"' },
    to: { type: 'string', description: 'yyyy-MM-dd, default today' },
  };
  return {
    daily_table: {
      description: 'One row per day with every metric, plus a summary (n, mean, min, max) of each metric over the range. Metrics: ' + JSON.stringify(METRICS)
        + '. null = unknown (not logged). logging_since = first day each activity was ever logged: lifting, runs and meditation are null before it. Calendar hours are null on days with no calendar blocks.',
      parameters: { type: 'object', properties: dates },
      run: a => { const rg = range(a.from, a.to); const t = dailyTable(rg);
        return { from: rg.from, to: rg.to, calendar_error: t.calendar_error, logging_since: t.logging_since, summary: summaryOf(t.rows), rows: t.rows }; },
    },
    correlate: {
      description: 'Pearson correlation between metric x on a day and metric y lag_days later (lag 1 = next day). Returns r and n (pairs).',
      parameters: { type: 'object', required: ['x', 'y'], properties: Object.assign({
        x: { type: 'string' }, y: { type: 'string' }, lag_days: { type: 'integer', description: '0-7, default 0' } }, dates) },
      run: a => {
        checkMetric(a.x); checkMetric(a.y);
        const lag = Math.max(0, Math.min(7, Number(a.lag_days) || 0)), rg = range(a.from, a.to);
        const t = dailyTable(rg), pairs = pairsOf(t.rows, a.x, a.y, lag), r = pearson(pairs);
        return { calendar_error: t.calendar_error, x: a.x, y: a.y, lag_days: lag, from: rg.from, to: rg.to, n: pairs.length, r: r2(r),
          note: pairs.length < 10 ? 'small sample: treat as a hint, not a finding' : '' };
      },
    },
    compare_groups: {
      description: 'Splits days by split_by < threshold vs >= threshold, then gives the mean of metric (lag_days later) in each group with n.',
      parameters: { type: 'object', required: ['metric', 'split_by', 'threshold'], properties: Object.assign({
        metric: { type: 'string' }, split_by: { type: 'string' }, threshold: { type: 'number' },
        lag_days: { type: 'integer', description: '0-7, default 0' } }, dates) },
      run: a => {
        checkMetric(a.metric); checkMetric(a.split_by);
        const lag = Math.max(0, Math.min(7, Number(a.lag_days) || 0)), rg = range(a.from, a.to), t = Number(a.threshold);
        const table = dailyTable(rg), pairs = pairsOf(table.rows, a.split_by, a.metric, lag);
        const lo = pairs.filter(p => p[0] < t).map(p => p[1]), hi = pairs.filter(p => p[0] >= t).map(p => p[1]);
        const mlo = mean(lo), mhi = mean(hi);
        return { calendar_error: table.calendar_error, metric: a.metric, split_by: a.split_by, threshold: t, lag_days: lag, from: rg.from, to: rg.to,
          below: { n: lo.length, mean: r2(mlo) }, at_or_above: { n: hi.length, mean: r2(mhi) },
          difference: mlo === null || mhi === null ? null : r2(mhi - mlo),
          note: Math.min(lo.length, hi.length) < 5 ? 'small group: treat as a hint, not a finding' : '' };
      },
    },
    calendar_blocks: {
      description: 'Calendar blocks (date, start, end, hours, tier, title), oldest first. Tier sleep = a night logged in Life OS. Titles are the owner\'s short notes of what they did. Use for what-and-when questions, e.g. what came before Drainer blocks, or which activities fill Flow time.',
      parameters: { type: 'object', properties: dates },
      run: a => {
        const rg = range(a.from, a.to), b = calendarBlocks(rg);
        if (b === null) return { error: 'Time Log calendar not found' };
        return { from: rg.from, to: rg.to, count: b.length, blocks: b.slice(-400) };
      },
    },
    get_rows: {
      description: 'Raw logged rows of one table: Sleep, Workout, Run, Meditation, Weight.',
      parameters: { type: 'object', required: ['table'], properties: Object.assign({ table: { type: 'string', enum: DATA_TABS } }, dates) },
      run: a => {
        if (DATA_TABS.indexOf(a.table) < 0) throw new Error('table must be one of ' + DATA_TABS.join(', '));
        const rg = range(a.from, a.to);
        const rows = strip(readRows(a.table, rg.from)).filter(r => r.date <= rg.to).map(r => { delete r.loggedAt; return r; });
        return { table: a.table, from: rg.from, to: rg.to, count: rows.length, rows: rows.slice(-300) };
      },
    },
  };
}

function runTool(name, args) {
  const t = analystTools()[name];
  if (!t) return { error: 'unknown tool ' + name };
  try { return t.run(args || {}); }
  catch (e) { return { error: String(e.message || e) }; }
}
