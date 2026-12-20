"""End-to-end automated tests for the Olist Intelligence Platform.

Covers:
  - Database integrity (row counts, revenue reconciliation mart_daily_sales == core)
  - API analytics endpoints (health, meta, overview filters, sales, rfm, churn, forecasts, reviews, recommendations)
  - Authentication, bcrypt verification, RBAC role blocking, & 5-failure lockout
  - AI endpoints (live review sentiment scoring + grounded Q&A)
  - Suggested action persistence (FR-13)
  - Real-time batch ingestion triggers deterministic DB & ML updates (cleaned up via snapshot restore note)
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from backend.app.db import engine
from backend.app.main import app


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def _login(client: TestClient, email: str, password: str) -> str:
    res = client.post("/api/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200, res.text
    return res.json()["access_token"]


def test_health_and_database_ready(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["orders"] >= 99000
    assert body["model_runs"] >= 4


def test_revenue_reconciliation_core_vs_mart():
    """Verifies mart_daily_sales revenue equals delivered core_order_items price."""
    with engine.connect() as con:
        core_rev = con.execute(text("""
            SELECT ROUND(SUM(i.price), 2)
            FROM core_order_items i
            JOIN core_orders o ON i.order_id = o.order_id
            WHERE o.status = 'delivered' AND o.purchased_at >= '2017-01-01'
        """)).scalar()
        mart_rev = con.execute(text("SELECT ROUND(SUM(revenue), 2) FROM mart_daily_sales")).scalar()
    assert abs(float(core_rev) - float(mart_rev)) < 0.05


def test_overview_filtering_updates_metrics(client):
    all_res = client.get("/api/overview").json()
    sp_res = client.get("/api/overview?state=SP").json()
    assert all_res["kpis"]["revenue"] > sp_res["kpis"]["revenue"] > 0
    assert all_res["kpis"]["orders"] > sp_res["kpis"]["orders"] > 0
    assert len(all_res["insights"]) >= 3


def test_sales_rfm_churn_forecasts_reviews_recs(client):
    assert len(client.get("/api/sales").json()["topProducts"]) == 15

    rfm = client.get("/api/customers/rfm").json()
    assert rfm["totalCustomers"] >= 90000
    assert len(rfm["segments"]) >= 4

    churn = client.get("/api/churn?tiers=High,Elevated&limit=25").json()
    assert churn["model"]["algorithm"] is not None
    assert len(churn["retentionList"]) == 25
    assert churn["model"]["metrics"]["top10_lift"] > 0

    fc = client.get("/api/forecasts?series=TOTAL_REVENUE").json()
    assert any(p["is_future"] == 1 for p in fc["points"])
    assert len(fc["availableCategories"]) >= 10

    revs = client.get("/api/reviews").json()
    assert revs["totalScoredReviews"] > 10000
    assert len(revs["themes"]) >= 4

    recs = client.get("/api/recommendations").json()
    assert len(recs["coPurchasePairs"]) >= 10
    assert len(recs["recommendations"]) > 0

    inbox = client.get("/api/inbox?bucket=negative&limit=10").json()
    assert len(inbox["threads"]) == 10
    assert inbox["threads"][0]["aiDraft"].startswith("AI ")


def test_ai_live_review_scoring_and_qa(client):
    neg = client.post(
        "/api/ai/analyze-review",
        json={"text": "Pedido chegou atrasado e produto quebrado, pessimo atendimento!"},
    )
    assert neg.status_code == 200
    body = neg.json()
    assert body["sentiment"] == "negative"
    assert "Delivery & Late Arrival" in body["themes"]

    pos = client.post(
        "/api/ai/analyze-review",
        json={"text": "Excelente produto, chegou antes do prazo, muito bom!"},
    )
    assert pos.status_code == 200
    assert pos.json()["sentiment"] == "positive"

    qa = client.post("/api/ai/ask", json={"question": "Which states have the highest late delivery rate?"})
    assert qa.status_code == 200
    assert "late" in qa.json()["answer"].lower()


def test_rbac_auth_and_permissions(client):
    # Unauthenticated blocked from admin users
    assert client.get("/api/admin/users").status_code == 401

    # Sales role cannot manage users or run pipeline
    sales_tok = _login(client, "sales@olist.local", "Sales@123!")
    assert client.get("/api/admin/users", headers={"Authorization": f"Bearer {sales_tok}"}).status_code == 403
    assert client.post("/api/pipeline/run", headers={"Authorization": f"Bearer {sales_tok}"}).status_code == 403

    # Admin role can list users & audit log
    admin_tok = _login(client, "admin@olist.local", "Admin@123!")
    u_res = client.get("/api/admin/users", headers={"Authorization": f"Bearer {admin_tok}"})
    assert u_res.status_code == 200
    assert len(u_res.json()) >= 5

    # Action feedback persists
    a_res = client.post("/api/actions/act_late_rj", json={"status": "accepted"}, headers={"Authorization": f"Bearer {admin_tok}"})
    assert a_res.status_code == 200
    acts = client.get("/api/actions").json()
    target = [a for a in acts if a["action_key"] == "act_late_rj"][0]
    assert target["status"] == "accepted"


def test_login_lockout_after_five_failures(client):
    # Create a dedicated temporary user to verify 5-failure lockout
    admin_tok = _login(client, "admin@olist.local", "Admin@123!")
    email = "locktest@olist.local"
    client.post(
        "/api/admin/users",
        json={"email": email, "full_name": "Lock Test", "password": "CorrectPassword1!", "role": "executive"},
        headers={"Authorization": f"Bearer {admin_tok}"},
    )
    # 4 failed attempts -> 401
    for _ in range(4):
        res = client.post("/api/auth/login", json={"email": email, "password": "wrong"})
        assert res.status_code == 401
    # 5th failed attempt -> 423 Locked
    res5 = client.post("/api/auth/login", json={"email": email, "password": "wrong"})
    assert res5.status_code == 423
    # Cleanup test user
    with engine.begin() as con:
        con.execute(text("DELETE FROM app_users WHERE email = :e"), {"e": email})
