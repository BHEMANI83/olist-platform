from __future__ import annotations

from typing import Iterable

import pandas as pd


def monthly_forecast(
    orders: pd.DataFrame,
    items: pd.DataFrame,
    periods: int = 3,
    window: int = 4,
) -> list[dict]:
    dates = pd.to_datetime(orders["order_purchase_timestamp"], errors="coerce")
    delivered = orders[orders["order_status"].eq("delivered")].copy()
    delivered["date"] = pd.to_datetime(delivered["order_purchase_timestamp"], errors="coerce")
    delivered = delivered.merge(items.groupby("order_id", as_index=False)["price"].sum(), on="order_id")
    delivered["price"] = pd.to_numeric(delivered["price"], errors="coerce").fillna(0)
    delivered["month"] = delivered["date"].dt.to_period("M").astype(str)
    monthly = delivered.groupby("month", as_index=False)["price"].sum().sort_values("month")
    if monthly.empty:
        return []

    values = pd.to_numeric(monthly["price"], errors="coerce").fillna(0).tolist()
    forecast_value = sum(values[-window:]) / min(window, len(values))
    last_month = pd.Period(monthly.iloc[-1]["month"], freq="M")
    result = []
    for offset in range(1, periods + 1):
        month = (last_month + offset).strftime("%Y-%m")
        result.append(
            {
                "month": month,
                "forecast": round(float(forecast_value), 2),
                "method": f"moving_average_{window}",
            }
        )
    return result


def rfm_segments(customers: pd.DataFrame, orders: pd.DataFrame) -> list[dict]:
    orders = orders.copy()
    orders["date"] = pd.to_datetime(orders["order_purchase_timestamp"], errors="coerce")
    customer_orders = customers.merge(
        orders,
        on="customer_id",
        how="left",
    )
    if "order_id" not in customer_orders:
        return []
    grouped = (
        customer_orders.groupby(["customer_unique_id"], as_index=False)
        .agg(
            last_order=("date", "max"),
            frequency=("order_id", "nunique"),
        )
    )
    analysis_date = pd.to_datetime(orders["date"].dropna().max())
    grouped["recency"] = (analysis_date - grouped["last_order"]).dt.days.fillna(9999)
    records = []
    for row in grouped.itertuples(index=False):
        if row.recency <= 30 and row.frequency >= 2:
            segment = "Champions"
        elif row.frequency >= 2:
            segment = "Loyal"
        elif row.recency <= 90:
            segment = "New / Active"
        elif row.recency <= 180:
            segment = "At Risk"
        else:
            segment = "Lost"
        records.append(
            {
                "customer_unique_id": row.customer_unique_id,
                "recency_days": int(row.recency),
                "frequency": int(row.frequency),
                "segment": segment,
            }
        )
    return records


def recommendations_for_customer(
    customer_id: str,
    customers: pd.DataFrame,
    orders: pd.DataFrame,
    items: pd.DataFrame,
    products: pd.DataFrame,
    limit: int = 10,
) -> list[dict]:
    customer = customers[customers["customer_id"].eq(customer_id)]
    if customer.empty:
        return []
    unique_id = customer.iloc[0]["customer_unique_id"]
    customer_order_ids = orders[
        orders["customer_unique_id"].eq(unique_id) if "customer_unique_id" in orders else orders["customer_id"].isin(customer["customer_id"])
    ]["order_id"]
    bought = set(items[items["order_id"].isin(customer_order_ids)]["product_id"])

    candidates = (
        items[items["product_id"].notna() & ~items["product_id"].isin(bought)]
        .groupby("product_id")
        .size()
        .sort_values(ascending=False)
        .head(limit)
    )
    if candidates.empty:
        return []
    names = products.set_index("product_id")["product_category_name"].to_dict()
    return [
        {
            "product_id": product_id,
            "score": round(float(count / candidates.iloc[0]), 4),
            "reason": f"Popular category: {names.get(product_id, 'unknown')}",
        }
        for product_id, count in candidates.items()
    ]


def sentiment(text: Iterable[str]) -> list[dict]:
    positive = {"good", "great", "excellent", "perfect", "love", "fast", "recommend"}
    negative = {
        "bad",
        "late",
        "broken",
        "damaged",
        "defective",
        "slow",
        "wrong",
        "poor",
    }
    result = []
    for value in text:
        words = set(str(value).lower().replace(",", " ").replace(".", " ").split())
        positive_count = len(words & positive)
        negative_count = len(words & negative)
        if negative_count > positive_count:
            label = "negative"
        elif positive_count > negative_count:
            label = "positive"
        else:
            label = "neutral"
        result.append({"text": value, "sentiment": label})
    return result
