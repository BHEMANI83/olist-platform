# Olist Intelligence Platform

End-to-end AI-Powered Customer & Business Intelligence Platform built on the Brazilian E-Commerce Public Dataset by Olist.

**Both the React frontend and FastAPI backend (REST API + WebSockets) run integrated on a single localhost port: `http://127.0.0.1:8000/`.**

## Architecture

- **Frontend (`frontend/`)**: React 19 + Vite + TypeScript + Tailwind CSS + Recharts (dark obsidian executive theme). Compiled into `frontend/dist` and served directly by FastAPI.
- **Backend (`backend/app/`)**: FastAPI REST API + WebSocket live push (`/ws/events`) + `bcrypt` auth with 5-fail lockout & RBAC + grounded AI insights & Q&A.
- **Database**: SQLAlchemy supporting **SQLite** (default zero-setup local DB at `data/olist.db`) and **PostgreSQL 16** (`docker-compose.yml`, `sql/core.sql`, `sql/mart.sql`).
- **Pipeline (`pipeline/`)**:
  - `ingest.py` — Loads Olist CSVs into `core_*` tables and builds `mart_*` analytical tables following B10.3 join rules.
  - `train_models.py` — Trains time-split ML & NLP models (Churn/CLV, Weekly Sales Forecast, Top-15 Category Demand, Portuguese Review Sentiment NLP, Co-Purchase Recommendations) and records every run in `ml_model_runs`.

## Quick Start (Single Localhost Port)

1. **Copy environment config & place Olist CSVs in `data/raw/`**:
   ```powershell
   copy .env.example .env
   ```
2. **Ingest data & train ML/NLP models**:
   ```powershell
   $env:PYTHONPATH = "."
   .\.venv\Scripts\python.exe pipeline\ingest.py
   .\.venv\Scripts\python.exe pipeline\train_models.py
   ```
3. **Run the integrated app (builds frontend if missing & starts server)**:
   ```powershell
   .\start_platform.ps1
   ```
   - **Integrated Dashboard**: `http://127.0.0.1:8000/`
   - **Interactive API Docs**: `http://127.0.0.1:8000/docs`
   - **Health Check**: `http://127.0.0.1:8000/api/health`
   *(Pass `-RebuildFrontend` after editing UI files: `.\start_platform.ps1 -RebuildFrontend`.)*

4. **Run automated tests**:
   ```powershell
   $env:PYTHONPATH = "."
   .\.venv\Scripts\python.exe -m pytest tests\test_platform.py -v
   ```

## Docker Deployment (Integrated App + PostgreSQL 16)

```bash
docker compose up --build -d
```
Opens the unified app on `http://127.0.0.1:8000/` backed by PostgreSQL 16.

## Demo Login Accounts

| Role | Email | Password |
|---|---|---|
| Admin | `admin@olist.local` | `Admin@123!` |
| Executive | `exec@olist.local` | `Exec@123!` |
| Sales & Product | `sales@olist.local` | `Sales@123!` |
| Marketing & CRM | `crm@olist.local` | `Crm@123!` |
| Analyst | `analyst@olist.local` | `Analyst@123!` |

## Pushing to GitHub

`.gitignore` excludes `.env`, `.venv/`, `data/`, `*.db`, `models/*.joblib`, `frontend/node_modules/`, and `frontend/dist/`. Run from `olist-platform/`:

```bash
git status
git add .
git commit -m "Initial commit: Olist Intelligence Platform"
git remote add origin https://github.com/<your-username>/<your-repo>.git
git branch -M main
git push -u origin main
```

## Real-Time Analytics

Uploading a CSV batch (`Upload Data Batch` in the sidebar) or inserting incoming orders (`Pipeline & Admin` page) writes real records to the database, rebuilds analytical marts, re-scores ML models, and broadcasts a WebSocket event so connected dashboards refresh automatically. No randomly changing numbers are simulated.
