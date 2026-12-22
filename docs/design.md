# Gridiron Desk — design

Approved design. Decisions taken while building are in `README.md` (formulas and weights) and `docs/plan.md`.

## Goals
- Website anyone can open, hosted free on GitHub Pages from this public repo.
- Five tabs: My Teams, Start/Sit, Waivers, Trade Analyzer, Rankings. Mobile-friendly.
- Add teams four ways: link Sleeper (by username), link a public ESPN league (league ID + season), build by hand (search to add, remove button per player), or upload roster screenshot(s).
- Multiple teams per person, any mix of sources; team switcher.
- Accounts: Supabase email + password (email confirmation OFF; built-in mailer only sends a few emails an hour). Teams sync across devices when signed in; also cached in localStorage so the site fully works signed out, and local teams are uploaded on first sign-in. If `site/config.js` has no Supabase URL/key, hide login and run browser-only.
- Rankings: the app's own (from projections), plus ESPN / FantasyPros / WalterPicks columns that each user imports themselves (CSV upload or pasted list), shown side by side with an average. Each player links to their page on each site (search URL is fine). Imported rankings are private to the user (their Supabase row or localStorage), show the import date, flagged stale after 7 days.
- Weather for outdoor games (Open-Meteo, no key) factored into matchup grades and start/sit, with a visible note.
- Trade values weigh name value and popularity, not only points; dynasty mode accounts for age.

## Anti-goals (failure even if it works)
- Never changes anyone's real lineup, adds, drops, bids or trades. Shows data only.
- Never scrape or republish ESPN, FantasyPros or WalterPicks rankings or content; never copy their names in branding, logos or look.
- Never ask for or store ESPN/Sleeper passwords or cookies.
- No personal data in the repo: no league IDs, team names or rosters. The data job takes no username and knows no league.
- No paid services or API keys required. The Supabase anon key is public-safe only with row-level security; the service-role key never goes in the repo.

## Non-goals (v1)
Draft assistant; private ESPN leagues by link (show a clear message pointing to manual/screenshot); Yahoo/NFL.com links; native app.

## Verified facts (2026-12-22)
Browser can call Sleeper (`Access-Control-Allow-Origin: *`), ESPN league API `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/{season}/segments/0/leagues/{id}?view=mTeam&view=mRoster&view=mSettings` (echoes origin; private leagues return 401; a public league's 200 was not yet tested), and Open-Meteo (`*`). Sleeper's full `/v1/players/nfl` dump (~5 MB) and nflverse parquet are too heavy for the browser, so the data job pre-builds slim JSON. Sleeper player records include `espn_id` for mapping ESPN rosters.

## Pieces
1. `site/`: static HTML/CSS/vanilla JS ES modules, no build step. Libraries from CDN: supabase-js v2, Tesseract.js v5. `site/config.js` holds `SUPABASE_URL` and `SUPABASE_ANON_KEY` (empty by default).
2. `pipeline/` (Python 3.11, pandas + pyarrow, pytest): league-agnostic job writing JSON into `site/data/`: players (slim: id, name, team, pos, age, years_exp, bye, injury status/body part/practice, espn_id, adp, trending adds), meta (season, week, dataThrough, generatedAt), matchups (per player: edge score+label, metrics, notes, opponent, kickoff in UTC ISO, implied totals, roof, weather), projections (raw Sleeper stat lines for this week and next two so the browser applies each league's scoring; plus rest-of-season totals precomputed for PPR/half/standard).
3. `.github/workflows/`: runs pytest, builds data, then publishes `site/` to Pages with `actions/upload-pages-artifact` + `actions/deploy-pages` (never commit data files). Triggers: push to main, manual, daily, plus Thu afternoon and Sun morning (CT). Each run also makes one small request to Supabase (URL + anon key from repo variables, skipped if unset) so the free project isn't paused.
4. `supabase/schema.sql`: tables `teams` (id uuid, user_id, name, source 'sleeper'|'espn'|'manual', source_ref jsonb, scoring, slots jsonb, players jsonb, updated_at) and `imported_rankings` (user_id, source, imported_at, rows jsonb), RLS so a user reads/writes only rows where user_id = auth.uid().
5. README: what it is, how to use it, the formulas and weights chosen, a 5-minute "run your own copy" guide (fork, enable Pages with GitHub Actions source, create Supabase project, run schema.sql, turn off email confirmation, paste URL + anon key into config.js and repo variables), and how to re-enable the schedule (GitHub disables schedules after 60 days of no repo activity).

All per-team math (best lineup, waiver moves and FAAB bids, start/sit verdict, trade verdict) runs in the browser in a pure module with tests (`node --test`).

## Formulas to keep (from the owner's earlier app)
- Week: use `int(state["week"] or state["display_week"])` from Sleeper `/v1/state/nfl` (the old `display_week`-first order scored a finished week on Tuesdays). Handle offseason/postseason (season_type not "regular", week > 18) gracefully.
- Data sources: Sleeper `https://api.sleeper.app/v1` (`/state/nfl`, `/players/nfl`, `/players/nfl/trending/add?lookback_hours=48&limit=200`, `/user/{name}`, `/user/{id}/leagues/nfl/{season}`, `/league/{id}/rosters`, `/league/{id}/users`, `/league/{id}/matchups/{week}`), projections/stats `https://api.sleeper.app/projections/nfl/{season}/{week}?season_type=regular&position[]=QB&...` and `/stats/nfl/...` same shape. nflverse: `https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_week_{season}.csv`, `snap_counts/snap_counts_{season}.csv`, `pbp/play_by_play_{season}.parquet`; schedule + Vegas lines `https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv` (times are ET). Team codes: Sleeper LAR = nflverse LA, OAK→LV. DEF players in Sleeper have the team code as id.
- Implied totals: fav = (total + |spread|)/2, dog = (total − |spread|)/2; home is favorite if home moneyline < away moneyline (else spread_line > 0).
- Z-scores across teams (population stdev, 0 for missing). Edge for QB/RB/WR/TE: 0.45·z(opponent PPR points allowed per game to that position) + 0.25·z(opponent EPA allowed per play: rush EPA for RB, dropback EPA for others) + 0.30·z(own team implied total). K: 0.7·z(implied) + 0.3 if dome. DST: 0.5·z(−opponent implied) + 0.25·z(opponent sack rate per dropback) + 0.25·z(opponent giveaway rate per play). Labels: Smash ≥ 0.9, Plus ≥ 0.35, Neutral > −0.35, Tough > −0.9, else Avoid. Notes: opponent top-8 / bottom-8 vs the position, implied ≥ 26 or ≤ 18, injury + practice status, bye.
- Metrics over the last 3 completed weeks: PPR avg and last-3 avg, snap %, target share, air-yards share, WOPR, aDOT, EPA per target/rush/dropback, red-zone touches. "Last 3" must exclude a week still in progress (on Sundays the newest stats week may hold only Thu/Sat games).
- Best lineup: greedy, fill fixed slots first then flex slots (FLEX = RB/WR/TE, SUPER_FLEX = QB/RB/WR/TE, REC_FLEX = WR/TE, WRRB_FLEX = WR/RB), highest usable projection first; Out/IR/PUP/Sus/NA/Doubtful or bye count as unusable.
- Waivers: weekly usable score = 0.8·projection + 0.2·last-3 average (projection alone if no recent games; 0 if out this week or bye). Team score = Σ over this week and next two weeks with weights 0.5/0.3/0.2 of (best-lineup points + 0.12·Σ best bench player per QB/RB/WR/TE). Gain of add/drop = new team score − old. Penalties: −(6 dynasty / 2 redraft)·max(0, market(drop) − market(add)) with market = max(0, (200 − ADP)/200); −3 for dropping a dynasty QB/RB/WR/TE with ≤ 1 year experience. Swap K for K and DEF for DEF; don't drop your only K/DEF for a skill player. Tiers: Strong ≥ 2, Solid ≥ 1, Marginal ≥ 0.25 (skip below). Max 6 moves, each add/drop used once. FAAB bid = clamp(round(left·min(0.35, 0.01 + 0.03·gain + 0.04 if trending ≥ 100k)), 1, left); K/DEF capped at 3%. Free-agent pool for Sleeper = players not on any roster; for ESPN/manual teams = top players by the app's rankings not on the user's roster, labelled as such since the app can't see that league's free agents. Stop looking ahead past week 18 (don't project beyond the season).
- Chosen and documented in the README: the weather adjustment, the trade value formula (rest-of-season points + market value + popularity from trending adds; dynasty age curve by position), the fairness threshold, and the start/sit verdict (projection nudged by edge score, one-line reason).

## Screenshot import
Tesseract.js in the browser; images never uploaded. Fuzzy-match text lines to player names (normalize case, punctuation, Jr/Sr/II/III; small edit distance), then a confirm checklist with team/position and "did you mean…?" alternatives; nothing saved until confirmed.

## Review focus (tested)
1. Players with no projection (rookies, injured, bye) give 0, never a crash or NaN.
2. DEF ids are team codes; LAR/LA mapping both ways.
3. Offseason, week 18, playoffs: no crash, sensible message.
4. Same or similar names (e.g. two players named Mike Williams) in screenshot and rankings import: the confirm step shows team/position, never silently picks.
5. Supabase not configured or unreachable: site still works with localStorage and says so.
