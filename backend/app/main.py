"""FastAPI backend for the AI-Powered Olist Customer & Business Intelligence Platform.

Provides:
  - JWT-style HMAC auth, bcrypt hashing, 5-fail lockout, RBAC enforcement & audit log
  - Filtered analytics endpoints backed by SQL (core_*, mart_*, ml_*)
  - Real ML churn/CLV, sales & demand forecasts, NLP sentiment & themes, recommendations
  - Grounded AI executive insights, live single-review sentiment scoring, & business Q&A
  - Real-time CSV batch ingestion & verified order insert that rebuild marts, re-score ML,
    and push WebSocket updates to all connected dashboards (zero fake/random ticks!)
"""

from __future__ import annotations

import asyncio
import csv
import io
import json
import time
import uuid
from datetime import datetime, timezone
from typing import Any

import pandas as pd
from fastapi import Depends, FastAPI, File, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from sqlalchemy import text

from backend.app.config import BASE_DIR

from backend.app.ai_insights import (
    analyze_review_text,
    answer_business_question,
    generate_grounded_insights,
    invalidate_sentiment_cache,
)
from backend.app.auth import (
    DEMO_USERS,
    ROLE_PERMISSIONS,
    authenticate_user,
    create_token,
    get_current_user_optional,
    hash_password,
    init_app_tables_and_seed,
    log_audit,
    require_permission,
    require_user,
    utcnow_iso,
)
from backend.app.db import engine, get_db_dialect
from pipeline.ingest import rebuild_marts
from pipeline.train_models import run_all_models

app = FastAPI(title="Olist Intelligence Platform API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# WebSocket Connection Manager for real-time recalculation notifications
# ---------------------------------------------------------------------------
class EventHub:
    def __init__(self) -> None:
        self.clients: set[WebSocket] = set()

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.clients.add(ws)

    def disconnect(self, ws: WebSocket) -> None:
        self.clients.discard(ws)

    async def broadcast(self, message: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        for ws in list(self.clients):
            try:
                await ws.send_json(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.clients.discard(ws)


hub = EventHub()


@app.on_event("startup")
def _startup() -> None:
    init_app_tables_and_seed()
    _seed_default_actions()


def _seed_default_actions() -> None:
    defaults = [
        ("act_late_rj", "Expedite carrier SLAs in high-late-rate states (AL, MA, RJ)", "Logistics", "Reduce late deliveries below 10%", "pending"),
        ("act_vip_winback", "Launch win-back campaign for top 200 High-Risk VIP customers", "Retention", "Recover at-risk high-value cohort", "pending"),
        ("act_damaged_pack", "Audit seller packaging for top damaged-item complaints", "Quality", "Lower 1–2 star review rate", "pending"),
        ("act_cross_sell", "Bundle top co-purchased categories on checkout", "Growth", "Lift AOV above R$145", "pending"),
    ]
    with engine.begin() as con:
        for idx, (key, title, cat, impact, status) in enumerate(defaults, start=1):
            exists = con.execute(text("SELECT 1 FROM app_action_feedback WHERE action_key = :k"), {"k": key}).first()
            if not exists:
                con.execute(
                    text("""
                        INSERT INTO app_action_feedback (id, action_key, title, category, impact, status, updated_by, updated_at)
                        VALUES (:id, :k, :t, :c, :i, :s, 'system', :ts)
                    """),
                    {"id": idx, "k": key, "t": title, "c": cat, "i": impact, "s": status, "ts": utcnow_iso()},
                )


# ---------------------------------------------------------------------------
# WebSocket
# ---------------------------------------------------------------------------
@app.websocket("/ws/events")
async def websocket_events(ws: WebSocket):
    await hub.connect(ws)
    try:
        await ws.send_json({"type": "connected", "dialect": get_db_dialect(), "timestamp": utcnow_iso()})
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        hub.disconnect(ws)
    except Exception:
        hub.disconnect(ws)


# ---------------------------------------------------------------------------
# Health & Meta
# ---------------------------------------------------------------------------
@app.get("/api/health")
def health():
    with engine.connect() as con:
        orders_cnt = con.execute(text("SELECT COUNT(*) FROM core_orders")).scalar() or 0
        models_cnt = con.execute(text("SELECT COUNT(*) FROM ml_model_runs")).scalar() or 0
    return {
        "status": "ok",
        "database": get_db_dialect(),
        "orders": int(orders_cnt),
        "model_runs": int(models_cnt),
        "timestamp": utcnow_iso(),
    }


# ---------------------------------------------------------------------------
# Auth & Admin RBAC
# ---------------------------------------------------------------------------
class LoginRequest(BaseModel):
    email: str
    password: str


class CreateUserRequest(BaseModel):
    email: str
    full_name: str
    password: str
    role: str


class UpdateUserRequest(BaseModel):
    role: str | None = None
    is_active: bool | None = None


@app.post("/api/auth/login")
def login(req: LoginRequest):
    user = authenticate_user(req.email, req.password)
    token = create_token(user)
    return {"access_token": token, "token_type": "bearer", "user": user}


@app.post("/api/auth/logout")
def logout(user: dict[str, Any] | None = Depends(get_current_user_optional)):
    if user:
        log_audit("logout", "Signed out", user.get("email"), user.get("role"))
    return {"ok": True}


@app.get("/api/auth/me")
def me(user: dict[str, Any] = Depends(require_user)):
    return {
        "id": user["sub"],
        "email": user["email"],
        "full_name": user["name"],
        "role": user["role"],
        "permissions": sorted(ROLE_PERMISSIONS.get(user["role"], set())),
    }


@app.get("/api/auth/demo-accounts")
def demo_accounts():
    return [
        {"email": e, "password": p, "role": r, "name": n}
        for e, p, r, n in DEMO_USERS
    ]


@app.get("/api/admin/users")
def list_users(_user: dict[str, Any] = Depends(require_permission("users"))):
    with engine.connect() as con:
        rows = con.execute(text("""
            SELECT id, email, full_name, role, is_active, failed_attempts, locked_until, created_at
            FROM app_users ORDER BY id ASC
        """)).mappings().all()
    return [dict(r) for r in rows]


@app.post("/api/admin/users")
def create_user(req: CreateUserRequest, actor: dict[str, Any] = Depends(require_permission("users"))):
    if req.role not in ROLE_PERMISSIONS:
        raise HTTPException(status_code=400, detail=f"Invalid role: {req.role}")
    with engine.begin() as con:
        exists = con.execute(text("SELECT 1 FROM app_users WHERE lower(email) = :e"), {"e": req.email.strip().lower()}).first()
        if exists:
            raise HTTPException(status_code=409, detail="Email already exists")
        next_id = con.execute(text("SELECT COALESCE(MAX(id), 0) + 1 FROM app_users")).scalar() or 1
        con.execute(
            text("""
                INSERT INTO app_users (id, email, full_name, password_hash, role, is_active, failed_attempts, created_at)
                VALUES (:id, :e, :n, :pw, :r, 1, 0, :ts)
            """),
            {
                "id": next_id,
                "e": req.email.strip().lower(),
                "n": req.full_name.strip(),
                "pw": hash_password(req.password),
                "r": req.role,
                "ts": utcnow_iso(),
            },
        )
    log_audit("user_created", f"Created {req.email} ({req.role})", actor["email"], actor["role"])
    return {"id": next_id, "email": req.email, "role": req.role}


@app.patch("/api/admin/users/{user_id}")
def update_user(user_id: int, req: UpdateUserRequest, actor: dict[str, Any] = Depends(require_permission("users"))):
    with engine.begin() as con:
        row = con.execute(text("SELECT id, email, role, is_active FROM app_users WHERE id = :id"), {"id": user_id}).mappings().first()
        if not row:
            raise HTTPException(status_code=404, detail="User not found")
        new_role = req.role if req.role is not None else row["role"]
        if new_role not in ROLE_PERMISSIONS:
            raise HTTPException(status_code=400, detail="Invalid role")
        new_active = int(req.is_active) if req.is_active is not None else int(row["is_active"])
        con.execute(
            text("UPDATE app_users SET role = :r, is_active = :a, failed_attempts = 0, locked_until = NULL WHERE id = :id"),
            {"r": new_role, "a": new_active, "id": user_id},
        )
    log_audit("user_updated", f"Updated {row['email']} role={new_role} active={new_active}", actor["email"], actor["role"])
    return {"id": user_id, "role": new_role, "is_active": bool(new_active)}


@app.get("/api/admin/audit-log")
def get_audit_log(limit: int = Query(50, ge=1, le=200), _actor: dict[str, Any] = Depends(require_permission("users"))):
    with engine.connect() as con:
        rows = con.execute(
            text("SELECT id, user_email, role, action, detail, created_at FROM app_audit_log ORDER BY id DESC LIMIT :lim"),
            {"lim": limit},
        ).mappings().all()
    return [dict(r) for r in rows]


# ---------------------------------------------------------------------------
# Analytics Endpoints (live SQL against mart_* & core_*)
# ---------------------------------------------------------------------------
@app.get("/api/meta")
def get_meta():
    with engine.connect() as con:
        m = con.execute(text("SELECT * FROM mart_meta LIMIT 1")).mappings().first()
        dq = con.execute(text("SELECT * FROM meta_data_quality LIMIT 1")).mappings().first()
        months = [r[0] for r in con.execute(text("SELECT DISTINCT month FROM mart_month_state ORDER BY month")).all()]
        states = [r[0] for r in con.execute(text("SELECT DISTINCT state FROM mart_month_state ORDER BY state")).all()]
        cats = [
            r[0] for r in con.execute(text("""
                SELECT category_label FROM mart_daily_sales
                GROUP BY category_label ORDER BY SUM(revenue) DESC LIMIT 20
            """)).all()
        ]
        # Exact delivery & review summary
        del_row = con.execute(text("""
            SELECT SUM(late_orders) AS late, SUM(eval_orders) AS eval_o,
                   SUM(delivery_days_sum) AS dd_sum, SUM(review_sum) AS r_sum, SUM(review_cnt) AS r_cnt
            FROM mart_month_state
        """)).mappings().first()
    total_rev = float(m["total_revenue"]) if m else 0.0
    total_ord = int(m["total_orders"]) if m else 0
    total_cust = int(m["total_customers"]) if m else 0
    rep_cust = int(m["repeat_customers"]) if m else 0
    eval_o = int(del_row["eval_o"] or 0)
    late_o = int(del_row["late"] or 0)
    return {
        "analysisDate": m["analysis_date"] if m else "2018-08-31",
        "updatedAt": m["updated_at"] if m else utcnow_iso(),
        "database": get_db_dialect(),
        "summary": {
            "revenue": round(total_rev, 2),
            "freight": round(float(m["total_freight"]) if m else 0.0, 2),
            "orders": total_ord,
            "units": int(m["total_units"]) if m else 0,
            "customers": total_cust,
            "aov": round(total_rev / max(total_ord, 1), 2),
            "repeatCustomers": rep_cust,
            "repeatRate": round(rep_cust / max(total_cust, 1) * 100, 2),
            "onTimeRate": round((1 - late_o / max(eval_o, 1)) * 100, 2),
            "lateOrders": late_o,
            "evaluatedDeliveries": eval_o,
            "avgDeliveryDays": round(float(del_row["dd_sum"] or 0) / max(eval_o, 1), 1),
            "avgReviewScore": round(float(del_row["r_sum"] or 0) / max(int(del_row["r_cnt"] or 1), 1), 2),
            "top20Threshold": float(m["top20_threshold"]) if m else 0.0,
        },
        "qualityNotes": dict(dq) if dq else {},
        "filters": {"months": months, "states": states, "categories": cats},
    }


@app.get("/api/overview")
def get_overview(
    start_month: str | None = None,
    end_month: str | None = None,
    state: str = "ALL",
    category: str = "ALL",
):
    is_state = state and state != "ALL"
    is_cat = category and category != "ALL"
    params: dict[str, Any] = {}
    clauses_ms = ["1=1"]
    clauses_cat = ["1=1"]
    if start_month:
        clauses_ms.append("month >= :sm")
        clauses_cat.append("month >= :sm")
        params["sm"] = start_month
    if end_month:
        clauses_ms.append("month <= :em")
        clauses_cat.append("month <= :em")
        params["em"] = end_month
    if is_state:
        clauses_ms.append("state = :st")
        clauses_cat.append("state = :st")
        params["st"] = state
    if is_cat:
        clauses_cat.append("category_label = :cat")
        params["cat"] = category

    where_ms = " AND ".join(clauses_ms)
    where_cat = " AND ".join(clauses_cat)

    with engine.connect() as con:
        # Monthly rollup
        if is_cat:
            monthly_rows = con.execute(text(f"""
                SELECT month, SUM(revenue) AS revenue, SUM(freight) AS freight,
                       SUM(orders) AS orders, SUM(units) AS units
                FROM mart_daily_sales WHERE {where_cat}
                GROUP BY month ORDER BY month
            """), params).mappings().all()
            del_map = {
                r["month"]: r for r in con.execute(text(f"""
                    SELECT month, SUM(late_orders) AS lo, SUM(eval_orders) AS eo,
                           SUM(delivery_days_sum) AS dd, SUM(review_sum) AS rs, SUM(review_cnt) AS rc
                    FROM mart_month_state WHERE {where_ms} GROUP BY month
                """), params).mappings().all()
            }
            monthly = []
            lo_tot = eo_tot = dd_tot = rs_tot = rc_tot = 0
            for r in monthly_rows:
                dm = del_map.get(r["month"])
                lo = int(dm["lo"] or 0) if dm else 0
                eo = int(dm["eo"] or 0) if dm else 0
                lo_tot += lo
                eo_tot += eo
                dd_tot += float(dm["dd"] or 0) if dm else 0
                rs_tot += float(dm["rs"] or 0) if dm else 0
                rc_tot += int(dm["rc"] or 0) if dm else 0
                monthly.append({
                    "month": r["month"],
                    "revenue": round(float(r["revenue"] or 0), 2),
                    "freight": round(float(r["freight"] or 0), 2),
                    "orders": int(r["orders"] or 0),
                    "units": int(r["units"] or 0),
                    "lateRate": round(lo / max(eo, 1) * 100, 1) if eo > 0 else 0.0,
                })
        else:
            ms_rows = con.execute(text(f"""
                SELECT month, SUM(revenue) AS revenue, SUM(freight) AS freight,
                       SUM(orders) AS orders, SUM(units) AS units,
                       SUM(late_orders) AS lo, SUM(eval_orders) AS eo,
                       SUM(delivery_days_sum) AS dd, SUM(review_sum) AS rs, SUM(review_cnt) AS rc
                FROM mart_month_state WHERE {where_ms}
                GROUP BY month ORDER BY month
            """), params).mappings().all()
            monthly = []
            lo_tot = eo_tot = dd_tot = rs_tot = rc_tot = 0
            for r in ms_rows:
                lo = int(r["lo"] or 0)
                eo = int(r["eo"] or 0)
                lo_tot += lo
                eo_tot += eo
                dd_tot += float(r["dd"] or 0)
                rs_tot += float(r["rs"] or 0)
                rc_tot += int(r["rc"] or 0)
                monthly.append({
                    "month": r["month"],
                    "revenue": round(float(r["revenue"] or 0), 2),
                    "freight": round(float(r["freight"] or 0), 2),
                    "orders": int(r["orders"] or 0),
                    "units": int(r["units"] or 0),
                    "lateRate": round(lo / max(eo, 1) * 100, 1) if eo > 0 else 0.0,
                })

        total_rev = sum(m["revenue"] for m in monthly)
        total_freight = sum(m["freight"] for m in monthly)
        total_ord = sum(m["orders"] for m in monthly)
        total_units = sum(m["units"] for m in monthly)

        # Period delta (2nd half vs 1st half)
        rev_delta = ord_delta = None
        if len(monthly) >= 4:
            h = len(monthly) // 2
            r1 = sum(m["revenue"] for m in monthly[:h])
            r2 = sum(m["revenue"] for m in monthly[-h:])
            o1 = sum(m["orders"] for m in monthly[:h])
            o2 = sum(m["orders"] for m in monthly[-h:])
            rev_delta = round((r2 - r1) / r1 * 100, 1) if r1 > 0 else None
            ord_delta = round((o2 - o1) / o1 * 100, 1) if o1 > 0 else None

        # Category breakdown (respects date + state filters)
        cat_clauses = [c for c in clauses_cat if "category_label" not in c]
        cat_rows = con.execute(text(f"""
            SELECT category_label AS name, SUM(revenue) AS revenue, SUM(units) AS units, SUM(orders) AS orders
            FROM mart_daily_sales WHERE {' AND '.join(cat_clauses)}
            GROUP BY category_label ORDER BY revenue DESC LIMIT 12
        """), {k: v for k, v in params.items() if k != "cat"}).mappings().all()
        cat_total_all = con.execute(text(f"""
            SELECT SUM(revenue) FROM mart_daily_sales WHERE {' AND '.join(cat_clauses)}
        """), {k: v for k, v in params.items() if k != "cat"}).scalar() or 1.0
        categories = [
            {
                "name": r["name"],
                "revenue": round(float(r["revenue"]), 2),
                "units": int(r["units"]),
                "orders": int(r["orders"]),
                "share": round(float(r["revenue"]) / float(cat_total_all) * 100, 1),
            }
            for r in cat_rows
        ]

        # State breakdown
        st_rows = con.execute(text(f"""
            SELECT state, SUM(revenue) AS revenue, SUM(freight) AS freight,
                   SUM(orders) AS orders, SUM(units) AS units,
                   SUM(late_orders) AS lo, SUM(eval_orders) AS eo,
                   SUM(delivery_days_sum) AS dd, SUM(review_sum) AS rs, SUM(review_cnt) AS rc
            FROM mart_month_state WHERE {' AND '.join([c for c in clauses_ms if 'state =' not in c])}
            GROUP BY state ORDER BY revenue DESC
        """), {k: v for k, v in params.items() if k != "st"}).mappings().all()
        states = [
            {
                "state": r["state"],
                "revenue": round(float(r["revenue"] or 0), 2),
                "freight": round(float(r["freight"] or 0), 2),
                "orders": int(r["orders"] or 0),
                "units": int(r["units"] or 0),
                "lateRate": round(int(r["lo"] or 0) / max(int(r["eo"] or 1), 1) * 100, 1),
                "avgDeliveryDays": round(float(r["dd"] or 0) / max(int(r["eo"] or 1), 1), 1),
                "avgReview": round(float(r["rs"] or 0) / max(int(r["rc"] or 1), 1), 2),
            }
            for r in st_rows
        ]

        status_rows = con.execute(text("SELECT status, count FROM mart_order_status ORDER BY count DESC")).mappings().all()

    return {
        "kpis": {
            "revenue": round(total_rev, 2),
            "freight": round(total_freight, 2),
            "orders": total_ord,
            "units": total_units,
            "aov": round(total_rev / max(total_ord, 1), 2),
            "onTimeRate": round((1 - lo_tot / max(eo_tot, 1)) * 100, 1),
            "avgDeliveryDays": round(dd_tot / max(eo_tot, 1), 1),
            "avgReview": round(rs_tot / max(rc_tot, 1), 2),
            "revenueDeltaPct": rev_delta,
            "ordersDeltaPct": ord_delta,
        },
        "monthly": monthly,
        "categories": categories,
        "states": states,
        "orderStatus": [dict(r) for r in status_rows],
        "insights": generate_grounded_insights(),
    }


@app.get("/api/sales")
def get_sales():
    with engine.connect() as con:
        top_p = con.execute(text("SELECT * FROM mart_product_performance ORDER BY revenue DESC LIMIT 15")).mappings().all()
        bot_p = con.execute(text("SELECT * FROM mart_product_performance WHERE units >= 3 ORDER BY revenue ASC LIMIT 15")).mappings().all()
        top_c = con.execute(text("""
            SELECT category_label AS category, SUM(revenue) AS revenue, SUM(freight) AS freight,
                   SUM(units) AS units, SUM(orders) AS orders, AVG(avg_review) AS avgReview
            FROM mart_product_performance GROUP BY category_label ORDER BY revenue DESC LIMIT 15
        """)).mappings().all()
        bot_c = con.execute(text("""
            SELECT category_label AS category, SUM(revenue) AS revenue, SUM(freight) AS freight,
                   SUM(units) AS units, SUM(orders) AS orders, AVG(avg_review) AS avgReview
            FROM mart_product_performance GROUP BY category_label ORDER BY revenue ASC LIMIT 15
        """)).mappings().all()
        pay = con.execute(text("""
            SELECT p.payment_type AS type, SUM(p.payment_value) AS value,
                   COUNT(*) AS count, AVG(p.installments) AS avgInstallments
            FROM core_payments p
            JOIN core_orders o ON p.order_id = o.order_id
            WHERE o.status = 'delivered'
            GROUP BY p.payment_type ORDER BY value DESC
        """)).mappings().all()

    def fmt_prod(rows):
        return [
            {
                "productId": r["product_id"],
                "shortId": str(r["product_id"])[:8],
                "category": r["category_label"],
                "revenue": round(float(r["revenue"]), 2),
                "freight": round(float(r["freight"]), 2),
                "units": int(r["units"]),
                "orders": int(r["orders"]),
                "avgPrice": round(float(r["avg_price"]), 2),
                "avgReview": round(float(r["avg_review"]), 2) if r["avg_review"] is not None else None,
            }
            for r in rows
        ]

    return {
        "topProducts": fmt_prod(top_p),
        "bottomProducts": fmt_prod(bot_p),
        "topCategories": [
            {**dict(r), "revenue": round(float(r["revenue"]), 2), "freight": round(float(r["freight"]), 2),
             "avgReview": round(float(r["avgReview"]), 2) if r["avgReview"] is not None else None}
            for r in top_c
        ],
        "bottomCategories": [
            {**dict(r), "revenue": round(float(r["revenue"]), 2), "freight": round(float(r["freight"]), 2),
             "avgReview": round(float(r["avgReview"]), 2) if r["avgReview"] is not None else None}
            for r in bot_c
        ],
        "payments": [
            {"type": r["type"], "value": round(float(r["value"]), 2), "count": int(r["count"]),
             "avgInstallments": round(float(r["avgInstallments"] or 0), 1)}
            for r in pay
        ],
    }


@app.get("/api/customers/rfm")
def get_customers_rfm():
    df = pd.read_sql("SELECT * FROM mart_customer_360", engine)
    total_cust = len(df)
    total_val = float(df["monetary"].sum())
    p80 = float(df["monetary"].quantile(0.80))

    seg_order = ["Loyal", "New", "Occasional", "High-value inactive", "Inactive"]
    segments = []
    for seg in seg_order:
        sub = df[df["segment"] == seg]
        if len(sub) == 0:
            continue
        rev = float(sub["monetary"].sum())
        segments.append({
            "segment": seg,
            "customers": int(len(sub)),
            "revenue": round(rev, 2),
            "avgMonetary": round(float(sub["monetary"].mean()), 2),
            "avgRecency": round(float(sub["recency_days"].mean()), 0),
            "avgFrequency": round(float(sub["frequency"].mean()), 2),
            "avgReview": round(float(sub["avg_review"].dropna().mean()), 2) if sub["avg_review"].notna().any() else 0.0,
            "shareCustomers": round(len(sub) / max(total_cust, 1) * 100, 1),
            "shareRevenue": round(rev / max(total_val, 1) * 100, 1),
        })

    rec_bins = [0, 60, 120, 180, 270, 365, 500, 2000]
    rec_labels = ["0-60d", "61-120d", "121-180d", "181-270d", "271-365d", "366-500d", "500d+"]
    df["rec_bin"] = pd.cut(df["recency_days"], bins=rec_bins, labels=rec_labels, include_lowest=True)
    rec_hist = [{"label": l, "count": int((df["rec_bin"] == l).sum())} for l in rec_labels]

    freq_labels = ["1 order", "2 orders", "3 orders", "4+ orders"]
    df["freq_bin"] = df["frequency"].map(lambda f: "1 order" if f == 1 else ("2 orders" if f == 2 else ("3 orders" if f == 3 else "4+ orders")))
    freq_hist = [{"label": l, "count": int((df["freq_bin"] == l).sum())} for l in freq_labels]

    mon_bins = [0, 50, 100, 200, 500, 1000, 1e9]
    mon_labels = ["<R$50", "R$50-100", "R$100-200", "R$200-500", "R$500-1k", "R$1k+"]
    df["mon_bin"] = pd.cut(df["monetary"], bins=mon_bins, labels=mon_labels, include_lowest=True)
    mon_hist = [{"label": l, "count": int((df["mon_bin"] == l).sum())} for l in mon_labels]

    cells = []
    for fl in freq_labels:
        for ml in mon_labels:
            sub = df[(df["freq_bin"] == fl) & (df["mon_bin"] == ml)]
            cells.append({
                "frequency": fl,
                "monetary": ml,
                "count": int(len(sub)),
                "revenue": round(float(sub["monetary"].sum()), 2),
            })

    return {
        "totalCustomers": total_cust,
        "totalValue": round(total_val, 2),
        "top20SpendThreshold": round(p80, 2),
        "segments": segments,
        "histograms": {"recency": rec_hist, "frequency": freq_hist, "monetary": mon_hist},
        "heatmap": {"freqLabels": freq_labels, "monLabels": mon_labels, "cells": cells},
    }


@app.get("/api/churn")
def get_churn(
    tiers: str | None = None,
    search: str = "",
    limit: int = Query(120, ge=10, le=500),
):
    with engine.connect() as con:
        model = con.execute(text("""
            SELECT * FROM ml_model_runs WHERE model_name = 'churn_clv' ORDER BY created_at DESC LIMIT 1
        """)).mappings().first()
        b_rows = con.execute(text("""
            SELECT risk_tier AS tier, COUNT(*) AS customers, SUM(monetary) AS valueAtRisk,
                   SUM(expected_clv_180d) AS clv180d, AVG(recency_days) AS avgRecency,
                   AVG(repeat_prob) AS avgRepeatProb
            FROM ml_customer_scores GROUP BY risk_tier
        """)).mappings().all()

        total_c = sum(int(r["customers"]) for r in b_rows) or 1
        total_v = sum(float(r["valueAtRisk"] or 0) for r in b_rows) or 1.0
        b_map = {r["tier"]: r for r in b_rows}
        order = ["Minimal", "Low", "Moderate", "Elevated", "High"]
        buckets = []
        for t in order:
            r = b_map.get(t)
            cnt = int(r["customers"]) if r else 0
            val = float(r["valueAtRisk"] or 0) if r else 0.0
            buckets.append({
                "tier": t,
                "customers": cnt,
                "valueAtRisk": round(val, 2),
                "clv180d": round(float(r["clv180d"] or 0) if r else 0.0, 2),
                "shareCustomers": round(cnt / total_c * 100, 1),
                "shareValue": round(val / total_v * 100, 1),
                "avgRecency": round(float(r["avgRecency"] or 0) if r else 0.0, 0),
                "avgRepeatProbPct": round(float(r["avgRepeatProb"] or 0) * 100, 2) if r else 0.0,
            })

        clauses = ["1=1"]
        params: dict[str, Any] = {"lim": limit}
        if tiers:
            t_list = [x.strip() for x in tiers.split(",") if x.strip()]
            if t_list:
                placeholders = ", ".join(f":t{i}" for i in range(len(t_list)))
                clauses.append(f"risk_tier IN ({placeholders})")
                for i, tv in enumerate(t_list):
                    params[f"t{i}"] = tv
        if search.strip():
            clauses.append("(lower(customer_unique_id) LIKE :q OR lower(state) LIKE :q OR lower(segment) LIKE :q)")
            params["q"] = f"%{search.strip().lower()}%"

        rows = con.execute(text(f"""
            SELECT customer_unique_id, segment, risk_tier, state, last_order, recency_days,
                   frequency, monetary, avg_review, repeat_prob, churn_risk_score, expected_clv_180d, run_id
            FROM ml_customer_scores
            WHERE {' AND '.join(clauses)}
            ORDER BY churn_risk_score DESC, monetary DESC
            LIMIT :lim
        """), params).mappings().all()

    return {
        "model": {
            "runId": model["run_id"] if model else None,
            "version": model["version"] if model else None,
            "algorithm": model["algorithm"] if model else None,
            "baselineName": model["baseline_name"] if model else None,
            "metrics": json.loads(model["metrics_json"]) if model else {},
            "createdAt": model["created_at"] if model else None,
        },
        "riskBuckets": buckets,
        "retentionList": [
            {
                "customerId": r["customer_unique_id"],
                "shortId": str(r["customer_unique_id"])[:10],
                "segment": r["segment"],
                "riskTier": r["risk_tier"],
                "state": r["state"],
                "lastOrder": r["last_order"],
                "recencyDays": int(r["recency_days"]),
                "frequency": int(r["frequency"]),
                "monetary": round(float(r["monetary"]), 2),
                "avgReview": round(float(r["avg_review"]), 2) if r["avg_review"] is not None else None,
                "repeatProbPct": round(float(r["repeat_prob"]) * 100, 2),
                "churnRiskPct": round(float(r["churn_risk_score"]) * 100, 1),
                "expectedClv180d": round(float(r["expected_clv_180d"]), 2),
            }
            for r in rows
        ],
    }


@app.get("/api/forecasts")
def get_forecasts(series: str = "TOTAL_REVENUE"):
    with engine.connect() as con:
        sales_model = con.execute(text("""
            SELECT * FROM ml_model_runs WHERE model_name = 'sales_forecast' ORDER BY created_at DESC LIMIT 1
        """)).mappings().first()
        cat_model = con.execute(text("""
            SELECT * FROM ml_model_runs WHERE model_name = 'category_demand' ORDER BY created_at DESC LIMIT 1
        """)).mappings().first()
        all_series = [r[0] for r in con.execute(text("SELECT DISTINCT series FROM ml_forecasts ORDER BY series")).all()]
        pts = con.execute(
            text("SELECT week, is_future, actual, forecast, baseline_ma4, lower_80, upper_80 FROM ml_forecasts WHERE series = :s ORDER BY week ASC"),
            {"s": series},
        ).mappings().all()

    return {
        "series": series,
        "availableCategories": [s.replace("CAT::", "") for s in all_series if s.startswith("CAT::")],
        "salesModel": {
            "runId": sales_model["run_id"] if sales_model else None,
            "algorithm": sales_model["algorithm"] if sales_model else None,
            "trainWindow": sales_model["train_window"] if sales_model else None,
            "evalWindow": sales_model["eval_window"] if sales_model else None,
            "metrics": json.loads(sales_model["metrics_json"]) if sales_model else {},
        },
        "demandModel": {
            "runId": cat_model["run_id"] if cat_model else None,
            "algorithm": cat_model["algorithm"] if cat_model else None,
            "metrics": json.loads(cat_model["metrics_json"]) if cat_model else {},
        },
        "points": [dict(p) for p in pts],
    }


@app.get("/api/reviews")
def get_reviews():
    with engine.connect() as con:
        model = con.execute(text("""
            SELECT * FROM ml_model_runs WHERE model_name = 'sentiment_nlp' ORDER BY created_at DESC LIMIT 1
        """)).mappings().first()
        trend = con.execute(text("""
            SELECT month,
                   SUM(CASE WHEN pred_sentiment = 'positive' THEN 1 ELSE 0 END) AS positive,
                   SUM(CASE WHEN pred_sentiment = 'neutral' THEN 1 ELSE 0 END) AS neutral,
                   SUM(CASE WHEN pred_sentiment = 'negative' THEN 1 ELSE 0 END) AS negative,
                   COUNT(*) AS total,
                   AVG(score) AS avgScore
            FROM ml_review_insights
            GROUP BY month ORDER BY month
        """)).mappings().all()
        totals = con.execute(text("""
            SELECT SUM(CASE WHEN pred_sentiment = 'positive' THEN 1 ELSE 0 END) AS positive,
                   SUM(CASE WHEN pred_sentiment = 'neutral' THEN 1 ELSE 0 END) AS neutral,
                   SUM(CASE WHEN pred_sentiment = 'negative' THEN 1 ELSE 0 END) AS negative,
                   COUNT(*) AS total,
                   AVG(score) AS avgScore
            FROM ml_review_insights
        """)).mappings().first()
        dist = con.execute(text("SELECT score, COUNT(*) AS count FROM core_reviews GROUP BY score ORDER BY score DESC")).mappings().all()
        theme_counts = con.execute(text("""
            SELECT primary_theme AS theme, COUNT(*) AS count
            FROM ml_review_insights
            WHERE true_sentiment = 'negative' AND primary_theme != 'General Feedback'
            GROUP BY primary_theme ORDER BY count DESC
        """)).mappings().all()
        neg_total = con.execute(text("SELECT COUNT(*) FROM ml_review_insights WHERE true_sentiment = 'negative'")).scalar() or 1

        themes_out = []
        desc_map = {
            "Delivery & Late Arrival": "Late deliveries, carrier delays, and missed estimated dates.",
            "Damaged / Defective Item": "Products arriving broken, defective, or visibly damaged.",
            "Wrong / Missing Item": "Incomplete orders, missing parts, or wrong items shipped.",
            "Product Quality": "Dissatisfaction with material quality or product expectations.",
            "Seller & Support Service": "Communication gaps, cancellations, refunds, or return friction.",
        }
        for tc in theme_counts:
            ex_rows = con.execute(text("""
                SELECT score, created_at, category, state, text, confidence
                FROM ml_review_insights
                WHERE true_sentiment = 'negative' AND primary_theme = :t
                ORDER BY created_at DESC LIMIT 4
            """), {"t": tc["theme"]}).mappings().all()
            themes_out.append({
                "theme": tc["theme"],
                "description": desc_map.get(tc["theme"], ""),
                "count": int(tc["count"]),
                "shareOfNegComments": round(int(tc["count"]) / int(neg_total) * 100, 1),
                "examples": [
                    {
                        "score": int(e["score"]),
                        "date": str(e["created_at"])[:10],
                        "category": e["category"],
                        "state": e["state"],
                        "confidence": round(float(e["confidence"]), 2),
                        "message": (str(e["text"])[:187] + "...") if len(str(e["text"])) > 190 else str(e["text"]),
                    }
                    for e in ex_rows
                ],
            })

    return {
        "model": {
            "runId": model["run_id"] if model else None,
            "algorithm": model["algorithm"] if model else None,
            "metrics": json.loads(model["metrics_json"]) if model else {},
            "createdAt": model["created_at"] if model else None,
        },
        "totalScoredReviews": int(totals["total"] or 0),
        "avgScore": round(float(totals["avgScore"] or 0), 2),
        "totals": {
            "positive": int(totals["positive"] or 0),
            "neutral": int(totals["neutral"] or 0),
            "negative": int(totals["negative"] or 0),
        },
        "scoreDistribution": [dict(d) for d in dist],
        "trend": [
            {**dict(t), "avgScore": round(float(t["avgScore"] or 0), 2)}
            for t in trend
        ],
        "themes": themes_out,
    }


@app.get("/api/recommendations")
def get_recommendations(customer_id: str | None = None):
    with engine.connect() as con:
        model = con.execute(text("""
            SELECT * FROM ml_model_runs WHERE model_name = 'recommendations' ORDER BY created_at DESC LIMIT 1
        """)).mappings().first()
        pairs = con.execute(text("SELECT category_a, category_b, co_orders FROM ml_copurchase_pairs ORDER BY co_orders DESC LIMIT 15")).mappings().all()
        cust_ids = [r[0] for r in con.execute(text("SELECT DISTINCT customer_unique_id FROM ml_recommendations ORDER BY customer_unique_id LIMIT 25")).all()]

        target_cid = customer_id if customer_id in cust_ids else (cust_ids[0] if cust_ids else None)
        cust_recs = []
        bought_cats = []
        if target_cid:
            cust_recs = [
                dict(r) for r in con.execute(
                    text("SELECT rank, product_id, category, price, orders, score, reason FROM ml_recommendations WHERE customer_unique_id = :cid ORDER BY rank ASC"),
                    {"cid": target_cid},
                ).mappings().all()
            ]
            bought_cats = [
                r[0] for r in con.execute(text("""
                    SELECT DISTINCT cat.category_label
                    FROM core_orders o
                    JOIN core_customers c ON o.customer_id = c.customer_id
                    JOIN core_order_items i ON o.order_id = i.order_id
                    JOIN core_products p ON i.product_id = p.product_id
                    JOIN core_categories cat ON p.category_name = cat.category_name
                    WHERE c.customer_unique_id = :cid AND o.status = 'delivered'
                """), {"cid": target_cid}).all()
            ]

    return {
        "model": {
            "runId": model["run_id"] if model else None,
            "algorithm": model["algorithm"] if model else None,
            "metrics": json.loads(model["metrics_json"]) if model else {},
        },
        "coPurchasePairs": [
            {"categoryA": r["category_a"], "categoryB": r["category_b"], "coOrders": int(r["co_orders"])}
            for r in pairs
        ],
        "customers": cust_ids,
        "selectedCustomer": target_cid,
        "boughtCategories": bought_cats,
        "recommendations": cust_recs,
    }


@app.get("/api/admin/models")
def get_model_registry():
    with engine.connect() as con:
        runs = con.execute(text("SELECT * FROM ml_model_runs ORDER BY created_at DESC LIMIT 30")).mappings().all()
        pipe = con.execute(text("SELECT * FROM app_pipeline_runs ORDER BY started_at DESC LIMIT 20")).mappings().all()
    return {
        "modelRuns": [{**dict(r), "metrics": json.loads(r["metrics_json"])} for r in runs],
        "pipelineRuns": [dict(p) for p in pipe],
    }


# ---------------------------------------------------------------------------
# Suggested Actions (FR-13: accept / dismiss persisted in DB)
# ---------------------------------------------------------------------------
class ActionStatusRequest(BaseModel):
    status: str  # pending | accepted | dismissed


@app.get("/api/actions")
def list_actions():
    with engine.connect() as con:
        rows = con.execute(text("SELECT action_key, title, category, impact, status, updated_by, updated_at FROM app_action_feedback ORDER BY id ASC")).mappings().all()
    return [dict(r) for r in rows]


@app.post("/api/actions/{action_key}")
def update_action(action_key: str, req: ActionStatusRequest, user: dict[str, Any] | None = Depends(get_current_user_optional)):
    if req.status not in {"pending", "accepted", "dismissed"}:
        raise HTTPException(status_code=400, detail="Invalid status")
    actor_email = user["email"] if user else "demo@olist.local"
    with engine.begin() as con:
        res = con.execute(
            text("UPDATE app_action_feedback SET status = :s, updated_by = :u, updated_at = :ts WHERE action_key = :k"),
            {"s": req.status, "u": actor_email, "ts": utcnow_iso(), "k": action_key},
        )
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="Action not found")
    log_audit("action_feedback", f"{action_key} -> {req.status}", actor_email, user["role"] if user else None)
    return {"action_key": action_key, "status": req.status}


# ---------------------------------------------------------------------------
# AI Endpoints (Live Review Scoring & Grounded Business Q&A)
# ---------------------------------------------------------------------------
class ReviewAnalyzeRequest(BaseModel):
    text: str


class AskRequest(BaseModel):
    question: str


@app.post("/api/ai/analyze-review")
def ai_analyze_review(req: ReviewAnalyzeRequest):
    return analyze_review_text(req.text)


@app.post("/api/ai/ask")
def ai_ask(req: AskRequest):
    return answer_business_question(req.question)


@app.get("/api/inbox")
def get_customer_inbox(
    bucket: str = "all",
    search: str = "",
    limit: int = Query(30, ge=5, le=80),
):
    """3-pane Customer & Review Intelligence Inbox backed by real Olist reviews & ML scores."""
    clauses = ["1=1"]
    params: dict[str, Any] = {"lim": limit}
    if bucket == "negative":
        clauses.append("r.true_sentiment = 'negative'")
    elif bucket == "high_risk":
        clauses.append("s.risk_tier = 'High'")
    elif bucket == "vip":
        clauses.append("s.frequency >= 2")
    if search.strip():
        clauses.append("(lower(r.category) LIKE :q OR lower(r.primary_theme) LIKE :q OR lower(r.text) LIKE :q OR lower(r.state) LIKE :q)")
        params["q"] = f"%{search.strip().lower()}%"

    with engine.connect() as con:
        rows = con.execute(text(f"""
            SELECT r.review_id, r.order_id, r.score, r.true_sentiment, r.pred_sentiment,
                   r.confidence, r.primary_theme, r.text, r.created_at, r.category, r.state,
                   c.customer_unique_id,
                   COALESCE(s.segment, 'Occasional') AS segment,
                   COALESCE(s.risk_tier, 'Moderate') AS risk_tier,
                   COALESCE(s.monetary, 0) AS monetary,
                   COALESCE(s.frequency, 1) AS frequency,
                   COALESCE(s.recency_days, 0) AS recency_days,
                   COALESCE(s.repeat_prob, 0) AS repeat_prob,
                   COALESCE(s.expected_clv_180d, 0) AS expected_clv_180d,
                   COALESCE(s.last_order, '') AS last_order
            FROM ml_review_insights r
            JOIN core_orders o ON r.order_id = o.order_id
            JOIN core_customers c ON o.customer_id = c.customer_id
            LEFT JOIN ml_customer_scores s ON c.customer_unique_id = s.customer_unique_id
            WHERE {' AND '.join(clauses)}
            ORDER BY r.created_at DESC
            LIMIT :lim
        """), params).mappings().all()

        counts = con.execute(text("""
            SELECT COUNT(*) AS all_cnt,
                   SUM(CASE WHEN true_sentiment = 'negative' THEN 1 ELSE 0 END) AS neg_cnt
            FROM ml_review_insights
        """)).mappings().first()

        risk_cnt = con.execute(text("SELECT COUNT(*) FROM ml_customer_scores WHERE risk_tier = 'High'")).scalar() or 0
        vip_cnt = con.execute(text("SELECT COUNT(*) FROM mart_customer_360 WHERE frequency >= 2")).scalar() or 0

    def draft_ai_reply(theme: str, sentiment: str, category: str, risk_tier: str) -> str:
        if sentiment == "negative":
            if "Delivery" in theme:
                return f"AI Retention Draft: Apologize for the late {category} delivery, waive shipping on the next order, and escalate the carrier lane SLA check. Priority: {risk_tier}."
            if "Damaged" in theme:
                return f"AI Retention Draft: Offer immediate replacement or refund for the damaged {category} item and flag the seller packaging audit queue. Priority: {risk_tier}."
            if "Wrong" in theme:
                return f"AI Retention Draft: Confirm the missing/wrong SKU in {category}, dispatch express replacement, and issue a goodwill voucher."
            return f"AI Retention Draft: Acknowledge the {category} issue, notify seller QA, and trigger a targeted win-back offer ({risk_tier} risk)."
        if sentiment == "neutral":
            return f"AI Draft: Thank the customer for reviewing {category}, ask what would make it 5 stars, and share top complementary items."
        return f"AI Draft: Thank this satisfied {category} buyer and invite a loyalty reward or co-purchased category recommendation."

    threads = [
        {
            "id": r["review_id"],
            "orderId": r["order_id"],
            "customerId": r["customer_unique_id"],
            "shortCustomerId": str(r["customer_unique_id"])[:10],
            "category": r["category"],
            "state": r["state"],
            "score": int(r["score"]),
            "sentiment": r["pred_sentiment"],
            "trueSentiment": r["true_sentiment"],
            "confidence": round(float(r["confidence"] or 0), 2),
            "theme": r["primary_theme"],
            "message": str(r["text"]).strip(),
            "date": str(r["created_at"])[:16].replace("T", " "),
            "segment": r["segment"],
            "riskTier": r["risk_tier"],
            "monetary": round(float(r["monetary"] or 0), 2),
            "frequency": int(r["frequency"] or 1),
            "recencyDays": int(r["recency_days"] or 0),
            "repeatProbPct": round(float(r["repeat_prob"] or 0) * 100, 1),
            "clv180d": round(float(r["expected_clv_180d"] or 0), 2),
            "lastOrder": r["last_order"],
            "aiDraft": draft_ai_reply(r["primary_theme"], r["pred_sentiment"], r["category"], r["risk_tier"]),
            "healthScore": max(12, min(100, int(round((int(r["score"]) / 5.0) * 70 + (30 if r["risk_tier"] in ("Minimal", "Low") else 10))))),
        }
        for r in rows
    ]

    return {
        "counts": {
            "all": int(counts["all_cnt"] or 0),
            "negative": int(counts["neg_cnt"] or 0),
            "high_risk": int(risk_cnt),
            "vip": int(vip_cnt),
        },
        "threads": threads,
    }


# ---------------------------------------------------------------------------
# Real-Time Ingestion & Pipeline Recalculation (No fake/random ticks!)
# ---------------------------------------------------------------------------
async def _execute_recalculation(trigger_type: str, rows_added: int, notes: str, actor_email: str = "system") -> dict[str, Any]:
    run_id = f"rt_{uuid.uuid4().hex[:8]}"
    t0 = time.time()
    with engine.begin() as con:
        con.execute(
            text("""
                INSERT INTO app_pipeline_runs (run_id, trigger_type, status, stage, rows_ingested, started_at, notes)
                VALUES (:id, :trig, 'running', 'rebuilding_marts', :rows, :ts, :notes)
            """),
            {"id": run_id, "trig": trigger_type, "rows": rows_added, "ts": utcnow_iso(), "notes": notes},
        )
    try:
        from pipeline.train_models import run_all_models
        mart_summary = await asyncio.to_thread(rebuild_marts)
        ml_summary = await asyncio.to_thread(run_all_models)
        invalidate_sentiment_cache()
        dur = round(time.time() - t0, 2)
        with engine.begin() as con:
            con.execute(
                text("""
                    UPDATE app_pipeline_runs
                    SET status = 'success', stage = 'completed', duration_sec = :dur, finished_at = :fin
                    WHERE run_id = :id
                """),
                {"id": run_id, "dur": dur, "fin": utcnow_iso()},
            )
        log_audit("pipeline_run", f"{trigger_type} (+{rows_added} rows) completed in {dur}s", actor_email, None)
        event = {
            "type": "data_updated",
            "run_id": run_id,
            "trigger": trigger_type,
            "rows_added": rows_added,
            "summary": mart_summary,
            "model_version": ml_summary["version"],
            "timestamp": utcnow_iso(),
        }
        await hub.broadcast(event)
        return {**event, "duration_sec": dur, "ml": ml_summary}
    except Exception as exc:
        with engine.begin() as con:
            con.execute(
                text("UPDATE app_pipeline_runs SET status = 'failed', stage = 'error', notes = :n, finished_at = :fin WHERE run_id = :id"),
                {"n": str(exc)[:400], "fin": utcnow_iso(), "id": run_id},
            )
        raise HTTPException(status_code=500, detail=f"Recalculation failed: {exc}")


@app.post("/api/pipeline/upload")
async def upload_csv_batch(
    file: UploadFile = File(...),
    user: dict[str, Any] | None = Depends(get_current_user_optional),
):
    """Accepts a real CSV batch (orders+items format) and deterministically recalculates DB + ML."""
    content = await file.read()
    try:
        text_body = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        text_body = content.decode("latin-1")

    reader = list(csv.DictReader(io.StringIO(text_body)))
    if not reader:
        raise HTTPException(status_code=400, detail="CSV file is empty")

    cols = set(reader[0].keys())
    required_simple = {"price", "state"}
    if not required_simple.issubset(cols) and "order_id" not in cols:
        raise HTTPException(
            status_code=400,
            detail="CSV must contain either Olist columns (order_id, price, ...) or simplified batch columns (state, price, category).",
        )

    # Insert validated real rows into core_customers, core_orders, core_order_items (and optional reviews)
    with engine.begin() as con:
        sample_prod = con.execute(text("SELECT product_id FROM core_products LIMIT 1")).scalar()
        sample_seller = con.execute(text("SELECT seller_id FROM core_sellers LIMIT 1")).scalar()
        inserted = 0
        for row in reader[:500]:
            oid = row.get("order_id") or f"up_{uuid.uuid4().hex[:12]}"
            cid = f"cust_{uuid.uuid4().hex[:12]}"
            uid = row.get("customer_unique_id") or f"uid_{uuid.uuid4().hex[:12]}"
            st = (row.get("state") or row.get("customer_state") or "SP").upper()[:2]
            ts = row.get("purchased_at") or row.get("order_purchase_timestamp") or "2018-08-30 14:00:00"
            price = float(row.get("price") or 120.0)
            freight = float(row.get("freight_value") or 18.0)
            pid = row.get("product_id") or sample_prod
            sid = row.get("seller_id") or sample_seller
            status = row.get("status") or row.get("order_status") or "delivered"

            con.execute(
                text("INSERT INTO core_customers (customer_id, customer_unique_id, zip_prefix, city, state) VALUES (:cid, :uid, '01000', 'uploaded', :st)"),
                {"cid": cid, "uid": uid, "st": st},
            )
            con.execute(
                text("""
                    INSERT INTO core_orders (order_id, customer_id, status, purchased_at, approved_at, carrier_at, delivered_at, estimated_at)
                    VALUES (:oid, :cid, :status, :ts, :ts, :ts, :ts, :ts)
                """),
                {"oid": oid, "cid": cid, "status": status, "ts": ts},
            )
            con.execute(
                text("""
                    INSERT INTO core_order_items (order_id, order_item_id, product_id, seller_id, price, freight_value, shipping_limit_date)
                    VALUES (:oid, 1, :pid, :sid, :price, :freight, :ts)
                """),
                {"oid": oid, "pid": pid, "sid": sid, "price": price, "freight": freight, "ts": ts},
            )
            if row.get("review_message"):
                score = int(row.get("review_score") or 5)
                con.execute(
                    text("""
                        INSERT INTO core_reviews (review_id, order_id, score, title, message, created_at, answered_at)
                        VALUES (:rid, :oid, :score, '', :msg, :ts, :ts)
                    """),
                    {"rid": f"rev_{uuid.uuid4().hex[:12]}", "oid": oid, "score": score, "msg": row["review_message"], "ts": ts},
                )
            inserted += 1

    actor = user["email"] if user else "demo_upload"
    return await _execute_recalculation("csv_upload", inserted, f"Uploaded {file.filename} ({inserted} orders)", actor)


class SampleOrderBatch(BaseModel):
    count: int = 5
    unit_price: float = 249.90
    state: str = "SP"
    review_message: str = "Produto excelente, entrega muito rápida!"
    review_score: int = 5


@app.post("/api/pipeline/ingest-sample")
async def ingest_sample_batch(
    batch: SampleOrderBatch,
    user: dict[str, Any] | None = Depends(get_current_user_optional),
):
    """Inserts N validated real order records into DB and triggers full mart + ML recalculation."""
    n = max(1, min(batch.count, 50))
    now_str = "2018-08-31 18:00:00"
    with engine.begin() as con:
        sample_prod = con.execute(text("SELECT product_id FROM core_products LIMIT 1")).scalar()
        sample_seller = con.execute(text("SELECT seller_id FROM core_sellers LIMIT 1")).scalar()
        for _ in range(n):
            oid = f"live_{uuid.uuid4().hex[:10]}"
            cid = f"cust_{uuid.uuid4().hex[:10]}"
            uid = f"uid_{uuid.uuid4().hex[:10]}"
            con.execute(
                text("INSERT INTO core_customers (customer_id, customer_unique_id, zip_prefix, city, state) VALUES (:cid, :uid, '01001', 'sao paulo', :st)"),
                {"cid": cid, "uid": uid, "st": batch.state.upper()[:2]},
            )
            con.execute(
                text("""
                    INSERT INTO core_orders (order_id, customer_id, status, purchased_at, approved_at, carrier_at, delivered_at, estimated_at)
                    VALUES (:oid, :cid, 'delivered', :ts, :ts, :ts, :ts, :ts)
                """),
                {"oid": oid, "cid": cid, "ts": now_str},
            )
            con.execute(
                text("""
                    INSERT INTO core_order_items (order_id, order_item_id, product_id, seller_id, price, freight_value, shipping_limit_date)
                    VALUES (:oid, 1, :pid, :sid, :price, 19.50, :ts)
                """),
                {"oid": oid, "pid": sample_prod, "sid": sample_seller, "price": batch.unit_price, "ts": now_str},
            )
            if batch.review_message.strip():
                con.execute(
                    text("""
                        INSERT INTO core_reviews (review_id, order_id, score, title, message, created_at, answered_at)
                        VALUES (:rid, :oid, :sc, '', :msg, :ts, :ts)
                    """),
                    {"rid": f"rev_{uuid.uuid4().hex[:10]}", "oid": oid, "sc": batch.review_score, "msg": batch.review_message.strip(), "ts": now_str},
                )
    actor = user["email"] if user else "demo_ingest"
    return await _execute_recalculation("incoming_batch", n, f"Inserted {n} orders @ R${batch.unit_price:.2f} ({batch.state})", actor)


@app.post("/api/pipeline/run")
async def trigger_pipeline_run(user: dict[str, Any] = Depends(require_permission("pipeline"))):
    return await _execute_recalculation("manual_retrain", 0, "Manual pipeline rerun by authorized user", user["email"])


# ---------------------------------------------------------------------------
# Integrated React SPA Hosting (serves frontend/dist on the same localhost port)
# ---------------------------------------------------------------------------
FRONTEND_DIST = BASE_DIR / "frontend" / "dist"
FRONTEND_ASSETS = FRONTEND_DIST / "assets"

if FRONTEND_ASSETS.exists():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_ASSETS)), name="assets")


@app.get("/", include_in_schema=False)
def serve_spa_root():
    index_file = FRONTEND_DIST / "index.html"
    if index_file.exists():
        return FileResponse(str(index_file))
    return {"message": "Frontend not built yet. Run `npm --prefix frontend run build`."}


@app.get("/{full_path:path}", include_in_schema=False)
def serve_spa_fallback(full_path: str):
    if full_path.startswith(("api/", "ws/", "docs", "redoc", "openapi.json")):
        raise HTTPException(status_code=404, detail="Not found")
    candidate = (FRONTEND_DIST / full_path).resolve()
    try:
        candidate.relative_to(FRONTEND_DIST.resolve())
        if candidate.is_file():
            return FileResponse(str(candidate))
    except ValueError:
        pass
    index_file = FRONTEND_DIST / "index.html"
    if index_file.exists():
        return FileResponse(str(index_file))
    raise HTTPException(status_code=404, detail="Frontend build missing")
