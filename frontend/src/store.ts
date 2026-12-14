// Last snapshot (so the app opens instantly and works offline) and an outbox of logs
// made while offline, sent when the connection is back.
import { type Config, type LogType, type Snapshot, ApiError, fetchSnapshot, sendLog } from './api';

const SNAP = 'lifeos.snapshot';
const OUT = 'lifeos.outbox';

export interface Cached { data: Snapshot; savedAt: number }
export interface Queued { id: string; type: LogType; text: string; at: number }

export function cachedSnapshot(): Cached | null {
  try { return JSON.parse(localStorage.getItem(SNAP) || 'null'); } catch { return null; }
}
export const forgetSnapshot = () => localStorage.removeItem(SNAP);

export async function refresh(cfg: Config): Promise<Cached> {
  const r = await fetchSnapshot(cfg);
  if (!r.ok || !r.data) throw new ApiError('server', r.error || 'Snapshot failed.');
  const c = { data: r.data, savedAt: Date.now() };
  localStorage.setItem(SNAP, JSON.stringify(c));
  return c;
}

export function outbox(): Queued[] {
  try { return JSON.parse(localStorage.getItem(OUT) || '[]'); } catch { return []; }
}
const saveOutbox = (q: Queued[]) => localStorage.setItem(OUT, JSON.stringify(q));

export type LogResult =
  | { status: 'sent'; ok: boolean; message: string }
  | { status: 'queued' };

// Sends now; if the API cannot be reached, keeps it in the outbox instead of losing it.
export async function log(cfg: Config, type: LogType, text: string): Promise<LogResult> {
  try {
    const r = await sendLog(cfg, type, text);
    return { status: 'sent', ok: !!r.ok, message: r.message || r.error || '' };
  } catch (e) {
    if (e instanceof ApiError && e.kind === 'network') {
      saveOutbox([...outbox(), { id: Math.random().toString(36).slice(2), type, text, at: Date.now() }]);
      return { status: 'queued' };
    }
    throw e;
  }
}

// Sends queued logs in order; stops at the first one that still cannot reach the API.
export async function flush(cfg: Config): Promise<{ sent: number; messages: string[] }> {
  let q = outbox();
  const messages: string[] = [];
  let sent = 0;
  while (q.length) {
    const item = q[0];
    try {
      const r = await sendLog(cfg, item.type, item.text);
      messages.push(r.message || r.error || '');
    } catch (e) {
      if (e instanceof ApiError && e.kind === 'network') break;
      messages.push('⚠️ ' + (e as Error).message);
    }
    q = q.slice(1);
    saveOutbox(q);
    sent++;
  }
  return { sent, messages };
}
