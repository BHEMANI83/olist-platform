"""Grounded AI / NLP insight synthesis, live review scoring, and natural-language Q&A.

Zero hallucinated numbers: every metric quoted in answers comes directly from live SQL queries
against core_*, mart_*, and ml_* tables.
"""

from __future__ import annotations

import re
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sqlalchemy import text

from backend.app.config import MODELS_DIR
from backend.app.db import engine
from pipeline.train_models import THEME_PATTERNS, detect_themes

SENTIMENT_MODEL_PATH = MODELS_DIR / "sentiment_tfidf_lr.joblib"
_cached_sentiment_pipe = None


def _get_sentiment_pipe():
    global _cached_sentiment_pipe
    if _cached_sentiment_pipe is None and SENTIMENT_MODEL_PATH.exists():
        _cached_sentiment_pipe = joblib.load(SENTIMENT_MODEL_PATH)
    return _cached_sentiment_pipe


def invalidate_sentiment_cache() -> None:
    global _cached_sentiment_pipe
    _cached_sentiment_pipe = None


def analyze_review_text(review_text: str) -> dict[str, Any]:
    cleaned = (review_text or "").strip()
    if len(cleaned) < 2:
        return {
            "sentiment": "neutral",
            "confidence": 0.0,
            "probabilities": {"positive": 0.33, "neutral": 0.34, "negative": 0.33},
            "themes": [],
            "model": "none (empty text)",
        }
    pipe = _get_sentiment_pipe()
    themes = detect_themes(cleaned)
    if pipe is None:
        return {
            "sentiment": "neutral",
            "confidence": 0.0,
            "probabilities": {},
            "themes": themes,
            "model": "untrained",
        }
    probs = pipe.predict_proba([cleaned])[0]
    classes = list(pipe.classes_)
    idx = int(np.argmax(probs))
    prob_map = {cls: round(float(probs[i]), 4) for i, cls in enumerate(classes)}
    return {
        "sentiment": classes[idx],
        "confidence": round(float(probs[idx]), 4),
        "probabilities": prob_map,
        "themes": themes if themes else ["General Feedback"],
        "model": "TF-IDF (1-2 grams) + LogisticRegression",
    }


def generate_grounded_insights() -> list[dict[str, str]]:
    """Builds executive business insight cards straight from live DB tables."""
    insights: list[dict[str, str]] = []
    with engine.connect() as con:
        meta = con.execute(text("SELECT * FROM mart_meta LIMIT 1")).mappings().first()
        if meta:
            repeat_pct = (meta["repeat_customers"] / max(meta["total_customers"], 1)) * 100
            insights.append({
                "category": "Revenue & Orders",
                "tone": "violet",
                "title": f"R${meta['total_revenue']:,.0f} delivered across {meta['total_orders']:,} orders",
                "body": f"Tracked {meta['total_customers']:,} unique customers through {meta['analysis_date']} with a {repeat_pct:.1f}% repeat-order rate.",
            })

        worst_state = con.execute(text("""
            SELECT state, SUM(orders) AS orders, SUM(late_orders) AS late, SUM(eval_orders) AS eval_o
            FROM mart_month_state
            GROUP BY state
            HAVING SUM(orders) >= 500
            ORDER BY CAST(SUM(late_orders) AS REAL) / NULLIF(SUM(eval_orders), 0) DESC
            LIMIT 1
        """)).mappings().first()
        if worst_state:
            late_pct = worst_state["late"] / max(worst_state["eval_o"], 1) * 100
            insights.append({
                "category": "Delivery Risk",
                "tone": "rose",
                "title": f"State {worst_state['state']} leads late deliveries at {late_pct:.1f}%",
                "body": f"{worst_state['late']:,} of {worst_state['eval_o']:,} evaluated orders arrived past the estimated date.",
            })

        high_risk = con.execute(text("""
            SELECT COUNT(*) AS cnt, SUM(monetary) AS val, SUM(expected_clv_180d) AS clv
            FROM ml_customer_scores WHERE risk_tier = 'High'
        """)).mappings().first()
        if high_risk and high_risk["cnt"]:
            insights.append({
                "category": "Retention Opportunity",
                "tone": "amber",
                "title": f"{high_risk['cnt']:,} High-Risk VIPs hold R${(high_risk['val'] or 0):,.0f} historical value",
                "body": f"Prioritize win-back campaigns using the ML-scored retention list (projected 180d CLV: R${(high_risk['clv'] or 0):,.0f}).",
            })

        top_theme = con.execute(text("""
            SELECT primary_theme, COUNT(*) AS cnt
            FROM ml_review_insights
            WHERE true_sentiment = 'negative' AND primary_theme != 'General Feedback'
            GROUP BY primary_theme ORDER BY cnt DESC LIMIT 1
        """)).mappings().first()
        if top_theme:
            insights.append({
                "category": "Voice of Customer",
                "tone": "teal",
                "title": f"Top negative review theme: {top_theme['primary_theme']}",
                "body": f"Detected in {top_theme['cnt']:,} negative customer comments using the trained Portuguese NLP pipeline.",
            })

    return insights


def answer_business_question(question: str) -> dict[str, Any]:
    """Answers common business intelligence questions strictly from live SQL + ML tables."""
    q = (question or "").strip().lower()
    if not q:
        return {"answer": "Ask a question about revenue, orders, top categories, late deliveries, churn risk, forecasts, or customer complaints.", "source": "prompt"}

    with engine.connect() as con:
        if any(w in q for w in ["revenue", "sales", "total", "aov", "average order", "order count"]):
            m = con.execute(text("SELECT * FROM mart_meta LIMIT 1")).mappings().first()
            top_m = con.execute(text("""
                SELECT month, SUM(revenue) AS rev, SUM(orders) AS ord
                FROM mart_month_state GROUP BY month ORDER BY rev DESC LIMIT 1
            """)).mappings().first()
            if m:
                aov = m["total_revenue"] / max(m["total_orders"], 1)
                return {
                    "answer": (
                        f"Delivered item revenue is **R${m['total_revenue']:,.2f}** across **{m['total_orders']:,} delivered orders** "
                        f"(**{m['total_units']:,} units**), giving an AOV of **R${aov:,.2f}** (freight excluded). "
                        f"Peak month was **{top_m['month']}** with **R${top_m['rev']:,.2f}** ({top_m['ord']:,} orders)."
                    ),
                    "source": "mart_meta, mart_month_state",
                }

        if any(w in q for w in ["category", "categories", "product", "top sell", "best sell"]):
            rows = con.execute(text("""
                SELECT category_label, SUM(revenue) AS rev, SUM(units) AS units
                FROM mart_daily_sales GROUP BY category_label ORDER BY rev DESC LIMIT 5
            """)).mappings().all()
            lines = [f"{i+1}. **{r['category_label']}** — R${r['rev']:,.0f} ({r['units']:,} units)" for i, r in enumerate(rows)]
            return {
                "answer": "Top 5 product categories by delivered revenue:\n" + "\n".join(lines),
                "source": "mart_daily_sales",
            }

        if any(w in q for w in ["late", "delay", "delivery", "region", "state", "shipping"]):
            rows = con.execute(text("""
                SELECT state, SUM(orders) AS orders,
                       SUM(late_orders) * 100.0 / NULLIF(SUM(eval_orders), 0) AS late_pct,
                       SUM(delivery_days_sum) / NULLIF(SUM(eval_orders), 0) AS avg_days
                FROM mart_month_state GROUP BY state HAVING SUM(orders) >= 500
                ORDER BY late_pct DESC LIMIT 5
            """)).mappings().all()
            lines = [f"- **{r['state']}**: {r['late_pct']:.1f}% late (avg {r['avg_days']:.1f} days, {r['orders']:,} orders)" for r in rows]
            return {
                "answer": "States with the highest late-delivery rates (500+ orders):\n" + "\n".join(lines),
                "source": "mart_month_state",
            }

        if any(w in q for w in ["churn", "risk", "retain", "retention", "clv", "lifetime", "loyal", "repeat"]):
            rows = con.execute(text("""
                SELECT risk_tier, COUNT(*) AS cnt, SUM(monetary) AS val, SUM(expected_clv_180d) AS clv
                FROM ml_customer_scores GROUP BY risk_tier
            """)).mappings().all()
            lines = [f"- **{r['risk_tier']}**: {r['cnt']:,} customers · R${(r['val'] or 0):,.0f} historical · R${(r['clv'] or 0):,.0f} 180d CLV" for r in rows]
            return {
                "answer": "ML-scored customer retention tiers:\n" + "\n".join(lines),
                "source": "ml_customer_scores",
            }

        if any(w in q for w in ["forecast", "predict", "future", "next week", "next month", "demand"]):
            rows = con.execute(text("""
                SELECT week, forecast, lower_80, upper_80
                FROM ml_forecasts WHERE series = 'TOTAL_REVENUE' AND is_future = 1
                ORDER BY week ASC LIMIT 4
            """)).mappings().all()
            total_4w = sum((r["forecast"] or 0) for r in rows)
            lines = [f"- Week of **{r['week']}**: R${r['forecast']:,.0f} (80% range: R${r['lower_80']:,.0f}–R${r['upper_80']:,.0f})" for r in rows]
            return {
                "answer": f"Next 4-week projected revenue totals **R${total_4w:,.0f}**:\n" + "\n".join(lines),
                "source": "ml_forecasts",
            }

        if any(w in q for w in ["review", "complaint", "sentiment", "theme", "feedback", "satisfied"]):
            rows = con.execute(text("""
                SELECT primary_theme, COUNT(*) AS cnt
                FROM ml_review_insights WHERE true_sentiment = 'negative'
                GROUP BY primary_theme ORDER BY cnt DESC LIMIT 5
            """)).mappings().all()
            lines = [f"- **{r['primary_theme']}**: {r['cnt']:,} negative comments" for r in rows]
            return {
                "answer": "Most frequent negative customer review themes (NLP-classified):\n" + "\n".join(lines),
                "source": "ml_review_insights",
            }

        # Default executive digest
        insights = generate_grounded_insights()
        body = "\n".join(f"- **{i['title']}** — {i['body']}" for i in insights)
        return {
            "answer": "Here is the current live platform summary:\n" + body + "\n\nTry asking specifically about *revenue*, *top categories*, *late deliveries*, *churn risk*, *forecasts*, or *review complaints*.",
            "source": "mart_meta, mart_month_state, ml_customer_scores, ml_review_insights",
        }
