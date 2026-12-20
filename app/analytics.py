from pathlib import Path
from typing import Mapping, Optional

import pandas as pd


DATASET_FILES = {
    "orders": "olist_orders_dataset.csv",
    "items": "olist_order_items_dataset.csv",
    "customers": "olist_customers_dataset.csv",
    "products": "olist_products_dataset.csv",
    "categories": "product_category_name_translation.csv",
}


def find_default_data_dirs(project_root: Path) -> list[Path]:
    candidates = [
        project_root / "data" / "raw",
        project_root.parent / "archive",
    ]
    return [path for path in candidates if path.exists()]


def load_default_data(project_root: Path) -> dict[str, pd.DataFrame]:
    for data_dir in find_default_data_dirs(project_root):
        datasets = {}
        for name, filename in DATASET_FILES.items():
            path = data_dir / filename
            if path.exists():
                datasets[name] = pd.read_csv(path, dtype=str)
        if "orders" in datasets and "items" in datasets:
            return datasets
    raise FileNotFoundError(
        "Could not find the Olist orders and items datasets under "
        "data/raw or the sibling archive directory."
    )


def read_uploaded_dataset(upload) -> pd.DataFrame:
    return pd.read_csv(upload, dtype=str)


def build_analytics(
    datasets: Mapping[str, pd.DataFrame],
) -> tuple[pd.DataFrame, pd.Timestamp, pd.Timestamp]:
    orders = datasets["orders"].copy()
    items = datasets["items"].copy()

    orders["order_purchase_timestamp"] = pd.to_datetime(
        orders["order_purchase_timestamp"], errors="coerce"
    )
    items["price"] = pd.to_numeric(items["price"], errors="coerce").fillna(0)

    delivered = orders[
        orders["order_status"].eq("delivered")
        & orders["order_purchase_timestamp"].notna()
    ].copy()

    analytics = items.merge(delivered, on="order_id", how="inner")

    if "customers" in datasets:
        analytics = analytics.merge(
            datasets["customers"][["customer_id", "customer_state"]],
            on="customer_id",
            how="left",
        )
    else:
        analytics["customer_state"] = pd.NA

    if "products" in datasets:
        analytics = analytics.merge(
            datasets["products"][["product_id", "product_category_name"]],
            on="product_id",
            how="left",
        )
    else:
        analytics["product_category_name"] = pd.NA

    if "categories" in datasets:
        translations = datasets["categories"].copy()
        translation_column = "product_category_name_english"
        if translation_column not in translations.columns:
            translation_column = translations.columns[-1]
        analytics = analytics.merge(
            translations.rename(columns={translation_column: "category"}),
            on="product_category_name",
            how="left",
        )
    else:
        analytics["category"] = analytics["product_category_name"]

    analytics["category"] = analytics["category"].fillna(
        analytics["product_category_name"]
    ).fillna("unknown")
    analytics["customer_state"] = analytics["customer_state"].fillna("Unknown")
    analytics["order_date"] = analytics["order_purchase_timestamp"].dt.normalize()
    analytics["day"] = analytics["order_purchase_timestamp"].dt.floor("D")

    return (
        analytics,
        analytics["order_purchase_timestamp"].min(),
        analytics["order_purchase_timestamp"].max(),
    )


def filter_analytics(
    analytics: pd.DataFrame,
    start_date: Optional[pd.Timestamp] = None,
    end_date: Optional[pd.Timestamp] = None,
    states: Optional[list[str]] = None,
    categories: Optional[list[str]] = None,
) -> pd.DataFrame:
    filtered = analytics.copy()
    if start_date is not None:
        filtered = filtered[
            filtered["order_purchase_timestamp"].dt.normalize() >= start_date
        ]
    if end_date is not None:
        filtered = filtered[
            filtered["order_purchase_timestamp"].dt.normalize() <= end_date
        ]
    if states:
        filtered = filtered[filtered["customer_state"].isin(states)]
    if categories:
        filtered = filtered[filtered["category"].isin(categories)]
    return filtered


def kpis(analytics: pd.DataFrame) -> dict[str, float]:
    revenue = float(analytics["price"].sum())
    orders = int(analytics["order_id"].nunique())
    units = int(len(analytics))
    average_order_value = revenue / orders if orders else 0.0
    return {
        "revenue": revenue,
        "orders": orders,
        "average_order_value": average_order_value,
        "units": units,
    }


def daily_trend(analytics: pd.DataFrame) -> pd.DataFrame:
    if analytics.empty:
        return pd.DataFrame(columns=["day", "revenue", "orders"])
    return (
        analytics.groupby("day", as_index=False)
        .agg(revenue=("price", "sum"), orders=("order_id", "nunique"))
        .sort_values("day")
    )


def ranking(
    analytics: pd.DataFrame, column: str, limit: int = 10
) -> pd.DataFrame:
    if analytics.empty:
        return pd.DataFrame(columns=[column, "revenue"])
    return (
        analytics.groupby(column, as_index=False)["price"]
        .sum()
        .rename(columns={"price": "revenue"})
        .sort_values(["revenue", column], ascending=[False, True])
        .head(limit)
    )
