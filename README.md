# CodaSaaS — Multi-School Attendance Management SaaS

CodaSaaS is a multi-tenant staff attendance platform for schools: one platform, unlimited independent
school organizations, each with its own Super Admin, branches, teachers, QR codes,
attendance records, leave, reports, and settings — with strict tenant isolation.

- **Web app** (React + Vite): admin dashboard + teacher portal, responsive.
- **Android app** (React Native / Expo): QR scan check-in/out, GPS geofence, offline queue + auto-sync.
- **Backend** (FastAPI + PostgreSQL, SQLite for local dev): JWT auth, RBAC, tenant-scoped APIs.
- **Reports**: PDF + Excel export. **Notifications**: in-app always; FCM push when configured.

Design: Pale Sage Ivory (primary) + Muted Forest Sage (secondary), neutrals only, no gradients.

## Quick start (local, free)

### 1. Backend
```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # defaults work locally (SQLite)
python -m app.seed            # demo data (2 schools) — see credentials below
uvicorn app.main:app --reload --port 8000
# API docs: http://localhost:8000/docs
```

### 2. Web
```bash
cd web
npm install
cp .env.example .env          # VITE_API_URL=http://localhost:8000/api/v1
npm run dev                   # http://localhost:5173
```

### 3. Mobile (Expo)
```bash
cd mobile
npm install
npx expo start                # scan with Expo Go, or press "a" for Android emulator
```
Set the API URL in `mobile/app.json` → `expo.extra.apiUrl`
(emulator: `http://10.0.2.2:8000/api/v1`; physical phone: your PC's LAN IP, e.g. `http://192.168.1.10:8000/api/v1`).

### Docker (Postgres + API + web)
```bash
docker compose up --build
# web: http://localhost:5173   api: http://localhost:8000/docs
docker compose exec api python -m app.seed
```

## Demo credentials (seed data — change/remove before real use)

| Organization ID | Role | Email | Password |
|---|---|---|---|
| SCH-1024 (Green Valley School) | Super Admin | admin@greenvalley.edu | Admin@123 |
| SCH-1024 | Teacher | teacher1@greenvalley.edu | Teacher@123 |
| SCH-2048 (Bright Future School) | Super Admin | admin@brightfuture.edu | Admin@123 |
| SCH-2048 | Teacher | teacher1@brightfuture.edu | Teacher@123 |

Full teacher list is printed by the seed script. Demo data is clearly demo — never mix it
with real attendance records; run without seeding (or delete demo orgs) in production.

## Production deployment

- Deploy the React frontend from the `web/` directory to Vercel with `VITE_API_URL` set to the public HTTPS FastAPI URL.
- Deploy the FastAPI backend from `backend/` to its own Vercel project, using Supabase PostgreSQL's transaction pooler for serverless connections.
- Android APK: `cd mobile`, link your Expo project with `eas init`, set `EXPO_PUBLIC_API_URL`, then run `eas build --platform android --profile preview`.
- Windows installer: set `web/.env.production` to the production API URL, then from `desktop/` run `npm install` and `npm run build:win`.
- Full instructions and launch checklist: `docs/DEPLOYMENT.md`.

## Documentation

- `docs/API_CONTRACT.md` — binding API contract shared by backend/web/mobile.
- `docs/ARCHITECTURE.md` — architecture, database schema, tenant isolation, security.
- `docs/DEPLOYMENT.md` — free/low-cost deployment, env vars, migrations, FCM, APK build.
- `backend/README.md`, `web/README.md`, `mobile/README.md` — per-app instructions.

## Honest limitations

- A **signed Android APK/AAB is not included**: building one needs your (free) Expo account
  and, for push, your Firebase project. Exact steps are in `docs/DEPLOYMENT.md` and `mobile/README.md`.
- **FCM push** only sends when Firebase credentials are configured on the backend; in-app
  notifications work regardless. Nothing fakes a push success.
- **GPS cannot fully prevent location spoofing** (mock-location apps exist). The system checks
  distance + accuracy, registers devices, and audit-logs events; treat GPS as a strong check, not proof.
- **Offline QR revocation**: a QR revoked while a phone is offline cannot be known to that phone;
  offline events are *Pending Sync / Verification Required* until the server validates them.
- Offline SQLite in Expo is not encrypted by default; auth tokens are kept in SecureStore.
  See `docs/ARCHITECTURE.md`.
- Password-reset emails need an email service; by default the reset token is logged server-side
  (and only returned in the API response when `EXPOSE_RESET_TOKEN=true` for local dev).
