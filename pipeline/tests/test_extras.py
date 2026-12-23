import pandas as pd
import pytest

from pipeline import build


def test_american_odds_to_probability():
    assert build.implied_prob(100) == pytest.approx(0.5)
    assert build.implied_prob(300) == pytest.approx(0.25)
    assert build.implied_prob(-200) == pytest.approx(2 / 3)


def test_td_props_match_players_on_the_two_teams():
    players = {
        "1": {"name": "Patrick Mahomes", "team": "KC", "pos": "QB"},
        "2": {"name": "Mike Williams", "team": "KC", "pos": "WR"},
        "3": {"name": "Mike Williams", "team": "NYJ", "pos": "WR"},
        "KC": {"name": "Kansas City Chiefs", "team": "KC", "pos": "DEF"},
        "BUF": {"name": "Buffalo Bills", "team": "BUF", "pos": "DEF"},
    }
    event = {"home_team": "Kansas City Chiefs", "away_team": "Buffalo Bills", "bookmakers": [
        {"markets": [{"key": "player_anytime_td", "outcomes": [
            {"name": "Yes", "description": "Patrick Mahomes", "price": 400},
            {"name": "Yes", "description": "Mike Williams", "price": 100}]}]},
        {"markets": [{"key": "player_anytime_td", "outcomes": [
            {"name": "Yes", "description": "Patrick Mahomes", "price": 300}]}]},
    ]}
    probs = build.td_props([event], players)
    assert probs["1"] == pytest.approx((0.2 + 0.25) / 2, abs=1e-3)
    assert probs["2"] == pytest.approx(0.5, abs=1e-3)
    assert "3" not in probs  # the Jets player isn't in this game


def test_season_shares_use_weeks_played_on_current_team():
    stats = pd.DataFrame([
        dict(player_id="a", team="PHI", week=1, targets=10, carries=0),
        dict(player_id="b", team="PHI", week=1, targets=10, carries=20),
        dict(player_id="b", team="PHI", week=2, targets=5, carries=15),
        dict(player_id="c", team="PHI", week=2, targets=15, carries=5),
    ])
    s = build.season_shares(stats)
    assert s["a"] == {"team": "PHI", "tgt": 0.5, "car": 0.0}
    assert s["b"]["car"] == pytest.approx(35 / 40)
