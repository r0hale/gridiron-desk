"""Builds site/data/*.json from public sources. League-agnostic: takes no username and knows no league.

Run: python -m pipeline.build [--out site/data]
"""
import argparse
import io
import json
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd
import requests

from pipeline import core

SLEEPER = "https://api.sleeper.app"
NFLVERSE = "https://github.com/nflverse/nflverse-data/releases/download"
IDS_CSV = "https://raw.githubusercontent.com/dynastyprocess/data/master/files/db_playerids.csv"
GAMES_CSV = "https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv"
POSITIONS = ["QB", "RB", "WR", "TE", "K", "DEF"]
SKILL = ["QB", "RB", "WR", "TE"]
# Projection stat keys kept so the browser can apply a league's own scoring (Sleeper scoring_settings names).
PROJ_KEYS = {
    "pts_ppr", "pts_half_ppr", "pts_std",
    "pass_yd", "pass_td", "pass_int", "pass_2pt", "pass_att", "pass_cmp",
    "rush_yd", "rush_td", "rush_2pt", "rush_att",
    "rec", "rec_yd", "rec_td", "rec_2pt", "rec_tgt", "fum_lost", "fum", "pass_fd", "rush_fd", "rec_fd",
    "bonus_rec_rb", "bonus_rec_wr", "bonus_rec_te",
    "fgm", "fgm_0_19", "fgm_20_29", "fgm_30_39", "fgm_40_49", "fgm_50p", "fgmiss", "xpm", "xpmiss",
    "sack", "int", "fum_rec", "def_td", "safe", "blk_kick", "ff", "pts_allow", "yds_allow", "def_st_td",
}
# Approximate stadium coordinates by nflverse stadium_id (for Open-Meteo).
STADIUMS = {
    "ATL97": (33.755, -84.401), "BAL00": (39.278, -76.623), "BOS00": (42.091, -71.264),
    "BUF00": (42.774, -78.787), "CAR00": (35.226, -80.853), "CHI98": (41.862, -87.617),
    "CIN00": (39.095, -84.516), "CLE00": (41.506, -81.700), "DAL00": (32.748, -97.093),
    "DEN00": (39.744, -105.020), "DET00": (42.340, -83.046), "GNB00": (44.501, -88.062),
    "HOU00": (29.685, -95.411), "IND00": (39.760, -86.164), "JAX00": (30.324, -81.637),
    "KAN00": (39.049, -94.484), "LAX01": (33.953, -118.339), "MIA00": (25.958, -80.239),
    "MIN01": (44.974, -93.258), "NAS00": (36.166, -86.771), "NOR00": (29.951, -90.081),
    "NYC01": (40.814, -74.074), "PHI00": (39.901, -75.168), "PHO00": (33.528, -112.263),
    "PIT00": (40.447, -80.016), "SEA00": (47.595, -122.332), "SFO01": (37.403, -121.970),
    "TAM00": (27.976, -82.503), "VEG00": (36.091, -115.184), "WAS00": (38.908, -76.864),
    "LON00": (51.556, -0.280), "LON02": (51.604, -0.066), "MUN01": (48.219, 11.625),
    "MEX00": (19.303, -99.150), "MAD01": (40.453, -3.688), "PAR00": (48.924, 2.360),
    "RIO00": (-22.912, -43.230), "MEL00": (-37.820, 144.983),
}

session = requests.Session()
session.headers["User-Agent"] = "gridiron-desk-data-job"


def get(url, params=None, kind="json", optional=False):
    for attempt in range(4):
        try:
            r = session.get(url, params=params, timeout=60)
            if r.status_code == 404 and optional:
                return None
            r.raise_for_status()
            return r.json() if kind == "json" else r.content
        except requests.RequestException as e:
            if attempt == 3:
                if optional:
                    print(f"warn: {url}: {e}", file=sys.stderr)
                    return None
                raise
            time.sleep(2 ** attempt)


norm_name = core.norm_name


def load_crosswalk():
    """sleeper_id -> {gsis, espn} from the DynastyProcess public id table (fills gaps in Sleeper's own ids)."""
    raw = get(IDS_CSV, kind="bytes", optional=True)
    if not raw:
        return {}
    ids = pd.read_csv(io.BytesIO(raw), low_memory=False, dtype=str)
    ids = ids[ids.sleeper_id.notna()]
    clean = lambda v: None if pd.isna(v) or v in ("NA", "") else str(v).split(".")[0]
    return {clean(r.sleeper_id): {"gsis": clean(r.gsis_id), "espn": clean(r.espn_id)} for r in ids.itertuples()}


# --- inputs -----------------------------------------------------------------

def load_nflverse(season):
    def csv(path):
        raw = get(f"{NFLVERSE}/{path}", kind="bytes", optional=True)
        return pd.read_csv(io.BytesIO(raw), low_memory=False) if raw else None

    stats = csv(f"stats_player/stats_player_week_{season}.csv")
    snaps = csv(f"snap_counts/snap_counts_{season}.csv")
    raw = get(f"{NFLVERSE}/pbp/play_by_play_{season}.parquet", kind="bytes", optional=True)
    cols = ["week", "season_type", "posteam", "defteam", "epa", "rush", "qb_dropback", "sack", "interception",
            "fumble_lost", "play_type", "yardline_100", "rusher_player_id", "receiver_player_id", "pass_attempt"]
    pbp = pd.read_parquet(io.BytesIO(raw), columns=cols) if raw else None
    games = pd.read_csv(io.BytesIO(get(GAMES_CSV, kind="bytes")), low_memory=False)
    if stats is not None:
        stats = stats[stats.season_type == "REG"]
    if pbp is not None:
        pbp = pbp[pbp.season_type == "REG"]
    return stats, snaps, pbp, games


def load_projections(season, weeks):
    """Per-week slim stat lines, plus Sleeper's PPR ADP where the projection rows carry it."""
    out, adp = {}, {}
    params = [("season_type", "regular")] + [("position[]", p) for p in POSITIONS]
    for w in weeks:
        rows = get(f"{SLEEPER}/projections/nfl/{season}/{w}", params=params, optional=True) or []
        wk = {}
        for r in rows:
            a = (r.get("stats") or {}).get("adp_dd_ppr")
            if a and a < 999 and str(r["player_id"]) not in adp:
                adp[str(r["player_id"])] = a
            st = {k: v for k, v in (r.get("stats") or {}).items() if k in PROJ_KEYS and v}
            if st.get("pts_ppr") or st.get("pts_std"):
                wk[str(r["player_id"])] = st
        out[w] = wk
    return out, adp


def fetch_weather(games):
    """One Open-Meteo call for all outdoor games: [(key, lat, lon, kickoff_iso)] -> {key: weather}."""
    if not games:
        return {}
    kos = [datetime.fromisoformat(k.replace("Z", "+00:00")) for *_, k in games]
    data = get("https://api.open-meteo.com/v1/forecast", optional=True, params={
        "latitude": ",".join(str(g[1]) for g in games), "longitude": ",".join(str(g[2]) for g in games),
        "hourly": "temperature_2m,precipitation,wind_speed_10m",
        "wind_speed_unit": "mph", "temperature_unit": "fahrenheit", "precipitation_unit": "inch", "timezone": "UTC",
        "start_date": min(kos).strftime("%Y-%m-%d"), "end_date": (max(kos) + timedelta(hours=4)).strftime("%Y-%m-%d")})
    if not data:
        return {}
    data = data if isinstance(data, list) else [data]
    out = {}
    for (key, *_), ko, d in zip(games, kos, data):
        h = d.get("hourly") or {}
        idx = [i for i, t in enumerate(h.get("time", []))
               if ko <= datetime.fromisoformat(t + ":00+00:00") < ko + timedelta(hours=3)]
        if idx:
            out[key] = {
                "wind_mph": round(max(h["wind_speed_10m"][i] or 0 for i in idx), 1),
                "precip_in": round(max(h["precipitation"][i] or 0 for i in idx), 2),
                "temp_f": round(h["temperature_2m"][idx[0]] or 0),
            }
    return out


# --- outputs ----------------------------------------------------------------

def slim_players(raw, trending, byes, xwalk):
    out = {}
    for pid, p in raw.items():
        pos = p.get("position")
        if pos not in POSITIONS or not p.get("team") or p.get("active") is False:
            continue
        name = p.get("full_name") or f"{p.get('first_name', '')} {p.get('last_name', '')}".strip()
        rank = p.get("search_rank")
        out[pid] = {
            "id": pid, "name": name, "team": p["team"], "pos": pos,
            "age": p.get("age"), "exp": p.get("years_exp"), "bye": byes.get(p["team"]),
            "inj": p.get("injury_status"), "inj_part": p.get("injury_body_part"),
            "practice": p.get("practice_participation"),
            "inj_notes": p.get("injury_notes"),
            "news": datetime.fromtimestamp(p["news_updated"] / 1000, timezone.utc).strftime("%Y-%m-%d")
            if p.get("injury_status") and p.get("news_updated") else None,
            "espn_id": str(p["espn_id"]) if p.get("espn_id") else (xwalk.get(pid) or {}).get("espn"),
            "adp": rank if isinstance(rank, (int, float)) and rank < 1000 else None,
            "trend": trending.get(pid, 0),
        }
    return out


def team_games(games, season, week, now, with_weather=True):
    """Per Sleeper team code: opponent, kickoff, implied totals, roof, weather."""
    g = games[(games.season == season) & (games.game_type == "REG") & (games.week == week)]
    teams, outdoor = {}, []
    for _, r in g.iterrows():
        home_imp, away_imp = core.implied_totals(r.total_line, r.spread_line, r.home_moneyline, r.away_moneyline)
        kickoff = core.kickoff_utc(r.gameday, r.gametime)
        roof = r.roof if isinstance(r.roof, str) else "retractable"
        ko = datetime.fromisoformat(kickoff.replace("Z", "+00:00"))
        if roof in ("outdoors", "open") and r.stadium_id in STADIUMS and now - timedelta(hours=4) < ko < now + timedelta(days=10):
            outdoor.append((r.game_id, *STADIUMS[r.stadium_id], kickoff))
        for team, opp, imp, oimp, home in ((r.home_team, r.away_team, home_imp, away_imp, True),
                                           (r.away_team, r.home_team, away_imp, home_imp, False)):
            teams[core.to_sleeper(team)] = {
                "opp": core.to_sleeper(opp), "home": home, "kickoff": kickoff, "implied": oneplace(imp),
                "opp_implied": oneplace(oimp), "roof": roof, "stadium": r.stadium, "weather": None, "game": r.game_id,
            }
    wx = fetch_weather(outdoor) if with_weather else {}
    for t in teams.values():
        t["weather"] = wx.get(t.pop("game"))
    return teams


def oneplace(x):
    return None if x is None else round(x, 1)


def defense_tables(stats, pbp, weeks):
    """Season-to-date per-defense (Sleeper codes) and per-offense rates over completed weeks."""
    st = stats[stats.week.isin(weeks)]
    per_game = st.groupby(["opponent_team", "position", "game_id"]).fantasy_points_ppr.sum().reset_index()
    allowed = {}
    for (opp, pos), g in per_game.groupby(["opponent_team", "position"]):
        allowed.setdefault(pos, {})[core.to_sleeper(opp)] = float(g.fantasy_points_ppr.mean())
    p = pbp[pbp.week.isin(weeks)]
    rush_epa = {core.to_sleeper(k): float(v) for k, v in p[p.rush == 1].groupby("defteam").epa.mean().items()}
    db = p[p.qb_dropback == 1]
    db_epa = {core.to_sleeper(k): float(v) for k, v in db.groupby("defteam").epa.mean().items()}
    sack_rate = {core.to_sleeper(k): float(v) for k, v in db.groupby("posteam").sack.mean().items()}
    plays = p[p.play_type.isin(["pass", "run"])]
    give = (plays.interception.fillna(0) + plays.fumble_lost.fillna(0)).groupby(plays.posteam).mean()
    giveaway = {core.to_sleeper(k): float(v) for k, v in give.items()}
    return allowed, rush_epa, db_epa, sack_rate, giveaway


def usage(stats, snaps, pbp, weeks):
    key = {(norm_name(r.player_display_name), r.team, int(r.week)): r.player_id
           for r in stats[stats.week.isin(weeks)].itertuples()}
    snap = {}
    if snaps is not None:
        for r in snaps[(snaps.game_type == "REG") & snaps.week.isin(weeks)].itertuples():
            pid = key.get((norm_name(r.player), r.team, int(r.week)))
            if pid:
                snap[(pid, int(r.week))] = float(r.offense_pct)
    rz = pbp[pbp.week.isin(weeks) & (pbp.yardline_100 <= 20)]
    touches = pd.concat([rz[rz.rush == 1].rusher_player_id, rz[rz.pass_attempt == 1].receiver_player_id]).dropna()
    return core.player_metrics(stats, weeks, snap, touches.value_counts().to_dict())


def matchups(players, teams, tables, metrics_by_gsis, gsis_map, week):
    allowed, rush_epa, db_epa, sack_rate, giveaway = tables
    z_imp = core.zscores({t: v["implied"] for t, v in teams.items()})
    z_neg_opp = core.zscores({t: -v["opp_implied"] if v["opp_implied"] is not None else None for t, v in teams.items()})
    z_sack = core.zscores({t: sack_rate.get(v["opp"]) for t, v in teams.items()})
    z_give = core.zscores({t: giveaway.get(v["opp"]) for t, v in teams.items()})
    z_allowed = {pos: core.zscores(allowed.get(pos, {})) for pos in SKILL}
    z_rush, z_db = core.zscores(rush_epa), core.zscores(db_epa)
    rank_allowed = {pos: {t: i + 1 for i, (t, _) in enumerate(sorted(allowed.get(pos, {}).items(), key=lambda kv: -kv[1]))}
                    for pos in SKILL}
    out = {}
    for pid, p in players.items():
        pos, team = p["pos"], p["team"]
        notes = []
        if p["inj"]:
            notes.append(p["inj"] + (f" ({p['inj_part']})" if p["inj_part"] else "")
                         + (f", practice: {p['practice']}" if p["practice"] else ""))
        m = metrics_by_gsis.get(gsis_map.get(pid))
        g = teams.get(team)
        if not g:
            out[pid] = {"edge": None, "label": "Bye", "notes": ["Bye week"] + notes, "metrics": m}
            continue
        opp = g["opp"]
        if pos in SKILL:
            score = core.skill_edge(z_allowed[pos].get(opp, 0.0),
                                    (z_rush if pos == "RB" else z_db).get(opp, 0.0), z_imp[team])
            n = len(rank_allowed[pos])
            r = rank_allowed[pos].get(opp)
            if r and r <= 8:
                notes.append(f"{opp} allow the {'' if r == 1 else ordinal(r) + '-'}most PPR points to {pos}s")
            elif r and r > n - 8:
                k = n - r + 1
                notes.append(f"{opp} allow the {'' if k == 1 else ordinal(k) + '-'}fewest PPR points to {pos}s")
        elif pos == "K":
            score = core.k_edge(z_imp[team], dome=g["roof"] in core.INDOOR_ROOFS)
        else:
            score = core.dst_edge(z_neg_opp[team], z_sack[team], z_give[team])
        imp = g["implied"]
        if pos != "DEF" and imp is not None and imp >= 26:
            notes.append(f"Team implied total {imp} (high)")
        elif pos != "DEF" and imp is not None and imp <= 18:
            notes.append(f"Team implied total {imp} (low)")
        delta, wnote = core.weather_adjust(pos, g["weather"])
        if wnote:
            notes.append(wnote)
        score += delta
        out[pid] = {"edge": round(score, 2), "label": core.edge_label(score), "notes": notes, "metrics": m}
    return out


def ordinal(n):
    return f"{n}{'th' if 11 <= n % 100 <= 13 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def write(out_dir, name, obj):
    (out_dir / f"{name}.json").write_text(json.dumps(obj, separators=(",", ":"), allow_nan=False))


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="site/data")
    args = ap.parse_args(argv)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc)

    state = core.season_state(get(f"{SLEEPER}/v1/state/nfl"))
    season, week, phase = state["season"], state["week"], state["phase"]
    raw_players = get(f"{SLEEPER}/v1/players/nfl")
    trending = {t["player_id"]: t["count"] for t in
                get(f"{SLEEPER}/v1/players/nfl/trending/add", params={"lookback_hours": 48, "limit": 200})}
    stats, snaps, pbp, games = load_nflverse(season)
    byes = core.bye_weeks(games, season)
    xwalk = load_crosswalk()
    players = slim_players(raw_players, trending, byes, xwalk)

    stats_weeks = set(int(w) for w in stats.week.unique()) if stats is not None else set()
    all_done = core.completed_weeks(games, season, stats_weeks, n=18)
    last3 = all_done[-3:]
    meta = {"season": season, "week": week, "phase": phase, "dataThrough": all_done[-1] if all_done else None,
            "generatedAt": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "projWeeks": [], "message": None}

    if phase != "regular":
        meta["message"] = ("Playoffs: league-season tools are paused until next season." if phase == "post"
                           else "Offseason: no games this week. Projections return when the season starts.")
        for name, obj in (("meta", meta), ("players", players), ("matchups", {"teams": {}, "players": {}}),
                          ("projections", {"weeks": {}, "ros": {}})):
            write(out_dir, name, obj)
        print(f"{phase}: wrote players only")
        return

    pweeks = core.projection_weeks(week)
    proj, adp = load_projections(season, range(week, core.LAST_REG_WEEK + 1))
    for pid, a in adp.items():
        if pid in players:
            players[pid]["adp"] = a
    ros = {}
    for wk in proj.values():
        for pid, st in wk.items():
            acc = ros.setdefault(pid, [0.0, 0.0, 0.0])
            for i, k in enumerate(("pts_ppr", "pts_half_ppr", "pts_std")):
                acc[i] += st.get(k, 0) or 0
    ros = {pid: [round(x, 1) for x in v] for pid, v in ros.items()}
    meta["projWeeks"] = pweeks

    teams = team_games(games, season, week, now)
    gsis_map = core.gsis_by_name(players, stats) if stats is not None else {}
    gsis_map.update({pid: x["gsis"] for pid, x in xwalk.items() if x.get("gsis")})
    gsis_map.update({pid: p["gsis_id"].strip() for pid, p in raw_players.items() if (p.get("gsis_id") or "").strip()})
    if stats is not None and pbp is not None and all_done:
        tables = defense_tables(stats, pbp, all_done)
        metrics = usage(stats, snaps, pbp, last3)
        avg = stats[stats.week.isin(all_done)].groupby("player_id").fantasy_points_ppr.mean()
        for gid, m in metrics.items():  # season average next to the last-3 average
            m["avg"] = round(float(avg.get(gid, 0)), 2)
    else:
        tables, metrics = ({}, {}, {}, {}, {}), {}
    mu = matchups(players, teams, tables, metrics, gsis_map, week)

    write(out_dir, "meta", meta)
    write(out_dir, "players", players)
    write(out_dir, "matchups", {"week": week, "teams": teams, "players": mu})
    write(out_dir, "projections", {"weeks": {str(w): proj[w] for w in pweeks}, "ros": ros})
    print(f"season {season} week {week}: {len(players)} players, {len(teams)} teams, data through week {meta['dataThrough']}")


if __name__ == "__main__":
    main()
