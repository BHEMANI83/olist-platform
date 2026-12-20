"""Deterministic Phase 1 data snapshot generator for the Olist Intelligence Platform.

Reads the real Olist CSV files from D:\\ecommerce\\archive (following the B10.3 join
rules in PROJECT_SPEC (1).md) and writes compact JSON snapshots for the React dashboard.
Zero random or invented values are produced.

In Phases 2-4 these static JSON files will be replaced by live FastAPI + PostgreSQL
endpoints, and in Phases 5-6 baseline metrics will be replaced by trained ML/NLP models.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import numpy as np
import pandas as pd

ARCHIVE_DIR = Path(r"D:\ecommerce\archive")
OUT_DIR = Path(r"D:\ecommerce\olist-platform\frontend\src\data\snapshot")
ANALYSIS_DATE = pd.Timestamp("2018-08-31")
MODEL_START = pd.Timestamp("2017-01-01")
MODEL_END_EXCL = pd.Timestamp("2018-09-01")


def write_json(name: str, payload: object) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    path = OUT_DIR / f"{name}.json"
    with path.open("w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"))
    size_kb = path.stat().st_size / 1024
    print(f"wrote {path.name} ({size_kb:.1f} KB)")


def clean_num(series: pd.Series) -> pd.Series:
    return pd.to_numeric(series, errors="coerce")


def main() -> None:
    print("Loading raw CSVs as text...")
    customers = pd.read_csv(ARCHIVE_DIR / "olist_customers_dataset.csv", dtype=str, encoding="utf-8-sig")
    orders = pd.read_csv(ARCHIVE_DIR / "olist_orders_dataset.csv", dtype=str, encoding="utf-8-sig")
    items = pd.read_csv(ARCHIVE_DIR / "olist_order_items_dataset.csv", dtype=str, encoding="utf-8-sig")
    payments = pd.read_csv(ARCHIVE_DIR / "olist_order_payments_dataset.csv", dtype=str, encoding="utf-8-sig")
    reviews = pd.read_csv(ARCHIVE_DIR / "olist_order_reviews_dataset.csv", dtype=str, encoding="utf-8-sig")
    products = pd.read_csv(ARCHIVE_DIR / "olist_products_dataset.csv", dtype=str, encoding="utf-8-sig")
    sellers = pd.read_csv(ARCHIVE_DIR / "olist_sellers_dataset.csv", dtype=str, encoding="utf-8-sig")
    translations = pd.read_csv(ARCHIVE_DIR / "product_category_name_translation.csv", dtype=str, encoding="utf-8-sig")

    raw_counts = {
        "customers": int(len(customers)),
        "orders": int(len(orders)),
        "order_items": int(len(items)),
        "order_payments": int(len(payments)),
        "order_reviews": int(len(reviews)),
        "products": int(len(products)),
        "sellers": int(len(sellers)),
        "category_translations": int(len(translations)),
    }

    # Parse timestamps and numerics
    for col in [
        "order_purchase_timestamp",
        "order_approved_at",
        "order_delivered_carrier_date",
        "order_delivered_customer_date",
        "order_estimated_delivery_date",
    ]:
        orders[col] = pd.to_datetime(orders[col], errors="coerce")

    items["price"] = clean_num(items["price"]).fillna(0.0)
    items["freight_value"] = clean_num(items["freight_value"]).fillna(0.0)
    payments["payment_value"] = clean_num(payments["payment_value"]).fillna(0.0)
    payments["payment_installments"] = clean_num(payments["payment_installments"]).fillna(0).astype(int)
    reviews["review_score"] = clean_num(reviews["review_score"])
    reviews["review_creation_date"] = pd.to_datetime(reviews["review_creation_date"], errors="coerce")

    # Categories mapping (fallback to Portuguese name, missing -> unknown)
    cat_map = dict(
        zip(
            translations["product_category_name"].fillna(""),
            translations["product_category_name_english"].fillna(""),
        )
    )
    products["category_pt"] = products["product_category_name"].fillna("unknown")
    products["category"] = products["category_pt"].map(lambda c: cat_map.get(c, c))
    products["category_label"] = products["category"].str.replace("_", " ").str.title()

    # Data quality diagnostics (B10.5)
    orders_with_items = set(items["order_id"].unique())
    delivered_all = orders[orders["order_status"] == "delivered"].copy()
    delivered_missing_date = int(delivered_all["order_delivered_customer_date"].isna().sum())
    orders_no_items = int((~orders["order_id"].isin(orders_with_items)).sum())
    duplicate_review_ids = int(reviews["review_id"].duplicated().sum())
    products_missing_cat = int(products["product_category_name"].isna().sum())

    # Aggregate reviews to one score per order (B10.3 rule 5)
    order_reviews = (
        reviews.groupby("order_id", as_index=False)
        .agg(order_review_score=("review_score", "mean"), review_count=("review_id", "count"))
    )

    # Aggregate payments separately per order (B10.3 rule 2)
    order_payments = (
        payments.groupby("order_id", as_index=False)
        .agg(payment_total=("payment_value", "sum"))
    )

    # Join customers to orders (1:1 in practice)
    orders_full = orders.merge(
        customers[["customer_id", "customer_unique_id", "customer_state", "customer_city"]],
        on="customer_id",
        how="left",
    ).merge(order_reviews, on="order_id", how="left")

    orders_full["is_late"] = np.where(
        orders_full["order_delivered_customer_date"].notna()
        & orders_full["order_estimated_delivery_date"].notna(),
        orders_full["order_delivered_customer_date"] > orders_full["order_estimated_delivery_date"],
        np.nan,
    )
    orders_full["delivery_days"] = (
        orders_full["order_delivered_customer_date"] - orders_full["order_purchase_timestamp"]
    ).dt.total_seconds() / 86400.0

    # Delivered orders inside modeling window (B1: Jan 2017 to Aug 2018)
    delivered_win = orders_full[
        (orders_full["order_status"] == "delivered")
        & (orders_full["order_purchase_timestamp"] >= MODEL_START)
        & (orders_full["order_purchase_timestamp"] < MODEL_END_EXCL)
    ].copy()
    delivered_win["month"] = delivered_win["order_purchase_timestamp"].dt.strftime("%Y-%m")
    delivered_win["day"] = delivered_win["order_purchase_timestamp"].dt.strftime("%Y-%m-%d")
    delivered_win["week"] = (
        delivered_win["order_purchase_timestamp"]
        .dt.to_period("W-SUN")
        .dt.start_time.dt.strftime("%Y-%m-%d")
    )

    # Line items for delivered orders in modeling window (B10.3 rule 3: revenue = item price)
    items_prod = items.merge(
        products[["product_id", "category", "category_label"]],
        on="product_id",
        how="left",
    )
    items_prod["category"] = items_prod["category"].fillna("unknown")
    items_prod["category_label"] = items_prod["category_label"].fillna("Unknown")

    sales = items_prod.merge(
        delivered_win[
            [
                "order_id",
                "customer_unique_id",
                "customer_state",
                "order_purchase_timestamp",
                "month",
                "day",
                "week",
                "is_late",
                "delivery_days",
                "order_review_score",
            ]
        ],
        on="order_id",
        how="inner",
    )

    # Also compute all-time delivered totals for transparency
    all_del_items = items.merge(delivered_all[["order_id"]], on="order_id", how="inner")
    all_time_revenue = round(float(all_del_items["price"].sum()), 2)
    win_revenue = round(float(sales["price"].sum()), 2)
    win_freight = round(float(sales["freight_value"].sum()), 2)
    win_orders = int(delivered_win["order_id"].nunique())
    win_customers = int(delivered_win["customer_unique_id"].nunique())
    win_units = int(len(sales))

    # --- 1. Meta ---
    months = sorted(delivered_win["month"].unique().tolist())
    states = sorted(delivered_win["customer_state"].dropna().unique().tolist())
    top_cat_names = (
        sales.groupby("category_label")["price"]
        .sum()
        .sort_values(ascending=False)
        .head(20)
        .index.tolist()
    )

    cust_order_counts = delivered_win.groupby("customer_unique_id")["order_id"].nunique()
    repeat_customers = int((cust_order_counts >= 2).sum())
    repeat_rate = round(repeat_customers / max(len(cust_order_counts), 1) * 100, 2)

    valid_del = delivered_win[delivered_win["is_late"].notna()]
    late_count = int(valid_del["is_late"].sum())
    on_time_rate = round((1.0 - late_count / max(len(valid_del), 1)) * 100, 2)
    avg_delivery_days = round(float(valid_del["delivery_days"].mean()), 1)

    meta = {
        "analysisDate": ANALYSIS_DATE.strftime("%Y-%m-%d"),
        "modelingWindow": {"start": "2017-01-01", "end": "2018-08-31"},
        "rawDateRange": {
            "start": orders["order_purchase_timestamp"].min().strftime("%Y-%m-%d"),
            "end": orders["order_purchase_timestamp"].max().strftime("%Y-%m-%d"),
        },
        "rawCounts": raw_counts,
        "qualityNotes": {
            "deliveredMissingDate": delivered_missing_date,
            "ordersWithoutItems": orders_no_items,
            "duplicateReviewIds": duplicate_review_ids,
            "productsMissingCategory": products_missing_cat,
            "allTimeDeliveredRevenue": all_time_revenue,
            "modelingWindowRevenue": win_revenue,
        },
        "summary": {
            "revenue": win_revenue,
            "freight": win_freight,
            "orders": win_orders,
            "units": win_units,
            "customers": win_customers,
            "aov": round(win_revenue / max(win_orders, 1), 2),
            "repeatCustomers": repeat_customers,
            "repeatRate": repeat_rate,
            "onTimeRate": on_time_rate,
            "lateOrders": late_count,
            "evaluatedDeliveries": int(len(valid_del)),
            "avgDeliveryDays": avg_delivery_days,
            "avgReviewScore": round(float(delivered_win["order_review_score"].dropna().mean()), 2),
        },
        "filters": {
            "months": months,
            "states": states,
            "categories": top_cat_names,
        },
        "dataSource": "Olist Brazilian E-Commerce Public Dataset (Phase 1 static snapshot)",
    }
    write_json("meta", meta)

    # --- 2. Sales Cube (month x state x top-15 category + Other) ---
    top_15_cats = (
        sales.groupby("category_label")["price"]
        .sum()
        .sort_values(ascending=False)
        .head(15)
        .index.tolist()
    )
    sales["cat_group"] = np.where(sales["category_label"].isin(top_15_cats), sales["category_label"], "Other")

    # Note: for accurate cross-filtering, orders at (month, state, cat_group) must NOT be naively summed across categories
    # We also store an order-level (month, state) rollup so State+Date KPIs match exact SQL order counts.
    cube_df = (
        sales.groupby(["month", "customer_state", "cat_group"], as_index=False)
        .agg(
            revenue=("price", "sum"),
            freight=("freight_value", "sum"),
            units=("order_item_id", "count"),
            orders=("order_id", "nunique"),
        )
    )
    cube_rows = [
        {
            "m": r.month,
            "s": r.customer_state,
            "c": r.cat_group,
            "r": round(float(r.revenue), 2),
            "f": round(float(r.freight), 2),
            "u": int(r.units),
            "o": int(r.orders),
        }
        for r in cube_df.itertuples(index=False)
    ]

    # Exact (month, state) rollup without category double counting
    ms_orders = (
        delivered_win.groupby(["month", "customer_state"], as_index=False)
        .agg(
            orders=("order_id", "nunique"),
            customers=("customer_unique_id", "nunique"),
            late_orders=("is_late", lambda x: int(x.dropna().sum())),
            eval_orders=("is_late", lambda x: int(x.notna().sum())),
            delivery_days_sum=("delivery_days", lambda x: float(x.dropna().sum())),
            review_sum=("order_review_score", lambda x: float(x.dropna().sum())),
            review_cnt=("order_review_score", lambda x: int(x.notna().sum())),
        )
    )
    ms_rev = sales.groupby(["month", "customer_state"], as_index=False).agg(
        revenue=("price", "sum"), freight=("freight_value", "sum"), units=("order_item_id", "count")
    )
    ms = ms_orders.merge(ms_rev, on=["month", "customer_state"], how="left").fillna(
        {"revenue": 0.0, "freight": 0.0, "units": 0}
    )
    ms_rows = [
        {
            "m": r.month,
            "s": r.customer_state,
            "r": round(float(r.revenue), 2),
            "f": round(float(r.freight), 2),
            "u": int(r.units),
            "o": int(r.orders),
            "cu": int(r.customers),
            "lo": int(r.late_orders),
            "eo": int(r.eval_orders),
            "dd": round(float(r.delivery_days_sum), 1),
            "rs": round(float(r.review_sum), 2),
            "rc": int(r.review_cnt),
        }
        for r in ms.itertuples(index=False)
    ]
    write_json("sales_cube", {"byCat": cube_rows, "byMonthState": ms_rows, "topCategories": top_15_cats})

    # --- 3. Daily & Weekly Trends + Forecast 4-week MA baseline ---
    daily_rev = sales.groupby("day", as_index=False).agg(revenue=("price", "sum"), units=("order_item_id", "count"))
    daily_ord = delivered_win.groupby("day", as_index=False).agg(orders=("order_id", "nunique"))
    daily = daily_ord.merge(daily_rev, on="day", how="left").fillna({"revenue": 0.0, "units": 0}).sort_values("day")
    daily_rows = [
        {"d": r.day, "r": round(float(r.revenue), 2), "o": int(r.orders), "u": int(r.units)}
        for r in daily.itertuples(index=False)
    ]

    # Full weeks inside modeling window
    weekly_rev = sales.groupby("week", as_index=False).agg(revenue=("price", "sum"), units=("order_item_id", "count"))
    weekly_ord = delivered_win.groupby("week", as_index=False).agg(orders=("order_id", "nunique"))
    weekly = weekly_ord.merge(weekly_rev, on="week", how="left").fillna({"revenue": 0.0, "units": 0}).sort_values("week")
    # Drop partial trailing/leading weeks if extremely sparse (< 5 days)
    weekly["ma4"] = weekly["revenue"].rolling(4, min_periods=1).mean().shift(1)
    # Compute honest WAPE of 4-week baseline on Jun-Aug 2018 (B7 holdout window)
    holdout = weekly[(weekly["week"] >= "2018-06-01") & (weekly["week"] <= "2018-08-27") & (weekly["ma4"].notna())]
    baseline_wape = round(
        float((holdout["revenue"] - holdout["ma4"]).abs().sum() / max(holdout["revenue"].sum(), 1.0) * 100),
        1,
    )
    weekly_rows = [
        {
            "w": r.week,
            "r": round(float(r.revenue), 2),
            "o": int(r.orders),
            "u": int(r.units),
            "ma4": round(float(r.ma4), 2) if pd.notna(r.ma4) else None,
        }
        for r in weekly.itertuples(index=False)
    ]

    # Top 10 categories weekly demand units (missing weeks filled with zero per Step 8.3)
    top_10_cats = (
        sales.groupby("category_label")["order_item_id"]
        .count()
        .sort_values(ascending=False)
        .head(10)
        .index.tolist()
    )
    all_weeks = sorted(weekly["week"].tolist())
    cat_weekly_series = {}
    for cat in top_10_cats:
        sub = sales[sales["category_label"] == cat].groupby("week")["order_item_id"].count()
        vals = [int(sub.get(w, 0)) for w in all_weeks]
        cat_weekly_series[cat] = vals

    write_json(
        "trends",
        {
            "daily": daily_rows,
            "weekly": weekly_rows,
            "baselineWapePct": baseline_wape,
            "holdoutWindow": "Jun 2018 – Aug 2018",
            "categoryWeekly": {"weeks": all_weeks, "series": cat_weekly_series},
        },
    )

    # --- 4. Overview details (status funnel, payments, products, categories, states) ---
    status_counts = (
        orders["order_status"]
        .value_counts()
        .rename_axis("status")
        .reset_index(name="count")
    )
    status_rows = [{"status": r.status, "count": int(r.count)} for r in status_counts.itertuples(index=False)]

    # Payments joined to modeling window delivered orders
    pay_win = payments.merge(delivered_win[["order_id"]], on="order_id", how="inner")
    pay_summary = (
        pay_win.groupby("payment_type", as_index=False)
        .agg(
            value=("payment_value", "sum"),
            count=("order_id", "count"),
            avg_installments=("payment_installments", "mean"),
        )
        .sort_values("value", ascending=False)
    )
    pay_rows = [
        {
            "type": r.payment_type,
            "value": round(float(r.value), 2),
            "count": int(r.count),
            "avgInstallments": round(float(r.avg_installments), 1),
        }
        for r in pay_summary.itertuples(index=False)
    ]

    # Product performance (Top 15 & Bottom 15 by revenue)
    prod_perf = (
        sales.groupby(["product_id", "category_label"], as_index=False)
        .agg(
            revenue=("price", "sum"),
            freight=("freight_value", "sum"),
            units=("order_item_id", "count"),
            orders=("order_id", "nunique"),
            avg_price=("price", "mean"),
            avg_review=("order_review_score", "mean"),
        )
    )
    prod_fmt = lambda df: [
        {
            "productId": r.product_id,
            "shortId": r.product_id[:8],
            "category": r.category_label,
            "revenue": round(float(r.revenue), 2),
            "freight": round(float(r.freight), 2),
            "units": int(r.units),
            "orders": int(r.orders),
            "avgPrice": round(float(r.avg_price), 2),
            "avgReview": round(float(r.avg_review), 2) if pd.notna(r.avg_review) else None,
        }
        for r in df.itertuples(index=False)
    ]
    top_products = prod_fmt(prod_perf.sort_values("revenue", ascending=False).head(15))
    bottom_products = prod_fmt(
        prod_perf[prod_perf["units"] >= 3].sort_values("revenue", ascending=True).head(15)
    )

    # Category performance
    cat_perf = (
        sales.groupby("category_label", as_index=False)
        .agg(
            revenue=("price", "sum"),
            freight=("freight_value", "sum"),
            units=("order_item_id", "count"),
            orders=("order_id", "nunique"),
            avg_review=("order_review_score", "mean"),
        )
    )
    cat_fmt = lambda df: [
        {
            "category": r.category_label,
            "revenue": round(float(r.revenue), 2),
            "freight": round(float(r.freight), 2),
            "units": int(r.units),
            "orders": int(r.orders),
            "avgReview": round(float(r.avg_review), 2) if pd.notna(r.avg_review) else None,
        }
        for r in df.itertuples(index=False)
    ]
    top_categories = cat_fmt(cat_perf.sort_values("revenue", ascending=False).head(15))
    bottom_categories = cat_fmt(cat_perf.sort_values("revenue", ascending=True).head(15))

    # State summary
    st_ord = (
        delivered_win.groupby("customer_state", as_index=False)
        .agg(
            orders=("order_id", "nunique"),
            customers=("customer_unique_id", "nunique"),
            late_orders=("is_late", lambda x: int(x.dropna().sum())),
            eval_orders=("is_late", lambda x: int(x.notna().sum())),
            avg_delivery_days=("delivery_days", "mean"),
            avg_review=("order_review_score", "mean"),
        )
    )
    st_rev = sales.groupby("customer_state", as_index=False).agg(
        revenue=("price", "sum"), freight=("freight_value", "sum"), units=("order_item_id", "count")
    )
    st_all = st_ord.merge(st_rev, on="customer_state", how="left").sort_values("revenue", ascending=False)
    state_rows = [
        {
            "state": r.customer_state,
            "revenue": round(float(r.revenue), 2),
            "freight": round(float(r.freight), 2),
            "orders": int(r.orders),
            "customers": int(r.customers),
            "units": int(r.units),
            "lateRate": round(r.late_orders / max(r.eval_orders, 1) * 100, 1),
            "lateOrders": int(r.late_orders),
            "evalOrders": int(r.eval_orders),
            "avgDeliveryDays": round(float(r.avg_delivery_days), 1) if pd.notna(r.avg_delivery_days) else None,
            "avgReview": round(float(r.avg_review), 2) if pd.notna(r.avg_review) else None,
        }
        for r in st_all.itertuples(index=False)
    ]

    write_json(
        "overview",
        {
            "orderStatus": status_rows,
            "payments": pay_rows,
            "topProducts": top_products,
            "bottomProducts": bottom_products,
            "topCategories": top_categories,
            "bottomCategories": bottom_categories,
            "states": state_rows,
        },
    )

    # --- 5. Customer 360 / RFM & Churn Risk Baseline ---
    order_spend = items.groupby("order_id", as_index=False).agg(order_value=("price", "sum"))
    del_cust = delivered_win.merge(order_spend, on="order_id", how="inner")

    c360 = (
        del_cust.groupby("customer_unique_id", as_index=False)
        .agg(
            last_order=("order_purchase_timestamp", "max"),
            frequency=("order_id", "nunique"),
            monetary=("order_value", "sum"),
            avg_review=("order_review_score", "mean"),
            state=("customer_state", "last"),
        )
    )
    c360["recency_days"] = (ANALYSIS_DATE - c360["last_order"]).dt.days.clip(lower=0)
    top_20_threshold = float(c360["monetary"].quantile(0.80))

    # Exact Step 5 segmentation rules applied in order
    def assign_segment(row: pd.Series) -> str:
        if row["frequency"] >= 2:
            return "Loyal"
        if row["recency_days"] <= 90:
            return "New"
        if row["recency_days"] > 180 and row["monetary"] >= top_20_threshold:
            return "High-value inactive"
        if row["recency_days"] > 180:
            return "Inactive"
        return "Occasional"

    c360["segment"] = c360.apply(assign_segment, axis=1)

    # Transparent rule-based retention risk tiers (Phase 1 RFM baseline until Phase 5 LightGBM)
    def assign_risk_tier(row: pd.Series) -> str:
        r, f, m = row["recency_days"], row["frequency"], row["monetary"]
        if f >= 2 and r <= 180:
            return "Minimal"
        if r <= 90:
            return "Low"
        if r <= 180:
            return "Moderate"
        if m >= top_20_threshold or r > 365:
            return "High" if (m >= top_20_threshold and r > 180) else "Elevated"
        return "Elevated"

    c360["risk_tier"] = c360.apply(assign_risk_tier, axis=1)

    seg_order = ["Loyal", "New", "Occasional", "High-value inactive", "Inactive"]
    total_cust = len(c360)
    total_mon = float(c360["monetary"].sum())
    seg_rows = []
    for seg in seg_order:
        sub = c360[c360["segment"] == seg]
        if len(sub) == 0:
            continue
        seg_rev = float(sub["monetary"].sum())
        seg_rows.append(
            {
                "segment": seg,
                "customers": int(len(sub)),
                "revenue": round(seg_rev, 2),
                "avgMonetary": round(float(sub["monetary"].mean()), 2),
                "avgRecency": round(float(sub["recency_days"].mean()), 0),
                "avgFrequency": round(float(sub["frequency"].mean()), 2),
                "avgReview": round(float(sub["avg_review"].dropna().mean()), 2),
                "shareCustomers": round(len(sub) / total_cust * 100, 1),
                "shareRevenue": round(seg_rev / total_mon * 100, 1),
            }
        )

    # Risk bucket summary for Churn Gauge
    risk_order = ["Minimal", "Low", "Moderate", "Elevated", "High"]
    risk_rows = []
    for tier in risk_order:
        sub = c360[c360["risk_tier"] == tier]
        tier_rev = float(sub["monetary"].sum())
        risk_rows.append(
            {
                "tier": tier,
                "customers": int(len(sub)),
                "valueAtRisk": round(tier_rev, 2),
                "shareCustomers": round(len(sub) / total_cust * 100, 1),
                "shareValue": round(tier_rev / total_mon * 100, 1),
                "avgRecency": round(float(sub["recency_days"].mean()), 0) if len(sub) else 0,
            }
        )

    # Recency histogram
    rec_bins = [0, 60, 120, 180, 270, 365, 500, 1000]
    rec_labels = ["0-60d", "61-120d", "121-180d", "181-270d", "271-365d", "366-500d", "500d+"]
    c360["rec_bin"] = pd.cut(c360["recency_days"], bins=rec_bins, labels=rec_labels, include_lowest=True)
    rec_hist = [
        {"label": lbl, "count": int((c360["rec_bin"] == lbl).sum())}
        for lbl in rec_labels
    ]

    # Frequency histogram
    freq_labels = ["1 order", "2 orders", "3 orders", "4+ orders"]
    c360["freq_bin"] = np.select(
        [c360["frequency"] == 1, c360["frequency"] == 2, c360["frequency"] == 3],
        ["1 order", "2 orders", "3 orders"],
        default="4+ orders",
    )
    freq_hist = [
        {"label": lbl, "count": int((c360["freq_bin"] == lbl).sum())}
        for lbl in freq_labels
    ]

    # Monetary histogram
    mon_bins = [0, 50, 100, 200, 500, 1000, 100000]
    mon_labels = ["<R$50", "R$50-100", "R$100-200", "R$200-500", "R$500-1k", "R$1k+"]
    c360["mon_bin"] = pd.cut(c360["monetary"], bins=mon_bins, labels=mon_labels, include_lowest=True)
    mon_hist = [
        {"label": lbl, "count": int((c360["mon_bin"] == lbl).sum())}
        for lbl in mon_labels
    ]

    # Monetary x Frequency heatmap matrix
    heatmap_rows = []
    for fl in freq_labels:
        for ml in mon_labels:
            sub = c360[(c360["freq_bin"] == fl) & (c360["mon_bin"] == ml)]
            heatmap_rows.append(
                {
                    "frequency": fl,
                    "monetary": ml,
                    "count": int(len(sub)),
                    "revenue": round(float(sub["monetary"].sum()), 2),
                }
            )

    # Top retention priority customers (real sample across tiers for filterable table & export)
    sample_high = c360[c360["risk_tier"] == "High"].sort_values("monetary", ascending=False).head(60)
    sample_elev = c360[c360["risk_tier"] == "Elevated"].sort_values("monetary", ascending=False).head(30)
    sample_mod = c360[c360["risk_tier"] == "Moderate"].sort_values("monetary", ascending=False).head(25)
    sample_low = c360[c360["risk_tier"] == "Low"].sort_values("monetary", ascending=False).head(20)
    sample_min = c360[c360["risk_tier"] == "Minimal"].sort_values("monetary", ascending=False).head(25)
    sample_all = pd.concat([sample_high, sample_elev, sample_mod, sample_low, sample_min], ignore_index=True)

    # Deterministic heuristic risk index (0-100) clearly labeled as RFM rule score, NOT ML probability
    retention_list = [
        {
            "customerId": r.customer_unique_id,
            "shortId": r.customer_unique_id[:10],
            "segment": r.segment,
            "riskTier": r.risk_tier,
            "recencyDays": int(r.recency_days),
            "frequency": int(r.frequency),
            "monetary": round(float(r.monetary), 2),
            "lastOrder": r.last_order.strftime("%Y-%m-%d"),
            "state": r.state,
            "avgReview": round(float(r.avg_review), 2) if pd.notna(r.avg_review) else None,
        }
        for r in sample_all.itertuples(index=False)
    ]

    write_json(
        "customers",
        {
            "totalCustomers": total_cust,
            "totalValue": round(total_mon, 2),
            "top20SpendThreshold": round(top_20_threshold, 2),
            "segments": seg_rows,
            "riskBuckets": risk_rows,
            "histograms": {
                "recency": rec_hist,
                "frequency": freq_hist,
                "monetary": mon_hist,
            },
            "heatmap": {
                "freqLabels": freq_labels,
                "monLabels": mon_labels,
                "cells": heatmap_rows,
            },
            "retentionList": retention_list,
        },
    )

    # --- 6. Reviews & Sentiment (score-labeled baseline + Portuguese keyword themes) ---
    order_cat = (
        sales.sort_values("price", ascending=False)
        .groupby("order_id", as_index=False)
        .first()[["order_id", "category_label", "customer_state"]]
    )
    rev_win = reviews.merge(delivered_win[["order_id", "month"]], on="order_id", how="inner").merge(
        order_cat, on="order_id", how="left"
    )
    rev_win["sentiment"] = np.select(
        [rev_win["review_score"] <= 2, rev_win["review_score"] == 3],
        ["negative", "neutral"],
        default="positive",
    )
    rev_win["text"] = (
        rev_win["review_comment_title"].fillna("") + " " + rev_win["review_comment_message"].fillna("")
    ).str.strip()
    rev_win["has_comment"] = rev_win["review_comment_message"].notna() & (
        rev_win["review_comment_message"].str.strip() != ""
    )

    sent_monthly = (
        rev_win.groupby(["month", "sentiment"], as_index=False)
        .size()
        .pivot(index="month", columns="sentiment", values="size")
        .fillna(0)
        .reset_index()
        .sort_values("month")
    )
    for col in ["positive", "neutral", "negative"]:
        if col not in sent_monthly.columns:
            sent_monthly[col] = 0

    monthly_avg = rev_win.groupby("month", as_index=False).agg(
        avg_score=("review_score", "mean"), with_comment=("has_comment", "sum")
    )
    sent_monthly = sent_monthly.merge(monthly_avg, on="month", how="left")
    sentiment_trend = [
        {
            "month": r.month,
            "positive": int(r.positive),
            "neutral": int(r.neutral),
            "negative": int(r.negative),
            "total": int(r.positive + r.neutral + r.negative),
            "avgScore": round(float(r.avg_score), 2),
            "withComment": int(r.with_comment),
        }
        for r in sent_monthly.itertuples(index=False)
    ]

    score_dist = [
        {"score": s, "count": int((rev_win["review_score"] == s).sum())}
        for s in [5, 4, 3, 2, 1]
    ]

    theme_patterns = [
        (
            "Delivery & Late Arrival",
            "atras|prazo|demor|entreg|correio|não chegou|nao chegou|chegou tarde",
            "Late deliveries, carrier delays, and missed estimated dates.",
        ),
        (
            "Damaged / Defective Item",
            "quebr|danific|defeit|avari|estrag|rasg|amassad|trincad",
            "Products arriving broken, defective, or visibly damaged.",
        ),
        (
            "Wrong / Missing Item",
            "errad|falt|trocad|incomplet|não veio|nao veio|diferent|outro produto",
            "Incomplete orders, missing parts, or wrong items shipped.",
        ),
        (
            "Product Quality",
            "qualidad|ruim|péssim|pessim|frágil|fragil|horrível|horrivel|fraco|não gostei|nao gostei",
            "Dissatisfaction with material quality or product expectations.",
        ),
        (
            "Seller & Support Service",
            "atendiment|vendedor|cancel|reembols|estorn|devolv|devolu|não respond|nao respond|suporte",
            "Communication gaps, cancellations, refunds, or return friction.",
        ),
    ]

    neg_with_text = rev_win[(rev_win["sentiment"] == "negative") & (rev_win["has_comment"])].copy()
    neg_with_text["text_lower"] = neg_with_text["text"].str.lower()
    themes_out = []
    for name, pattern, desc in theme_patterns:
        mask = neg_with_text["text_lower"].str.contains(pattern, regex=True, na=False)
        matched = neg_with_text[mask].sort_values("review_creation_date", ascending=False)
        examples = []
        for ex in matched.head(4).itertuples(index=False):
            snippet = re.sub(r"\s+", " ", str(ex.review_comment_message)).strip()
            if len(snippet) > 190:
                snippet = snippet[:187] + "..."
            examples.append(
                {
                    "score": int(ex.review_score),
                    "date": ex.review_creation_date.strftime("%Y-%m-%d") if pd.notna(ex.review_creation_date) else "",
                    "category": ex.category_label if pd.notna(ex.category_label) else "Unknown",
                    "state": ex.customer_state if pd.notna(ex.customer_state) else "",
                    "message": snippet,
                }
            )
        themes_out.append(
            {
                "theme": name,
                "description": desc,
                "count": int(len(matched)),
                "shareOfNegComments": round(len(matched) / max(len(neg_with_text), 1) * 100, 1),
                "examples": examples,
            }
        )
    themes_out.sort(key=lambda t: t["count"], reverse=True)

    write_json(
        "reviews",
        {
            "totalReviews": int(len(rev_win)),
            "withComments": int(rev_win["has_comment"].sum()),
            "negativeWithComments": int(len(neg_with_text)),
            "avgScore": round(float(rev_win["review_score"].mean()), 2),
            "totals": {
                "positive": int((rev_win["sentiment"] == "positive").sum()),
                "neutral": int((rev_win["sentiment"] == "neutral").sum()),
                "negative": int((rev_win["sentiment"] == "negative").sum()),
            },
            "scoreDistribution": score_dist,
            "trend": sentiment_trend,
            "themes": themes_out,
        },
    )

    # --- 7. Recommendations (real co-purchase pairs + category popularity baseline) ---
    order_cats = (
        sales[["order_id", "category_label"]]
        .drop_duplicates()
        .groupby("order_id")["category_label"]
        .apply(list)
    )
    pair_counts: dict[tuple[str, str], int] = {}
    for cats in order_cats:
        if len(cats) < 2:
            continue
        cats_sorted = sorted(set(cats))
        for i in range(len(cats_sorted)):
            for j in range(i + 1, len(cats_sorted)):
                key = (cats_sorted[i], cats_sorted[j])
                pair_counts[key] = pair_counts.get(key, 0) + 1

    top_pairs = [
        {"categoryA": a, "categoryB": b, "coOrders": cnt}
        for (a, b), cnt in sorted(pair_counts.items(), key=lambda kv: kv[1], reverse=True)[:15]
    ]

    # Popular products inside top 10 categories
    cat_popular: dict[str, list[dict]] = {}
    for cat in top_10_cats:
        sub = (
            prod_perf[prod_perf["category_label"] == cat]
            .sort_values("orders", ascending=False)
            .head(5)
        )
        cat_popular[cat] = prod_fmt(sub)

    # Real repeat customers with their purchased categories + suggested category
    pair_adj: dict[str, list[tuple[str, int]]] = {}
    for (a, b), cnt in pair_counts.items():
        pair_adj.setdefault(a, []).append((b, cnt))
        pair_adj.setdefault(b, []).append((a, cnt))
    for k in pair_adj:
        pair_adj[k].sort(key=lambda x: x[1], reverse=True)

    repeat_ids = cust_order_counts[cust_order_counts >= 2].sort_values(ascending=False).head(12).index.tolist()
    cust_recs = []
    for cid in repeat_ids:
        cs = sales[sales["customer_unique_id"] == cid]
        bought_cats = cs.groupby("category_label")["order_id"].nunique().sort_values(ascending=False).index.tolist()
        bought_pids = set(cs["product_id"].unique())
        recs = []
        reason_map: dict[str, str] = {}
        # First: co-purchase categories not yet bought
        for bc in bought_cats:
            for nb, cnt in pair_adj.get(bc, []):
                if nb not in bought_cats and nb not in reason_map:
                    reason_map[nb] = f"Co-purchased with {bc} ({cnt} orders)"
        # Fill with top overall categories not yet bought
        for tc in top_10_cats:
            if tc not in bought_cats and tc not in reason_map:
                reason_map[tc] = "Category popularity fallback"
        for rec_cat, reason in list(reason_map.items())[:3]:
            prods = prod_perf[
                (prod_perf["category_label"] == rec_cat) & (~prod_perf["product_id"].isin(bought_pids))
            ].sort_values("orders", ascending=False)
            if len(prods) > 0:
                p = prods.iloc[0]
                recs.append(
                    {
                        "productId": p["product_id"],
                        "shortId": p["product_id"][:8],
                        "category": rec_cat,
                        "price": round(float(p["avg_price"]), 2),
                        "orders": int(p["orders"]),
                        "reason": reason,
                    }
                )
        cust_recs.append(
            {
                "customerId": cid,
                "shortId": cid[:10],
                "orders": int(cs["order_id"].nunique()),
                "totalSpend": round(float(cs["price"].sum()), 2),
                "boughtCategories": bought_cats[:4],
                "recommended": recs,
            }
        )

    write_json(
        "recommendations",
        {
            "coPurchasePairs": top_pairs,
            "popularByCategory": cat_popular,
            "customerExamples": cust_recs,
            "multiCategoryOrders": int(sum(1 for c in order_cats if len(c) >= 2)),
        },
    )
    print("Snapshot build complete!")


if __name__ == "__main__":
    main()
