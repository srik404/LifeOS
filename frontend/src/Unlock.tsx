import { useState } from 'react';
import { ApiError, type Config, DEMO, ping, saveConfig } from './api';

// One-time unlock per device: the web app URL and the API_SECRET from Script Properties.
export default function Unlock({ onUnlock }: { onUnlock: (c: Config) => void }) {
  const [url, setUrl] = useState<string>(import.meta.env.VITE_API_URL || '');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function go(c: Config) {
    setBusy(true); setError('');
    try {
      const r = await ping(c);
      if (!r.ok) throw new ApiError('server', 'The API answered, but not OK.');
      saveConfig(c);
      onUnlock(c);
    } catch (e) {
      const err = e as ApiError;
      setError(err.kind === 'auth' ? 'Key not accepted. Copy API_SECRET again from Script properties.'
        : err.kind === 'network' ? 'Could not reach that URL. Check it ends in /exec and the web app is deployed for "Anyone".'
        : err.message);
    } finally { setBusy(false); }
  }

  const valid = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url.trim());
  return (
    <div className="unlock">
      <div className="fx" aria-hidden />
      <form className="card hud" onSubmit={e => { e.preventDefault(); go({ url: url.trim(), secret: secret.trim() }); }}>
        <p className="eyebrow mono">RESTRICTED · AUTHORIZE DEVICE</p>
        <h1>WAR ROOM</h1>
        <label>Web app URL
          <input className="mono" value={url} onChange={e => setUrl(e.target.value)} inputMode="url"
            placeholder="https://script.google.com/macros/s/…/exec" autoComplete="off" spellCheck={false} />
        </label>
        {url && !valid && <p className="hint">Should look like https://script.google.com/macros/s/…/exec</p>}
        <label>Key (API_SECRET)
          <input className="mono" type="password" value={secret} onChange={e => setSecret(e.target.value)}
            autoComplete="off" spellCheck={false} />
        </label>
        {error && <p className="err" role="alert">{error}</p>}
        <button className="primary" disabled={busy || !valid || !secret.trim()}>{busy ? 'Verifying…' : 'Unlock'}</button>
        <p className="hint">Saved on this device only. Settings → Lock removes it.</p>
        <button type="button" className="ghost" onClick={() => go({ url: DEMO, secret: 'demo' })}>Try the demo (fake data, nothing sent)</button>
      </form>
    </div>
  );
}
