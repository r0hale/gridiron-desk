import math

import pandas as pd
import pytest

from pipeline import core


# --- week / phase -----------------------------------------------------------

def test_week_prefers_week_over_display_week():
    s = core.season_state({"season": "2026", "week": 16, "display_week": 17, "season_type": "regular"})
    assert s == {"season": 2026, "week": 16, "phase": "regular"}


def test_week_falls_back_to_display_week():
    s = core.season_state({"season": "2026", "week": 0, "display_week": 3, "season_type": "regular"})
    assert s["week"] == 3


@pytest.mark.parametrize("state,phase", [
    ({"season": "2026", "week": 1, "display_week": 1, "season_type": "post"}, "post"),
    ({"season": "2027", "week": 0, "display_week": 0, "season_type": "off"}, "off"),
    ({"season": "2026", "week": 19, "display_week": 19, "season_type": "regular"}, "post"),
    ({"season": "2026", "week": None, "display_week": None, "season_type": "pre"}, "off"),
])
def test_non_regular_phases(state, phase):
    assert core.season_state(state)["phase"] == phase


def test_projection_weeks_stop_at_18():
    assert core.projection_weeks(16) == [16, 17, 18]
    assert core.projection_weeks(18) == [18]


# --- team codes -------------------------------------------------------------

def test_team_codes_both_ways():
    assert core.to_sleeper("LA") == "LAR"
    assert core.to_sleeper("OAK") == "LV"
    assert core.to_sleeper("KC") == "KC"
    assert core.to_nflverse("LAR") == "LA"
    assert core.to_nflverse("LA") == "LA"
    assert core.to_nflverse(None) is None


# --- implied totals ---------------------------------------------------------

def test_implied_home_favorite_by_moneyline():
    home, away = core.implied_totals(total=50, spread=-7, home_ml=-300, away_ml=250)
    assert (home, away) == (28.5, 21.5)


def test_implied_away_favorite_by_moneyline():
    home, away = core.implied_totals(total=50.5, spread=-9.5, home_ml=397, away_ml=-522)
    assert (home, away) == (20.5, 30.0)


def test_implied_falls_back_to_spread_sign():
    home, away = core.implied_totals(total=44, spread=3, home_ml=None, away_ml=None)
    assert (home, away) == (23.5, 20.5)


def test_implied_missing_total_is_none():
    assert core.implied_totals(total=None, spread=3, home_ml=None, away_ml=None) == (None, None)


# --- z-scores / edges -------------------------------------------------------

def test_zscores_population_stdev_and_missing_zero():
    z = core.zscores({"A": 1.0, "B": 3.0, "C": None})
    assert z["A"] == pytest.approx(-1.0)
    assert z["B"] == pytest.approx(1.0)
    assert z["C"] == 0.0


def test_zscores_constant_is_zero():
    assert core.zscores({"A": 2.0, "B": 2.0}) == {"A": 0.0, "B": 0.0}


@pytest.mark.parametrize("score,label", [
    (0.9, "Smash"), (0.35, "Plus"), (0.34, "Neutral"), (-0.34, "Neutral"),
    (-0.35, "Tough"), (-0.89, "Tough"), (-0.9, "Avoid"),
])
def test_labels(score, label):
    assert core.edge_label(score) == label


def test_skill_edge_weights():
    assert core.skill_edge(1, 1, 1) == pytest.approx(1.0)
    assert core.skill_edge(1, 0, 0) == pytest.approx(0.45)


def test_k_and_dst_edges():
    assert core.k_edge(1, dome=True) == pytest.approx(1.0)
    assert core.dst_edge(1, 1, 1) == pytest.approx(1.0)


# --- weather ----------------------------------------------------------------

def test_weather_wind_hits_passing_and_kicking_not_rb():
    w = {"wind_mph": 18, "precip_in": 0, "temp_f": 40}
    assert core.weather_adjust("QB", w)[0] < 0
    assert core.weather_adjust("K", w)[0] < core.weather_adjust("WR", w)[0]
    assert core.weather_adjust("RB", w)[0] == 0
    assert "wind" in core.weather_adjust("QB", w)[1].lower()


def test_weather_none_or_calm_is_zero():
    assert core.weather_adjust("QB", None) == (0.0, None)
    assert core.weather_adjust("QB", {"wind_mph": 5, "precip_in": 0, "temp_f": 60}) == (0.0, None)


# --- completed weeks / metrics ---------------------------------------------

def _games(rows):
    return pd.DataFrame(rows, columns=["season", "game_type", "week", "home_score"])


def test_completed_weeks_excludes_in_progress_week():
    g = _games([
        (2026, "REG", 14, 20), (2026, "REG", 14, 17),
        (2026, "REG", 15, 21), (2026, "REG", 15, None),
    ])
    assert core.completed_weeks(g, 2026, stats_weeks={14, 15}) == [14]


def test_metrics_last3_and_shares():
    stats = pd.DataFrame([
        # player, week, ppr, targets, tgt_share, ay_share, wopr, rec_air_yards, rec_epa, rush_epa, carries, pass_epa, attempts, sacks
        dict(player_id="p1", week=13, fantasy_points_ppr=10.0, targets=5, target_share=0.2, air_yards_share=0.3,
             wopr=0.5, receiving_air_yards=50, receiving_epa=2.0, rushing_epa=0, carries=0, passing_epa=0,
             attempts=0, sacks_suffered=0),
        dict(player_id="p1", week=14, fantasy_points_ppr=20.0, targets=5, target_share=0.2, air_yards_share=0.3,
             wopr=0.5, receiving_air_yards=50, receiving_epa=3.0, rushing_epa=0, carries=0, passing_epa=0,
             attempts=0, sacks_suffered=0),
        dict(player_id="p1", week=15, fantasy_points_ppr=99.0, targets=5, target_share=0.2, air_yards_share=0.3,
             wopr=0.5, receiving_air_yards=50, receiving_epa=1.0, rushing_epa=0, carries=0, passing_epa=0,
             attempts=0, sacks_suffered=0),
    ])
    m = core.player_metrics(stats, weeks=[13, 14], snaps={("p1", 13): 0.8, ("p1", 14): 0.6}, redzone={"p1": 3})
    p = m["p1"]
    assert p["last3"] == 15.0
    assert p["games"] == 2
    assert p["snap_pct"] == pytest.approx(0.7)
    assert p["adot"] == pytest.approx(10.0)
    assert p["epa_per_target"] == pytest.approx(0.5)
    assert p["rz_touches"] == 3
    assert p["epa_per_rush"] is None
    assert all(not (isinstance(v, float) and math.isnan(v)) for v in p.values())


# --- kickoff ---------------------------------------------------------------

def test_kickoff_et_to_utc():
    assert core.kickoff_utc("2026-12-27", "13:00") == "2026-12-27T18:00:00Z"
    assert core.kickoff_utc("2026-09-13", "13:00") == "2026-09-13T17:00:00Z"


# --- byes ------------------------------------------------------------------

def test_bye_weeks():
    g = pd.DataFrame([
        dict(season=2026, game_type="REG", week=1, home_team="KC", away_team="LA"),
        dict(season=2026, game_type="REG", week=2, home_team="KC", away_team="BUF"),
        dict(season=2026, game_type="REG", week=2, home_team="LA", away_team="SF"),
        dict(season=2026, game_type="REG", week=1, home_team="NYJ", away_team="SF"),
    ])
    byes = core.bye_weeks(g, 2026)
    assert byes["NYJ"] == 2
    assert byes["KC"] is None
    assert "LAR" in byes and byes["LAR"] is None


# --- id mapping -------------------------------------------------------------

def test_gsis_by_name_uses_team_and_position_and_skips_ambiguous():
    players = {
        "1": {"name": "Mike Williams", "team": "LAR", "pos": "WR"},
        "2": {"name": "Mike Williams", "team": "NYJ", "pos": "WR"},
        "3": {"name": "Marvin Harrison Jr.", "team": "ARI", "pos": "WR"},
        "4": {"name": "Josh Allen", "team": "BUF", "pos": "QB"},
    }
    stats = pd.DataFrame([
        dict(player_id="g1", player_display_name="Mike Williams", team="LA", position="WR", week=3),
        dict(player_id="g2", player_display_name="Mike Williams", team="NYJ", position="WR", week=3),
        dict(player_id="g3", player_display_name="Marvin Harrison", team="ARI", position="WR", week=3),
        dict(player_id="g4", player_display_name="Josh Allen", team="JAX", position="QB", week=3),
        dict(player_id="g5", player_display_name="Josh Allen", team="BUF", position="QB", week=1),
    ])
    m = core.gsis_by_name(players, stats)
    assert m == {"1": "g1", "2": "g2", "3": "g3", "4": "g5"}


# --- tuned weights / game script ----------------------------------------------

def test_skill_edge_custom_weights_and_game_script():
    w = {"z_allowed": 0.5, "z_epa": 0.2, "z_implied": 0.3, "game_script": -0.4}
    assert core.skill_edge(1, 1, 1, weights=w, z_margin=1) == pytest.approx(0.6)
    assert core.skill_edge(1, 1, 1, z_margin=5) == pytest.approx(1.0)  # default: no game-script term


def test_range_ratios():
    r = core.range_ratios([10, 10, 10, 10, 10])
    assert r == (1.0, 1.0)
    lo, hi = core.range_ratios([2, 8, 10, 12, 18])
    assert lo < 1 < hi
    assert core.range_ratios([10, 12, 14]) is None  # need 4+ games
    assert core.range_ratios([0, 0, 0, 0]) is None


def test_teammate_out_flags_beneficiaries():
    shares = {  # season target / carry shares by player
        "wr1": {"team": "PHI", "pos": "WR", "tgt": 0.28, "car": 0.0},
        "wr2": {"team": "PHI", "pos": "WR", "tgt": 0.20, "car": 0.0},
        "te1": {"team": "PHI", "pos": "TE", "tgt": 0.15, "car": 0.0},
        "rb1": {"team": "PHI", "pos": "RB", "tgt": 0.08, "car": 0.60},
        "rb2": {"team": "PHI", "pos": "RB", "tgt": 0.03, "car": 0.25},
        "wr9": {"team": "DAL", "pos": "WR", "tgt": 0.30, "car": 0.0},
    }
    status = {"wr1": "Out", "rb1": "IR", "wr2": None, "te1": None, "rb2": "Questionable", "wr9": None}
    out = core.teammate_out(shares, status)
    assert out["wr2"][0]["from"] == "wr1" and out["wr2"][0]["kind"] == "targets"
    assert "te1" in out
    assert out["rb2"][0] == {"from": "rb1", "kind": "carries", "share": 0.6}
    assert "wr9" not in out and "wr1" not in out
