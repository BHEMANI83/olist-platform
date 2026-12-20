"""Data ingestion, cleaning, core tables, and analytical marts pipeline.

Works seamlessly against SQLite (local default) and PostgreSQL 16 via SQLAlchemy.
Enforces every join and data quality rule in PROJECT_SPEC (1).md (B10.3 / B10.5):
  - Customer = customer_unique_id
  - Revenue = order_items.price on delivered orders (excluding freight)
  - Items, payments, and reviews aggregated independently before joining
  - Late delivery = delivered_at > estimated_at (nulls excluded & counted)
"""

from __future__ import annotations

import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from sqlalchemy import text

from backend.app.auth import init_app_tables_and_seed, utcnow_iso
from backend.app.config import ANALYSIS_DATE, MODEL_END_EXCL, MODEL_START, get_source_csv_dir
from backend.app.db import engine


def _write_table(df: pd.DataFrame, table_name: str, chunksize: int = 10000) -> None:
    df.to_sql(table_name, engine, if_exists="replace", index=False, chunksize=chunksize)


def _clean_num(s: pd.Series) -> pd.Series:
    return pd.to_numeric(s, errors="coerce")


def load_raw_and_core(source_dir: Path | None = None) -> dict[str, int]:
    csv_dir = source_dir or get_source_csv_dir()
    print(f"[ingest] Reading Olist CSVs from {csv_dir}")

    customers = pd.read_csv(csv_dir / "olist_customers_dataset.csv", dtype=str, encoding="utf-8-sig")
    orders = pd.read_csv(csv_dir / "olist_orders_dataset.csv", dtype=str, encoding="utf-8-sig")
    items = pd.read_csv(csv_dir / "olist_order_items_dataset.csv", dtype=str, encoding="utf-8-sig")
    payments = pd.read_csv(csv_dir / "olist_order_payments_dataset.csv", dtype=str, encoding="utf-8-sig")
    reviews = pd.read_csv(csv_dir / "olist_order_reviews_dataset.csv", dtype=str, encoding="utf-8-sig")
    products = pd.read_csv(csv_dir / "olist_products_dataset.csv", dtype=str, encoding="utf-8-sig")
    sellers = pd.read_csv(csv_dir / "olist_sellers_dataset.csv", dtype=str, encoding="utf-8-sig")
    translations = pd.read_csv(csv_dir / "product_category_name_translation.csv", dtype=str, encoding="utf-8-sig")

    # Core: customers (preserve 5-char zip prefix)
    core_customers = pd.DataFrame({
        "customer_id": customers["customer_id"],
        "customer_unique_id": customers["customer_unique_id"],
        "zip_prefix": customers["customer_zip_code_prefix"].fillna("").str.zfill(5),
        "city": customers["customer_city"].fillna(""),
        "state": customers["customer_state"].fillna(""),
    }).drop_duplicates(subset=["customer_id"])

    # Core: sellers
    core_sellers = pd.DataFrame({
        "seller_id": sellers["seller_id"],
        "zip_prefix": sellers["seller_zip_code_prefix"].fillna("").str.zfill(5),
        "city": sellers["seller_city"].fillna(""),
        "state": sellers["seller_state"].fillna(""),
    }).drop_duplicates(subset=["seller_id"])

    # Core: categories (include any missing translations using PT name + 'unknown')
    cat_df = pd.DataFrame({
        "category_name": translations["product_category_name"].fillna("unknown"),
        "category_name_english": translations["product_category_name_english"].fillna("unknown"),
    })
    prod_cats = products["product_category_name"].fillna("unknown").unique()
    missing_cats = [c for c in prod_cats if c not in set(cat_df["category_name"])]
    if missing_cats:
        cat_df = pd.concat(
            [cat_df, pd.DataFrame({"category_name": missing_cats, "category_name_english": missing_cats})],
            ignore_index=True,
        )
    core_categories = cat_df.drop_duplicates(subset=["category_name"]).copy()
    core_categories["category_label"] = (
        core_categories["category_name_english"].str.replace("_", " ").str.title()
    )

    # Core: products (rename misspelled `lenght` columns)
    core_products = pd.DataFrame({
        "product_id": products["product_id"],
        "category_name": products["product_category_name"].fillna("unknown"),
        "name_length": _clean_num(products["product_name_lenght"]),
        "description_length": _clean_num(products["product_description_lenght"]),
        "photos": _clean_num(products["product_photos_qty"]),
        "weight_g": _clean_num(products["product_weight_g"]),
        "length_cm": _clean_num(products["product_length_cm"]),
        "height_cm": _clean_num(products["product_height_cm"]),
        "width_cm": _clean_num(products["product_width_cm"]),
    }).drop_duplicates(subset=["product_id"])

    # Core: orders
    core_orders = pd.DataFrame({
        "order_id": orders["order_id"],
        "customer_id": orders["customer_id"],
        "status": orders["order_status"],
        "purchased_at": orders["order_purchase_timestamp"],
        "approved_at": orders["order_approved_at"],
        "carrier_at": orders["order_delivered_carrier_date"],
        "delivered_at": orders["order_delivered_customer_date"],
        "estimated_at": orders["order_estimated_delivery_date"],
    }).drop_duplicates(subset=["order_id"])

    # Core: order_items
    core_items = pd.DataFrame({
        "order_id": items["order_id"],
        "order_item_id": _clean_num(items["order_item_id"]).fillna(1).astype(int),
        "product_id": items["product_id"],
        "seller_id": items["seller_id"],
        "price": _clean_num(items["price"]).fillna(0.0).round(2),
        "freight_value": _clean_num(items["freight_value"]).fillna(0.0).round(2),
        "shipping_limit_date": items["shipping_limit_date"],
    }).drop_duplicates(subset=["order_id", "order_item_id"])

    # Core: payments
    core_payments = pd.DataFrame({
        "order_id": payments["order_id"],
        "payment_sequential": _clean_num(payments["payment_sequential"]).fillna(1).astype(int),
        "payment_type": payments["payment_type"].fillna("not_defined"),
        "installments": _clean_num(payments["payment_installments"]).fillna(0).astype(int),
        "payment_value": _clean_num(payments["payment_value"]).fillna(0.0).round(2),
    }).drop_duplicates(subset=["order_id", "payment_sequential"])

    # Core: reviews (composite key review_id + order_id)
    core_reviews = pd.DataFrame({
        "review_id": reviews["review_id"],
        "order_id": reviews["order_id"],
        "score": _clean_num(reviews["review_score"]).fillna(3).astype(int),
        "title": reviews["review_comment_title"].fillna(""),
        "message": reviews["review_comment_message"].fillna(""),
        "created_at": reviews["review_creation_date"],
        "answered_at": reviews["review_answer_timestamp"],
    }).drop_duplicates(subset=["review_id", "order_id"])

    print("[ingest] Writing core tables...")
    _write_table(core_customers, "core_customers")
    _write_table(core_sellers, "core_sellers")
    _write_table(core_categories, "core_categories")
    _write_table(core_products, "core_products")
    _write_table(core_orders, "core_orders")
    _write_table(core_items, "core_order_items")
    _write_table(core_payments, "core_payments")
    _write_table(core_reviews, "core_reviews")

    # Save data quality metadata snapshot
    delivered_all = core_orders[core_orders["status"] == "delivered"]
    orders_with_items = set(core_items["order_id"].unique())
    dq = pd.DataFrame([{
        "delivered_missing_date": int(delivered_all["delivered_at"].isna().sum()),
        "orders_without_items": int((~core_orders["order_id"].isin(orders_with_items)).sum()),
        "duplicate_review_ids": int(reviews["review_id"].duplicated().sum()),
        "products_missing_category": int(products["product_category_name"].isna().sum()),
        "raw_customers": int(len(customers)),
        "raw_orders": int(len(orders)),
        "raw_items": int(len(items)),
        "raw_payments": int(len(payments)),
        "raw_reviews": int(len(reviews)),
        "raw_products": int(len(products)),
        "raw_sellers": int(len(sellers)),
        "raw_categories": int(len(translations)),
        "updated_at": utcnow_iso(),
    }])
    _write_table(dq, "meta_data_quality")

    # Create helpful indexes for fast dashboard filtering
    with engine.begin() as con:
        for stmt in [
            "CREATE INDEX IF NOT EXISTS idx_core_orders_status ON core_orders(status)",
            "CREATE INDEX IF NOT EXISTS idx_core_orders_oid ON core_orders(order_id)",
            "CREATE INDEX IF NOT EXISTS idx_core_orders_st_oid ON core_orders(status, order_id)",
            "CREATE INDEX IF NOT EXISTS idx_core_orders_purchased ON core_orders(purchased_at)",
            "CREATE INDEX IF NOT EXISTS idx_core_items_order ON core_order_items(order_id)",
            "CREATE INDEX IF NOT EXISTS idx_core_items_product ON core_order_items(product_id)",
            "CREATE INDEX IF NOT EXISTS idx_core_payments_oid ON core_payments(order_id)",
            "CREATE INDEX IF NOT EXISTS idx_core_reviews_order ON core_reviews(order_id)",
            "CREATE INDEX IF NOT EXISTS idx_core_customers_cid ON core_customers(customer_id)",
            "CREATE INDEX IF NOT EXISTS idx_core_customers_uid ON core_customers(customer_unique_id)",
            "CREATE INDEX IF NOT EXISTS idx_core_products_pid ON core_products(product_id)",
            "CREATE INDEX IF NOT EXISTS idx_core_categories_name ON core_categories(category_name)",
        ]:
            con.execute(text(stmt))

    return {
        "customers": len(core_customers),
        "orders": len(core_orders),
        "order_items": len(core_items),
        "payments": len(core_payments),
        "reviews": len(core_reviews),
        "products": len(core_products),
    }


def rebuild_marts() -> dict[str, object]:
    """Deterministically rebuilds all analytical mart tables from core_*."""
    print("[marts] Rebuilding mart tables from core_*...")
    orders = pd.read_sql("SELECT * FROM core_orders", engine)
    customers = pd.read_sql("SELECT * FROM core_customers", engine)
    items = pd.read_sql("SELECT * FROM core_order_items", engine)
    products = pd.read_sql("SELECT product_id, category_name FROM core_products", engine)
    categories = pd.read_sql("SELECT category_name, category_label FROM core_categories", engine)
    reviews = pd.read_sql("SELECT order_id, score FROM core_reviews", engine)

    orders["purchased_dt"] = pd.to_datetime(orders["purchased_at"], errors="coerce")
    orders["delivered_dt"] = pd.to_datetime(orders["delivered_at"], errors="coerce")
    orders["estimated_dt"] = pd.to_datetime(orders["estimated_at"], errors="coerce")

    # Dynamic analysis date: at least 2018-08-31, or latest ingested order date
    max_order_date = orders["purchased_dt"].max()
    analysis_dt = max(pd.Timestamp(ANALYSIS_DATE), max_order_date.normalize() if pd.notna(max_order_date) else pd.Timestamp(ANALYSIS_DATE))
    model_start_dt = pd.Timestamp(MODEL_START)

    # Aggregate reviews independently per order (B10.3 rule 5)
    ord_rev = reviews.groupby("order_id", as_index=False).agg(avg_review=("score", "mean"))

    # Delivered orders inside modeling window (through latest ingested date!)
    del_orders = orders[(orders["status"] == "delivered") & (orders["purchased_dt"] >= model_start_dt)].copy()
    del_orders = del_orders.merge(customers[["customer_id", "customer_unique_id", "state"]], on="customer_id", how="left")
    del_orders = del_orders.merge(ord_rev, on="order_id", how="left")

    del_orders["day"] = del_orders["purchased_dt"].dt.strftime("%Y-%m-%d")
    del_orders["month"] = del_orders["purchased_dt"].dt.strftime("%Y-%m")
    del_orders["week"] = del_orders["purchased_dt"].dt.to_period("W-SUN").dt.start_time.dt.strftime("%Y-%m-%d")
    del_orders["delivery_days"] = (del_orders["delivered_dt"] - del_orders["purchased_dt"]).dt.total_seconds() / 86400.0
    del_orders["is_late"] = np.where(
        del_orders["delivered_dt"].notna() & del_orders["estimated_dt"].notna(),
        (del_orders["delivered_dt"] > del_orders["estimated_dt"]).astype(float),
        np.nan,
    )

    # mart_delivery
    mart_delivery = del_orders[["order_id", "customer_unique_id", "state", "day", "month", "week", "delivery_days", "is_late", "avg_review"]].copy()
    _write_table(mart_delivery, "mart_delivery")

    # Join items -> products -> categories -> delivered orders
    prod_cat = products.merge(categories, on="category_name", how="left")
    prod_cat["category_label"] = prod_cat["category_label"].fillna("Unknown")

    sales = items.merge(prod_cat, on="product_id", how="left").merge(
        del_orders[["order_id", "customer_unique_id", "state", "day", "month", "week", "avg_review"]],
        on="order_id",
        how="inner",
    )
    sales["category_label"] = sales["category_label"].fillna("Unknown")

    # mart_daily_sales (exact day, state, category_label)
    mart_daily = sales.groupby(["day", "month", "state", "category_label"], as_index=False).agg(
        revenue=("price", "sum"),
        freight=("freight_value", "sum"),
        units=("order_item_id", "count"),
        orders=("order_id", "nunique"),
    )
    mart_daily["revenue"] = mart_daily["revenue"].round(2)
    mart_daily["freight"] = mart_daily["freight"].round(2)
    _write_table(mart_daily, "mart_daily_sales")

    # mart_month_state (exact order/customer/delivery rollup without category double counting)
    del_orders["is_late_num"] = del_orders["is_late"].fillna(0.0)
    del_orders["eval_flag"] = del_orders["is_late"].notna().astype(int)
    del_orders["review_flag"] = del_orders["avg_review"].notna().astype(int)
    ms_ord = del_orders.groupby(["month", "state"], as_index=False).agg(
        orders=("order_id", "nunique"),
        customers=("customer_unique_id", "nunique"),
        late_orders=("is_late_num", "sum"),
        eval_orders=("eval_flag", "sum"),
        delivery_days_sum=("delivery_days", "sum"),
        review_sum=("avg_review", "sum"),
        review_cnt=("review_flag", "sum"),
    )
    ms_ord["late_orders"] = ms_ord["late_orders"].astype(int)
    ms_ord["eval_orders"] = ms_ord["eval_orders"].astype(int)
    ms_ord["review_cnt"] = ms_ord["review_cnt"].astype(int)
    ms_ord["delivery_days_sum"] = ms_ord["delivery_days_sum"].fillna(0.0)
    ms_ord["review_sum"] = ms_ord["review_sum"].fillna(0.0)
    ms_rev = sales.groupby(["month", "state"], as_index=False).agg(
        revenue=("price", "sum"),
        freight=("freight_value", "sum"),
        units=("order_item_id", "count"),
    )
    mart_ms = ms_ord.merge(ms_rev, on=["month", "state"], how="left").fillna({"revenue": 0.0, "freight": 0.0, "units": 0})
    mart_ms["revenue"] = mart_ms["revenue"].round(2)
    mart_ms["freight"] = mart_ms["freight"].round(2)
    _write_table(mart_ms, "mart_month_state")

    # mart_product_performance
    mart_prod = sales.groupby(["product_id", "category_label"], as_index=False).agg(
        revenue=("price", "sum"),
        freight=("freight_value", "sum"),
        units=("order_item_id", "count"),
        orders=("order_id", "nunique"),
        avg_price=("price", "mean"),
        avg_review=("avg_review", "mean"),
    )
    mart_prod["revenue"] = mart_prod["revenue"].round(2)
    mart_prod["freight"] = mart_prod["freight"].round(2)
    mart_prod["avg_price"] = mart_prod["avg_price"].round(2)
    mart_prod["avg_review"] = mart_prod["avg_review"].round(2)
    _write_table(mart_prod, "mart_product_performance")

    # mart_customer_360 (exact Step 5 segmentation rules in order)
    order_spend = items.groupby("order_id", as_index=False).agg(order_value=("price", "sum"), order_units=("order_item_id", "count"))
    del_cust = del_orders.merge(order_spend, on="order_id", how="inner")
    c360 = del_cust.groupby("customer_unique_id", as_index=False).agg(
        last_order=("purchased_dt", "max"),
        first_order=("purchased_dt", "min"),
        frequency=("order_id", "nunique"),
        total_units=("order_units", "sum"),
        monetary=("order_value", "sum"),
        avg_order_value=("order_value", "mean"),
        avg_review=("avg_review", "mean"),
        late_orders=("is_late_num", "sum"),
        state=("state", "last"),
    )
    c360["late_orders"] = c360["late_orders"].astype(int)
    c360["recency_days"] = (analysis_dt - c360["last_order"]).dt.days.clip(lower=0)
    c360["tenure_days"] = (analysis_dt - c360["first_order"]).dt.days.clip(lower=0)
    c360["last_order"] = c360["last_order"].dt.strftime("%Y-%m-%d")
    c360["first_order"] = c360["first_order"].dt.strftime("%Y-%m-%d")
    c360["monetary"] = c360["monetary"].round(2)
    c360["avg_order_value"] = c360["avg_order_value"].round(2)
    c360["avg_review"] = c360["avg_review"].round(2)

    p80 = float(c360["monetary"].quantile(0.80))
    c360["segment"] = np.select(
        [
            c360["frequency"] >= 2,
            c360["recency_days"] <= 90,
            (c360["recency_days"] > 180) & (c360["monetary"] >= p80),
            c360["recency_days"] > 180,
        ],
        ["Loyal", "New", "High-value inactive", "Inactive"],
        default="Occasional",
    )
    _write_table(c360, "mart_customer_360")

    # mart_order_status (all-time order lifecycle)
    status_df = orders["status"].value_counts().rename_axis("status").reset_index(name="count")
    _write_table(status_df, "mart_order_status")

    # Store analysis metadata
    meta_info = pd.DataFrame([{
        "analysis_date": analysis_dt.strftime("%Y-%m-%d"),
        "model_start": MODEL_START,
        "total_revenue": round(float(sales["price"].sum()), 2),
        "total_freight": round(float(sales["freight_value"].sum()), 2),
        "total_orders": int(del_orders["order_id"].nunique()),
        "total_units": int(len(sales)),
        "total_customers": int(len(c360)),
        "repeat_customers": int((c360["frequency"] >= 2).sum()),
        "top20_threshold": round(p80, 2),
        "updated_at": utcnow_iso(),
    }])
    _write_table(meta_info, "mart_meta")

    with engine.begin() as con:
        con.execute(text("CREATE INDEX IF NOT EXISTS idx_mart_daily_msc ON mart_daily_sales(month, state, category_label)"))
        con.execute(text("CREATE INDEX IF NOT EXISTS idx_mart_c360_seg ON mart_customer_360(segment)"))
        con.execute(text("CREATE INDEX IF NOT EXISTS idx_mdel_oid ON mart_delivery(order_id)"))

    summary = {
        "analysis_date": analysis_dt.strftime("%Y-%m-%d"),
        "total_revenue": round(float(sales["price"].sum()), 2),
        "total_orders": int(del_orders["order_id"].nunique()),
        "total_customers": int(len(c360)),
    }
    print(f"[marts] Done: {summary}")
    return summary


def run_full_ingest() -> dict[str, object]:
    init_app_tables_and_seed()
    run_id = f"ingest_{uuid.uuid4().hex[:10]}"
    t0 = time.time()
    started = utcnow_iso()
    with engine.begin() as con:
        con.execute(
            text("""
                INSERT INTO app_pipeline_runs (run_id, trigger_type, status, stage, rows_ingested, started_at)
                VALUES (:id, 'bootstrap', 'running', 'load_core', 0, :ts)
            """),
            {"id": run_id, "ts": started},
        )
    try:
        counts = load_raw_and_core()
        summary = rebuild_marts()
        dur = round(time.time() - t0, 2)
        with engine.begin() as con:
            con.execute(
                text("""
                    UPDATE app_pipeline_runs
                    SET status = 'success', stage = 'completed', rows_ingested = :rows,
                        duration_sec = :dur, notes = :notes, finished_at = :fin
                    WHERE run_id = :id
                """),
                {
                    "id": run_id,
                    "rows": sum(counts.values()),
                    "dur": dur,
                    "notes": f"Loaded {counts['orders']} orders, built marts (rev={summary['total_revenue']})",
                    "fin": utcnow_iso(),
                },
            )
        return {"run_id": run_id, "counts": counts, "summary": summary, "duration_sec": dur}
    except Exception as exc:
        with engine.begin() as con:
            con.execute(
                text("""
                    UPDATE app_pipeline_runs
                    SET status = 'failed', stage = 'error', notes = :notes, finished_at = :fin
                    WHERE run_id = :id
                """),
                {"id": run_id, "notes": str(exc)[:500], "fin": utcnow_iso()},
            )
        raise


if __name__ == "__main__":
    result = run_full_ingest()
    print("Full ingestion finished:", result)
