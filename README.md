# Life OS (WAR ROOM)

Personal gamified life OS. Full plan: [LIFE_OS_BRIEF.md](LIFE_OS_BRIEF.md).

Two **separate** Apps Script projects, each with its own Telegram bot:

- `timelog/` — the Time Log calendar bot ("Calender Log" script). Its own purpose; Life OS never changes it.
- `backend/` — Life OS ("Life OS" script): its own Telegram bot, the Sheets data store and the web API. It may read the Time Log calendar, never write to it.
- `sim/` — Node simulator for both. Fakes Calendar, Sheets, Telegram, Script Properties and the clock; no network. Run before every `clasp push` (Git Bash; all scenarios must pass):
  `TZ=Asia/Kolkata node sim/sim.js` (both), or `... sim/sim.js timelog` / `... sim/sim.js backend`.
  `LOAD_ORDER=reverse` checks no file depends on load order.
- `frontend/` — Vite + React + React Three Fiber site, deployed to GitHub Pages.

Push each project from its own folder (`cd timelog && clasp push`). clasp stores Apps Script `.gs` files locally as `.js`.

Secrets (`BOT_TOKEN` for each bot, `DEEPSEEK_API_KEY`, `API_SECRET`) live only in each project's Script Properties. Never commit them.
