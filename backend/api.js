/**
 * JSON API for the website. Deployed as the script's web app
 * (Execute as: me, Who has access: Anyone). Security is API_SECRET.
 *
 * The site POSTs a JSON string with Content-Type text/plain (no CORS preflight):
 *   { secret, action: 'ping' }
 *   { secret, action: 'snapshot', days: 30 }
 *   { secret, action: 'log', type: 'sleep'|'lift'|'run'|'med'|'weight', text: '23:40 6:50' }
 *   { secret, action: 'ask', question: '...' }          (AI analyst; debrief: true for the weekly one)
 * Replies: { ok: true, ... } or { ok: false, error }.
 * GET carries no secret (it would sit in URLs and logs): it only says the API is up.
 */

function doGet() {
  return out_({ ok: true, api: 'life-os', note: 'POST JSON as text/plain' });
}

function doPost(e) {
  let req;
  try { req = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return out_({ ok: false, error: 'bad json' }); }
  const secret = prop('API_SECRET');
  if (!secret || typeof req.secret !== 'string' || req.secret !== secret) {
    return out_({ ok: false, error: 'unauthorized' });
  }
  try {
    switch (req.action) {
      case 'ping':     return out_({ ok: true, time: stamp() });
      case 'snapshot': return out_({ ok: true, data: snapshot_(Number(req.days) || 30) });
      case 'ask': {
        const q = String(req.question || '').trim();
        if (!q) return out_({ ok: false, error: 'empty question' });
        if (!aiReady()) return out_({ ok: false, error: 'AI not set up (AI_API_KEY, AI_MODEL)' });
        const answer = req.debrief ? weeklyDebriefNow() : runAnalyst(q.slice(0, 1000));
        return out_({ ok: answer.indexOf('⚠️') !== 0, answer: answer });
      }
      case 'log': {
        const msg = logByType(req.type, String(req.text || ''));
        if (msg === null) return out_({ ok: false, error: 'unknown type' });
        return out_({ ok: msg.indexOf('⚠️') !== 0, message: msg });
      }
      default: return out_({ ok: false, error: 'unknown action' });
    }
  } catch (err) {
    console.error(err);
    return out_({ ok: false, error: String(err) });
  }
}

function snapshot_(days) {
  const since = fmt(Date.now() - Math.min(days, 400) * DAY, 'yyyy-MM-dd');
  const data = { today: today(), at: stamp(), settings: settings(), proteinTarget: proteinTarget(),
    aiReady: aiReady(), debrief: lastDebrief() };
  DATA_TABS.forEach(t => { data[t.toLowerCase()] = strip(readRows(t, since)); });
  return data;
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
