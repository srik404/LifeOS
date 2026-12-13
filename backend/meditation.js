/**
 * Meditation (FOCUS): /med 15  or  /med 15 4  (minutes, optional focus rating 1-5)
 * Body weight:        /weight 68.5   (one per day; re-sending replaces today's)
 */

function parseMed(text) {
  const m = String(text || '').trim().match(/^(\d+)\s*(?:min|m)?(?:\s+(?:focus\s*)?([1-5]))?$/i);
  if (!m) return null;
  const minutes = Number(m[1]);
  if (minutes < 1 || minutes > 300) return { error: 'Minutes should be between 1 and 300.' };
  return { minutes: minutes, rating: m[2] ? Number(m[2]) : null };
}

function logMed(text) {
  const p = parseMed(text);
  if (!p) return '⚠️ Try: /med 15  or  /med 15 4  (minutes, focus 1-5)';
  if (p.error) return '⚠️ ' + p.error;
  const date = today();
  addRow('Meditation', { date: date, minutes: p.minutes, rating: p.rating, loggedAt: stamp() });
  const total = readRows('Meditation', date).filter(r => r.date === date).reduce((a, r) => a + (r.minutes || 0), 0);
  return '🧘 ' + p.minutes + ' min' + (p.rating ? ' · focus ' + p.rating + '/5' : '')
    + (total > p.minutes ? '  (today: ' + total + ' min)' : '');
}

// Protein target: per-kg × latest weight, or the flat default until a weight is logged.
function proteinTarget() {
  const st = settings();
  const w = readRows('Weight').sort((a, b) => (a.date < b.date ? -1 : 1)).pop();
  return w && w.kg ? Math.round(w.kg * Number(st.proteinPerKg)) : Number(st.proteinDefault);
}

function logWeight(text) {
  const m = String(text || '').trim().match(/^(\d+(?:\.\d+)?)\s*(?:kg)?$/i);
  if (!m) return '⚠️ Try: /weight 68.5';
  const kg = Number(m[1]);
  if (kg < 25 || kg > 300) return '⚠️ ' + kg + ' kg does not look right.';
  const date = today();
  const replaced = deleteRows('Weight', r => r.date === date);
  addRow('Weight', { date: date, kg: kg, loggedAt: stamp() });
  return '⚖️ ' + kg + ' kg' + (replaced ? ' (replaced today\'s entry)' : '')
    + '\nProtein target: ' + proteinTarget() + ' g/day';
}
