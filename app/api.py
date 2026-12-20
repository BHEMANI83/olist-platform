from __future__ import annotations

from pathlib import Path
from typing import Optional

import pandas as pd
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from app.database import Database
from app.models import (
    monthly_forecast,
    recommendations_for_customer,
    rfm_segments,
    sentiment,
)


PROJECT_ROOT = Path(__file__).resolve().parents[1]
DATA_DIRS = [PROJECT_ROOT / "data" / "raw", PROJECT_ROOT.parent / "archive"]
FILES = {
    "orders": "olist_orders_dataset.csv",
    "items": "olist_order_items_dataset.csv",
    "customers": "olist_customers_dataset.csv",
    "products": "olist_products_dataset.csv",
    "reviews": "olist_order_reviews_dataset.csv",
}


def load_datasets() -> tuple[dict[str, pd.DataFrame], Path]:
    for directory in DATA_DIRS:
        if not directory.exists():
            continue
        datasets = {}
        for name, filename in FILES.items():
            path = directory / filename
            if not path.exists():
                break
            datasets[name] = pd.read_csv(path, dtype=str)
        if len(datasets) == len(FILES):
            return datasets, directory
    raise RuntimeError("Olist CSV datasets were not found.")


datasets, source_directory = load_datasets()
database = Database()
database_status = database.initialize()

for name, frame in datasets.items():
    if name == "items":
        frame["price"] = pd.to_numeric(frame["price"], errors="coerce").fillna(0)

database.persist(datasets)

app = FastAPI(
    title="Olist AI-Powered Customer & Business Intelligence",
    version="1.0.0",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "database": database_status,
        "source": str(source_directory),
        "datasets": {name: len(frame) for name, frame in datasets.items()},
    }


@app.get("/api/kpis")
def kpis():
    orders = datasets["orders"]
    items = datasets["items"]
    delivered = orders[orders["order_status"].eq("delivered")]
    revenue = float(
        items[items["order_id"].isin(delivered["order_id"])]["price"].sum()
    )
    order_count = int(delivered["order_id"].nunique())
    return {
        "revenue": revenue,
        "delivered_orders": order_count,
        "units": int(len(items[items["order_id"].isin(delivered["order_id"])])),
        "average_order_value": revenue / order_count if order_count else 0,
    }


@app.get("/api/trends")
def trends():
    orders = datasets["orders"].copy()
    items = datasets["items"]
    orders["date"] = pd.to_datetime(orders["order_purchase_timestamp"], errors="coerce")
    delivered = orders[
        orders["order_status"].eq("delivered") & orders["date"].notna()
    ].merge(
        items.groupby("order_id", as_index=False)["price"].sum(),
        on="order_id",
    )
    delivered["month"] = delivered["date"].dt.to_period("M").astype(str)
    grouped = delivered.groupby("month", as_index=False).agg(
        revenue=("price", "sum"),
        orders=("order_id", "nunique"),
    )
    return [
        {"month": row.month, "revenue": float(row.revenue), "orders": int(row.orders)}
        for row in grouped.sort_values("month").itertuples()
    ]


@app.get("/api/rankings")
def rankings(column: str = Query("customer_state")):
    if column not in {"customer_state", "product_category"}:
        raise HTTPException(400, "Unsupported ranking column")

    orders = datasets["orders"]
    items = datasets["items"]
    delivered = orders[
        orders["order_status"].eq("delivered")
    ][["order_id", "customer_id"]]
    frame = items.merge(delivered, on="order_id")
    if column == "customer_state":
        frame = frame.merge(
            datasets["customers"][["customer_id", "customer_state"]],
            on="customer_id",
        )
        key = "customer_state"
    else:
        frame = frame.merge(
            datasets["products"][["product_id", "product_category_name"]],
            on="product_id",
        )
        key = "product_category_name"
    return (
        frame.groupby(key, as_index=False)["price"]
        .sum()
        .sort_values("price", ascending=False)
        .head(10)
        .rename(columns={key: "name", "price": "revenue"})
        .assign(revenue=lambda d: d["revenue"].round(2))
        .to_dict("records")
    )


@app.get("/api/ml/forecast")
def forecast(periods: int = 3):
    return monthly_forecast(datasets["orders"], datasets["items"], periods=periods)


@app.get("/api/ml/segments")
def segments(limit: int = 100):
    records = rfm_segments(datasets["customers"], datasets["orders"])
    return records[:limit]


@app.get("/api/ml/sentiment")
def review_sentiment(limit: int = 100):
    reviews = datasets["reviews"]
    messages = reviews["review_comment_message"].fillna("")
    return sentiment(messages.head(limit))


@app.get("/api/ml/recommendations")
def recommendations(customer_id: Optional[str] = None, limit: int = 10):
    if customer_id is None:
        popular = (
            datasets["items"]
            .groupby("product_id")
            .size()
            .sort_values(ascending=False)
            .head(limit)
        )
        categories = datasets["products"].set_index("product_id")[
            "product_category_name"
        ].to_dict()
        maximum = float(popular.iloc[0]) if len(popular) else 1.0
        return [
            {
                "product_id": product_id,
                "score": round(float(count / maximum), 4),
                "reason": f"Popular category: {categories.get(product_id, 'unknown')}",
            }
            for product_id, count in popular.items()
        ]
    return recommendations_for_customer(
        customer_id,
        datasets["customers"],
        datasets["orders"],
        datasets["items"],
        datasets["products"],
        limit=limit,
    )
