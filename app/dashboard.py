import sys
from pathlib import Path

import pandas as pd
import plotly.express as px
import streamlit as st

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from app.analytics import (
    DATASET_FILES,
    build_analytics,
    daily_trend,
    filter_analytics,
    kpis,
    load_default_data,
    ranking,
    read_uploaded_dataset,
)


st.set_page_config(
    page_title="Olist Intelligence",
    page_icon=":bar_chart:",
    layout="wide",
)
st.title("Olist Executive Overview")


@st.cache_resource
def project_root() -> Path:
    return PROJECT_ROOT


try:
    datasets = load_default_data(project_root())
except FileNotFoundError as exc:
    st.error(str(exc))
    st.stop()

st.sidebar.header("Data refresh")
st.sidebar.caption(
    "Choose CSV files to replace data in this session. "
    "The dashboard recalculates from the uploaded values."
)

uploaded_datasets = {}
for name, filename in DATASET_FILES.items():
    upload = st.sidebar.file_uploader(
        filename,
        type=["csv"],
        key=f"upload_{name}",
    )
    if upload is not None:
        uploaded_datasets[name] = read_uploaded_dataset(upload)

if uploaded_datasets:
    datasets.update(uploaded_datasets)
    st.sidebar.success(f"Applied {len(uploaded_datasets)} uploaded dataset(s).")

analytics, first_date, last_date = build_analytics(datasets)
if analytics.empty:
    st.warning("No delivered orders with matching items were found.")
    st.stop()

st.caption(
    f"Latest data timestamp: {last_date:%Y-%m-%d %H:%M} "
    f"(dataset range: {first_date:%Y-%m-%d} to {last_date:%Y-%m-%d})"
)

st.sidebar.header("Filters")
minimum = analytics["order_purchase_timestamp"].min().date()
maximum = analytics["order_purchase_timestamp"].max().date()
date_range = st.sidebar.date_input(
    "Purchase date",
    value=(minimum, maximum),
    min_value=minimum,
    max_value=maximum,
)

if isinstance(date_range, tuple) and len(date_range) == 2:
    start_date, end_date = date_range
elif isinstance(date_range, list) and len(date_range) == 2:
    start_date, end_date = date_range
else:
    start_date, end_date = minimum, maximum

states = sorted(
    state for state in analytics["customer_state"].dropna().unique()
    if state != "Unknown"
)
categories = sorted(analytics["category"].dropna().unique())

selected_states = st.sidebar.multiselect("State", states)
selected_categories = st.sidebar.multiselect("Category", categories)

filtered = filter_analytics(
    analytics,
    start_date=pd.Timestamp(start_date),
    end_date=pd.Timestamp(end_date),
    states=selected_states or None,
    categories=selected_categories or None,
)

metrics = kpis(filtered)
col1, col2, col3, col4 = st.columns(4)
col1.metric("Revenue", f"${metrics['revenue']:,.0f}")
col2.metric("Delivered orders", f"{metrics['orders']:,.0f}")
col3.metric("Average order value", f"${metrics['average_order_value']:,.2f}")
col4.metric("Units", f"{metrics['units']:,.0f}")

trend = daily_trend(filtered)
trend["day"] = pd.to_datetime(trend["day"])

left, right = st.columns(2)
with left:
    st.subheader("Revenue trend")
    if trend.empty:
        st.info("No data matches the selected filters.")
    else:
        st.plotly_chart(
            px.line(trend, x="day", y="revenue", markers=True),
            use_container_width=True,
        )

with right:
    st.subheader("Top states by revenue")
    state_ranking = ranking(filtered, "customer_state", 10)
    if state_ranking.empty:
        st.info("No data matches the selected filters.")
    else:
        st.plotly_chart(
            px.bar(state_ranking, x="revenue", y="customer_state", orientation="h"),
            use_container_width=True,
        )

left, right = st.columns(2)
with left:
    st.subheader("Top categories")
    category_ranking = ranking(filtered, "category", 10)
    if category_ranking.empty:
        st.info("No data matches the selected filters.")
    else:
        st.plotly_chart(
            px.bar(category_ranking, x="revenue", y="category", orientation="h"),
            use_container_width=True,
        )

with right:
    st.subheader("Filtered items")
    st.dataframe(
        filtered[
            [
                "order_id",
                "order_purchase_timestamp",
                "customer_state",
                "category",
                "price",
            ]
        ].head(100),
        use_container_width=True,
    )
