// Demo mode (API URL "demo"): a fake API in this browser so the site can be tried
// without the real backend. Nothing leaves the device. Loaded only when used.
import type { Snapshot } from './api';

const KEY = 'lifeos.demo';
const pad = (n: number) => String(n).padStart(2, '0');
const day = (offset = 0) => { const d = new Date(Date.now() - offset * 864e5); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };

function seed(): Snapshot {
  const sleeps = [7.2, 6.1, 5.4, 7.8, 6.6, 8.1, 6.9];
  return {
    today: day(), at: '', proteinTarget: 112,
    settings: { siteName: 'WAR ROOM', codename: 'NIGHTJAR', sleepMin: '7', sleepMax: '9', proteinPerKg: '1.6', proteinDefault: '100' },
    sleep: sleeps.map((h, i) => ({ date: day(6 - i), bed: '23:30', wake: '06:40', hours: h, source: 'demo' })),
    workout: [{ date: day(1), exercise: 'bench', kg: 60, reps: 8, sets: 3, volume: 1440, e1rm: 76 }],
    run: [{ date: day(2), km: 5, minutes: 31, pace: 6.2 }],
    meditation: [{ date: day(), minutes: 12, rating: 4 }],
    weight: [{ date: day(3), kg: 70 }],
    aiReady: true,
    debrief: { at: day(), text: 'DEMO · Steady week: sleep averaged 6.9 h, two lifting days, Flow highest after the longest nights. Worth trying: lights out by 23:30 on two weeknights.' },
  };
}
const load = (): Snapshot => { try { return JSON.parse(localStorage.getItem(KEY) || '') } catch { return seed(); } };
const save = (s: Snapshot) => localStorage.setItem(KEY, JSON.stringify(s));

export async function demoCall(body: Record<string, any>) {
  await new Promise(r => setTimeout(r, 300));
  const s = load();
  if (body.action === 'ping') return { ok: true };
  if (body.action === 'snapshot') { s.today = day(); s.at = new Date().toLocaleTimeString(); return { ok: true, data: s }; }
  if (body.action === 'ask') return { ok: true, answer: 'DEMO · The real analyst reads your data with its tools and answers here. Example: over 12 nights, Flow the next day averaged 2.9 h after 7+ h of sleep vs 1.6 h after shorter nights (6 days each). A hint, not a finding yet.' };
  if (body.action === 'log') {
    const t = String(body.text);
    if (body.type === 'weight') { s.weight.push({ date: day(), kg: Number(t) }); s.proteinTarget = Math.round(Number(t) * 1.6); }
    if (body.type === 'med') { const [m, f] = t.split(' ').map(Number); s.meditation.push({ date: day(), minutes: m, rating: f || null }); }
    if (body.type === 'sleep') s.sleep.push({ date: day(), bed: t.split(' ')[0], wake: t.split(' ')[1], hours: 7, source: 'demo' });
    save(s);
    return { ok: true, message: 'DEMO · saved in this browser only: ' + body.type + ' ' + t };
  }
  return { ok: false, error: 'unknown action' };
}
