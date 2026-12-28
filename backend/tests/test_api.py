import re
import uuid
from datetime import datetime, timedelta, timezone

from conftest import LAT, LNG, auth, make_org, scan_payload, today_at, yesterday_at


def test_health(client):
    assert client.get("/health").json() == {"status": "ok"}
    assert client.get("/api/v1/health").json() == {"status": "ok"}


def test_register_login_and_role_data(client):
    ctx = make_org(client)
    assert re.fullmatch(r"SCH-\d{4}", ctx["org"]["code"])
    assert ctx["admin"]["role"] == "super_admin"
    teacher = ctx["teachers"][0]
    r = client.get("/api/v1/auth/me", headers=teacher["headers"])
    assert r.status_code == 200
    me = r.json()
    assert me["role"] == "teacher"
    assert me["organization_code"] == ctx["org"]["code"]
    assert me["branch_id"] == ctx["branch"]["id"]
    assert me["schedule"] == {"reporting_time": "08:00", "closing_time": "14:00"}


def test_wrong_org_code_and_password_fail(client):
    ctx = make_org(client)
    r = client.post("/api/v1/auth/login", json={
        "organization_code": "SCH-0000", "email": ctx["teachers"][0]["email"],
        "password": "Teacher@123"})
    assert r.status_code == 401
    r = client.post("/api/v1/auth/login", json={
        "organization_code": ctx["org"]["code"], "email": ctx["teachers"][0]["email"],
        "password": "wrong-password"})
    assert r.status_code == 401


def test_login_rate_limit(client):
    for _ in range(10):
        r = client.post("/api/v1/auth/login", json={
            "organization_code": "SCH-9999", "email": "nobody@nowhere.edu",
            "password": "whatever1"})
        assert r.status_code == 401
    r = client.post("/api/v1/auth/login", json={
        "organization_code": "SCH-9999", "email": "nobody@nowhere.edu",
        "password": "whatever1"})
    assert r.status_code == 429


def test_refresh_rotation_and_logout(client):
    ctx = make_org(client)
    teacher = ctx["teachers"][0]
    r = client.post("/api/v1/auth/refresh", json={"refresh_token": teacher["refresh_token"]})
    assert r.status_code == 200
    new_refresh = r.json()["refresh_token"]
    # Old refresh token is revoked after rotation.
    r = client.post("/api/v1/auth/refresh", json={"refresh_token": teacher["refresh_token"]})
    assert r.status_code == 401
    r = client.post("/api/v1/auth/logout", json={"refresh_token": new_refresh})
    assert r.status_code == 200
    r = client.post("/api/v1/auth/refresh", json={"refresh_token": new_refresh})
    assert r.status_code == 401


def test_password_reset_flow(client):
    ctx = make_org(client)
    email = ctx["teachers"][0]["email"]
    r = client.post("/api/v1/auth/password-reset/request", json={
        "organization_code": ctx["org"]["code"], "email": email})
    assert r.status_code == 200
    token = r.json()["reset_token"]  # EXPOSE_RESET_TOKEN=true in tests
    r = client.post("/api/v1/auth/password-reset/confirm", json={
        "token": token, "new_password": "NewPass@123"})
    assert r.status_code == 200
    # Token cannot be reused.
    r = client.post("/api/v1/auth/password-reset/confirm", json={
        "token": token, "new_password": "Other@12345"})
    assert r.status_code == 400
    r = client.post("/api/v1/auth/login", json={
        "organization_code": ctx["org"]["code"], "email": email, "password": "NewPass@123"})
    assert r.status_code == 200
    # Unknown account still gets the generic response.
    r = client.post("/api/v1/auth/password-reset/request", json={
        "organization_code": ctx["org"]["code"], "email": "ghost@school.edu"})
    assert r.status_code == 200 and "reset_token" not in r.json()


def test_tenant_isolation(client):
    a = make_org(client)
    b = make_org(client)
    ah = a["admin_headers"]
    # Org A admin cannot touch org B resources by ID (404, not 403).
    assert client.get(f"/api/v1/branches/{b['branch']['id']}", headers=ah).status_code == 404
    assert client.patch(f"/api/v1/branches/{b['branch']['id']}", headers=ah,
                        json={"name": "Hacked"}).status_code == 404
    assert client.get(f"/api/v1/teachers/{b['teachers'][0]['id']}", headers=ah).status_code == 404
    assert client.patch(f"/api/v1/teachers/{b['teachers'][0]['id']}", headers=ah,
                        json={"full_name": "Hacked"}).status_code == 404
    assert client.post(f"/api/v1/teachers/{b['teachers'][0]['id']}/transfer", headers=ah,
                       json={"branch_id": a["branch"]["id"]}).status_code == 404
    assert client.get(f"/api/v1/qr/branches/{b['branch']['id']}", headers=ah).status_code == 404
    assert client.post(f"/api/v1/qr/branches/{b['branch']['id']}/generate", headers=ah,
                       json={"action": "check_in"}).status_code == 404
    assert client.post(f"/api/v1/qr/{b['qrs']['check_in']['id']}/revoke",
                       headers=ah).status_code == 404
    assert client.get(f"/api/v1/qr/{b['qrs']['check_in']['id']}/png",
                      headers=ah).status_code == 404
    # B teacher checks in; A admin cannot see/correct that attendance.
    bt = b["teachers"][0]
    r = client.post("/api/v1/attendance/scan", headers=bt["headers"], json=scan_payload(
        b["qrs"]["check_in"]["qr_token"], at=today_at(7, 58)))
    assert r.status_code == 201, r.text
    att_id = r.json()["attendance"]["id"]
    assert client.get(f"/api/v1/attendance/{att_id}", headers=ah).status_code == 404
    assert client.post(f"/api/v1/attendance/{att_id}/correct", headers=ah, json={
        "check_out": today_at(14, 0).isoformat(), "reason": "x"}).status_code == 404
    # B teacher applies for leave; A admin cannot see/review it.
    r = client.post("/api/v1/leave", headers=bt["headers"], data={
        "leave_type": "casual", "start_date": "2030-01-07", "end_date": "2030-01-08",
        "reason": "Family"})
    assert r.status_code == 201, r.text
    leave_id = r.json()["id"]
    assert client.get(f"/api/v1/leave/{leave_id}", headers=ah).status_code == 404
    assert client.patch(f"/api/v1/leave/{leave_id}/review", headers=ah,
                        json={"status": "approved"}).status_code == 404
    # Cross-org QR token is invalid for A teacher.
    r = client.post("/api/v1/attendance/scan", headers=a["teachers"][0]["headers"],
                    json=scan_payload(b["qrs"]["check_in"]["qr_token"], at=today_at(7, 58)))
    assert r.status_code == 400
    assert r.json()["detail"] == "Invalid or expired QR code."


def test_teacher_cannot_see_other_teacher_or_admin_endpoints(client):
    ctx = make_org(client, teachers=2)
    t1, t2 = ctx["teachers"]
    assert client.get("/api/v1/teachers", headers=t1["headers"]).status_code == 403
    assert client.get(f"/api/v1/teachers/{t2['id']}", headers=t1["headers"]).status_code == 403
    assert client.post("/api/v1/branches", headers=t1["headers"], json={
        "name": "X", "latitude": LAT, "longitude": LNG}).status_code == 403
    assert client.get("/api/v1/dashboard/overview", headers=t1["headers"]).status_code == 403
    assert client.get("/api/v1/reports/summary", headers=t1["headers"]).status_code == 403
    assert client.get("/api/v1/audit-logs", headers=t1["headers"]).status_code == 403
    # t2 checks in and applies for leave; t1 cannot read either.
    r = client.post("/api/v1/attendance/scan", headers=t2["headers"], json=scan_payload(
        ctx["qrs"]["check_in"]["qr_token"], at=today_at(7, 58)))
    att_id = r.json()["attendance"]["id"]
    assert client.get(f"/api/v1/attendance/{att_id}", headers=t1["headers"]).status_code == 404
    r = client.post("/api/v1/leave", headers=t2["headers"], data={
        "leave_type": "sick", "start_date": "2030-02-03", "end_date": "2030-02-04",
        "reason": "Ill"})
    assert client.get(f"/api/v1/leave/{r.json()['id']}",
                      headers=t1["headers"]).status_code == 404
    assert client.get("/api/v1/attendance/me", headers=t1["headers"]).json() == []


def test_qr_generate_revoke_old_token_invalid(client):
    ctx = make_org(client)
    teacher = ctx["teachers"][0]
    old = ctx["qrs"]["check_in"]
    r = client.post(f"/api/v1/qr/branches/{ctx['branch']['id']}/generate",
                    headers=ctx["admin_headers"], json={"action": "check_in"})
    assert r.status_code == 201
    new = r.json()
    assert new["version"] == old["version"] + 1
    assert new["qr_token"] != old["qr_token"] and new["png_base64"]
    # Old token is instantly invalid.
    r = client.post("/api/v1/attendance/scan", headers=teacher["headers"],
                    json=scan_payload(old["qr_token"], at=today_at(7, 58)))
    assert r.status_code == 400
    assert r.json()["detail"] == "Invalid or expired QR code."
    # History shows both, revoked has no token.
    r = client.get(f"/api/v1/qr/history?branch_id={ctx['branch']['id']}",
                   headers=ctx["admin_headers"])
    history = r.json()
    revoked = [q for q in history if q["id"] == old["id"]][0]
    assert revoked["is_active"] is False and revoked["qr_token"] is None
    assert revoked["revoked_at"] and revoked["created_by_name"]
    # PNG/PDF downloads for active QR; revoked PNG is 404.
    r = client.get(f"/api/v1/qr/{new['id']}/png", headers=ctx["admin_headers"])
    assert r.status_code == 200 and r.headers["content-type"] == "image/png"
    r = client.get(f"/api/v1/qr/{new['id']}/pdf", headers=ctx["admin_headers"])
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf"
    assert client.get(f"/api/v1/qr/{old['id']}/png",
                      headers=ctx["admin_headers"]).status_code == 404
    # Explicit revoke also invalidates.
    r = client.post(f"/api/v1/qr/{new['id']}/revoke", headers=ctx["admin_headers"])
    assert r.status_code == 200 and r.json()["is_active"] is False
    r = client.post("/api/v1/attendance/scan", headers=teacher["headers"],
                    json=scan_payload(new["qr_token"], at=today_at(7, 58)))
    assert r.status_code == 400


def test_scan_checkin_checkout_duplicate_and_idempotent_replay(client):
    ctx = make_org(client)
    teacher = ctx["teachers"][0]
    event_id = str(uuid.uuid4())
    payload = scan_payload(ctx["qrs"]["check_in"]["qr_token"], at=today_at(7, 58),
                           event_id=event_id)
    r = client.post("/api/v1/attendance/scan", headers=teacher["headers"], json=payload)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["message"] == "Attendance marked successfully."
    assert body["action"] == "check_in"
    assert body["attendance"]["status"] == "present"
    assert body["attendance"]["is_late"] is False
    # Replay same client_event_id: original result, no double record.
    r = client.post("/api/v1/attendance/scan", headers=teacher["headers"], json=payload)
    assert r.status_code == 200
    assert r.json()["duplicate"] is True
    assert r.json()["attendance"]["id"] == body["attendance"]["id"]
    # Duplicate check-in with a new event id while session is open: 409.
    r = client.post("/api/v1/attendance/scan", headers=teacher["headers"],
                    json=scan_payload(ctx["qrs"]["check_in"]["qr_token"], at=today_at(8, 1)))
    assert r.status_code == 409
    # Check out: working hours + not early.
    r = client.post("/api/v1/attendance/scan", headers=teacher["headers"],
                    json=scan_payload(ctx["qrs"]["check_out"]["qr_token"], at=today_at(14, 5)))
    assert r.status_code == 201, r.text
    att = r.json()["attendance"]
    assert att["check_out"] is not None
    assert att["working_hours"] == 6.12
    assert att["early_departure"] is False
    # Second check-out without an open session: 409.
    r = client.post("/api/v1/attendance/scan", headers=teacher["headers"],
                    json=scan_payload(ctx["qrs"]["check_out"]["qr_token"], at=today_at(14, 10)))
    assert r.status_code == 409
    # A new check-in after check-out creates a second session the same day.
    r = client.post("/api/v1/attendance/scan", headers=teacher["headers"],
                    json=scan_payload(ctx["qrs"]["check_in"]["qr_token"], at=today_at(15, 0)))
    assert r.status_code == 201
    today = client.get("/api/v1/attendance/me/today", headers=teacher["headers"]).json()
    assert len(today["sessions"]) == 2


def test_scan_late_and_early_departure(client):
    ctx = make_org(client)
    teacher = ctx["teachers"][0]
    r = client.post("/api/v1/attendance/scan", headers=teacher["headers"],
                    json=scan_payload(ctx["qrs"]["check_in"]["qr_token"], at=today_at(8, 20)))
    assert r.status_code == 201
    assert r.json()["attendance"]["is_late"] is True
    assert r.json()["attendance"]["status"] == "late"
    r = client.post("/api/v1/attendance/scan", headers=teacher["headers"],
                    json=scan_payload(ctx["qrs"]["check_out"]["qr_token"], at=today_at(13, 0)))
    assert r.json()["attendance"]["early_departure"] is True


def test_scan_gps_outside_low_accuracy_wrong_branch_invalid(client):
    ctx = make_org(client)
    teacher = ctx["teachers"][0]
    token = ctx["qrs"]["check_in"]["qr_token"]
    # Outside geofence (~1.1 km away).
    r = client.post("/api/v1/attendance/scan", headers=teacher["headers"],
                    json=scan_payload(token, at=today_at(7, 58), lat=LAT + 0.01))
    assert r.status_code == 403
    assert r.json()["detail"] == "You are outside the school location."
    # Low GPS accuracy.
    r = client.post("/api/v1/attendance/scan", headers=teacher["headers"],
                    json=scan_payload(token, at=today_at(7, 58), accuracy=80))
    assert r.status_code == 400
    assert r.json()["detail"] == "GPS accuracy is too low. Please try again."
    # Invalid token.
    r = client.post("/api/v1/attendance/scan", headers=teacher["headers"],
                    json=scan_payload("qr_not-a-real-token", at=today_at(7, 58)))
    assert r.status_code == 400
    assert r.json()["detail"] == "Invalid or expired QR code."
    # QR of another branch in the same org (teacher not assigned there).
    r = client.post("/api/v1/branches", headers=ctx["admin_headers"], json={
        "name": "North", "latitude": LAT, "longitude": LNG})
    other_branch = r.json()
    r = client.post(f"/api/v1/qr/branches/{other_branch['id']}/generate",
                    headers=ctx["admin_headers"], json={"action": "check_in"})
    r = client.post("/api/v1/attendance/scan", headers=teacher["headers"],
                    json=scan_payload(r.json()["qr_token"], at=today_at(7, 58)))
    assert r.status_code == 403
    assert r.json()["detail"] == "You are outside the school location."


def test_offline_sync_idempotency_and_verification_required(client):
    ctx = make_org(client)
    teacher = ctx["teachers"][0]
    from zoneinfo import ZoneInfo
    now = datetime.now(ZoneInfo("Asia/Karachi")).replace(tzinfo=None)
    event = scan_payload(ctx["qrs"]["check_in"]["qr_token"], at=now - timedelta(hours=2))
    r = client.post("/api/v1/attendance/sync", headers=teacher["headers"],
                    json={"events": [event]})
    assert r.status_code == 200, r.text
    assert r.json()["results"][0]["status"] == "synced"
    # Re-sync same event: idempotent, still one session.
    r = client.post("/api/v1/attendance/sync", headers=teacher["headers"],
                    json={"events": [event]})
    result = r.json()["results"][0]
    assert result["status"] == "synced" and result["duplicate"] is True
    assert len(client.get("/api/v1/attendance/me", headers=teacher["headers"]).json()) == 1
    # Clock skew: scanned far in the future.
    future = scan_payload(ctx["qrs"]["check_out"]["qr_token"], at=now + timedelta(hours=2))
    r = client.post("/api/v1/attendance/sync", headers=teacher["headers"],
                    json={"events": [future]})
    assert r.json()["results"][0]["status"] == "verification_required"
    # Too old (>7 days).
    old = scan_payload(ctx["qrs"]["check_out"]["qr_token"], at=now - timedelta(days=8))
    r = client.post("/api/v1/attendance/sync", headers=teacher["headers"],
                    json={"events": [old]})
    assert r.json()["results"][0]["status"] == "verification_required"


def test_offline_sync_revoked_after_scan_requires_verification(client):
    ctx = make_org(client)
    teacher = ctx["teachers"][0]
    from zoneinfo import ZoneInfo
    now = datetime.now(ZoneInfo("Asia/Karachi")).replace(tzinfo=None)
    old_token = ctx["qrs"]["check_in"]["qr_token"]
    # Teacher scanned 10 minutes ago offline; admin then regenerates (revokes old).
    event = scan_payload(old_token, at=now - timedelta(minutes=10))
    r = client.post(f"/api/v1/qr/branches/{ctx['branch']['id']}/generate",
                    headers=ctx["admin_headers"], json={"action": "check_in"})
    assert r.status_code == 201
    r = client.post("/api/v1/attendance/sync", headers=teacher["headers"],
                    json={"events": [event]})
    assert r.json()["results"][0]["status"] == "verification_required"
    # Scanned after revocation: rejected.
    event2 = scan_payload(old_token, at=now + timedelta(minutes=1))
    r = client.post("/api/v1/attendance/sync", headers=teacher["headers"],
                    json={"events": [event2]})
    assert r.json()["results"][0]["status"] == "rejected"


def _last_weekday():
    day = datetime.now(timezone.utc).date() - timedelta(days=1)
    while day.weekday() >= 5:
        day -= timedelta(days=1)
    return day


def test_leave_apply_approve_reject_and_notifications(client):
    ctx = make_org(client)
    teacher = ctx["teachers"][0]
    leave_day = _last_weekday()
    r = client.post("/api/v1/leave", headers=teacher["headers"],
                    data={"leave_type": "sick", "start_date": leave_day.isoformat(),
                          "end_date": leave_day.isoformat(), "reason": "Fever"},
                    files={"document": ("note.png", b"\x89PNG fake", "image/png")})
    assert r.status_code == 201, r.text
    leave = r.json()
    assert leave["status"] == "pending" and leave["document_filename"].endswith(".png")
    # Bad extension and bad dates are rejected.
    r = client.post("/api/v1/leave", headers=teacher["headers"],
                    data={"leave_type": "sick", "start_date": "2030-01-07",
                          "end_date": "2030-01-08", "reason": "x"},
                    files={"document": ("evil.exe", b"MZ", "application/octet-stream")})
    assert r.status_code == 422
    r = client.post("/api/v1/leave", headers=teacher["headers"], data={
        "leave_type": "sick", "start_date": "2030-01-08", "end_date": "2030-01-07",
        "reason": "x"})
    assert r.status_code == 422
    # Admin approves -> teacher notified, summary counts on-leave day.
    r = client.patch(f"/api/v1/leave/{leave['id']}/review", headers=ctx["admin_headers"],
                     json={"status": "approved", "admin_comment": "Get well soon"})
    assert r.status_code == 200 and r.json()["status"] == "approved"
    notes = client.get("/api/v1/notifications", headers=teacher["headers"]).json()
    assert any(n["type"] == "leave" and "approved" in n["title"] for n in notes)
    month = leave_day.strftime("%Y-%m")
    summary = client.get(f"/api/v1/attendance/me/summary?month={month}",
                         headers=teacher["headers"]).json()
    assert summary["on_leave_days"] >= 1
    # Second leave rejected -> notification too.
    r = client.post("/api/v1/leave", headers=teacher["headers"], data={
        "leave_type": "casual", "start_date": "2030-03-04", "end_date": "2030-03-05",
        "reason": "Trip"})
    leave2 = r.json()
    r = client.patch(f"/api/v1/leave/{leave2['id']}/review", headers=ctx["admin_headers"],
                     json={"status": "rejected", "admin_comment": "Exam week"})
    assert r.json()["status"] == "rejected"
    notes = client.get("/api/v1/notifications", headers=teacher["headers"]).json()
    assert any("rejected" in n["title"] for n in notes)
    # Already-reviewed leave cannot be reviewed again.
    r = client.patch(f"/api/v1/leave/{leave2['id']}/review", headers=ctx["admin_headers"],
                     json={"status": "approved"})
    assert r.status_code == 409


def test_correction_creates_audit_row(client):
    ctx = make_org(client)
    teacher = ctx["teachers"][0]
    r = client.post("/api/v1/attendance/scan", headers=teacher["headers"],
                    json=scan_payload(ctx["qrs"]["check_in"]["qr_token"], at=today_at(7, 58)))
    att_id = r.json()["attendance"]["id"]
    r = client.post(f"/api/v1/attendance/{att_id}/correct", headers=ctx["admin_headers"],
                    json={"check_out": today_at(14, 0).isoformat(),
                          "reason": "Forgot to scan out"})
    assert r.status_code == 200, r.text
    assert r.json()["working_hours"] == 6.03
    assert r.json()["source"] == "manual_correction"
    corrections = client.get("/api/v1/attendance/corrections",
                             headers=ctx["admin_headers"]).json()
    mine = [c for c in corrections if c["attendance_id"] == att_id]
    assert len(mine) == 1
    assert mine[0]["original"]["check_out"] is None
    assert mine[0]["new"]["check_out"] is not None
    assert mine[0]["reason"] == "Forgot to scan out"
    logs = client.get("/api/v1/audit-logs?action=attendance.correct",
                      headers=ctx["admin_headers"]).json()
    assert any(log["entity_id"] == att_id for log in logs)


def test_transfer_preserves_attendance_branch(client):
    ctx = make_org(client)
    teacher = ctx["teachers"][0]
    r = client.post("/api/v1/attendance/scan", headers=teacher["headers"],
                    json=scan_payload(ctx["qrs"]["check_in"]["qr_token"], at=today_at(7, 58)))
    att_id = r.json()["attendance"]["id"]
    r = client.post("/api/v1/branches", headers=ctx["admin_headers"], json={
        "name": "South", "latitude": LAT, "longitude": LNG})
    south = r.json()
    r = client.post(f"/api/v1/teachers/{teacher['id']}/transfer",
                    headers=ctx["admin_headers"], json={"branch_id": south["id"]})
    assert r.status_code == 200 and r.json()["branch_id"] == south["id"]
    att = client.get(f"/api/v1/attendance/{att_id}", headers=ctx["admin_headers"]).json()
    assert att["branch_id"] == ctx["branch"]["id"]  # history preserved


def test_dashboard_reports_and_exports(client):
    ctx = make_org(client, teachers=3)
    t1, t2, _t3 = ctx["teachers"]
    client.post("/api/v1/attendance/scan", headers=t1["headers"],
                json=scan_payload(ctx["qrs"]["check_in"]["qr_token"], at=today_at(7, 58)))
    client.post("/api/v1/attendance/scan", headers=t2["headers"],
                json=scan_payload(ctx["qrs"]["check_in"]["qr_token"], at=today_at(8, 30)))
    r = client.get("/api/v1/dashboard/overview", headers=ctx["admin_headers"])
    assert r.status_code == 200, r.text
    dash = r.json()
    assert dash["total_teachers"] == 3
    assert dash["present_today"] == 2
    assert dash["late_today"] == 1
    assert dash["branches"][0]["present"] == 2
    live = client.get("/api/v1/attendance/live", headers=ctx["admin_headers"]).json()
    assert live["counts"]["present"] == 2 and len(live["records"]) == 2
    from zoneinfo import ZoneInfo
    today = datetime.now(ZoneInfo("Asia/Karachi")).date()
    r = client.get(f"/api/v1/reports/summary?date_from={today.replace(day=1)}&date_to={today}",
                   headers=ctx["admin_headers"])
    assert r.status_code == 200
    assert len(r.json()["rows"]) == 3 and r.json()["totals"]["teacher_count"] == 3
    r = client.get("/api/v1/reports/export?format=pdf&report_type=monthly",
                   headers=ctx["admin_headers"])
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/pdf"
    assert r.content.startswith(b"%PDF")
    r = client.get("/api/v1/reports/export?format=xlsx&report_type=late",
                   headers=ctx["admin_headers"])
    assert r.status_code == 200
    assert "spreadsheetml" in r.headers["content-type"]
    assert r.content.startswith(b"PK")


def test_announcement_devices_and_notification_read(client):
    ctx = make_org(client, teachers=2)
    r = client.post("/api/v1/notifications/announcement", headers=ctx["admin_headers"],
                    json={"title": "Staff meeting", "body": "Tomorrow 9am"})
    assert r.status_code == 201 and r.json()["created_count"] == 2
    teacher = ctx["teachers"][0]
    notes = client.get("/api/v1/notifications", headers=teacher["headers"]).json()
    assert any(n["title"] == "Staff meeting" for n in notes)
    note_id = notes[0]["id"]
    r = client.patch(f"/api/v1/notifications/{note_id}/read", headers=teacher["headers"])
    assert r.json()["is_read"] is True
    assert client.post("/api/v1/notifications/read-all",
                       headers=teacher["headers"]).status_code == 200
    r = client.post("/api/v1/devices/register", headers=teacher["headers"], json={
        "device_id": "device-1", "platform": "android", "fcm_token": "tok",
        "device_name": "Pixel"})
    assert r.status_code == 201
    # Upsert same device.
    r = client.post("/api/v1/devices/register", headers=teacher["headers"], json={
        "device_id": "device-1", "platform": "android", "fcm_token": "tok2"})
    assert r.status_code == 201


def test_summary_and_calendar(client):
    ctx = make_org(client)
    teacher = ctx["teachers"][0]
    client.post("/api/v1/attendance/scan", headers=teacher["headers"],
                json=scan_payload(ctx["qrs"]["check_in"]["qr_token"], at=yesterday_at(8, 20)))
    month = yesterday_at(8, 20).strftime("%Y-%m")
    summary = client.get(f"/api/v1/attendance/me/summary?month={month}",
                         headers=teacher["headers"]).json()
    for key in ("present_days", "absent_days", "late_days", "early_departures",
                "missing_checkouts", "total_working_hours", "attendance_percentage",
                "working_days"):
        assert key in summary
    assert summary["present_days"] >= 1 and summary["late_days"] >= 1
    assert summary["missing_checkouts"] >= 1
    cal = client.get(f"/api/v1/attendance/me/calendar?month={month}",
                     headers=teacher["headers"]).json()
    assert cal["month"] == month and len(cal["days"]) >= 28


def test_holidays_and_organization_settings(client):
    ctx = make_org(client)
    teacher = ctx["teachers"][0]
    assert client.post("/api/v1/holidays", headers=teacher["headers"], json={
        "date": "2030-12-25", "name": "X"}).status_code == 403
    r = client.post("/api/v1/holidays", headers=ctx["admin_headers"], json={
        "branch_id": None, "date": "2030-12-25", "name": "Winter Break"})
    assert r.status_code == 201
    holidays = client.get("/api/v1/holidays", headers=teacher["headers"]).json()
    assert any(h["name"] == "Winter Break" for h in holidays)
    assert client.delete(f"/api/v1/holidays/{r.json()['id']}",
                         headers=ctx["admin_headers"]).status_code == 200
    assert client.patch("/api/v1/organization", headers=teacher["headers"],
                        json={"name": "Nope"}).status_code == 403
    r = client.patch("/api/v1/organization", headers=ctx["admin_headers"],
                     json={"address": "New address", "timezone": "Asia/Karachi"})
    assert r.json()["address"] == "New address"
    logs = client.get("/api/v1/audit-logs?action=organization.update",
                      headers=ctx["admin_headers"]).json()
    assert len(logs) >= 1


def test_change_password(client):
    ctx = make_org(client)
    teacher = ctx["teachers"][0]
    r = client.post("/api/v1/auth/change-password", headers=teacher["headers"], json={
        "current_password": "wrong", "new_password": "NewPass@123"})
    assert r.status_code == 400
    r = client.post("/api/v1/auth/change-password", headers=teacher["headers"], json={
        "current_password": "Teacher@123", "new_password": "NewPass@123"})
    assert r.status_code == 200


def test_seed_demo_data(client):
    from app.database import SessionLocal
    from app.seed import seed
    db = SessionLocal()
    try:
        seed(db)
        messages = seed(db)  # idempotent-ish: second run skips
        assert any("already exists" in msg for msg in messages)
    finally:
        db.close()
    r = client.post("/api/v1/auth/login", json={
        "organization_code": "SCH-1024", "email": "admin@greenvalley.edu",
        "password": "Admin@123"})
    assert r.status_code == 200, r.text
    headers = auth(r.json()["access_token"])
    branches = client.get("/api/v1/branches", headers=headers).json()
    assert len(branches) == 3
    assert branches[0]["latitude"] == 31.5204 and branches[0]["longitude"] == 74.3587
    teachers = client.get("/api/v1/teachers", headers=headers).json()
    assert len(teachers) >= 6
    qrs = client.get(f"/api/v1/qr/branches/{branches[0]['id']}", headers=headers).json()
    assert {q["action"] for q in qrs} == {"check_in", "check_out"}
    leaves = client.get("/api/v1/leave?status=pending", headers=headers).json()
    assert len(leaves) >= 1
    r = client.post("/api/v1/auth/login", json={
        "organization_code": "SCH-2048", "email": "admin@brightfuture.edu",
        "password": "Admin@123"})
    assert r.status_code == 200
    headers2 = auth(r.json()["access_token"])
    assert len(client.get("/api/v1/teachers", headers=headers2).json()) == 3
