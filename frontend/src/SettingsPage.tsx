import { type Config, DEMO } from './api';
import type { Cached } from './store';

export default function SettingsPage({ cfg, snap, pending, onRefresh, onLock }:
  { cfg: Config; snap: Cached | null; pending: number; onRefresh: () => void; onLock: () => void }) {
  const s = snap?.data.settings || {};
  return (
    <div className="grid">
      <section className="card hud">
        <h2>Profile</h2>
        <ul className="stats mono">
          <li><span>Site</span><b>{s.siteName || '—'}</b></li>
          <li><span>Codename</span><b>{s.codename || '—'}</b></li>
          <li><span>Sleep target</span><b>{s.sleepMin}–{s.sleepMax} h</b></li>
          <li><span>Protein</span><b>{s.proteinPerKg} g/kg (or {s.proteinDefault} g)</b></li>
        </ul>
        <p className="hint">Edit these in the Settings tab of the "Life OS Data" Sheet for now. Editing here comes later.</p>
      </section>
      <section className="card hud">
        <h2>Connection</h2>
        <ul className="stats mono">
          <li><span>API</span><b className="clip">{cfg.url === DEMO ? 'DEMO (fake data)' : cfg.url.replace(/^https:\/\/script\.google\.com\/macros\/s\//, '…/')}</b></li>
          <li><span>Last sync</span><b>{snap ? new Date(snap.savedAt).toLocaleString() : 'never'}</b></li>
          <li><span>Waiting to send</span><b>{pending}</b></li>
        </ul>
        <div className="actions">
          <button className="ghost" onClick={onRefresh}>Sync now</button>
          <button className="danger" onClick={() => { if (confirm('Remove the key and cached data from this device?')) onLock(); }}>Lock this device</button>
        </div>
      </section>
    </div>
  );
}
