from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import DATABASE_URL


class Base(DeclarativeBase):
    pass


# SQLAlchemy 2.1 defaults bare postgresql:// URLs to psycopg (v3).
# This project installs psycopg2-binary, so normalize plain PostgreSQL URLs
# to the explicit psycopg2 driver before creating the engine.
database_url = make_url(DATABASE_URL)
if database_url.drivername in ("postgres", "postgresql"):
    database_url = database_url.set(drivername="postgresql+psycopg2")


if database_url.drivername.startswith("sqlite"):
    engine = create_engine(
        database_url,
        connect_args={"check_same_thread": False},
        pool_pre_ping=True,
    )
else:
    # Vercel functions scale horizontally and are short-lived. Keep one
    # SQLAlchemy connection per warm instance and use Supabase's transaction pooler.
    engine = create_engine(
        database_url,
        pool_pre_ping=True,
        pool_size=1,
        max_overflow=0,
        pool_recycle=300,
        connect_args={"sslmode": "require"},
    )
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
