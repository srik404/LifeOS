# LIFE OS — Project Brief (codename: WAR ROOM)

Hand this file to Claude Code at the start of the build session. It holds every decision made in planning.

## 1. Vision
A personal, gamified "life OS" for one user (the owner). Script time zone: Asia/Kolkata.
It tracks sleep, nutrition, workouts, meditation, study and career, turns them into RPG-style stats, and finds patterns
(triggers that kill or create flow). It must work anywhere, on desktop and mobile, with **no Claude session running**.

Two ways in, same data:
- **Website** (main experience): 3D interactive, noir/tactical "agent's war room" feel.
- **Telegram bot** (quick logging on the go): a **separate Life OS bot**, not the time-log bot.

**Two separate systems (decided 2026-12-13).** The Time Log calendar bot has its own purpose and stays exactly as it is, in its own Apps Script project with its own Telegram bot. Life OS is a second Apps Script project with a second Telegram bot. Life OS may **read** the Time Log calendar (same Google account) for productivity data, but never writes to it, and never changes the calendar bot's code.

Single user only. No sign-up, no multi-tenant design.

## 2. Architecture (decided)
| Layer | Choice |
|---|---|
| Frontend | Static site on **GitHub Pages**, built with **Vite + React + React Three Fiber + drei + postprocessing** |
| Backend / API | **Google Apps Script web app** (JSON API via `doGet` / `doPost`) in the **Life OS** Apps Script project (separate from the calendar bot) |
| Database | **Google Sheets**, one tab per domain |
| Productivity source | Existing **Time Log Google Calendar** with colour tiers (see §6) |
| Bot | **Life OS Telegram bot** (own BotFather token, polling every 5 min, one trigger). The calendar bot is separate and untouched |
| AI | **DeepSeek API** (OpenAI-compatible, `https://api.deepseek.com/chat/completions`, model `deepseek-chat`), called **only from Apps Script** via `UrlFetchApp` |
| Deploy | `clasp` for Apps Script; GitHub Actions → Pages for frontend |

### API rules
- Auth: a long random `API_SECRET` in Script Properties. The frontend stores it in `localStorage` after a one-time unlock screen and sends it with each request. Reject requests without it.
- Avoid CORS preflight: send POST bodies as `text/plain` (JSON string inside), no custom headers. The Apps Script web app returns a redirect to googleusercontent; `fetch` follows it.
- Web app deployment: "Execute as: me", "Who has access: Anyone" (security comes from the secret).
- Secrets (`TELEGRAM_TOKEN`, `DEEPSEEK_API_KEY`, `API_SECRET`) live only in Script Properties. Never in the repo, never in frontend code.
- Frontend caches the last data snapshot so it opens instantly and shows stale-but-useful data offline.

## 3. Repo layout
```
life-os/
  LIFE_OS_BRIEF.md
  timelog/            # clasp project: the Time Log calendar bot (original, keep separate)
    Code.gs
  backend/            # clasp project: Life OS (its own script and Telegram bot)
    core.gs           # Life OS bot: polling, routing, setup()
    api.gs            # doGet/doPost router
    sheets.gs         # schema + read/write helpers
    sleep.gs food.gs workout.gs meditation.gs study.gs career.gs
    stats.gs          # XP, levels, streaks
    review.gs         # weekly patterns
    deepseek.gs
  sim/                # node simulator for both projects (sim/sim.js [timelog|backend])
  frontend/           # Vite app
```

## 4. Visual direction
Noir, tactical, high-end spy-thriller **mood only**. **No** Batman logo, **no** Agent 47 / John Wick likeness, names or trademarks — original design.

Palette:
- Void black `#0a0a0a` · Gunmetal `#1c1f24` · Steel line `#2e333b`
- Blood red `#b3001b` · Crimson glow `#ff1f3d` (alerts, XP gains, active states)
- Gold accent `#c9a24d` (ranks, achievements, rare drops)
- Text: off-white `#e8e6e3`, muted `#8a8f98`

Type: condensed sans for headings (e.g. "Oswald" / "Barlow Condensed"), mono for data (e.g. "JetBrains Mono").
Effects: subtle scanlines, red bloom, film grain, HUD corner brackets, typewriter/decrypt text reveals, short glitch on level-up.

### Home scene (decided: war room)
- A dark tactical table in a dim room. Above it, a **holographic human silhouette** (generic CC0 mannequin or procedural low-poly — no recognisable character) in red wireframe.
- Body zones glow by stat: arms/chest → STR, legs → END, head → FOCUS + KNOW, heart → VITALITY, aura/ring → CAREER.
- Floating HUD panels around the hologram: today's missions, streaks, rank, last log.
- Interaction: drag/orbit (touch on mobile), tap a body zone → zoom into that stat's panel with history charts. Mobile: gyroscope parallax tilt.
- Performance: target 60fps desktop, 30+ mobile. Detect low-end devices → reduce bloom, particles, pixel ratio. Lazy-load the 3D scene; the logging UI must work even before 3D loads.

### Pages
War Room (home) · Log (fast entry forms for every module) · Stats (per-stat history) · Quiz · Weekly Debrief · Settings (unlock/secret, food table editor).

## 5. Modules
| Module | Input (web + Telegram) | Stored | Feeds |
|---|---|---|---|
| Sleep | Bot asks each morning; or `/sleep 23:40 6:50`; web form | bed, wake, hours | VITALITY |
| Nutrition | `/ate 2 roti dal paneer`; web form | items, kcal, protein | VITALITY |
| Workout | `/lift bench 60x8x3`; web form | sets, volume, est. 1RM (Epley) | STR |
| Run/cardio | `/run 5km 32min` | distance, time, pace | END |
| Meditation | `/med 15 [focus 1-5]` | minutes, rating | FOCUS |
| Study | `/study battery-SOH 45 <notes>` | topic, minutes, notes | KNOW |
| Quiz | Sunday quiz on web + Telegram buttons | answers, score | KNOW |
| Career | `/career <win>`; work-tagged Flow hours from calendar | wins, deep-work hours | CAREER |
| Productivity | Time Log calendar tiers | hours per tier per day | FOCUS, CAREER, patterns |

### Nutrition detail
Personal **FoodTable** sheet (item, serving, kcal, protein) for the ~50 foods actually eaten. Unknown item → DeepSeek estimates kcal/protein → bot/web asks the owner to confirm once → saved to FoodTable. Never re-ask a known item.

### Quiz detail
Weekly (Sunday), DeepSeek generates multiple-choice questions from that week's study notes plus a sample of older notes. Store questions in a Cards sheet. Missed questions come back more often (simple spaced repetition: box 1–5). If DeepSeek fails, fall back to stored cards.

## 6. Rules carried over from the calendar bot (apply to the Life OS bot; the calendar bot itself is not modified)
Calendar colour tiers: F Flow (3 Grape) · S Shallow (1 Lavender) · X Fixed (10 Basil, 2 Sage) · T Time-pass (5 Banana) · D Drainer (6 Tangerine) · K Brain-killer (11 Tomato) · R Recovery (8 Graphite) · G Training (9 Blueberry) · plan = 7 Peacock or default colour.
- Read tiers with `tierOf(ev)`, never from description alone. Colour is the data.
- Triggers: `poll` only. New timed jobs go inside `runSchedule()` with a once-per-period property key. No new triggers.
- `callback_data` under 64 bytes.
- Every user message gets a reply (success or clear error).
- Never create a block over already-logged time (`coveredUntil` / `createBlock`).
- New features must reduce taps/typing. Never predict the day; record only what happened.
- Review language stays neutral: patterns, no guilt.
- Test every backend change in `sim/` with `TZ=Asia/Kolkata`, all scenarios passing, before pushing.

## 7. Game layer
Stats: **STR, END, FOCUS, KNOW, VITALITY, CAREER**. Each has XP → level (curve: `xpForLevel(n) = 100 * n^1.5`, tune later).
Starting XP rules (tune later):
- STR: volume-based, PR bonus +50.
- END: per km, pace PR bonus.
- FOCUS: meditation minutes + Flow-tier hours; Brain-killer hours give 0 (never negative).
- KNOW: study minutes + quiz score.
- VITALITY: sleep 7–9 h and protein target hit.
- CAREER: work Flow hours + logged wins.
Overall **rank** from total level: Recruit → Operative → Field Agent → Specialist → Shadow → Legend (original names).
Streaks per module with small XP multipliers. Daily "missions" (3 auto-picked from weakest stats). Level-up = glitch + gold flash animation.

## 8. Weekly Debrief (Sunday)
Sent to Telegram and shown on web. Correlations such as: sleep hours vs next-day Flow hours, meal timing/size vs afternoon Drainer/Brain-killer blocks, meditation days vs Flow. Show the numbers plainly, no judgement. DeepSeek may write a short neutral summary from the computed numbers (never invent numbers).

## 9. Build order (each phase ends usable)
0. **Setup:** `clasp clone` the calendar bot into `timelog/` (reference + read-only source of tier rules), create repo, sim.
1. **Backend core:** Sheets schema, API router with secret, sleep/workout/run/meditation endpoints + bot commands.
2. **Frontend shell:** unlock screen, Log page (works without 3D), data cache, deploy to Pages.
3. **War Room 3D scene:** hologram, zones, HUD panels, mobile performance tiers.
4. **Nutrition:** FoodTable, `/ate`, DeepSeek fallback.
5. **Study + Quiz:** notes, DeepSeek question generation, Sunday quiz (web + Telegram).
6. **Game layer:** XP, levels, ranks, streaks, missions, level-up effects.
7. **Weekly Debrief + pattern engine.**

## 10. Owner-only steps
Authorize Google scopes · deploy/redeploy the web app · set Script Properties · create the DeepSeek API key · enable GitHub Pages · `clasp login`. Claude must never print or commit secrets.

## 11. Decisions for Phase 1 (decided 2026-12-13; Claude picked these at the owner's request, all changeable later)
- **Sleep input:** the bot asks each morning (no wearable). It goes in `runSchedule()` with a once-per-day key, first ask at the start of the ping window (05:00). One tap or one line (`23:40 6:50`); `/sleep` still works anytime.
- **Body weight:** tracked, optional. `/weight 68.5` or the web form, no daily prompt. Units: kg and km.
- **Targets:** protein **1.6 g per kg of body weight**, using the latest logged weight, or **100 g/day** until a weight is logged. No calorie target: calories are recorded, not scored. Sleep target 7–9 h (VITALITY rule, §7). All targets live in a Settings sheet and can be edited from the web Settings page.
- **Names:** the site is **WAR ROOM**. Agent codename in the HUD: **NIGHTJAR**. Both are Settings values, not hard-coded.
