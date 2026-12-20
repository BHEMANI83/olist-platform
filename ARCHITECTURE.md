# Olist Intelligence Platform — System Architecture

## 1. High-Level Architecture

```mermaid
flowchart LR
    CSV["Olist CSVs & Uploads\n(orders, items, payments, reviews)"] --> ING["Data Pipeline\npipeline/ingest.py"]
    ING --> DB[("Relational DB\nSQLite (local default)\nor PostgreSQL 16")]
    DB --> MART["Analytical Marts\ndaily_sales, customer_360,\nproduct_perf, delivery"]
    MART --> ML["ML & NLP Engine\npipeline/train_models.py\n(Churn, CLV, Forecast,\nDemand, Sentiment, Recs)"]
    ML --> DB
    DB --> API["FastAPI Backend\nbackend/app/main.py\n(REST + JWT RBAC + WS)"]
    API --> AI["AI Insight & Q&A Layer\nbackend/app/ai_insights.py"]
    API --> UI["React + Vite + TS Dashboard\nfrontend/"]
    UI -->|"CSV Upload / Batch Ingest"| API
    API -.->|"WebSocket push on\nrecalculation complete"| UI
```

## 2. Database Layer (Dual SQLite / PostgreSQL 16)

Because Docker / PostgreSQL may not be installed on every local developer machine, the SQLAlchemy layer supports **both** with zero code changes:
- **Local default**: `sqlite:///./data/olist.db` (persisted file database, runs instantly out of the box).
- **Production / Docker**: `DATABASE_URL=postgresql+psycopg2://olist:change_me@localhost:5432/olist` (`docker-compose.yml` + `sql/core.sql` + `sql/mart.sql`).

Tables follow the exact layered architecture from `PROJECT_SPEC (1).md`:
- `raw_*`: verbatim CSV ingestion tables.
- `core_*`: cleaned, typed tables (`customers`, `orders`, `order_items`, `payments`, `reviews`, `products`, `categories`, `sellers`).
- `mart_*`: aggregated analytical tables (`daily_sales`, `customer_360`, `product_performance`, `delivery`, `state_summary`).
- `ml_*`: versioned ML outputs (`model_runs`, `customer_scores`, `forecasts`, `review_insights`, `recommendations`).
- `app_*`: operational tables (`users`, `audit_log`, `action_feedback`, `pipeline_runs`).

### Key Integrity Rules (B10.3)
- **Customer** = `customer_unique_id` (not `customer_id`).
- **Revenue** = `order_items.price` on `status = 'delivered'` orders (excluding freight).
- **No join multiplication**: items, payments, and reviews are aggregated independently per order before joining.
- **Late delivery** = `delivered_at > estimated_at` (excluding delivered orders missing `delivered_at`).

## 3. Machine Learning & AI/NLP (Time-Split, Zero Leakage)

| Model | Method | Baseline | Validation Split | Target Table |
|---|---|---|---|---|
| Churn / Repeat | LightGBM + LogisticRegression | Base repeat rate | Train snapshot `2017-09-01`, Test `2018-03-01` (180d target) | `ml_customer_scores` |
| 180-Day CLV | `repeat_prob × expected_order_value` | Past avg spend | Top-10% value capture | `ml_customer_scores` |
| Weekly Sales Forecast | LightGBM lags + Holt-Winters ETS | 4-week moving avg | Train ≤ May 2018, Holdout Jun–Aug 2018 | `ml_forecasts` |
| Category Demand (Top 15) | LightGBM lags (zero-filled weeks) | 4-week moving avg | Train ≤ May 2018, Holdout Jun–Aug 2018 | `ml_forecasts` |
| Review Sentiment & Themes | TF-IDF + LogisticRegression (text only!) | Majority class | Time split (last 20% reviews); Macro F1 & Neg Recall | `ml_review_insights` |
| Recommendations | Co-purchase affinity + category popularity | Popularity only | Holdout multi-order customers (Hit@10) | `ml_recommendations` |

All model metrics are computed honestly and recorded in `ml_model_runs`. Score is **never** used as an input feature for sentiment prediction.

## 4. Real-Time Update Loop (Zero Fake Data)

1. User uploads a CSV batch (or triggers a verified sample order insert) via the UI (`POST /api/pipeline/upload` or `POST /api/pipeline/ingest-sample`).
2. Backend validates columns and persists new rows to `raw_*` and `core_*`.
3. Marts (`mart_daily_sales`, `mart_customer_360`, `mart_product_performance`, `mart_delivery`) are deterministically rebuilt from SQL.
4. ML scoring runs on the updated data and records a new `app_pipeline_runs` entry and refreshed `ml_*` outputs.
5. Backend broadcasts `{"type": "data_updated", "summary": ...}` over WebSocket `/ws/events`.
6. Connected dashboard clients automatically re-fetch active views and display the updated KPIs and predictions.

## 5. Security & RBAC

- Passwords hashed with `bcrypt`.
- Account locks for 15 minutes after 5 consecutive failed login attempts.
- HMAC-SHA256 signed bearer tokens with 30-minute idle timeout window.
- Role permissions (`admin`, `executive`, `sales_product`, `marketing_crm`, `analyst`) enforced **on the server** before querying data.
- Login attempts, exports, pipeline runs, and user changes written to `app_audit_log`.
