from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from index import app

client = TestClient(app)
NOW = datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc)


def test_health():
    r = client.get("/api/py/health")
    assert r.status_code == 200 and r.json()["status"] == "ok"
    assert r.headers["x-request-id"]


def test_fee_endpoint():
    r = client.post("/api/py/fees", json={"amount": 40_000})
    assert r.json()["fee"] == 120 and r.json()["total"] == 40_120


def test_invalid_input_returns_422_with_error_shape():
    for body in ({"amount": 0}, {"amount": -1}, {"amount": "abc"}, {}, {"amount": 12.5}):
        r = client.post("/api/py/fees", json=body)
        assert r.status_code == 422, body
        err = r.json()["error"]
        assert err["code"] == "VALIDATION_ERROR" and err["requestId"]


def test_statement_csv_and_totals():
    r = client.post("/api/py/statement", json={
        "wallet_id": "w_alice_main", "period": "2026-12", "opening_balance": 150_000,
        "entries": [
            {"id": "txn_b", "date": "2026-12-05T10:00:00Z", "description": "To Bob", "amount": -40_000},
            {"id": "txn_a", "date": "2026-12-01T10:00:00Z", "description": "Top-up", "amount": 20_000},
        ],
    })
    body = r.json()
    assert body["closing"] == 130_000 and body["total_in"] == 20_000 and body["total_out"] == 40_000
    lines = body["csv"].strip().splitlines()
    assert lines[0].startswith("date,transaction_id")
    assert "txn_a" in lines[1] and lines[1].endswith("1700.00")  # sorted by date, running balance
    assert lines[2].endswith("1300.00")
    assert [r["balance"] for r in body["rows"]] == [170_000, 130_000]


def test_statement_csv_quotes_commas():
    r = client.post("/api/py/statement", json={
        "wallet_id": "w", "period": "2026-12", "opening_balance": 0,
        "entries": [{"id": "t1", "date": "2026-12-01T00:00:00Z", "description": "Rent, December", "amount": 100}],
    })
    assert '"Rent, December"' in r.json()["csv"]


def test_statement_rejects_bad_period():
    r = client.post("/api/py/statement", json={"wallet_id": "w", "period": "Dec", "opening_balance": 0, "entries": []})
    assert r.status_code == 422


def test_risk_quiet_transfer_not_flagged():
    r = client.post("/api/py/risk/score", json={"amount": 2_000, "at": NOW.isoformat(), "average_amount": 2_500})
    assert r.json()["score"] == 0 and r.json()["flagged"] is False


def test_risk_velocity_and_spike_flagged():
    recent = [{"amount": 1_000, "at": (NOW - timedelta(minutes=i)).isoformat()} for i in range(1, 5)]
    r = client.post("/api/py/risk/score", json={
        "amount": 60_000, "at": NOW.isoformat(), "recent": recent, "average_amount": 1_000,
        "beneficiary_added_at": (NOW - timedelta(minutes=5)).isoformat(),
    })
    body = r.json()
    assert body["flagged"] is True
    assert body["score"] == 100  # 40 + 35 + 30, capped at 100
    assert len(body["reasons"]) == 3
    assert "not proof of fraud" in body["note"]


def test_risk_old_transfers_outside_window_ignored():
    recent = [{"amount": 1_000, "at": (NOW - timedelta(hours=2)).isoformat()} for _ in range(10)]
    r = client.post("/api/py/risk/score", json={"amount": 1_000, "at": NOW.isoformat(), "recent": recent})
    assert r.json()["score"] == 0
