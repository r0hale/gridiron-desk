"""Pure functions for the data job. No network, no files."""
import re
import unicodedata
from datetime import datetime
from statistics import mean, pstdev
from zoneinfo import ZoneInfo

import pandas as pd

LAST_REG_WEEK = 18
TO_SLEEPER = {"LA": "LAR", "OAK": "LV", "SD": "LAC", "STL": "LAR"}
TO_NFLVERSE = {"LAR": "LA"}
INDOOR_ROOFS = {"dome", "closed"}


def season_state(state):
    """Season, week and phase from Sleeper /v1/state/nfl. `week` first: display_week jumps ahead on Tuesdays."""
    week = int(state.get("week") or state.get("display_week") or 0)
    season = int(state.get("season") or 0)
    stype = state.get("season_type")
    if stype == "regular" and 1 <= week <= LAST_REG_WEEK:
        phase = "regular"
    elif stype == "post" or (stype == "regular" and week > LAST_REG_WEEK):
        phase = "post"
    else:
        phase = "off"
    return {"season": season, "week": week, "phase": phase}


def projection_weeks(week, ahead=3):
    return [w for w in range(week, week + ahead) if w <= LAST_REG_WEEK]


def to_sleeper(code):
    return TO_SLEEPER.get(code, code) if code else code


def to_nflverse(code):
    return TO_NFLVERSE.get(code, code) if code else code


def _num(x):
    return None if x is None or (isinstance(x, float) and x != x) else float(x)


def implied_totals(total, spread, home_ml, away_ml):
    """(home, away) implied points. nflverse spread_line > 0 means home favored."""
    total, spread, home_ml, away_ml = map(_num, (total, spread, home_ml, away_ml))
    if total is None:
        return None, None
    fav, dog = (total + abs(spread or 0)) / 2, (total - abs(spread or 0)) / 2
    if home_ml is not None and away_ml is not None and home_ml != away_ml:
        home_fav = home_ml < away_ml
    else:
        home_fav = (spread or 0) > 0
    return (fav, dog) if home_fav else (dog, fav)


def zscores(values):
    """Population z-scores over the non-missing values; missing -> 0."""
    present = [v for v in values.values() if v is not None]
    if len(present) < 2:
        return {k: 0.0 for k in values}
    mu, sd = mean(present), pstdev(present)
    return {k: 0.0 if v is None or sd == 0 else (v - mu) / sd for k, v in values.items()}


DEFAULT_WEIGHTS = {"z_allowed": 0.45, "z_epa": 0.25, "z_implied": 0.30, "game_script": 0.0}


def skill_edge(z_allowed, z_epa, z_implied, weights=None, z_margin=0.0):
    """Matchup edge; weights and the game-script term (team's expected margin) come from pipeline/weights.json."""
    w = {**DEFAULT_WEIGHTS, **(weights or {})}
    return (w["z_allowed"] * z_allowed + w["z_epa"] * z_epa + w["z_implied"] * z_implied
            + w["game_script"] * z_margin)


def k_edge(z_implied, dome):
    return 0.7 * z_implied + (0.3 if dome else 0.0)


def dst_edge(z_neg_opp_implied, z_opp_sack_rate, z_opp_giveaway_rate):
    return 0.5 * z_neg_opp_implied + 0.25 * z_opp_sack_rate + 0.25 * z_opp_giveaway_rate


def edge_label(score):
    if score >= 0.9:
        return "Smash"
    if score >= 0.35:
        return "Plus"
    if score > -0.35:
        return "Neutral"
    if score > -0.9:
        return "Tough"
    return "Avoid"


def weather_adjust(pos, w):
    """(edge delta, note). Wind >= 15 mph and steady rain/snow hurt passing and kicking."""
    if not w:
        return 0.0, None
    wind, precip, temp = w.get("wind_mph") or 0, w.get("precip_in") or 0, w.get("temp_f")
    delta, notes = 0.0, []
    if wind >= 15:
        big = wind >= 20
        delta += {"QB": 0.5, "WR": 0.5, "TE": 0.5, "K": 0.8}.get(pos, 0) * (1 if big else 0.5)
        notes.append(f"Wind {round(wind)} mph")
    if precip >= 0.1:
        delta += {"QB": 0.15, "WR": 0.15, "TE": 0.15, "K": 0.2}.get(pos, 0)
        notes.append("snow" if temp is not None and temp <= 32 else "rain")
    if not delta:
        return 0.0, None
    return -delta, ", ".join(notes).capitalize() + ": passing/kicking downgraded"


def completed_weeks(games, season, stats_weeks, n=3):
    """Last n regular weeks whose games are all final and which have stats."""
    g = games[(games.season == season) & (games.game_type == "REG")]
    done = g.groupby("week").home_score.apply(lambda s: s.notna().all())
    weeks = sorted(int(w) for w, ok in done.items() if ok and int(w) in stats_weeks)
    return weeks[-n:]


def _ratio(a, b):
    return float(a) / float(b) if b else None


def player_metrics(stats, weeks, snaps, redzone):
    """Per-player usage over `weeks` (keyed by nflverse player_id). Never returns NaN."""
    out = {}
    s = stats[stats.week.isin(weeks)].fillna(0)
    for pid, g in s.groupby("player_id"):
        sn = [snaps[(pid, w)] for w in weeks if (pid, w) in snaps]
        targets, carries = g.targets.sum(), g.carries.sum()
        dropbacks = g.attempts.sum() + g.sacks_suffered.sum()
        out[pid] = {
            "last3": round(float(g.fantasy_points_ppr.mean()), 2),
            "games": int(len(g)),
            "snap_pct": round(mean(sn), 3) if sn else None,
            "target_share": round(float(g.target_share.mean()), 3),
            "air_yards_share": round(float(g.air_yards_share.mean()), 3),
            "wopr": round(float(g.wopr.mean()), 3),
            "adot": _round(_ratio(g.receiving_air_yards.sum(), targets)),
            "epa_per_target": _round(_ratio(g.receiving_epa.sum(), targets)),
            "epa_per_rush": _round(_ratio(g.rushing_epa.sum(), carries)),
            "epa_per_dropback": _round(_ratio(g.passing_epa.sum(), dropbacks)),
            "rz_touches": int(redzone.get(pid, 0)),
        }
    return out


def _round(x, n=3):
    return None if x is None else round(x, n)


def kickoff_utc(gameday, gametime):
    et = datetime.fromisoformat(f"{gameday}T{gametime}").replace(tzinfo=ZoneInfo("America/New_York"))
    return et.astimezone(ZoneInfo("UTC")).strftime("%Y-%m-%dT%H:%M:%SZ")


def bye_weeks(games, season):
    g = games[(games.season == season) & (games.game_type == "REG")]
    weeks = sorted(set(int(w) for w in g.week))
    played = {}
    for _, r in g.iterrows():
        for t in (r.home_team, r.away_team):
            played.setdefault(to_sleeper(t), set()).add(int(r.week))
    return {t: next((w for w in weeks if w not in ws), None) for t, ws in played.items()}


def norm_name(s):
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z ]", "", s.replace("-", " "))
    return " ".join(w for w in s.split() if w not in {"jr", "sr", "ii", "iii", "iv", "v"})


def gsis_by_name(players, stats):
    """Sleeper id -> nflverse player_id by (name, team, position), then by (name, position) when unique."""
    exact, loose = {}, {}
    for r in stats.itertuples():
        n = norm_name(r.player_display_name)
        exact[(n, to_sleeper(r.team), r.position)] = r.player_id
        loose.setdefault((n, r.position), set()).add(r.player_id)
    out = {}
    for pid, p in players.items():
        n = norm_name(p["name"])
        hit = exact.get((n, p["team"], p["pos"]))
        if not hit and len(loose.get((n, p["pos"]), ())) == 1:
            hit = next(iter(loose[(n, p["pos"])]))
        if hit:
            out[pid] = hit
    return out


def range_ratios(points):
    """(floor, ceiling) as multiples of the player's average: 20th and 80th percentile weeks. Needs 4+ games."""
    pts = pd.Series(points, dtype=float)
    if len(pts) < 4 or pts.mean() <= 0:
        return None
    return round(pts.quantile(0.2) / pts.mean(), 2), round(pts.quantile(0.8) / pts.mean(), 2)


OUT_STATUSES = {"Out", "IR", "Doubtful", "PUP", "Sus"}


def teammate_out(shares, status):
    """Who gains when a team's main target-getter (>= 18% of targets) or lead back (>= 35% of carries) is out.
    shares: {id: {team, pos, tgt, car}}; status: {id: injury status}. Returns {beneficiary id: [{from, kind, share}]}."""
    out = {}
    for pid, s in shares.items():
        if status.get(pid) not in OUT_STATUSES:
            continue
        for kind, key, ok, thr in (("targets", "tgt", {"WR", "TE"}, 0.18), ("carries", "car", {"RB"}, 0.35)):
            if s["pos"] not in ok or s[key] < thr:
                continue
            for mate, m in shares.items():
                if mate != pid and m["team"] == s["team"] and m["pos"] in ok and m[key] >= 0.05 \
                        and status.get(mate) not in OUT_STATUSES:
                    out.setdefault(mate, []).append({"from": pid, "kind": kind, "share": round(s[key], 2)})
    return out
