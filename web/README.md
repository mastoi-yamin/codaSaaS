# School Attendance — Web Frontend

React + Vite single-page app for the Multi-School Attendance SaaS.
Admin (`super_admin`) and teacher workspaces, built against `../docs/API_CONTRACT.md`.
No mock data — every screen calls the real backend API.

## Run (development)

```bash
cd web
cp .env.example .env        # optional; defaults to http://localhost:8000/api/v1
npm install
npm run dev                 # http://localhost:5173
```

The backend must be running and reachable at `VITE_API_URL`
(default `http://localhost:8000/api/v1`).

## Build (production)

```bash
npm run build               # outputs dist/
npm run preview             # serve the production build locally
```

Deploy `dist/` to any static host (Vercel, Netlify, Nginx…). Because routing is
client-side, configure the host to rewrite unknown paths to `index.html`
(on Vercel this works out of the box for Vite SPAs; for Nginx use
`try_files $uri /index.html;`).

Set `VITE_API_URL` at build time to the deployed API base, e.g.
`VITE_API_URL=https://api.yourschool.example/api/v1 npm run build`.

## Demo login (seeded backend)

| Role    | Organization ID | Email                       | Password    |
| ------- | --------------- | --------------------------- | ----------- |
| Admin   | `SCH-1024`      | `admin@greenvalley.edu`     | `Admin@123` |
| Teacher | `SCH-1024`      | `teacher1@greenvalley.edu`  | `Teacher@123` |

New schools can self-register at `/register-school`; the generated
Organization ID is shown after signup.

## Notes

- Auth tokens (access + refresh) are stored in `localStorage`; a 401 triggers
  one automatic refresh-and-retry, then redirects to `/login`.
- QR scanning is primarily done in the Android app; `/teacher/scan` is a web
  fallback (paste token + browser geolocation).
- Design tokens: Pale Sage Ivory `#F2F3EC`/`#E8EBDD`, Muted Forest Sage
  `#5B7163`/`#33463A`, neutrals otherwise. No gradients.
