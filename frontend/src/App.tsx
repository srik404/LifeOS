import { useCallback, useEffect, useState } from 'react';
import { ApiError, type Config, clearConfig, loadConfig } from './api';
import { type Cached, cachedSnapshot, flush, forgetSnapshot, outbox, refresh } from './store';
import Unlock from './Unlock';
import Home from './Home';
import LogPage from './LogPage';
import SettingsPage from './SettingsPage';
import AskPage from './AskPage';

type Route = 'home' | 'log' | 'ask' | 'settings';
const routeOf = (): Route => {
  const h = location.hash.replace('#/', '');
  return h === 'log' || h === 'ask' || h === 'settings' ? h : 'home';
};

export type Sync = { state: 'idle' | 'syncing' | 'ok' | 'offline' | 'error'; note?: string };

export default function App() {
  const [cfg, setCfg] = useState<Config | null>(loadConfig);
  const [snap, setSnap] = useState<Cached | null>(cachedSnapshot);
  const [route, setRoute] = useState<Route>(routeOf);
  const [sync, setSync] = useState<Sync>({ state: 'idle' });
  const [pending, setPending] = useState(outbox().length);

  useEffect(() => {
    const on = () => setRoute(routeOf());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  const lock = useCallback(() => {
    clearConfig(); forgetSnapshot(); setCfg(null); setSnap(null);
  }, []);

  // Send anything queued offline, then pull a fresh snapshot.
  const sync_ = useCallback(async (c: Config) => {
    setSync({ state: 'syncing' });
    try {
      if (outbox().length) await flush(c);
      setPending(outbox().length);
      setSnap(await refresh(c));
      setSync({ state: 'ok' });
    } catch (e) {
      if (e instanceof ApiError && e.kind === 'auth') return lock();
      setSync(e instanceof ApiError && e.kind === 'network'
        ? { state: 'offline', note: 'Offline: showing saved data.' }
        : { state: 'error', note: (e as Error).message });
    }
  }, [lock]);

  useEffect(() => { if (cfg) sync_(cfg); }, [cfg, sync_]);
  useEffect(() => {
    if (!cfg) return;
    const on = () => sync_(cfg);
    window.addEventListener('online', on);
    return () => window.removeEventListener('online', on);
  }, [cfg, sync_]);

  if (!cfg) return <Unlock onUnlock={c => setCfg(c)} />;

  const codename = snap?.data.settings.codename || 'AGENT';
  const site = snap?.data.settings.siteName || 'WAR ROOM';
  return (
    <div className="shell">
      <div className="fx" aria-hidden />
      <header className="top">
        <a href="#/" className="brand">{site}</a>
        <div className="agent mono">
          <span className={'dot ' + sync.state} aria-hidden />
          AGENT {codename}
        </div>
      </header>
      {sync.note && <div className={'banner ' + sync.state} role="status">{sync.note}{snap ? ' Last sync ' + new Date(snap.savedAt).toLocaleString() + '.' : ''}</div>}
      {pending > 0 && <div className="banner offline" role="status">{pending} log(s) waiting to send.</div>}
      <main>
        {route === 'home' && <Home snap={snap} />}
        {route === 'log' && <LogPage cfg={cfg} onLogged={() => { setPending(outbox().length); sync_(cfg); }} />}
        {route === 'ask' && <AskPage cfg={cfg} snap={snap} />}
        {route === 'settings' && <SettingsPage cfg={cfg} snap={snap} pending={pending} onRefresh={() => sync_(cfg)} onLock={lock} />}
      </main>
      <nav className="tabs">
        <a href="#/" className={route === 'home' ? 'on' : ''}>War Room</a>
        <a href="#/log" className={route === 'log' ? 'on' : ''}>Log</a>
        <a href="#/ask" className={route === 'ask' ? 'on' : ''}>Ask</a>
        <a href="#/settings" className={route === 'settings' ? 'on' : ''}>Settings</a>
      </nav>
    </div>
  );
}
