# CodaSaaS production deployment, Android APK & Windows EXE

CodaSaaS is a three-part system: React/Vite web client, FastAPI API + PostgreSQL, and
Expo Android client. **Vercel hosts the web client; it does not host this long-running
FastAPI service or its persistent uploads/database.** Deploy the API and PostgreSQL to a
Docker-capable host, then point Vercel and the mobile app at that HTTPS API.

## 1. Deploy the API + database first

Use a Docker-capable VPS/PaaS and managed PostgreSQL (or PostgreSQL on the VPS). Deploy
the `backend/` directory using its Dockerfile. Configure these environment variables on
the API host (never commit actual values):

- `ENVIRONMENT=production`
- `DATABASE_URL=postgresql+psycopg2://...`
- `JWT_SECRET` — random secret, at least 32 characters
- `QR_ENCRYPTION_KEY` — stable random secret, at least 32 characters; do not rotate casually
- `AUTO_CREATE_TABLES=false`
- `EXPOSE_RESET_TOKEN=false`
- `CORS_ORIGINS=https://YOUR-VERCEL-DOMAIN.vercel.app,https://YOUR-CUSTOM-DOMAIN`
- `UPLOAD_DIR=/app/uploads` (mount persistent storage for uploads)

The Dockerfile applies Alembic migrations before starting Uvicorn. Confirm the service
health endpoint responds at `https://YOUR_API_DOMAIN/health`. Production API docs are
disabled; local development keeps `/docs`. Do not run `python -m app.seed` in production.

**Before public launch:** configure a shared rate limiter (the current limiter is in-memory),
transactional email for password reset (not implemented by default), persistent backups for
PostgreSQL and uploads, monitoring, and a restore test. Configure Firebase only if push
notifications are required.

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
