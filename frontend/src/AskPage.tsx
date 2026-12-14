import { useState } from 'react';
import { ApiError, type Config, ask } from './api';
import type { Cached } from './store';

const EXAMPLES = [
  'Does my sleep change my Flow hours the next day?',
  'What usually comes right before my Brain-killer blocks?',
  'How has my training gone over the last month?',
  'Which days of the week am I most focused?',
];

// The analyst: the server's AI picks what to look at, the server's code does the maths.
export default function AskPage({ cfg, snap }: { cfg: Config; snap: Cached | null }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<'ask' | 'debrief' | null>(null);
  const [answer, setAnswer] = useState<{ ok: boolean; text: string } | null>(null);
  const debrief = snap?.data.debrief;

  async function go(question: string, isDebrief = false) {
    setBusy(isDebrief ? 'debrief' : 'ask'); setAnswer(null);
    try {
      const r = await ask(cfg, question, isDebrief);
      setAnswer({ ok: r.ok, text: r.answer || r.error || 'No answer.' });
    } catch (e) {
      const err = e as ApiError;
      setAnswer({ ok: false, text: err.kind === 'network' ? 'Could not reach the API (offline, or it took too long).' : err.message });
    } finally { setBusy(null); }
  }

  if (snap && snap.data.aiReady === false) {
    return <section className="card hud"><h2>Analyst</h2>
      <p className="muted">The AI is not set up yet. Add AI_API_KEY and AI_MODEL in the Life OS project's Script properties.</p></section>;
  }

  return (
    <div className="grid">
      <form className="card hud wide ask" onSubmit={e => { e.preventDefault(); if (q.trim()) go(q.trim()); }}>
        <h2>Ask the analyst</h2>
        <textarea value={q} onChange={e => setQ(e.target.value)} rows={3} maxLength={1000}
          placeholder="Ask about your own data…" aria-label="Question" />
        <div className="chips">
          {EXAMPLES.map(x => <button type="button" key={x} className="ghost chip" onClick={() => setQ(x)}>{x}</button>)}
        </div>
        <button className="primary" disabled={!!busy || !q.trim()}>{busy === 'ask' ? 'Analysing… (up to a minute or two)' : 'Ask'}</button>
        {answer && <pre className={'reply ' + (answer.ok ? 'ok' : 'bad')} role="status">{answer.text}</pre>}
        <p className="hint">Every number is computed from your data by code and checked before you see it. Anything that can't be traced is marked ⚠️.</p>
      </form>

      <section className="card hud wide">
        <h2>Weekly debrief</h2>
        {debrief ? <>
          <p className="muted mono">{debrief.at}</p>
          <pre className="reply">{debrief.text}</pre>
        </> : <p className="muted">None yet. It arrives Sundays at 21:00, or run one now.</p>}
        <div className="actions">
          <button className="ghost" disabled={!!busy} onClick={() => go('weekly debrief', true)}>
            {busy === 'debrief' ? 'Writing… (up to a minute or two)' : 'Run debrief now'}</button>
        </div>
      </section>
    </div>
  );
}
