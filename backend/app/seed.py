"""Demo seed data — CLEARLY DEMO ONLY. Do not use these credentials in production.

Run:  python -m app.seed           (skips organizations that already exist)
      python -m app.seed --reset   (deletes the two demo orgs and re-creates them)

Demo credentials
----------------
Green Valley School  (SCH-1024)
  admin@greenvalley.edu / Admin@123            (super_admin)
  teacher1@greenvalley.edu .. teacher6@greenvalley.edu / Teacher@123
Bright Future School (SCH-2048)
  admin@brightfuture.edu / Admin@123           (super_admin)
  teacher1@brightfuture.edu .. teacher3@brightfuture.edu / Teacher@123
"""
import argparse
from datetime import datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models as m
from .database import Base, SessionLocal, engine
from .security import hash_password
from .services import generate_qr

DEMO_CODES = ("SCH-1024", "SCH-2048")


def _delete_org(db: Session, org: m.Organization):
    org_id = org.id
    for model in (m.AttendanceCorrection, m.AttendanceEvent, m.AttendanceSession,
                  m.LeaveApplication, m.Notification, m.AuditLog, m.DeviceRegistration,
                  m.RefreshToken, m.PasswordResetToken, m.QRCode, m.BranchAssignment,
                  m.Holiday, m.TeacherProfile):
        for row in db.scalars(select(model).where(model.organization_id == org_id)).all():
            db.delete(row)
    db.flush()
    for user in db.scalars(select(m.User).where(m.User.organization_id == org_id)).all():
        db.delete(user)
    db.flush()
    for branch in db.scalars(select(m.Branch).where(m.Branch.organization_id == org_id)).all():
        db.delete(branch)
    db.flush()
    db.delete(org)
    db.flush()


def _make_org(db, code, name, admin_email, admin_name):
    org = m.Organization(code=code, name=name, email=admin_email,
                         timezone="Asia/Karachi",
                         notification_settings={"leave_notifications": True,
                                                "announcements": True})
    db.add(org)
    db.flush()
    admin = m.User(organization_id=org.id, email=admin_email, full_name=admin_name,
                   password_hash=hash_password("Admin@123"), role="super_admin")
    db.add(admin)
    db.flush()
    return org, admin


def _make_branch(db, org, admin, name, address, lat, lng):
    branch = m.Branch(organization_id=org.id, name=name, address=address,
                      latitude=lat, longitude=lng, geofence_radius_m=100,
                      reporting_time="08:00", closing_time="14:00",
                      grace_period_minutes=5, break_duration_minutes=30,
                      working_days=[0, 1, 2, 3, 4])
    db.add(branch)
    db.flush()
    generate_qr(db, org.id, branch, "check_in", admin)
    generate_qr(db, org.id, branch, "check_out", admin)
    return branch


def _make_teacher(db, org, admin, email, name, branch, employee_code):
    teacher = m.User(organization_id=org.id, email=email, full_name=name,
                     password_hash=hash_password("Teacher@123"), role="teacher")
    db.add(teacher)
    db.flush()
    db.add(m.TeacherProfile(user_id=teacher.id, organization_id=org.id,
                            branch_id=branch.id, employee_code=employee_code))
    db.add(m.BranchAssignment(organization_id=org.id, teacher_id=teacher.id,
                              branch_id=branch.id, assigned_by=admin.id))
    db.flush()
    return teacher


def _attendance(db, org, teacher, branch, day, check_in_t, check_out_t):
    check_in = datetime.combine(day, check_in_t) if check_in_t else None
    check_out = datetime.combine(day, check_out_t) if check_out_t else None
    is_late = bool(check_in and check_in_t > time(8, 5))
    hours = round((check_out - check_in).total_seconds() / 3600, 2) \
        if check_in and check_out else None
    db.add(m.AttendanceSession(
        organization_id=org.id, teacher_id=teacher.id, branch_id=branch.id, date=day,
        check_in=check_in, check_out=check_out,
        status="late" if is_late else "present", is_late=is_late,
        early_departure=bool(check_out and check_out_t < time(14, 0)),
        working_hours=hours, source="qr", sync_status="synced",
        check_in_lat=branch.latitude, check_in_lng=branch.longitude,
        check_in_distance_m=12.0, check_in_accuracy_m=8.0,
        check_out_lat=branch.latitude if check_out else None,
        check_out_lng=branch.longitude if check_out else None,
        check_out_distance_m=10.0 if check_out else None,
        check_out_accuracy_m=8.0 if check_out else None))


def seed(db: Session, reset: bool = False) -> list[str]:
    messages = []
    existing = {o.code: o for o in db.scalars(select(m.Organization).where(
        m.Organization.code.in_(DEMO_CODES))).all()}
    if reset:
        for org in existing.values():
            _delete_org(db, org)
        existing = {}
        db.commit()

    from datetime import datetime as _dt
    from zoneinfo import ZoneInfo
    today = _dt.now(ZoneInfo('Asia/Karachi')).date()
    # Previous working days (Mon-Fri), most recent first.
    past_days, cursor = [], today - timedelta(days=1)
    while len(past_days) < 5:
        if cursor.weekday() < 5:
            past_days.append(cursor)
        cursor -= timedelta(days=1)

    if "SCH-1024" in existing:
        messages.append("SCH-1024 Green Valley School already exists, skipped.")
    else:
        org, admin = _make_org(db, "SCH-1024", "Green Valley School",
                               "admin@greenvalley.edu", "Green Valley Admin")
        main = _make_branch(db, org, admin, "Main Campus",
                            "12 Main Boulevard, Gulberg, Lahore", 31.5204, 74.3587)
        north = _make_branch(db, org, admin, "North Campus",
                             "45 North Avenue, Lahore", 31.5497, 74.3436)
        south = _make_branch(db, org, admin, "South Campus",
                             "8 South Road, Lahore", 31.4700, 74.3900)
        branches = [main, main, main, north, north, south]
        names = ["Ayesha Khan", "Bilal Ahmed", "Fatima Noor",
                 "Usman Tariq", "Hira Shahid", "Ali Raza"]
        teachers = []
        for i, (name, branch) in enumerate(zip(names, branches), start=1):
            teachers.append(_make_teacher(
                db, org, admin, f"teacher{i}@greenvalley.edu", name, branch, f"GV-{i:03d}"))
        for idx, teacher in enumerate(teachers):
            branch = branches[idx]
            for d_idx, day in enumerate(past_days):
                if idx == 5 and d_idx == 0:
                    continue  # one absence on the most recent past working day
                in_t = time(8, 20) if (idx + d_idx) % 4 == 0 else time(7, 55)
                out_t = None if (idx == 1 and d_idx == 0) else time(14, 5)  # missing checkout
                _attendance(db, org, teacher, branch, day, in_t, out_t)
            if idx < 4:  # some checked in today
                _attendance(db, org, teacher, branch, today,
                            time(8, 15) if idx == 2 else time(7, 58), None)
        db.add(m.LeaveApplication(
            organization_id=org.id, teacher_id=teachers[4].id, branch_id=north.id,
            leave_type="sick", start_date=today + timedelta(days=2),
            end_date=today + timedelta(days=3),
            reason="Demo pending leave application.", status="pending"))
        db.add(m.Holiday(organization_id=org.id, branch_id=None,
                         date=today + timedelta(days=14), name="Demo School Holiday"))
        db.commit()
        messages.append("Seeded SCH-1024 Green Valley School: admin@greenvalley.edu / "
                        "Admin@123, teacher1..6@greenvalley.edu / Teacher@123, "
                        "3 branches with QR pairs.")

    if "SCH-2048" in existing:
        messages.append("SCH-2048 Bright Future School already exists, skipped.")
    else:
        org, admin = _make_org(db, "SCH-2048", "Bright Future School",
                               "admin@brightfuture.edu", "Bright Future Admin")
        main = _make_branch(db, org, admin, "Main Campus",
                            "1 Education Street, Islamabad", 33.7294, 73.0931)
        names = ["Sara Iqbal", "Hamza Sheikh", "Maryam Aslam"]
        for i, name in enumerate(names, start=1):
            teacher = _make_teacher(db, org, admin, f"teacher{i}@brightfuture.edu",
                                    name, main, f"BF-{i:03d}")
            for day in past_days[:3]:
                _attendance(db, org, teacher, main, day, time(7, 57), time(14, 3))
        db.commit()
        messages.append("Seeded SCH-2048 Bright Future School: admin@brightfuture.edu / "
                        "Admin@123, teacher1..3@brightfuture.edu / Teacher@123, "
                        "1 branch with QR pair.")
    return messages


def main():
    parser = argparse.ArgumentParser(description="Seed demo data (demo only).")
    parser.add_argument("--reset", action="store_true",
                        help="Delete and re-create the two demo organizations.")
    args = parser.parse_args()
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        for line in seed(db, reset=args.reset):
            print(line)
    finally:
        db.close()


if __name__ == "__main__":
    main()
