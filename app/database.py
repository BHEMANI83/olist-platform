import os
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv


PROJECT_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SQLITE_PATH = PROJECT_ROOT / "data" / "olist.db"
load_dotenv(PROJECT_ROOT / ".env")


class Database:
    def __init__(self, url: Optional[str] = None):
        self.url = url or os.getenv("DATABASE_URL") or f"sqlite:///{DEFAULT_SQLITE_PATH}"
        self.engine = None
        if self.url.startswith("postgresql"):
            try:
                from sqlalchemy import create_engine

                self.engine = create_engine(self.url)
                with self.engine.connect():
                    pass
            except Exception as exc:
                raise RuntimeError(
                    "PostgreSQL is configured but unavailable. Start Docker "
                    "with 'docker compose up -d' or unset DATABASE_URL."
                ) from exc

    def initialize(self) -> dict:
        if self.url.startswith("postgresql"):
            return {"type": "postgresql", "url": "configured", "ready": True}

        DEFAULT_SQLITE_PATH.parent.mkdir(parents=True, exist_ok=True)
        import sqlite3

        with sqlite3.connect(DEFAULT_SQLITE_PATH):
            pass
        return {"type": "sqlite", "path": str(DEFAULT_SQLITE_PATH), "ready": True}

    def persist(self, tables: dict) -> None:
        if self.url.startswith("postgresql"):
            for name, frame in tables.items():
                frame.to_sql(name, self.engine, if_exists="replace", index=False)
            return

        for name, frame in tables.items():
            frame.to_sql(
                name,
                f"sqlite:///{DEFAULT_SQLITE_PATH}",
                if_exists="replace",
                index=False,
            )
