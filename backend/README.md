# Multi-School Attendance SaaS — Backend

FastAPI + SQLAlchemy 2.x + PostgreSQL (production) / SQLite (local dev & tests).
Implements `../docs/API_CONTRACT.md` exactly (base path `/api/v1`).

## Run locally (SQLite, zero setup)

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m app.seed          # demo data (see credentials below)
.venv/bin/uvicorn app.main:app --reload --port 8000
# API docs: http://localhost:8000/docs   Health: http://localhost:8000/health
```

With SQLite, `AUTO_CREATE_TABLES` defaults to `true`, so tables are created
automatically and no migration step is needed locally.

## Production (PostgreSQL)

```bash
export DATABASE_URL=postgresql+psycopg2://user:password@host:5432/school_attendance
export JWT_SECRET=<long random secret>
export QR_ENCRYPTION_KEY=<long random secret, must stay stable>
export AUTO_CREATE_TABLES=false
export EXPOSE_RESET_TOKEN=false
alembic upgrade head
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Or use the included `Dockerfile` (runs `alembic upgrade head` then uvicorn;
set the same env vars). See `.env.example` for every variable.

## Demo seed data (DEMO ONLY — never use in production)

`python -m app.seed` (or `python scripts/seed.py`); re-running skips existing
demo orgs, `--reset` deletes and re-creates them.

| Organization | Code | Admin | Teachers |
|---|---|---|---|
| Green Valley School | `SCH-1024` | `admin@greenvalley.edu` / `Admin@123` | `teacher1@greenvalley.edu` … `teacher6@greenvalley.edu` / `Teacher@123` |
| Bright Future School | `SCH-2048` | `admin@brightfuture.edu` / `Admin@123` | `teacher1@brightfuture.edu` … `teacher3@brightfuture.edu` / `Teacher@123` |

Green Valley has 3 branches (Main Campus 31.5204, 74.3587 Lahore; North; South),
each with a check-in/check-out QR pair, past + today attendance, and one pending
leave. Bright Future has 1 branch and 3 teachers.

## Tests

```bash
.venv/bin/python -m pytest tests/ -q
```

Tests use a temporary SQLite database and cover auth/refresh rotation, tenant
isolation, QR generate/revoke, GPS/geofence/accuracy, duplicate + idempotent
scans, offline sync (incl. revoked-after-scan → `verification_required`), leave
review + notifications, correction audit, dashboard, PDF/XLSX export, and seed.

## Design notes / honest limits

- **Tenant isolation:** organization always comes from the JWT (`org` claim);
  every query is org-scoped; cross-org IDs return 404; teachers only see their
  own data; admin endpoints enforce `super_admin`. Exactly one `super_admin`
  per org and one active QR per branch+action are enforced by partial unique
  indexes (PostgreSQL + SQLite).
- **QR tokens:** opaque `qr_…`; DB stores SHA-256 hash (lookup) + a
  Fernet-encrypted copy (admin preview/PNG/PDF). Regenerating revokes the old
  token instantly. `QR_ENCRYPTION_KEY` must stay stable or previews break.
- **Times:** attendance `date`/`check_in`/`check_out` are organization-local
  (org `timezone`, default `Asia/Karachi`). `scanned_at` may include a timezone
  offset (converted to org time) or be naive (assumed org-local). `created_at`
  audit-style timestamps are UTC.
- **Offline sync:** idempotent by `client_event_id` (unique per org, logged in
  `attendance_events`); scanned >15 min in the future or >7 days old →
  `verification_required`; QR revoked after the scan → `verification_required`,
  scanned after revocation → `rejected`.
- **Rate limiting:** simple in-memory limiter (per process): 10 failed logins /
  5 min per IP+org+email, 10 password-reset requests / hour per IP+email.
  For multi-instance production, put a shared limiter (Redis/proxy) in front.
- **Password reset:** token is hashed + expiring (1h). No email service is
  configured by default, so in production you must wire an email provider where
  the token is issued (`app/main.py`, `reset_request`). The token is included
  in the API response **only** when `EXPOSE_RESET_TOKEN=true` (dev only).
- **FCM push:** sent via `firebase-admin` **only** if
  `FIREBASE_CREDENTIALS_PATH` points to a service-account JSON and the user has
  a registered device token. Otherwise in-app notifications only, logged
  clearly — push success is never faked.
- **Leave documents:** pdf/png/jpg/jpeg ≤ 5MB, stored under `UPLOAD_DIR`
  (default `backend/uploads/`) with generated safe filenames.
- **CORS:** `CORS_ORIGINS` env, default `*` (dev). Restrict in production.
- Extra convenience endpoints beyond the contract: `GET /attendance/{id}`
  (admin or owning teacher) and `GET /attendance/me/calendar?month=YYYY-MM`.
  `GET /qr/branches/{id}` returns the active QR pair; use `/qr/history` for all
  versions. Leave also accepts a JSON body (no document) in addition to the
  contract's multipart form.
