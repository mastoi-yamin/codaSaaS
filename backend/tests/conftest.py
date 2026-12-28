import os
import tempfile
import uuid
from datetime import datetime, time, timedelta, timezone

# Must be set before importing the app.
_tmp = tempfile.mkdtemp(prefix="attendance-tests-")
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"
os.environ["JWT_SECRET"] = "test-secret"
os.environ["QR_ENCRYPTION_KEY"] = "test-qr-secret"
os.environ["AUTO_CREATE_TABLES"] = "true"
os.environ["EXPOSE_RESET_TOKEN"] = "true"
os.environ["UPLOAD_DIR"] = f"{_tmp}/uploads"

import pytest
from fastapi.testclient import TestClient

from app.main import app

LAT, LNG = 31.5204, 74.3587


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        yield c


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def make_org(client, teachers=1):
    """Register a fresh org with one branch, QR pair and N teachers."""
    suffix = uuid.uuid4().hex[:8]
    r = client.post("/api/v1/organizations/register", json={
        "school_name": f"School {suffix}", "admin_name": "Admin",
        "admin_email": f"admin-{suffix}@school.edu", "admin_password": "Admin@123"})
    assert r.status_code == 201, r.text
    data = r.json()
    admin_h = auth(data["access_token"])
    r = client.post("/api/v1/branches", headers=admin_h, json={
        "name": "Main Campus", "address": "1 Road", "latitude": LAT, "longitude": LNG,
        "geofence_radius_m": 100, "reporting_time": "08:00", "closing_time": "14:00",
        "grace_period_minutes": 5, "working_days": [0, 1, 2, 3, 4]})
    assert r.status_code == 201, r.text
    branch = r.json()
    qrs = {}
    for action in ("check_in", "check_out"):
        r = client.post(f"/api/v1/qr/branches/{branch['id']}/generate",
                        headers=admin_h, json={"action": action})
        assert r.status_code == 201, r.text
        qrs[action] = r.json()
    teacher_list = []
    for i in range(teachers):
        email = f"teacher{i}-{suffix}@school.edu"
        r = client.post("/api/v1/teachers", headers=admin_h, json={
            "full_name": f"Teacher {i}", "email": email, "branch_id": branch["id"],
            "password": "Teacher@123", "employee_code": f"T{i}"})
        assert r.status_code == 201, r.text
        teacher = r.json()
        r = client.post("/api/v1/auth/login", json={
            "organization_code": data["organization"]["code"],
            "email": email, "password": "Teacher@123"})
        assert r.status_code == 200, r.text
        teacher_list.append({**teacher, "email": email,
                             "token": r.json()["access_token"],
                             "refresh_token": r.json()["refresh_token"],
                             "headers": auth(r.json()["access_token"])})
    return {"org": data["organization"], "admin": data["user"],
            "admin_token": data["access_token"], "admin_headers": admin_h,
            "branch": branch, "qrs": qrs, "teachers": teacher_list, "suffix": suffix}


def scan_payload(token, at=None, lat=LAT, lng=LNG, accuracy=10, event_id=None):
    return {"qr_token": token, "latitude": lat, "longitude": lng,
            "accuracy_m": accuracy, "client_event_id": event_id or str(uuid.uuid4()),
            "scanned_at": at.isoformat() if at else None}


def today_at(hour, minute=0):
    from zoneinfo import ZoneInfo
    now = datetime.now(ZoneInfo("Asia/Karachi")).replace(tzinfo=None)
    return datetime.combine(now.date(), time(hour, minute))


def yesterday_at(hour, minute=0):
    return today_at(hour, minute) - timedelta(days=1)
