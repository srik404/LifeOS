# Life OS (WAR ROOM)

Personal gamified life OS. Full plan: [LIFE_OS_BRIEF.md](LIFE_OS_BRIEF.md).

- `backend/` — Google Apps Script (clasp). Includes the existing Time Log bot (`Code.gs`) — do not break it.
- `sim/` — Node simulator for backend logic. Fakes Calendar, Telegram, Script Properties and the clock; no network. Run before every `clasp push`:
  `TZ=Asia/Kolkata node sim/sim.js` (Git Bash; all scenarios must pass; `LOAD_ORDER=reverse` checks no file depends on load order)

Note: clasp stores Apps Script `.gs` files locally as `.js`. `backend/Code.js` is the bot's `Code.gs`.
- `frontend/` — Vite + React + React Three Fiber site, deployed to GitHub Pages.

Secrets (`TELEGRAM_TOKEN`/`BOT_TOKEN`, `DEEPSEEK_API_KEY`, `API_SECRET`) live only in Apps Script Script Properties. Never commit them.
