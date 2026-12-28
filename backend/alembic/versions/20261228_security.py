"""Lock public Data API access and grant the private backend role.

Revision ID: 20261228_security
Revises: 20261228_srvless
Create Date: 2026-12-28
"""
from typing import Sequence, Union

from alembic import op

revision: str = "20261228_security"
down_revision: Union[str, None] = "20261228_srvless"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLES = (
    "organizations",
    "rate_limit_attempts",
    "branches",
    "users",
    "attendance_sessions",
    "audit_logs",
    "branch_assignments",
    "device_registrations",
    "holidays",
    "leave_applications",
    "notifications",
    "password_reset_tokens",
    "qr_codes",
    "refresh_tokens",
    "teacher_profiles",
    "attendance_corrections",
    "attendance_events",
    "alembic_version",
)


def upgrade() -> None:
    # Keep the application role separate from Supabase's browser-facing roles.
    op.execute(
        "DO $ BEGIN IF NOT EXISTS "
        "(SELECT 1 FROM pg_roles WHERE rolname = 'codasaas_api') THEN "
        "CREATE ROLE codasaas_api NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE "
        "NOINHERIT NOREPLICATION; END IF; END $;"
    )
    op.execute("REVOKE ALL ON SCHEMA public FROM PUBLIC, anon, authenticated")
    op.execute("GRANT USAGE ON SCHEMA public TO codasaas_api")
    op.execute("REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated")
    op.execute("REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated")
    op.execute(
        "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public "
        "REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated"
    )
    op.execute(
        "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public "
        "REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated"
    )
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO codasaas_api")
    op.execute("GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO codasaas_api")
    op.execute(
        "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public "
        "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO codasaas_api"
    )
    op.execute(
        "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public "
        "GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO codasaas_api"
    )
    for table in TABLES:
        op.execute(f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY codasaas_backend_all ON public.{table} "
            "FOR ALL TO codasaas_api USING (true) WITH CHECK (true)"
        )


def downgrade() -> None:
    for table in reversed(TABLES):
        op.execute(f"DROP POLICY IF EXISTS codasaas_backend_all ON public.{table}")
        op.execute(f"ALTER TABLE public.{table} DISABLE ROW LEVEL SECURITY")
    op.execute("REVOKE ALL ON ALL TABLES IN SCHEMA public FROM codasaas_api")
    op.execute("REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM codasaas_api")
    op.execute("REVOKE USAGE ON SCHEMA public FROM codasaas_api")
