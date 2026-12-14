// Talks to the Life OS Apps Script web app.
// POST with a plain string body: the browser sends text/plain, so there is no CORS preflight.
// The secret lives only in this device's localStorage, entered once on the unlock screen.

export type LogType = 'sleep' | 'lift' | 'run' | 'med' | 'weight';

export interface Snapshot {
  today: string;
  at: string;
  settings: Record<string, string>;
  proteinTarget: number;
  sleep: { date: string; bed: string; wake: string; hours: number; source: string }[];
  workout: { date: string; exercise: string; kg: number; reps: number; sets: number; volume: number; e1rm: number }[];
  run: { date: string; km: number; minutes: number; pace: number }[];
  meditation: { date: string; minutes: number; rating: number | null }[];
  weight: { date: string; kg: number }[];
  aiReady?: boolean;
  debrief?: { at: string; text: string } | null;
}

export interface Config { url: string; secret: string }

const KEY = 'lifeos.config';
export const DEMO = 'demo';

export function loadConfig(): Config | null {
  try { const c = JSON.parse(localStorage.getItem(KEY) || 'null'); return c && c.url && c.secret ? c : null; }
  catch { return null; }
}
export const saveConfig = (c: Config) => localStorage.setItem(KEY, JSON.stringify(c));
export const clearConfig = () => localStorage.removeItem(KEY);

// kind: 'auth' (wrong/missing key), 'network' (never reached the API), 'server' (API said no)
export class ApiError extends Error {
  constructor(public kind: 'auth' | 'network' | 'server', message: string) { super(message); }
}

export async function call<T = any>(cfg: Config, body: Record<string, unknown>, timeoutMs = 25000): Promise<T> {
  if (cfg.url === DEMO) return (await import('./demo')).demoCall(body) as T;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(cfg.url, { method: 'POST', body: JSON.stringify({ ...body, secret: cfg.secret }), signal: ctrl.signal });
  } catch {
    throw new ApiError('network', 'Could not reach the API.');
  } finally {
    clearTimeout(timer);
  }
  let data: any;
  try { data = await res.json(); }
  catch { throw new ApiError('server', 'The API did not answer with JSON (HTTP ' + res.status + '). Check the web app URL and deployment.'); }
  if (data && data.error === 'unauthorized') throw new ApiError('auth', 'The key was not accepted.');
  return data as T;
}

export const ping = (cfg: Config) => call<{ ok: boolean }>(cfg, { action: 'ping' });
export const fetchSnapshot = (cfg: Config, days = 30) =>
  call<{ ok: boolean; data?: Snapshot; error?: string }>(cfg, { action: 'snapshot', days });
export const sendLog = (cfg: Config, type: LogType, text: string) =>
  call<{ ok: boolean; message?: string; error?: string }>(cfg, { action: 'log', type, text });

// The analyst can take a minute or two (several AI steps on the server).
export const ask = (cfg: Config, question: string, debrief = false) =>
  call<{ ok: boolean; answer?: string; error?: string }>(cfg, { action: 'ask', question, debrief }, 240000);
