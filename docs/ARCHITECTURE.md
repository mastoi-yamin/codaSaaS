# Architecture

## System overview

```
┌────────────────┐   ┌────────────────┐
│ React Web App  │   │ Expo Android   │
│ Admin+Teacher  │   │ Teacher (+scan)│
└───────┬────────┘   └───────┬────────┘
        │  HTTPS JSON /api/v1 │  (JWT access + rotating refresh)
        └──────────┬──────────┘
            ┌──────▼───────┐      ┌──────────────────┐
            │ FastAPI API  ├─────►│ FCM (optional,   │
            │ modular      │      │ env-configured)  │
            └──────┬───────┘      └──────────────────┘
            ┌──────▼───────┐
            │ PostgreSQL   │  (SQLite only for local dev/tests)
            └──────────────┘
```

Backend modules (`backend/app/`): `models`, `schemas`, `routers` (auth, organizations,
branches, teachers, qr, attendance, leave, reports, dashboard, notifications, holidays,
audit), `services` (attendance rules, QR, notifications/FCM, reports), `security`
(hashing, JWT, tenant/RBAC dependencies), `seed`.

## Multi-tenancy & tenant isolation (critical)

- Every tenant-owned row carries `organization_id` (FK, indexed).
- The organization is derived **only** from the JWT (`org` claim) issued at login after
  verifying Organization ID + email + password together. Client-supplied org/teacher/branch
  IDs are never trusted; they are always re-checked against the token's organization.
- Every query is scoped `WHERE organization_id = token.org`. Cross-tenant IDs return **404**
  (not 403, so existence isn't leaked). Teachers additionally only ever see their own rows.
- Exactly **one Super Admin per organization** (enforced in service layer + DB partial unique
  index on PostgreSQL). No branch admins exist.
- Covered by automated tests: cross-org branch/teacher/attendance/QR access, teacher-vs-teacher.

## Database schema (relational, FKs + indexes + constraints)

| Table | Purpose / key relations |
|---|---|
| organizations | code (unique, SCH-XXXX), name, contact, timezone, notification settings |
| users | org FK, email (unique per org), password hash, role (super_admin/teacher), is_active |
| teacher_profiles | user FK (1:1), branch FK (current), employee_code, schedule overrides |
| branch_assignments | teacher, branch, from/to dates — transfer history (past attendance keeps old branch) |
| branches | org FK, GPS lat/lng, geofence_radius_m (default 100), reporting/closing time, grace, break, working_days |
| holidays | org FK, branch FK nullable (= all branches), date, name |
| qr_codes | org+branch FK, action (check_in/check_out), version, token SHA-256 hash (unique), Fernet-encrypted token (admin preview/download), is_active (one active per branch+action), created_by/revoked_by + timestamps |
| attendance_sessions | org+teacher+branch FK, date, check_in/out timestamps, status, is_late, early_departure, working_hours, GPS lat/lng/distance/accuracy per event, source, sync_status, client_event_id (unique per org → idempotency) |
| attendance_corrections | session FK, original values JSON, new values JSON, reason, corrected_by, timestamp |
| leave_applications | teacher+branch, type, dates, reason, document filename, status, admin comment, reviewed_by/at |
| notifications | user FK, type, title, body, is_read |
| device_registrations | user FK, device_id, platform, fcm_token |
| refresh_tokens | user FK, token hash, expiry, revoked (rotation) |
| password_reset_tokens | user FK, token hash, expiry, used |
| audit_logs | org FK, actor, action, entity, details JSON, timestamp |

Migrations: Alembic (`backend/alembic/`). `alembic upgrade head`. For local SQLite dev the app
can auto-create tables (`AUTO_CREATE_TABLES=true`, default) so first run needs no migration step.

## Auth & security

- bcrypt password hashing; short-lived JWT access token + rotating refresh token (hashed at
  rest, old token revoked on refresh, logout revokes). Persistent mobile session — no daily login.
- RBAC dependency per route; rate limiting on login/password-reset; input validation via Pydantic;
  secure uploads (type/size checked, random filenames, never executed).
- QR tokens: `qr_` + 32-byte urlsafe secret; DB stores SHA-256 hash for lookup + Fernet-encrypted
  copy so admins can preview/download/print posters later. Regenerate/revoke invalidates the old
  token immediately online. Duplicate scans: open-session checks + `client_event_id` idempotency.
- Audit trail for admin actions, QR changes, corrections, leave reviews, account changes.

## Attendance flow

1. Teacher (authenticated) scans branch Check-in QR in Android app.
2. App captures GPS; online → `POST /attendance/scan`; offline → SQLite queue (Pending Sync).
3. Server validates: token active & belongs to teacher's organization **and assigned branch**,
   GPS distance ≤ radius, accuracy acceptable, no duplicate open session.
4. Late = check-in after reporting time + grace. Check-out closes the session, computes working
   hours + early departure. A later check-in same day opens a second session.
5. Offline sync (`POST /attendance/sync`) is idempotent per `client_event_id`; device clock is
   not blindly trusted (future/old timestamps or QR revoked after scan → Verification Required).

## GPS & offline limitations (honest)

- GPS spoofing (mock locations) cannot be fully prevented by any app alone. Mitigations here:
  distance + accuracy checks, device registration, optional Wi-Fi SSID field, audit logs,
  admin corrections. Do not market this as spoof-proof.
- A QR revoked while a phone is offline stays scannable on that phone until it syncs; the server
  then marks the event Verification Required/Rejected. Offline events are never final until synced.
- Expo SQLite is not encrypted by default; the queue holds QR tokens + GPS + timestamps (no
  passwords). Auth tokens live in SecureStore (Keystore-backed). For SQLCipher-grade encryption,
  a custom dev build with an encrypted SQLite plugin is required — documented in mobile README.

## Notifications

In-app notifications always (check-in/out, sync result, leave decision, announcements).
FCM push additionally when `FIREBASE_CREDENTIALS_PATH` points to a Firebase service-account
JSON on the backend and the device registered an FCM token; otherwise push is skipped and logged.
