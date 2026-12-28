# CodaSaaS production deployment, Android APK & Windows EXE

CodaSaaS uses React/Vite, FastAPI, Supabase PostgreSQL, and Expo. The web client and API
can run as separate Vercel projects; Supabase provides the persistent database.

## 1. Deploy the API on Vercel

Create a separate Vercel project linked to this repository with:

- Root Directory: `backend`
- Framework preset: FastAPI
- Build Command and Output Directory: leave at platform defaults
- Function region: `dub1` (near the Supabase `eu-west-1` database region)

Vercel detects the FastAPI app at `app/main.py` and runs it as a Python Function. Do not
use the backend Dockerfile for this project. Set these Production environment variables
in the Vercel backend project (never commit actual values):

- `ENVIRONMENT=production`
- `DATABASE_URL` — Supabase shared transaction-pooler URL copied from Supabase Connect → Transaction Pooler. Use the backend role username `codasaas_api.<PROJECT-REF>`, port `6543`, and `sslmode=require`. Do not guess the pooler host; copy the exact host from Connect.
- `JWT_SECRET` — random secret, at least 32 characters
- `QR_ENCRYPTION_KEY` — stable random secret, at least 32 characters; do not rotate casually
- `AUTO_CREATE_TABLES=false`
- `EXPOSE_RESET_TOKEN=false`
- `CORS_ORIGINS=https://YOUR-FRONTEND-DOMAIN.vercel.app`

The production database migrations are managed by Supabase. Keep the runtime `codasaas_api` role separate from the database owner; it is granted only application CRUD access and RLS policies. Set a strong password for this role in Supabase Database → Roles and store its connection string only as the encrypted `DATABASE_URL` Production variable in Vercel. Run the Alembic migrations with an owner/migration connection, not the runtime role, before enabling production traffic. The API health endpoint is `/health`; versioned health is `/api/v1/health`.
Production API docs are disabled; local development keeps `/docs`. Do not run
`python -m app.seed` in production.

The API uses one SQLAlchemy connection per warm function instance, stores leave
attachments in PostgreSQL (4 MB maximum, to avoid Vercel's default 4.5 MB request limit),
and persists rate-limit counters in PostgreSQL. The serverless filesystem is not used
for application data.

**Before public launch:** configure transactional email for password reset (not included
by default), PostgreSQL backups, monitoring, and a restore test. Configure Firebase only
if push notifications are required.

## 2. Deploy the web app to Vercel

1. Import the Git repository into Vercel.
2. Set **Root Directory** to `web`.
3. Framework preset: **Vite**. Build command: `npm run build`. Output directory: `dist`.
4. Add Environment Variable `VITE_API_URL=https://YOUR_API_DOMAIN/api/v1` for Production
   (and Preview if preview deployments should use a staging API).
5. Deploy. `web/vercel.json` supplies SPA route fallback and baseline security headers.
6. Open the deployed site, register/test a non-demo school, and check browser Network
   requests for successful API responses.

If you use a custom domain, add it in Vercel and add that exact HTTPS origin to the API's
`CORS_ORIGINS`, then redeploy/restart the API.

## 3. Android APK (EAS)

The `preview` profile creates an installable APK. A real HTTPS API URL and the user's Expo
account/EAS project are required; the repository intentionally does not contain credentials.

```powershell
cd mobile
npm install
npm install -g eas-cli
eas login
eas init
$env:EXPO_PUBLIC_API_URL="https://YOUR_API_DOMAIN/api/v1"
eas build --platform android --profile preview
```

Download the APK from the EAS build result after the cloud build succeeds. The `production`
profile creates an AAB for Play Store submission, not a directly installable APK.

## 4. Windows EXE installer

The `desktop/` folder contains an Electron wrapper around the built web app. It connects to
the same hosted API; it does not bundle a local database or API server. Build the installer
on Windows after setting `web/.env.production` to the real API URL:

```powershell
cd web
Copy-Item .env.production.example .env.production
# Edit .env.production and replace YOUR_API_DOMAIN
cd ..\desktop
npm install
npm run build:win
```

The NSIS installer is written to `desktop/release/`. A Windows build environment is required
for the Windows installer.

## 5. Production security and operations checklist

- HTTPS for web, API, and mobile API requests.
- Unique, strong JWT and QR encryption secrets; never commit `.env` or service-account JSON.
- PostgreSQL, Alembic migrations, persistent uploads, automated backups, and tested restores.
- Exact CORS origins; no wildcard in production.
- Demo seed accounts/data excluded from production.
- Password reset email provider configured before enabling public password recovery.
- Shared rate limiting before multi-instance or public high-traffic operation.
- Test tenant isolation, role permissions, QR scan, GPS radius, offline sync, reports, leave
  uploads, refresh/logout, and backups on staging before inviting real schools.
- App icon, privacy policy, support contact, and store metadata added before public store release.
