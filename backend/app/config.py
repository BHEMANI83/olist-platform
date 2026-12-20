"""Application configuration for the Olist Intelligence Platform backend."""

from __future__ import annotations

import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parents[2]
load_dotenv(BASE_DIR / ".env")

DATA_DIR = BASE_DIR / "data"
RAW_DATA_DIR = DATA_DIR / "raw"
ARCHIVE_FALLBACK_DIR = Path(r"D:\ecommerce\archive")
MODELS_DIR = BASE_DIR / "models"

DATA_DIR.mkdir(parents=True, exist_ok=True)
MODELS_DIR.mkdir(parents=True, exist_ok=True)

# Default to local SQLite for zero-friction executable runs; switch to PostgreSQL 16
# by setting DATABASE_URL=postgresql+psycopg2://olist:change_me@localhost:5432/olist
DEFAULT_SQLITE_URL = f"sqlite:///{(DATA_DIR / 'olist.db').as_posix()}"


def resolve_database_url() -> str:
    env_url = os.environ.get("DATABASE_URL", "").strip()
    if env_url and env_url.startswith("sqlite"):
        return env_url
    if env_url and os.environ.get("USE_POSTGRES", "").lower() in ("1", "true", "yes"):
        return env_url
    return DEFAULT_SQLITE_URL


DATABASE_URL = resolve_database_url()
AUTH_SECRET = os.environ.get("AUTH_SECRET", "olist-dev-secret-change-in-production-2026")
TOKEN_TTL_MINUTES = int(os.environ.get("TOKEN_TTL_MINUTES", "120"))
MAX_FAILED_LOGINS = 5
LOCKOUT_MINUTES = 15

MODEL_START = "2017-01-01"
MODEL_END_EXCL = "2018-09-01"
ANALYSIS_DATE = "2018-08-31"


def get_source_csv_dir() -> Path:
    if RAW_DATA_DIR.exists() and list(RAW_DATA_DIR.glob("*.csv")):
        return RAW_DATA_DIR
    return ARCHIVE_FALLBACK_DIR
