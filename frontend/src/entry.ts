// Form fields -> the same one-line text the Telegram bot understands, so the web and the
// bot share one parser on the server. Returns { text } or { error } (checked before sending).

export type Built = { text: string } | { error: string };

const num = (s: string) => (s.trim() === '' ? NaN : Number(s));
const TIME = /^\d{1,2}:\d{2}$/;

export function sleepText(bed: string, wake: string): Built {
  if (!TIME.test(bed) || !TIME.test(wake)) return { error: 'Set both bed and wake time.' };
  return { text: bed + ' ' + wake };
}

export interface LiftRow { exercise: string; kg: string; bw: boolean; reps: string; sets: string }

export function liftText(rows: LiftRow[]): Built {
  const used = rows.filter(r => r.exercise.trim() || r.kg.trim() || r.reps.trim());
  if (!used.length) return { error: 'Add at least one exercise.' };
  const parts: string[] = [];
  for (const r of used) {
    const name = r.exercise.trim().replace(/[,;\n]/g, ' ');
    const kg = num(r.kg), reps = num(r.reps), sets = r.sets.trim() ? num(r.sets) : 1;
    if (!name) return { error: 'Every row needs an exercise name.' };
    if (!r.bw && !(kg > 0)) return { error: name + ': enter kg, or tick bodyweight.' };
    if (!(reps >= 1) || !Number.isInteger(reps)) return { error: name + ': reps must be a whole number.' };
    if (!(sets >= 1) || !Number.isInteger(sets)) return { error: name + ': sets must be a whole number.' };
    parts.push(name + ' ' + (r.bw ? 'bw' : String(kg)) + 'x' + reps + 'x' + sets);
  }
  return { text: parts.join(', ') };
}

// time: "32", "32:30" or "1:05:30"
export function runText(km: string, time: string): Built {
  const d = num(km);
  if (!(d > 0)) return { error: 'Enter the distance in km.' };
  if (!/^\d+(:\d{2}){0,2}$/.test(time.trim())) return { error: 'Time as minutes (32), mm:ss (32:30) or h:mm:ss.' };
  return { text: d + ' ' + time.trim() };
}

export function medText(minutes: string, focus: number | null): Built {
  const m = num(minutes);
  if (!(m >= 1) || !Number.isInteger(m)) return { error: 'Minutes must be a whole number.' };
  return { text: m + (focus ? ' ' + focus : '') };
}

export function weightText(kg: string): Built {
  const w = num(kg);
  if (!(w > 0)) return { error: 'Enter your weight in kg.' };
  return { text: String(w) };
}
