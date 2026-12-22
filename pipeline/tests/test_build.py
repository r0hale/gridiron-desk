from pipeline import build


def test_fetch_weather_parses_multi_location_response(monkeypatch):
    fake = [
        {"hourly": {"time": ["2026-12-27T17:00", "2026-12-27T18:00", "2026-12-27T19:00", "2026-12-27T20:00"],
                    "wind_speed_10m": [5, 12, 21, 9], "precipitation": [0, 0.05, 0.2, 0], "temperature_2m": [30, 31, 29, 28]}},
        {"hourly": {"time": ["2026-12-27T21:00"], "wind_speed_10m": [3], "precipitation": [0], "temperature_2m": [60]}},
    ]
    calls = []
    monkeypatch.setattr(build, "get", lambda url, params=None, **kw: calls.append(params) or fake)
    wx = build.fetch_weather([("g1", 40.0, -75.0, "2026-12-27T18:00:00Z"), ("g2", 25.9, -80.2, "2026-12-27T21:25:00Z")])
    assert len(calls) == 1 and calls[0]["latitude"] == "40.0,25.9"
    assert wx["g1"] == {"wind_mph": 21, "precip_in": 0.2, "temp_f": 31}
    assert "g2" not in wx  # no hourly row inside the game window (21:25-00:25) except none listed


def test_fetch_weather_unavailable_is_empty(monkeypatch):
    monkeypatch.setattr(build, "get", lambda *a, **k: None)
    assert build.fetch_weather([("g1", 40.0, -75.0, "2026-12-27T18:00:00Z")]) == {}
    assert build.fetch_weather([]) == {}
