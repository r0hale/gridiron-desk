# Gridiron Desk

Free, open-source fantasy football tools that run in your browser: **My Teams, Start/Sit, Waivers, Trade Analyzer, Rankings**. Works on phones. No ads, no paid APIs.

Gridiron Desk only shows information. It never changes your lineup, never adds, drops, bids or trades, and never asks for your Sleeper or ESPN password.

## Using it

1. Open the site and go to **My Teams**. Add a team any of four ways:
   - **Link Sleeper**: type your Sleeper username. Every team you own that season shows up; tick the ones you want.
   - **Link a public ESPN league**: league ID (the `leagueId=` number in your league's URL) and season. Private leagues can't be read; use one of the next two options.
   - **Build by hand**: name the team, then search and add players. Every player has a remove button.
   - **From screenshots**: upload one or more roster screenshots. Text is read on your device (images are never uploaded), then you confirm each match. If two players share a name, the row starts unticked and you pick by team and position.
2. Set **Scoring** (PPR / Half / Standard), **Format** (redraft / dynasty) and **FAAB left** per team. Linked Sleeper teams use the league's own scoring for QB/RB/WR/TE.
3. Switch teams with the **Team** menu. Use the other tabs.
4. **Injuries** lists injured players on your teams (or everyone), refreshed with the daily data run, with an estimated return window.
5. **Weather** shows every game this week with kickoff, stadium, roof, forecast and what it means for fantasy, plus which of your players are in each game.

**Accounts (optional).** If the site owner has set up accounts, sign in with email + password and your teams and imported rankings sync across devices. Without an account everything is saved in your browser. Teams you made before signing in are uploaded the first time you sign in.

**Rankings.** The "App" column ranks players by rest-of-season projected points. You can add your own ESPN, FantasyPros and WalterPicks columns by importing a CSV or pasting a list (`1. Player Name` per line, or a CSV with `Rank, Player, Team, Pos`). Imports are private to you, show their date, and are marked stale after 7 days. Gridiron Desk never downloads or republishes those sites' rankings; each player row links to a search on each site.

## How the numbers work

Data is rebuilt by a scheduled GitHub Action from public sources: Sleeper (players, injuries, projections, trending adds, ADP), nflverse (weekly stats, snap counts, play-by-play, schedule and Vegas lines), Open-Meteo (game-time weather) and the DynastyProcess player-ID table (to map Sleeper ↔ ESPN ↔ nflverse ids).

**Week.** `week` from Sleeper's state, falling back to `display_week`. Outside the regular season (or after week 18) the weekly tools pause with a message. Look-ahead never goes past week 18.

**Matchup edge** (z-scores across teams, population stdev, missing = 0):
- QB/RB/WR/TE: 0.45·z(opponent PPR points allowed per game to the position) + 0.25·z(opponent EPA allowed per play: rushes for RBs, dropbacks for others) + 0.30·z(team implied total).
- K: 0.7·z(implied total) + 0.3 in a dome.
- DEF: 0.5·z(−opponent implied total) + 0.25·z(opponent sack rate per dropback) + 0.25·z(opponent giveaways per play).
- Implied totals: favorite = (total + |spread|)/2, underdog = (total − |spread|)/2; the favorite is the team with the lower moneyline (else by spread sign).
- **Game script** (backtested, see below): QB −0.06 and WR −0.39 × z(team's expected margin = implied total − opponent's). Big favorites lean on the run late, so their passing game does a little worse than the matchup alone suggests. RB and TE get no game-script term because it didn't help them on held-out data. Players on teams favored or dogged by 7+ get a note.
- Labels: Smash ≥ 0.9, Plus ≥ 0.35, Neutral > −0.35, Tough > −0.9, else Avoid.
- **Weather** (outdoor and open-roof games within 10 days; domes, closed and unknown retractable roofs are skipped), using the worst hour of the first three hours after kickoff:
  - wind ≥ 15 mph: QB/WR/TE −0.25, K −0.4; wind ≥ 20 mph: QB/WR/TE −0.5, K −0.8
  - precipitation ≥ 0.1 in/hr (rain, or snow at ≤ 32°F): QB/WR/TE −0.15, K −0.2
  - RB and DEF are not adjusted. A note on the player says what was applied.
- Usage metrics cover the last 3 *completed* weeks (a week with unfinished games is skipped): PPR average, season average, snap %, target share, air-yards share, WOPR, aDOT, EPA per target / rush / dropback, red-zone touches.

**Injury return windows** are estimates from typical recovery times, not team reports: Questionable = game-time decision this week; Doubtful = back in 1–2 weeks; Out by body part (concussion 1–2 weeks, most muscle/joint sprains 1–3, knee/shoulder 1–4, MCL/high ankle/foot 2–6, fractures 4–8, pectoral 6–12, ACL/Achilles/Lisfranc = likely season-ending, unknown 1–3); IR/PUP at least 4 games. Coach's decisions, suspensions and non-football lists get no estimate.

Team badges are plain colored tiles with the team code; no league or team logos are used.

**Floor and ceiling.** Each player's 20th and 80th percentile weeks this season (4+ games), as multiples of his average, applied to this week's projection. A wide range means boom-or-bust; a narrow one means steady.

**Teammate out.** When a team's main target-getter (≥ 18% of targets, WR/TE) or lead back (≥ 35% of carries) is Out, Doubtful, on IR/PUP or suspended, healthy teammates at those positions (≥ 5% share) get flagged with the share that opened up. Shares are season-to-date on the player's current team, over the weeks he played.

**Usage details** (Start/Sit): snap %, target share, Next Gen Stats separation, rush yards over expected per carry and time to throw (season, from nflverse), and FTN charting's catchable and contested target rates.

**Vegas anytime-TD odds (optional).** Add a free [The Odds API](https://the-odds-api.com) key as a repo secret named `ODDS_API_KEY`. Props are fetched only on the Thursday and Sunday runs and manual runs (about 150 of the free 500 monthly requests), averaged across sportsbooks, and shown in Start/Sit reasons.

**Backtest.** `python -m pipeline.backtest` (or the "Backtest matchup weights" workflow) rebuilds each 2023–2025 player-week using only earlier weeks, and checks how well the edge predicts beating the player's season average. It fits weights on 2023–24, tests on 2025, and writes `pipeline/weights.json`, which the data job reads. The 2026-12 run: the original weights beat refit ones on the held-out season (correlation QB 0.13, RB 0.08, TE 0.08, WR 0.02), so they stay; the game-script term raised QB to 0.13 and WR to 0.04 and was adopted for those two only. Small correlations are normal here: weekly fantasy scoring is mostly noise.

**Start/Sit.** score = this week's projection × (1 + 0.06 × edge), edge capped to ±2 (so at most ±12%). Out, Doubtful, IR, PUP, suspended, NA or on bye = 0. Within 0.5 points is called a coin flip. Each player gets a one-line reason (projection, matchup label and opponent, weather, injury).

**Best lineup.** Greedy: fixed slots first, then FLEX (RB/WR/TE), SUPER_FLEX (QB/RB/WR/TE), REC_FLEX (WR/TE), WRRB_FLEX (WR/RB), always the highest usable projection. Out/Doubtful only count against the current week; IR/PUP/Sus/NA count against every week.

**Waivers.**
- Weekly score = 0.8 × projection + 0.2 × last-3 average (projection only with no recent games; 0 if unusable).
- Team score = Σ over this week and the next two (weights 0.5 / 0.3 / 0.2) of best-lineup points + 0.12 × the best bench player at each of QB/RB/WR/TE.
- Gain of an add/drop = new team score − old, minus (6 dynasty / 2 redraft) × max(0, market(drop) − market(add)) where market = max(0, (200 − ADP)/200), minus 3 for dropping a dynasty QB/RB/WR/TE with ≤ 1 year of experience.
- K swaps only for K and DEF only for DEF; your only K/DEF is never dropped for a skill player.
- Tiers: Strong ≥ 2, Solid ≥ 1, Marginal ≥ 0.25. At most 6 moves, each player used once.
- FAAB bid = clamp(round(left × min(0.35, 0.01 + 0.03 × gain + 0.04 if ≥ 100k recent adds)), 1, left); K/DEF capped at 3%.
- Free agents: for Sleeper, players on no roster in your league (as of your last refresh). For ESPN and hand-built teams the app can't see your league, so it shows top-ranked players not on your roster and says so.

**Trade values.**
- market = max(0, (200 − ADP)/200); popularity = min(1, log10(1 + adds in the last 48h) / 5).
- Redraft: rest-of-season points + 40 × market + 10 × popularity.
- Dynasty: (rest-of-season points + 120 × market + 10 × popularity) × age multiplier, + 10 for players in their first two seasons. Age multipliers:
  - RB: ≤24 1.15, ≤26 1.0, 27 0.85, 28 0.7, older 0.55
  - WR: ≤26 1.1, ≤28 1.0, 29 0.85, 30 0.7, older 0.55
  - TE: ≤27 1.05, ≤29 1.0, 30 0.85, 31 0.7, older 0.55
  - QB: ≤30 1.05, ≤33 1.0, ≤35 0.85, 36 0.7, older 0.5
- Packages: the best player counts 100%, the next 85%, 70%, then 55% each (so two nickels don't equal a quarter).
- Fair if the two sides are within 10% of the larger side.

## Run your own copy (about 5 minutes)

1. **Fork** this repo on GitHub.
2. In your fork: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. **Actions** tab → enable workflows → run **Build data and publish site** once. Your site appears at `https://<you>.github.io/gridiron-desk/`.
4. Accounts (optional — skip to run browser-only):
   1. Create a free project at [supabase.com](https://supabase.com).
   2. **SQL Editor** → paste and run [`supabase/schema.sql`](supabase/schema.sql) (creates the tables with row-level security).
   3. **Authentication → Sign In / Providers → Email**: turn **Confirm email** off (the built-in mailer only sends a few emails per hour).
   4. **Project Settings → API**: copy the Project URL and the `anon` public key into [`site/config.js`](site/config.js) and commit.
   5. In GitHub: **Settings → Secrets and variables → Actions → Variables**: add `SUPABASE_URL` and `SUPABASE_ANON_KEY` with the same values. Each data run pings the project so the free tier doesn't pause it.

   The anon key is meant to be public; row-level security is what keeps each user's rows private. Never put the `service_role` key in the repo.

**Schedule.** Data rebuilds daily, Thursday afternoon and Sunday morning (Central), and on every push to `main`. GitHub turns off scheduled workflows after 60 days with no repo activity. To turn it back on: **Actions → Build data and publish site → Enable workflow** (or push any commit).

## Developing

```bash
pip install -r pipeline/requirements.txt
```

```bash
python -m pytest -q pipeline && npm test
```

```bash
python -m pipeline.build --out site/data && python -m http.server 8000 -d site
```

Then open http://localhost:8000. Layout: `site/` (static HTML/CSS/JS modules, no build step; all per-team math in `site/js/logic.js`), `pipeline/` (Python data job), `supabase/schema.sql`, `.github/workflows/pages.yml`, design notes in `docs/`. Data files are built in CI and never committed.

Not affiliated with Sleeper, ESPN, FantasyPros, WalterPicks or the NFL.
