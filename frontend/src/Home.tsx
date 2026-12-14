import { useEffect, useRef, useState } from 'react';
import type { Cached } from './store';

const fmtH = (h: number) => h.toFixed(1) + ' h';
const pace = (p: number) => Math.floor(p) + ':' + String(Math.round((p % 1) * 60)).padStart(2, '0');

// 2D home for now; the 3D war-room scene replaces the top of this in Phase 3.
export default function Home({ snap }: { snap: Cached | null }) {
  if (!snap) return <div className="card hud"><p className="muted">No data yet. Log something, or check Settings.</p></div>;
  const d = snap.data, today = d.today;
  const lastSleep = [...d.sleep].sort((a, b) => (a.date < b.date ? -1 : 1)).pop();
  const lifts = d.workout.filter(w => w.date === today);
  const runs = d.run.filter(r => r.date === today);
  const med = d.meditation.filter(m => m.date === today).reduce((a, m) => a + m.minutes, 0);
  const weight = [...d.weight].sort((a, b) => (a.date < b.date ? -1 : 1)).pop();
  const min = Number(d.settings.sleepMin || 7), max = Number(d.settings.sleepMax || 9);

  return (
    <div className="grid">
      <section className="card hud">
        <h2>Last night</h2>
        {lastSleep ? <>
          <p className="big mono">{fmtH(lastSleep.hours)}</p>
          <p className="muted mono">{lastSleep.bed} → {lastSleep.wake} · {lastSleep.date === today ? 'today' : lastSleep.date}</p>
        </> : <p className="muted">No sleep logged yet.</p>}
      </section>

      <section className="card hud">
        <h2>Today</h2>
        <ul className="stats mono">
          <li><span>Training</span><b>{lifts.length ? lifts.length + ' sets · ' + lifts.reduce((a, l) => a + l.volume, 0) + ' kg' : '—'}</b></li>
          <li><span>Run</span><b>{runs.length ? runs.reduce((a, r) => a + r.km, 0) + ' km · ' + pace(runs[runs.length - 1].pace) + ' /km' : '—'}</b></li>
          <li><span>Meditation</span><b>{med ? med + ' min' : '—'}</b></li>
        </ul>
      </section>

      <section className="card hud">
        <h2>Body</h2>
        <ul className="stats mono">
          <li><span>Weight</span><b>{weight ? weight.kg + ' kg' : '—'}</b></li>
          <li><span>Protein target</span><b>{d.proteinTarget} g/day</b></li>
        </ul>
      </section>

      <section className="card hud wide">
        <h2>Sleep · last 7 nights</h2>
        <SleepBars rows={d.sleep} today={today} min={min} max={max} />
      </section>
    </div>
  );
}

// One series -> no legend. Target lines dashed in secondary text colour, named at the end.
// Only the latest bar is labelled; every bar has a hover/focus tooltip; table below.
function SleepBars({ rows, today, min, max }: { rows: Cached['data']['sleep']; today: string; min: number; max: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const [W, setW] = useState(320);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {                       // draw at real pixel width: bars stay <= 24px, text stays 10-11px
    if (!box.current) return;
    const ro = new ResizeObserver(e => setW(Math.max(240, Math.round(e[0].contentRect.width))));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const days = Array.from({ length: 7 }, (_, i) => {
    const t = new Date(today + 'T12:00:00'); t.setDate(t.getDate() - (6 - i));
    const key = t.toISOString().slice(0, 10);
    return { key, label: t.toLocaleDateString(undefined, { weekday: 'short' }), row: rows.find(r => r.date === key) };
  });
  const H = 150, top = 14, base = H - 22, scaleMax = 10, left = 8, right = 34;
  const y = (h: number) => base - (Math.min(h, scaleMax) / scaleMax) * (base - top);
  const slot = (W - left - right) / 7, bw = Math.min(24, slot - 10);
  const last = days.map(d => !!d.row).lastIndexOf(true);
  const bar = (x: number, yy: number, w: number) => {
    const r = Math.min(4, (base - yy) / 2);
    return `M${x},${base} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + w - r} Q${x + w},${yy} ${x + w},${yy + r} V${base} Z`;
  };
  return (
    <div className="chart" ref={box}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={'Sleep hours, last 7 nights: ' + days.map(d => d.label + ' ' + (d.row ? fmtH(d.row.hours) : 'not logged')).join(', ')}>
        <line x1={left} x2={W - right} y1={base} y2={base} className="axis" />
        {days.map((d, i) => {
          const x = left + i * slot + (slot - bw) / 2;
          return (
            <g key={d.key} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
               onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0}>
              <rect x={left + i * slot} y={top} width={slot} height={base - top} fill="transparent" />
              {d.row && <path d={bar(x, y(d.row.hours), bw)} className="bar" />}
              {i === last && d.row && <text x={x + bw / 2} y={y(d.row.hours) - 4} textAnchor="middle" className="val">{d.row.hours.toFixed(1)}</text>}
              <text x={x + bw / 2} y={H - 6} textAnchor="middle" className="tick">{d.label}</text>
            </g>
          );
        })}
        {[min, max].map(v => (
          <g key={v}>
            <line x1={left} x2={W - right} y1={y(v)} y2={y(v)} className="ref" />
            <text x={W - right + 4} y={y(v) + 4} className="tick">{v} h</text>
          </g>
        ))}
      </svg>
      {hover !== null && (
        <div className="tip mono" style={{ left: `${((left + hover * slot + slot / 2) / W) * 100}%` }}>
          {days[hover].label} · {days[hover].row ? fmtH(days[hover].row!.hours) + ' (' + days[hover].row!.bed + '→' + days[hover].row!.wake + ')' : 'not logged'}
        </div>
      )}
      <details className="table-view">
        <summary>Table</summary>
        <table className="mono"><thead><tr><th>Night</th><th>Bed</th><th>Wake</th><th>Hours</th></tr></thead>
          <tbody>{days.map(d => <tr key={d.key}><td>{d.key}</td><td>{d.row?.bed || '—'}</td><td>{d.row?.wake || '—'}</td><td>{d.row ? d.row.hours.toFixed(2) : '—'}</td></tr>)}</tbody>
        </table>
      </details>
    </div>
  );
}
