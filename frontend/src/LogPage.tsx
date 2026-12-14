import { useState } from 'react';
import type { Config, LogType } from './api';
import { type Built, type LiftRow, liftText, medText, runText, sleepText, weightText } from './entry';
import { log } from './store';

const TYPES: { id: LogType; label: string }[] = [
  { id: 'sleep', label: 'Sleep' }, { id: 'lift', label: 'Lift' }, { id: 'run', label: 'Run' },
  { id: 'med', label: 'Meditate' }, { id: 'weight', label: 'Weight' },
];
const emptyRow = (): LiftRow => ({ exercise: '', kg: '', bw: false, reps: '', sets: '3' });

// Works before (and without) any 3D: plain forms, the same text the bot reads.
export default function LogPage({ cfg, onLogged }: { cfg: Config; onLogged: () => void }) {
  const [type, setType] = useState<LogType>('sleep');
  const [bed, setBed] = useState('23:30'); const [wake, setWake] = useState('06:30');
  const [rows, setRows] = useState<LiftRow[]>([emptyRow()]);
  const [km, setKm] = useState(''); const [time, setTime] = useState('');
  const [mins, setMins] = useState(''); const [focus, setFocus] = useState<number | null>(null);
  const [kg, setKg] = useState('');
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ ok: boolean; text: string } | null>(null);

  const build = (): Built => type === 'sleep' ? sleepText(bed, wake)
    : type === 'lift' ? liftText(rows)
    : type === 'run' ? runText(km, time)
    : type === 'med' ? medText(mins, focus)
    : weightText(kg);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const b = build();
    if ('error' in b) return setOut({ ok: false, text: b.error });
    setBusy(true); setOut(null);
    try {
      const r = await log(cfg, type, b.text);
      if (r.status === 'queued') setOut({ ok: true, text: 'Offline: saved on this device, will send when you are back online.' });
      else setOut({ ok: r.ok, text: r.message });
      if (r.status === 'queued' || r.ok) {
        if (type === 'lift') setRows([emptyRow()]);
        if (type === 'run') { setKm(''); setTime(''); }
        if (type === 'med') { setMins(''); setFocus(null); }
        if (type === 'weight') setKg('');
        onLogged();
      }
    } catch (err) {
      setOut({ ok: false, text: (err as Error).message });
    } finally { setBusy(false); }
  }

  const setRow = (i: number, patch: Partial<LiftRow>) => setRows(rs => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <form className="card hud log" onSubmit={submit}>
      <div className="seg" role="tablist" aria-label="What to log">
        {TYPES.map(t => (
          <button key={t.id} type="button" role="tab" aria-selected={type === t.id}
            className={type === t.id ? 'on' : ''} onClick={() => { setType(t.id); setOut(null); }}>{t.label}</button>
        ))}
      </div>

      {type === 'sleep' && <div className="row2">
        <label>Bed<input type="time" value={bed} onChange={e => setBed(e.target.value)} /></label>
        <label>Wake<input type="time" value={wake} onChange={e => setWake(e.target.value)} /></label>
      </div>}

      {type === 'lift' && <div className="lifts">
        {rows.map((r, i) => (
          <fieldset key={i}>
            <legend className="mono">#{i + 1}</legend>
            <label className="full">Exercise<input value={r.exercise} onChange={e => setRow(i, { exercise: e.target.value })} placeholder="bench" autoCapitalize="none" /></label>
            <label>kg<input inputMode="decimal" value={r.bw ? '' : r.kg} disabled={r.bw} onChange={e => setRow(i, { kg: e.target.value })} /></label>
            <label>Reps<input inputMode="numeric" value={r.reps} onChange={e => setRow(i, { reps: e.target.value })} /></label>
            <label>Sets<input inputMode="numeric" value={r.sets} onChange={e => setRow(i, { sets: e.target.value })} /></label>
            <label className="check"><input type="checkbox" checked={r.bw} onChange={e => setRow(i, { bw: e.target.checked })} /> Bodyweight</label>
          </fieldset>
        ))}
        <button type="button" className="ghost" onClick={() => setRows(rs => [...rs, emptyRow()])}>+ Another exercise</button>
      </div>}

      {type === 'run' && <div className="row2">
        <label>Distance (km)<input inputMode="decimal" value={km} onChange={e => setKm(e.target.value)} placeholder="5" /></label>
        <label>Time<input value={time} onChange={e => setTime(e.target.value)} placeholder="32:30" inputMode="numeric" /></label>
      </div>}

      {type === 'med' && <>
        <label>Minutes<input inputMode="numeric" value={mins} onChange={e => setMins(e.target.value)} placeholder="15" /></label>
        <div className="focus" role="group" aria-label="Focus rating (optional)">
          <span className="muted">Focus</span>
          {[1, 2, 3, 4, 5].map(n => (
            <button key={n} type="button" aria-pressed={focus === n} className={focus === n ? 'on' : ''}
              onClick={() => setFocus(focus === n ? null : n)}>{n}</button>
          ))}
        </div>
      </>}

      {type === 'weight' && <label>Weight (kg)<input inputMode="decimal" value={kg} onChange={e => setKg(e.target.value)} placeholder="68.5" /></label>}

      <button className="primary" disabled={busy}>{busy ? 'Sending…' : 'Log ' + TYPES.find(t => t.id === type)!.label.toLowerCase()}</button>
      {out && <pre className={'reply mono ' + (out.ok ? 'ok' : 'bad')} role="status">{out.text}</pre>}
    </form>
  );
}
