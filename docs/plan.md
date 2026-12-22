# Build plan

1. `pipeline/core.py` — pure functions (week/phase, team codes, implied totals, z-scores, edges, labels, completed weeks, metrics, weather adjustment). Tests first in `pipeline/tests/`.
2. `pipeline/build.py` — downloads Sleeper + nflverse + Open-Meteo, calls `core`, writes `site/data/{meta,players,matchups,projections}.json`. One live run.
3. `site/js/logic.js` — pure per-team math (scoring, best lineup, waivers + FAAB, start/sit, trade values, rankings merge, name matching, CSV parse). Tests first in `site/tests/logic.test.js` (`node --test`).
4. `site/js/{data,sources,store,ocr,app}.js` + `index.html` + `style.css` — data loading, Sleeper/ESPN linking, localStorage/Supabase storage, screenshot OCR, the five tabs.
5. `supabase/schema.sql` with RLS.
6. `.github/workflows/pages.yml` — tests, build data, deploy Pages, Supabase keep-alive.
7. README. Manual check: serve `site/` locally with real data; Sleeper team, manual team, waivers, trade, rankings.
