import os
import secrets
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def _bool(name: str, default: bool) -> bool:
    v = os.getenv(name)
    if v is None:
        return default
    return v.strip().lower() in ("1", "true", "yes", "on")


DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{BASE_DIR / 'school_attendance.db'}")
SECRET_KEY = os.getenv("JWT_SECRET") or os.getenv("SECRET_KEY") or "dev-only-change-me-in-production"
QR_ENCRYPTION_KEY = os.getenv("QR_ENCRYPTION_KEY", "")
ACCESS_TOKEN_EXPIRE_MINUTES = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "720"))
REFRESH_TOKEN_EXPIRE_DAYS = int(os.getenv("REFRESH_TOKEN_EXPIRE_DAYS", "30"))
# Default: auto-create tables for SQLite dev so it runs with no migration step.
# In production (PostgreSQL) default is False; run `alembic upgrade head`.
AUTO_CREATE_TABLES = _bool("AUTO_CREATE_TABLES", DATABASE_URL.startswith("sqlite"))
EXPOSE_RESET_TOKEN = _bool("EXPOSE_RESET_TOKEN", False)
CORS_ORIGINS = [o.strip() for o in os.getenv("CORS_ORIGINS", "*").split(",") if o.strip()]
UPLOAD_DIR = Path(os.getenv("UPLOAD_DIR", str(BASE_DIR / "uploads")))
FIREBASE_CREDENTIALS_PATH = os.getenv("FIREBASE_CREDENTIALS_PATH", "")
MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_BYTES", str(4 * 1024 * 1024)))


# Fail closed when explicitly running in production. Local development remains
# compatible with the SQLite defaults above.
ENVIRONMENT = os.getenv("ENVIRONMENT", "development").strip().lower()
if ENVIRONMENT == "production":
    if DATABASE_URL.startswith("sqlite:"):
        raise RuntimeError("Production requires PostgreSQL; SQLite is not supported for production.")
    if SECRET_KEY == "dev-only-change-me-in-production" or len(SECRET_KEY) < 32:
        raise RuntimeError("Set JWT_SECRET to a random secret of at least 32 characters.")
    if len(QR_ENCRYPTION_KEY) < 32 or QR_ENCRYPTION_KEY.startswith("REPLACE_"):
        raise RuntimeError("Set QR_ENCRYPTION_KEY to a stable random secret of at least 32 characters.")
    if not CORS_ORIGINS or "*" in CORS_ORIGINS:
        raise RuntimeError("Set CORS_ORIGINS to explicit trusted HTTPS frontend origins; wildcard is not allowed in production.")
    if AUTO_CREATE_TABLES:
        raise RuntimeError("AUTO_CREATE_TABLES must be false in production. Run Alembic migrations during deployment.")
    if EXPOSE_RESET_TOKEN:
        raise RuntimeError("EXPOSE_RESET_TOKEN must be false in production.")
