"""Backtest the QB/RB/WR/TE matchup edge on past seasons and fit better weights.

For each player-week (weeks 4-18) we compute the edge inputs using only earlier weeks, then compare with how
far the player beat or missed his season-to-date average that week. Fits weights on the training seasons,
checks them on the held-out season, and writes pipeline/weights.json when the fitted weights do better.

Run: python -m pipeline.backtest --train 2023 2024 --test 2025
"""
import argparse
import io
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from pipeline import build, core

FEATURES = ["z_allowed", "z_epa", "z_implied", "z_margin"]
CURRENT = {"z_allowed": 0.45, "z_epa": 0.25, "z_implied": 0.30, "z_margin": 0.0}
OUT = Path(__file__).with_name("weights.json")


def load_season(season, games):
    stats = pd.read_csv(io.BytesIO(build.get(f"{build.NFLVERSE}/stats_player/stats_player_week_{season}.csv", kind="bytes")), low_memory=False)
    raw = build.get(f"{build.NFLVERSE}/pbp/play_by_play_{season}.parquet", kind="bytes")
    pbp = pd.read_parquet(io.BytesIO(raw), columns=["week", "season_type", "posteam", "defteam", "epa", "rush", "qb_dropback",
                                                     "sack", "interception", "fumble_lost", "play_type"])
    return stats[stats.season_type == "REG"], pbp[pbp.season_type == "REG"]


def season_rows(season, stats, pbp, games):
    rows = []
    for week in range(4, core.LAST_REG_WEEK + 1):
        done = list(range(1, week))
        allowed, rush_epa, db_epa, _, _ = build.defense_tables(stats, pbp, done)
        teams = build.team_games(games, season, week, datetime.now(timezone.utc), with_weather=False)
        z_imp = core.zscores({t: v["implied"] for t, v in teams.items()})
        margin = {t: (v["implied"] - v["opp_implied"]) if v["implied"] is not None and v["opp_implied"] is not None else None
                  for t, v in teams.items()}
        z_margin = core.zscores(margin)
        z_allowed = {pos: core.zscores(allowed.get(pos, {})) for pos in build.SKILL}
        z_rush, z_db = core.zscores(rush_epa), core.zscores(db_epa)
        before = stats[stats.week.isin(done)].groupby("player_id").fantasy_points_ppr.agg(["mean", "count"])
        now = stats[(stats.week == week) & stats.position.isin(build.SKILL)]
        for r in now.itertuples():
            team = core.to_sleeper(r.team)
            if team not in teams or r.player_id not in before.index or before.loc[r.player_id, "count"] < 3:
                continue
            opp = teams[team]["opp"]
            rows.append({
                "season": season, "week": week, "pos": r.position,
                "z_allowed": z_allowed[r.position].get(opp, 0.0),
                "z_epa": (z_rush if r.position == "RB" else z_db).get(opp, 0.0),
                "z_implied": z_imp[team], "z_margin": z_margin[team],
                "y": r.fantasy_points_ppr - before.loc[r.player_id, "mean"],
            })
    return rows


def fit(df):
    """Least-squares weights for y ~ features, rescaled so their absolute values sum to 1 (same scale as the labels)."""
    X, y = df[FEATURES].to_numpy(), df.y.to_numpy()
    beta, *_ = np.linalg.lstsq(np.c_[X, np.ones(len(X))], y, rcond=None)
    scale = float(np.abs(beta[:4]).sum())
    return {k: round(float(b) / scale, 3) for k, b in zip(FEATURES, beta[:4])} if scale else None


def corr(df, w):
    edge = sum(df[k] * v for k, v in w.items())
    return float(np.corrcoef(edge, df.y)[0, 1]) if edge.std() else 0.0


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--train", type=int, nargs="+", default=[2023, 2024])
    ap.add_argument("--test", type=int, default=2025)
    ap.add_argument("--rows", help="CSV to cache player-week rows in (reused if it exists)")
    args = ap.parse_args(argv)
    if args.rows and Path(args.rows).exists():
        df = pd.read_csv(args.rows)
    else:
        games = pd.read_csv(io.BytesIO(build.get(build.GAMES_CSV, kind="bytes")), low_memory=False)
        rows = []
        for season in [*args.train, args.test]:
            stats, pbp = load_season(season, games)
            rows += season_rows(season, stats, pbp, games)
            print(f"{season}: {len(rows)} player-weeks so far")
        df = pd.DataFrame(rows)
        if args.rows:
            df.to_csv(args.rows, index=False)
    result = {"trained_on": args.train, "tested_on": args.test, "generated": datetime.now(timezone.utc).strftime("%Y-%m-%d"), "positions": {}}
    for pos in build.SKILL:
        train, test = df[(df.pos == pos) & df.season.isin(args.train)], df[(df.pos == pos) & (df.season == args.test)]
        w = fit(train)
        cur, new = corr(test, CURRENT), corr(test, w) if w else None
        use = dict(w) if w and new > cur + 0.005 else dict(CURRENT)  # only switch for a real improvement
        # Game script: how much the team's expected margin adds on top of the edge, in edge units.
        base = sum(train[k] * v for k, v in use.items() if k != "z_margin")
        b, *_ = np.linalg.lstsq(np.c_[base, train.z_margin, np.ones(len(train))], train.y, rcond=None)
        gs = round(float(b[1] / b[0]), 3) if b[0] > 0 else 0.0
        test_base = sum(test[k] * v for k, v in use.items() if k != "z_margin")
        r_base = float(np.corrcoef(test_base, test.y)[0, 1])
        r_gs = float(np.corrcoef(test_base + gs * test.z_margin, test.y)[0, 1])
        if r_gs <= r_base + 0.005:
            gs = 0.0
        weights = {"z_allowed": use["z_allowed"], "z_epa": use["z_epa"], "z_implied": use["z_implied"], "game_script": gs}
        result["positions"][pos] = {"weights": weights, "test_corr_current": round(cur, 4),
                                    "test_corr_fitted": None if new is None else round(new, 4),
                                    "test_corr_with_game_script": round(r_gs, 4), "fitted": w,
                                    "n_train": len(train), "n_test": len(test)}
        print(f"{pos}: current r={cur:.3f}  fitted r={new}  game script {gs} (r {r_base:.3f} -> {r_gs:.3f})")
    OUT.write_text(json.dumps(result, indent=2) + "\n")
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
