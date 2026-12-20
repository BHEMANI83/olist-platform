import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.analytics import build_analytics, filter_analytics, kpis, ranking


def test_delivered_revenue_and_filters():
    datasets = {
        "orders": pd.DataFrame(
            {
                "order_id": ["o1", "o2"],
                "customer_id": ["c1", "c2"],
                "order_status": ["delivered", "canceled"],
                "order_purchase_timestamp": [
                    "2018-01-01 10:00:00",
                    "2018-01-02 10:00:00",
                ],
            }
        ),
        "items": pd.DataFrame(
            {
                "order_id": ["o1", "o1"],
                "product_id": ["p1", "p2"],
                "price": ["10", "15"],
            }
        ),
        "customers": pd.DataFrame(
            {
                "customer_id": ["c1"],
                "customer_state": ["SP"],
            }
        ),
        "products": pd.DataFrame(
            {
                "product_id": ["p1", "p2"],
                "product_category_name": ["cat_a", "cat_b"],
            }
        ),
        "categories": pd.DataFrame(
            {
                "product_category_name": ["cat_a", "cat_b"],
                "product_category_name_english": ["Category A", "Category B"],
            }
        ),
    }

    analytics, _, _ = build_analytics(datasets)
    metrics = kpis(analytics)

    assert metrics["revenue"] == 25
    assert metrics["orders"] == 1
    assert metrics["units"] == 2
    assert metrics["average_order_value"] == 25

    filtered = filter_analytics(
        analytics,
        start_date=pd.Timestamp("2018-01-01"),
        end_date=pd.Timestamp("2018-01-01"),
        states=["SP"],
        categories=["Category A", "Category B"],
    )
    assert len(filtered) == 2
    assert ranking(filtered, "category").shape[0] == 2
