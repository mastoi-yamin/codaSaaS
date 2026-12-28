# CodaSaaS — Mobile App (Expo React Native)

Teacher mobile app for the Multi-School Attendance SaaS: QR + GPS attendance,
offline queue with auto-sync, history/calendar, leave applications,
notifications and profile. A `super_admin` login shows a basic overview only
(admin management is on the web portal).

> **Honest status:** the app code is complete against
> `../docs/API_CONTRACT.md`, but **no signed APK/AAB was built in this
> environment** — that needs your own Expo (EAS) account, and push
> notifications need your Firebase project. Exact steps are below.

## Stack

Expo SDK 52 · React Native 0.76 · JavaScript · state-based tab navigation
(no react-navigation). Key packages: `expo-camera` (QR via `CameraView`
barcode scanning), `expo-location` (GPS), `expo-sqlite` (offline queue),
`expo-secure-store` (tokens), `expo-notifications` (push registration),
`@react-native-community/netinfo` (connectivity + auto-sync),
`expo-document-picker` (leave document), `react-native-safe-area-context`.

## 1. Configure the API URL (do this first)

Edit `app.json` → `expo.extra.apiUrl` (read by `src/config.js`):

| Where you run the app | `apiUrl` value |
|---|---|
| Android emulator, backend on your PC | `http://10.0.2.2:8000/api/v1` (default) |
| Physical phone, same Wi-Fi as your PC | `http://<your-PC-LAN-IP>:8000/api/v1` e.g. `http://192.168.1.10:8000/api/v1` |
| Production | `https://api.yourdomain.com/api/v1` |

Notes:
- Start the backend so it listens on all interfaces (`--host 0.0.0.0`) for
  LAN/emulator access, and allow port 8000 through your PC firewall.
- Plain `http://` to a LAN IP works in Expo Go / dev builds. For a production
  store build, use HTTPS (Android blocks cleartext traffic by default in
  release builds unless you add a network-security exception — don't; use HTTPS).
- Restart Expo (`npx expo start -c`) after changing `app.json`.

## 2. Run in Expo Go (quickest test)

```bash
cd mobile
npm install
npx expo start
```

Scan the QR code with the **Expo Go** app (Android/iOS), phone on the same
Wi-Fi as your PC, `apiUrl` set to your LAN IP (see above).

Expo Go limitations to expect:
- **Push notifications do not work in Expo Go** on Android (SDK 53+ removed
  them; on SDK 52 they are unreliable). The app handles this gracefully —
  registration is wrapped in try/catch and in-app notifications still work.
  Use a development/preview build for real push.
- Camera, GPS, SQLite, SecureStore and NetInfo all work in Expo Go.

## 3. Development build (needed for real push + final testing)

```bash
npm install -g eas-cli
eas login                 # your Expo account
eas init                  # creates/links EAS project; writes projectId into app.json
eas build --profile development --platform android
```

Install the resulting APK on your phone, then run `npx expo start --dev-client`.

> `app.json` currently contains `"projectId": "REPLACE_WITH_EAS_PROJECT_ID"`.
> `eas init` replaces it with your real project ID (required for Expo push tokens).

## 4. Build a shareable APK (preview) and Play Store AAB (production)

Profiles are already defined in `eas.json`:

```bash
# Installable APK to share directly with schools/teachers (internal distribution)
eas build --profile preview --platform android

# Play Store bundle (AAB), auto-increments version
eas build --profile production --platform android

# iOS (needs paid Apple Developer account)
eas build --profile preview --platform ios
```

- Android package name: `com.codasaas.attendance` (in `app.json`).
  Change it **before** first Play Store upload if you want a different one —
  it cannot change afterwards.
- EAS manages the Android keystore for you on first build (choose
  "Generate new keystore"). Keep that Expo account safe: losing the keystore
  means you cannot update the Play Store listing.
- Before a production build, set `apiUrl` to your HTTPS production API.
- App icon/splash: currently only background colours are set (Pale Sage
  Ivory). Add `assets/icon.png` (1024×1024) and reference it as
  `"icon": "./assets/icon.png"` in `app.json` before store submission.

## 5. Push notifications (FCM / Firebase) setup

In-app notifications work with zero setup. For **push** on Android:

1. Create a Firebase project at <https://console.firebase.google.com>.
2. Add an Android app with package name `com.codasaas.attendance`.
3. Download **`google-services.json`** and place it in this `mobile/` folder.
   (It is git-ignored; never commit it to a public repo.)
4. In `app.json` → `expo.android`, add:
   ```json
   "googleServicesFile": "./google-services.json"
   ```
   (It is intentionally not present yet — builds would fail without the file.)
5. Run `eas init` so `extra.eas.projectId` is real, then give EAS your FCM
   credentials: `eas credentials` → Android → Push Notifications → upload the
   Firebase service-account key (Firebase Console → Project settings →
   Service accounts → Generate new private key).
6. Rebuild: `eas build --profile preview --platform android`. Push does not
   appear in an already-installed build — a new native build is required.
7. For iOS push you additionally need an Apple Developer account + APNs key
   via `eas credentials` → iOS.

How the app uses it: after login, `src/push.js` requests notification
permission, gets an Expo push token, and registers the device via
`POST /devices/register` (`fcm_token` field carries the Expo token; switch to
`Notifications.getDevicePushTokenAsync()` if the backend later sends via FCM
directly). Every step is try/catch — **without Firebase the app runs normally,
just without push.**

## 6. How attendance + offline sync work

1. Scan screen reads the QR token (camera or manual paste), then gets GPS
   (latitude, longitude, accuracy).
2. The event is written to the SQLite `pending_events` table **first**
   (`client_event_id` UUID, token, GPS, `scanned_at`, `device_id`), so a
   crash/network drop can't lose it.
3. Online: `POST /attendance/scan`. Server messages are shown verbatim
   (e.g. "Attendance marked successfully.", "You are outside the school
   location.", "GPS accuracy is too low. Please try again.",
   "Invalid or expired QR code."). A real server rejection marks the queued
   event **Rejected** (it is not retried).
4. Offline or network failure: event stays **Pending Sync** with a clear
   message. NetInfo listener auto-syncs on reconnect via
   `POST /attendance/sync`; statuses update to **Synced**,
   **Verification Required** or **Rejected**. Manual retry is on the
   Sync queue screen (More → Sync queue). Duplicate scans are guarded
   (3s cooldown + same-token 30s guard), and the server is idempotent on
   `client_event_id`, so re-syncing never double-records.

## 7. Security & limitations (honest list)

- **Tokens:** access/refresh tokens and cached user are in `expo-secure-store`
  (iOS Keychain / Android Keystore-backed). Access token auto-refreshes on
  401 (refresh rotation handled; single-flight so parallel calls don't race).
- **SQLite is NOT encrypted** in Expo by default. The offline queue therefore
  stores QR tokens + GPS + timestamps in plain text on the device. It holds
  **no passwords and no auth tokens**. A stolen unlocked phone could reveal
  past scan locations/times and a still-valid QR token. If a school requires
  encrypted-at-rest storage, that needs a custom dev build with SQLCipher —
  not available in Expo Go. Mitigation already in place: synced rows are
  pruned after 30 days, and admins can revoke QR codes server-side.
- **GPS:** indoor accuracy can be poor; the server rejects low-accuracy fixes
  (message shown verbatim). GPS can be spoofed on rooted/jailbroken phones —
  the server-side geofence + verification flow is the real control; treat
  "Verification Required" seriously.
- **Offline trust:** offline scans are validated by the server on sync
  (revoked QR, geofence, clock skew). A scan can therefore be accepted on the
  phone as Pending Sync and later become Verification Required/Rejected —
  teachers see that status in the Sync queue.
- **Clock:** offline `scanned_at` uses the phone clock; wrong phone time can
  push events into Verification Required.
- Dates in Leave are typed as `YYYY-MM-DD` (validated in-app) — no native
  date-picker dependency.
- Admin on mobile is intentionally minimal (overview counts + notifications
  + profile). Branch/teacher/QR/report management is web-only.

## 8. Project layout

```
mobile/
  App.js                  state-based tab navigation, session restore, auto-sync
  app.json                Expo config, permissions, plugins, extra.apiUrl
  eas.json                development / preview (APK) / production (AAB) profiles
  babel.config.js
  src/
    config.js             API URL from app.json
    api.js                API client: SecureStore tokens, 401 refresh, endpoints
    db.js                 expo-sqlite offline queue (pending_events)
    sync.js               NetInfo auto-sync + POST /attendance/sync
    push.js               push registration (never crashes unconfigured)
    theme.js              Pale Sage Ivory / Muted Forest Sage tokens
    utils.js              uuid, dates, formatting
    components/ui.js      shared cards/buttons/inputs/badges
    screens/              Login, Dashboard, Scan, Sync, History, Leave,
                          Notifications, Profile, More
```
