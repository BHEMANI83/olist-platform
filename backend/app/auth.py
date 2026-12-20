"""Authentication, bcrypt password hashing, lockout, HMAC tokens, RBAC & audit logging."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
from fastapi import Depends, HTTPException, Header
from sqlalchemy import text

from backend.app.config import AUTH_SECRET, LOCKOUT_MINUTES, MAX_FAILED_LOGINS, TOKEN_TTL_MINUTES
from backend.app.db import engine

ROLE_PERMISSIONS: dict[str, set[str]] = {
    "admin": {"overview", "sales", "customers", "churn", "forecasts", "reviews", "recommendations", "admin", "export", "pipeline", "users"},
    "executive": {"overview", "sales", "customers_summary", "forecasts", "reviews", "export"},
    "sales_product": {"overview", "sales", "forecasts", "reviews", "recommendations", "export"},
    "marketing_crm": {"overview", "customers", "churn", "reviews", "recommendations", "export"},
    "analyst": {"overview", "sales", "customers", "churn", "forecasts", "reviews", "recommendations", "admin", "export", "pipeline"},
}

DEMO_USERS = [
    ("admin@olist.local", "Admin@123!", "admin", "Platform Admin"),
    ("exec@olist.local", "Exec@123!", "executive", "Elena Vance (Exec)"),
    ("sales@olist.local", "Sales@123!", "sales_product", "Marcus Silva (Sales)"),
    ("crm@olist.local", "Crm@123!", "marketing_crm", "Sofia Costa (CRM)"),
    ("analyst@olist.local", "Analyst@123!", "analyst", "Lucas Mendes (Analyst)"),
]


def utcnow_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), hashed.encode("utf-8"))
    except Exception:
        return False


def create_token(user: dict[str, Any]) -> str:
    payload = {
        "sub": user["id"],
        "email": user["email"],
        "role": user["role"],
        "name": user["full_name"],
        "exp": int(time.time()) + TOKEN_TTL_MINUTES * 60,
    }
    raw = base64.urlsafe_b64encode(json.dumps(payload).encode("utf-8")).decode("ascii").rstrip("=")
    sig = hmac.new(AUTH_SECRET.encode("utf-8"), raw.encode("ascii"), hashlib.sha256).digest()
    sig_b64 = base64.urlsafe_b64encode(sig).decode("ascii").rstrip("=")
    return f"{raw}.{sig_b64}"


def decode_token(token: str) -> dict[str, Any]:
    parts = token.split(".")
    if len(parts) != 2:
        raise HTTPException(status_code=401, detail="Invalid token format")
    raw, sig_b64 = parts
    expected = hmac.new(AUTH_SECRET.encode("utf-8"), raw.encode("ascii"), hashlib.sha256).digest()
    expected_b64 = base64.urlsafe_b64encode(expected).decode("ascii").rstrip("=")
    if not hmac.compare_digest(sig_b64, expected_b64):
        raise HTTPException(status_code=401, detail="Invalid token signature")
    pad = "=" * (-len(raw) % 4)
    payload = json.loads(base64.urlsafe_b64decode(raw + pad).decode("utf-8"))
    if payload.get("exp", 0) < time.time():
        raise HTTPException(status_code=401, detail="Session expired (timeout)")
    return payload


def init_app_tables_and_seed() -> None:
    with engine.begin() as con:
        con.execute(text("""
            CREATE TABLE IF NOT EXISTS app_users (
                id INTEGER PRIMARY KEY,
                email VARCHAR(255) UNIQUE NOT NULL,
                full_name VARCHAR(255) NOT NULL,
                password_hash TEXT NOT NULL,
                role VARCHAR(50) NOT NULL,
                is_active INTEGER NOT NULL DEFAULT 1,
                failed_attempts INTEGER NOT NULL DEFAULT 0,
                locked_until TEXT,
                created_at TEXT NOT NULL
            )
        """))
        con.execute(text("""
            CREATE TABLE IF NOT EXISTS app_audit_log (
                id INTEGER PRIMARY KEY,
                user_email TEXT,
                role TEXT,
                action TEXT NOT NULL,
                detail TEXT,
                created_at TEXT NOT NULL
            )
        """))
        con.execute(text("""
            CREATE TABLE IF NOT EXISTS app_action_feedback (
                id INTEGER PRIMARY KEY,
                action_key VARCHAR(120) UNIQUE NOT NULL,
                title TEXT NOT NULL,
                category TEXT NOT NULL,
                impact TEXT,
                status VARCHAR(30) NOT NULL DEFAULT 'pending',
                updated_by TEXT,
                updated_at TEXT NOT NULL
            )
        """))
        con.execute(text("""
            CREATE TABLE IF NOT EXISTS app_pipeline_runs (
                run_id VARCHAR(64) PRIMARY KEY,
                trigger_type VARCHAR(40) NOT NULL,
                status VARCHAR(30) NOT NULL,
                stage TEXT,
                rows_ingested INTEGER DEFAULT 0,
                duration_sec REAL DEFAULT 0,
                notes TEXT,
                started_at TEXT NOT NULL,
                finished_at TEXT
            )
        """))

        existing = con.execute(text("SELECT COUNT(*) FROM app_users")).scalar() or 0
        if existing == 0:
            for idx, (email, pw, role, full_name) in enumerate(DEMO_USERS, start=1):
                con.execute(
                    text("""
                        INSERT INTO app_users (id, email, full_name, password_hash, role, is_active, failed_attempts, created_at)
                        VALUES (:id, :email, :name, :pw, :role, 1, 0, :ts)
                    """),
                    {
                        "id": idx,
                        "email": email,
                        "name": full_name,
                        "pw": hash_password(pw),
                        "role": role,
                        "ts": utcnow_iso(),
                    },
                )


def log_audit(action: str, detail: str, user_email: str | None = None, role: str | None = None) -> None:
    with engine.begin() as con:
        next_id = (con.execute(text("SELECT COALESCE(MAX(id), 0) + 1 FROM app_audit_log")).scalar() or 1)
        con.execute(
            text("""
                INSERT INTO app_audit_log (id, user_email, role, action, detail, created_at)
                VALUES (:id, :email, :role, :action, :detail, :ts)
            """),
            {
                "id": next_id,
                "email": user_email,
                "role": role,
                "action": action,
                "detail": detail,
                "ts": utcnow_iso(),
            },
        )


def authenticate_user(email: str, password: str) -> dict[str, Any]:
    norm_email = email.strip().lower()
    audit_event: tuple[str, str, str | None, str | None] | None = None
    error_to_raise: HTTPException | None = None
    user_dict: dict[str, Any] | None = None

    with engine.begin() as con:
        row = con.execute(
            text("""
                SELECT id, email, full_name, password_hash, role, is_active, failed_attempts, locked_until
                FROM app_users WHERE lower(email) = :email
            """),
            {"email": norm_email},
        ).mappings().first()

        if not row:
            audit_event = ("login_failed", f"Unknown email: {norm_email}", norm_email, None)
            error_to_raise = HTTPException(status_code=401, detail="Invalid email or password")
        elif not row["is_active"]:
            audit_event = ("login_blocked", "Disabled user attempted login", norm_email, row["role"])
            error_to_raise = HTTPException(status_code=403, detail="Account is disabled")
        else:
            locked_until = row["locked_until"]
            if locked_until:
                try:
                    lock_dt = datetime.fromisoformat(locked_until)
                    if lock_dt > datetime.now(timezone.utc):
                        mins = max(1, int((lock_dt - datetime.now(timezone.utc)).total_seconds() // 60) + 1)
                        audit_event = ("login_locked", f"Account locked ({mins}m remaining)", norm_email, row["role"])
                        error_to_raise = HTTPException(status_code=423, detail=f"Account locked due to failed logins. Try again in {mins} min.")
                except ValueError:
                    pass

            if error_to_raise is None and not verify_password(password, row["password_hash"]):
                attempts = int(row["failed_attempts"] or 0) + 1
                new_lock = None
                if attempts >= MAX_FAILED_LOGINS:
                    new_lock = (datetime.now(timezone.utc) + timedelta(minutes=LOCKOUT_MINUTES)).isoformat()
                con.execute(
                    text("UPDATE app_users SET failed_attempts = :att, locked_until = :lock WHERE id = :id"),
                    {"att": attempts, "lock": new_lock, "id": row["id"]},
                )
                audit_event = ("login_failed", f"Wrong password (attempt {attempts}/{MAX_FAILED_LOGINS})", norm_email, row["role"])
                if new_lock:
                    error_to_raise = HTTPException(status_code=423, detail=f"Too many failed attempts. Locked for {LOCKOUT_MINUTES} minutes.")
                else:
                    error_to_raise = HTTPException(status_code=401, detail=f"Invalid email or password ({attempts}/{MAX_FAILED_LOGINS} attempts)")
            elif error_to_raise is None:
                con.execute(
                    text("UPDATE app_users SET failed_attempts = 0, locked_until = NULL WHERE id = :id"),
                    {"id": row["id"]},
                )
                user_dict = {
                    "id": row["id"],
                    "email": row["email"],
                    "full_name": row["full_name"],
                    "role": row["role"],
                    "permissions": sorted(ROLE_PERMISSIONS.get(row["role"], set())),
                }
                audit_event = ("login_success", "Signed in", row["email"], row["role"])

    # Log audit AFTER the transaction commits so SQLite never self-locks
    if audit_event:
        log_audit(*audit_event)
    if error_to_raise:
        raise error_to_raise
    return user_dict  # type: ignore[return-value]


def get_current_user_optional(authorization: str | None = Header(default=None)) -> dict[str, Any] | None:
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    token = authorization.split(" ", 1)[1].strip()
    return decode_token(token)


def require_user(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = get_current_user_optional(authorization)
    if not user:
        raise HTTPException(status_code=401, detail="Authentication required")
    return user


def require_permission(perm: str):
    def _dep(user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
        allowed = ROLE_PERMISSIONS.get(user["role"], set())
        if perm not in allowed and not (perm == "customers" and "customers_summary" in allowed):
            raise HTTPException(status_code=403, detail=f"Role '{user['role']}' lacks permission '{perm}'")
        return user
    return _dep
