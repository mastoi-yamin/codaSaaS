# CodaSaaS for Windows

The Windows desktop client packages the Vite web frontend in an Electron shell. It still
connects to the hosted FastAPI API; it does not bundle a private database or backend.

## Build the Windows installer

1. Configure `VITE_API_URL` in `web/.env.production` to the deployed HTTPS API base,
   for example `https://api.example.com/api/v1`.
2. From this folder run:

   ```powershell
   npm install
   npm run build:win
   ```

3. The installer is generated under `desktop/release/`.

Build on Windows to produce the Windows NSIS installer. The app needs an internet
connection and a reachable production API to sign in and use live data.
