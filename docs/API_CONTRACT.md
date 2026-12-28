# API Contract (source of truth for backend/web/mobile)

Base: `/api/v1`  Auth: `Authorization: Bearer <access_token>` (JWT, claims: sub=user_id, org=organization_id, role)
All org-scoped endpoints derive organization from token, NEVER from client-supplied org id.
Errors: FastAPI `{"detail": "..."}` with proper status (401/403/404 cross-tenant/409 conflict/422 validation/429 rate limit).

## Auth
- POST `/auth/login` {organization_code, email, password} -> {access_token, refresh_token, token_type:"bearer", user:UserOut}
- POST `/auth/refresh` {refresh_token} -> same token pair (rotation: old refresh revoked)
- POST `/auth/logout` {refresh_token} -> {detail}
- GET `/auth/me` -> UserOut
- POST `/auth/change-password` {current_password, new_password}
- POST `/auth/password-reset/request` {organization_code, email} -> {detail, reset_token? only if EXPOSE_RESET_TOKEN=true (dev)} (in prod token is emailed/logged; no email service configured by default)
- POST `/auth/password-reset/confirm` {token, new_password}
- POST `/organizations/register` {school_name, admin_name, admin_email, admin_password, phone?} -> {organization, user, access_token, refresh_token} creates org with generated code SCH-XXXX + exactly one super_admin

UserOut: {id, organization_id, organization_code, organization_name, email, full_name, phone, role:"super_admin"|"teacher", is_active, branch_id|null, branch_name|null, schedule:{reporting_time,closing_time}|null, created_at}

## Organization / Settings (admin; GET any role)
- GET `/organization` -> {id, code, name, email, phone, address, timezone, notification_settings, is_active, created_at}
- PATCH `/organization` (admin)

## Branches (admin write; teacher read own/all-in-org list for names)
- GET `/branches?include_inactive=false` -> [Branch]
- POST `/branches` (admin) {name, address, latitude, longitude, geofence_radius_m=100, reporting_time:"08:00", closing_time:"14:00", grace_period_minutes=5, break_duration_minutes=30, working_days:[0..6 Mon=0], late_after_minutes?}
- GET/PATCH `/branches/{id}` ; POST `/branches/{id}/activate|deactivate`
Branch: all above + {id, organization_id, is_active, teacher_count, created_at}

## Teachers (admin; teacher GET own via /auth/me)
- GET `/teachers?branch_id=&search=&include_inactive=` -> [Teacher] {user fields + branch_id, branch_name, employee_code}
- POST `/teachers` {full_name,email,phone,branch_id,password,employee_code?,reporting_time?,closing_time?}
- GET/PATCH `/teachers/{id}` ; POST `/teachers/{id}/activate|deactivate` ; POST `/teachers/{id}/reset-password` {new_password}
- POST `/teachers/{id}/transfer` {branch_id} (history preserved: past attendance keeps old branch_id; assignment history recorded)

## Holidays (admin write, all read)
- GET/POST `/holidays` {branch_id|null(all), date:"YYYY-MM-DD", name} ; DELETE `/holidays/{id}`

## QR (admin only, except scan)
- GET `/qr/branches/{branch_id}` -> [{id, branch_id, action:"check_in"|"check_out", version, is_active, created_at, created_by_name, qr_token (only for active, decrypted for admin preview), png_base64 (active only)}]
- POST `/qr/branches/{branch_id}/generate` {action} -> same object (revokes previous active of same branch+action immediately)
- POST `/qr/{qr_id}/revoke`
- GET `/qr/history?branch_id=` -> all versions incl revoked, with created_by/revoked_by/timestamps (no token for revoked)
- GET `/qr/{qr_id}/png` (admin, active only) image/png ; GET `/qr/{qr_id}/pdf` poster PDF
QR token format: opaque `qr_<secrets.token_urlsafe(32)>`; DB stores SHA-256 hash (lookup) + Fernet-encrypted copy (admin preview/download). Encoded QR content = the token string itself.

## Attendance
- POST `/attendance/scan` (teacher) {qr_token, latitude, longitude, accuracy_m, client_event_id (uuid), device_id?, wifi_ssid?, scanned_at? (ISO, offline)} 
  -> 201 {status:"synced", action, attendance:AttendanceOut, message:"Attendance marked successfully."}
  Errors: 400 invalid/expired QR "Invalid or expired QR code."; 403 wrong branch / outside geofence "You are outside the school location."; 400 low accuracy "GPS accuracy is too low. Please try again."; 409 duplicate check-in/out same session/day.
  Idempotency: same client_event_id replay returns original result (200, status synced, duplicate:true), never double-records.
- POST `/attendance/sync` (teacher) {events:[scan payloads]} -> {results:[{client_event_id, status:"synced"|"rejected"|"verification_required", message, attendance?}]}
  Offline events: server validates QR hash (revoked-after-scan => verification_required if scanned_at before revocation, else rejected), GPS vs branch, clock skew (scanned_at >15min future or >7d old => verification_required), duplicates by client_event_id.
- GET `/attendance/me?month=YYYY-MM` -> [AttendanceOut] own only
- GET `/attendance/me/today` -> {date, sessions:[AttendanceOut], check_in, check_out, working_hours, status}
- GET `/attendance/me/summary?month=YYYY-MM` -> {present_days, absent_days, late_days, early_departures, missing_checkouts, total_working_hours, attendance_percentage, working_days}
- GET `/attendance` (admin) ?date=&date_from=&date_to=&branch_id=&teacher_id=&status= -> [AttendanceOut]
- GET `/attendance/live` (admin) ?branch_id= -> today's records + counts
- POST `/attendance/{id}/correct` (admin) {check_in?, check_out?, status?, reason} -> AttendanceOut (correction audit row w/ original+new)
- GET `/attendance/corrections` (admin)
AttendanceOut: {id, organization_id, teacher_id, teacher_name, branch_id, branch_name, date, check_in, check_out, status:"present"|"late"|"absent"|"on_leave"|"half_day", is_late, early_departure, working_hours, source:"qr"|"offline_sync"|"manual_correction", sync_status, client_event_id, check_in_lat/lng/distance_m/accuracy_m, check_out_*, created_at, updated_at}
Multiple sessions/day: a new check-in after check-out creates a new session row same date.

## Leave
- POST `/leave` (teacher) multipart or JSON {leave_type, start_date, end_date, reason} + optional file field `document` (pdf/png/jpg <=5MB) -> LeaveOut
  Also accept pure JSON at POST `/leave/json` for mobile simplicity? NO — mobile uses multipart too. Keep one endpoint accepting multipart form fields.
- GET `/leave/me` ; GET `/leave` (admin) ?status=&branch_id=&teacher_id= ; GET `/leave/{id}` (own or admin)
- PATCH `/leave/{id}/review` (admin) {status:"approved"|"rejected", admin_comment} -> creates notification for teacher; approved leave marks those dates on_leave in summaries.
LeaveOut: {id, teacher_id, teacher_name, branch_id, branch_name, leave_type, start_date, end_date, reason, status, admin_comment, document_filename, created_at, reviewed_at}

## Dashboard / Reports (admin)
- GET `/dashboard/overview?branch_id=&date=` -> {total_teachers, present_today, absent_today, late_today, on_leave_today, missing_checkouts, attendance_percentage, branches:[{branch_id,branch_name,total,present,late,absent,on_leave}]}
- GET `/reports/summary?date_from=&date_to=&branch_id=&teacher_id=` -> {rows:[per-teacher aggregates], totals}
- GET `/reports/export?format=pdf|xlsx&date_from=&date_to=&branch_id=&teacher_id=&report_type=daily|weekly|monthly|teacher|branch|late|working_hours` -> file download

## Notifications / Devices / Audit
- GET `/notifications` own; PATCH `/notifications/{id}/read`; POST `/notifications/read-all`
- POST `/notifications/announcement` (admin) {title, body, branch_id?} -> creates in-app for teachers (+FCM if configured)
- POST `/devices/register` {device_id, platform, fcm_token?, device_name?}
- GET `/audit-logs` (admin) ?action=&limit=
- GET `/health` (no auth, at root and /api/v1/health) -> {status:"ok"}

## Design tokens (web+mobile)
Pale Sage Ivory primary: #F2F3EC / #E8EBDD surfaces; Muted Forest Sage secondary: #5B7163 / #42584B (text-safe dark variant #33463A). Neutrals only otherwise. NO gradients, no other bright brand colors. Status colors: use muted sage/neutral + muted amber/red ONLY as small status text/badges where semantically required (keep desaturated).
