/**
 * Strength (STR) and runs (END).
 *   /lift bench 60x8x3            weight x reps x sets
 *   /lift bench 60x8x3, squat 80x5x5
 *   /lift pullup bwx10x3          bodyweight
 *   /lift deadlift 100x5          one set
 *   /run 5km 32min | /run 5 32:30 | /run 21.1 1:58:00
 */

const round1 = x => Math.round(x * 10) / 10;
const epley = (kg, reps) => (kg > 0 ? round1(kg * (1 + reps / 30)) : 0);

// -> { items: [...], bad: [...] }
function parseLift(text) {
  const items = [], bad = [];
  String(text || '').split(/[,;\n]/).map(s => s.trim()).filter(Boolean).forEach(s => {
    const m = s.match(/^(.+?)\s+(bw|\d+(?:\.\d+)?)\s*(?:kg)?\s*[x×*]\s*(\d+)(?:\s*[x×*]\s*(\d+))?$/i);
    if (!m) return bad.push(s);
    const kg = /bw/i.test(m[2]) ? 0 : Number(m[2]);
    const reps = Number(m[3]), sets = Number(m[4] || 1);
    if (kg > 500 || reps < 1 || reps > 100 || sets < 1 || sets > 20) return bad.push(s);
    items.push({ exercise: m[1].trim().toLowerCase(), kg: kg, reps: reps, sets: sets,
      volume: round1(kg * reps * sets), e1rm: epley(kg, reps) });
  });
  return { items: items, bad: bad };
}

function logLift(text) {
  const p = parseLift(text);
  if (!p.items.length) {
    return '⚠️ ' + (p.bad.length ? 'Could not read: ' + p.bad.join(', ') + '\n' : '')
      + 'Try: /lift bench 60x8x3  (kg x reps x sets), pullup bwx10x3';
  }
  const past = readRows('Workout');
  const best = {};
  past.forEach(r => { best[r.exercise] = Math.max(best[r.exercise] || 0, r.e1rm || 0); });
  const date = today(), at = stamp();
  const lines = p.items.map(it => {
    addRow('Workout', Object.assign({ date: date, loggedAt: at }, it));
    const pr = it.e1rm > 0 && best[it.exercise] > 0 && it.e1rm > best[it.exercise];
    const first = !(it.exercise in best);
    best[it.exercise] = Math.max(best[it.exercise] || 0, it.e1rm);
    return '🏋️ ' + it.exercise + ' ' + (it.kg || 'bw') + '×' + it.reps + '×' + it.sets
      + (it.kg ? ' · vol ' + it.volume + ' kg · e1RM ' + it.e1rm + ' kg' : '')
      + (pr ? ' 🏆 PR' : first ? ' · first log' : '');
  });
  if (p.bad.length) lines.push('⚠️ Skipped: ' + p.bad.join(', '));
  return lines.join('\n');
}

// "32", "32min", "32:30", "1:58:00" -> minutes
function parseDuration(s) {
  const m = String(s).trim().match(/^(\d+)(?::(\d{2}))?(?::(\d{2}))?\s*(?:min|m)?$/i);
  if (!m) return null;
  if (m[3] !== undefined) return Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / 60;
  if (m[2] !== undefined) return Number(m[1]) + Number(m[2]) / 60;
  return Number(m[1]);
}

const paceText = p => Math.floor(p) + ':' + String(Math.round((p % 1) * 60)).padStart(2, '0');
const durText = min => {
  const s = Math.round(min * 60), h = Math.floor(s / 3600), mm = Math.floor(s % 3600 / 60), ss = s % 60;
  return (h ? h + ':' + String(mm).padStart(2, '0') : mm) + ':' + String(ss).padStart(2, '0');
};

function parseRun(text) {
  const m = String(text || '').trim().match(/^(\d+(?:\.\d+)?)\s*(?:km|k)?\s+(\S+(?:\s*min)?)$/i);
  if (!m) return null;
  const km = Number(m[1]), minutes = parseDuration(m[2]);
  if (!minutes || km < 0.1 || km > 100) return { error: 'Check the distance and time.' };
  const pace = minutes / km;
  if (pace < 2 || pace > 30) return { error: 'Pace ' + paceText(pace) + ' /km does not look right. Check km and time.' };
  return { km: km, minutes: Math.round(minutes * 100) / 100, pace: Math.round(pace * 100) / 100 };
}

function logRun(text) {
  const p = parseRun(text);
  if (!p) return '⚠️ Try: /run 5km 32min  or  /run 5 32:30';
  if (p.error) return '⚠️ ' + p.error;
  const past = readRows('Run');
  const longest = past.reduce((a, r) => Math.max(a, r.km || 0), 0);
  // Pace PR only against runs of similar distance: short runs are naturally faster.
  const similar = past.filter(r => r.km >= p.km * 0.8 && r.km <= p.km * 1.25);
  const pacePR = similar.length > 0 && p.pace < Math.min.apply(null, similar.map(r => r.pace));
  addRow('Run', { date: today(), km: p.km, minutes: p.minutes, pace: p.pace, loggedAt: stamp() });
  return '🏃 ' + p.km + ' km in ' + durText(p.minutes) + ' · pace ' + paceText(p.pace) + ' /km'
    + (pacePR ? ' 🏆 pace PR' : '') + (past.length && p.km > longest ? ' 🏆 longest run' : '');
}
