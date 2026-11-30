from fastapi.testclient import TestClient

from avaturn_live_streamer import local_stream_cli as cli


def test_a_rejected_offer_never_echoes_the_engine_key():
    client = TestClient(cli._make_app(idle_timeout=60, max_duration=600), client=("127.0.0.1", 50000))
    engine = {"type": "gemini", "api_key": "AIza-secret-key", "avatar_id": "maria"}
    r = client.post("/offer", json={"engine": engine, "sdp": "v=0", "type": "offer", "avatar_id": "maria"})
    assert r.status_code == 422
    assert "AIza-secret-key" not in r.text
    assert any("background_id" in map(str, e["loc"]) for e in r.json()["detail"])
