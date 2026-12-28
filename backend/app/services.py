import base64
import io
import logging
import math
from datetime import date, datetime, time as dtime, timedelta

import qrcode
from sqlalchemy import case, delete, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from .config import FIREBASE_CREDENTIALS_PATH
from .models import (
    AttendanceSession, AuditLog, Branch, DeviceRegistration, Holiday,
    LeaveApplication, Notification, QRCode, RateLimitAttempt, TeacherProfile, User, utcnow,
)
from .security import decrypt_token, encrypt_token, new_opaque_token, sha256_hex

logger = logging.getLogger("school_attendance")

# ---------------------------------------------------------------- rate limit
# Counters live in PostgreSQL so separate Vercel function instances share limits.
def rate_limited(db: Session, key: str, limit: int, window_seconds: int) -> bool:
    db_key = sha256_hex(key)
    row = db.get(RateLimitAttempt, db_key)
    if row is None:
        return False
    cutoff = utcnow() - timedelta(seconds=window_seconds)
    return row.window_started_at >= cutoff and row.attempts >= limit


def record_attempt(db: Session, key: str, limit: int, window_seconds: int) -> bool:
    """Atomically count an attempt; return True once the caller is over limit."""
    now = utcnow()
    cutoff = now - timedelta(seconds=window_seconds)
    db_key = sha256_hex(key)
    dialect = db.get_bind().dialect.name
    insert_fn = pg_insert if dialect == "postgresql" else sqlite_insert if dialect == "sqlite" else None
    if insert_fn is None:
        raise RuntimeError(f"Persistent rate limiting is unsupported for database dialect: {dialect}")
    statement = insert_fn(RateLimitAttempt).values(
        key=db_key, attempts=1, window_started_at=now,
    ).on_conflict_do_update(
        index_elements=[RateLimitAttempt.key],
        set_={
            "attempts": case(
                (RateLimitAttempt.window_started_at < cutoff, 1),
                else_=RateLimitAttempt.attempts + 1,
            ),
            "window_started_at": case(
                (RateLimitAttempt.window_started_at < cutoff, now),
                else_=RateLimitAttempt.window_started_at,
            ),
        },
    ).returning(RateLimitAttempt.attempts)
    attempts = db.execute(statement).scalar_one()
    db.commit()
    return attempts > limit


def clear_attempts(db: Session, key: str) -> None:
    db.execute(delete(RateLimitAttempt).where(RateLimitAttempt.key == sha256_hex(key)))
    db.commit()


# ------------------------------------------------------------------- helpers
def iso(dt):
    return dt.isoformat() if isinstance(dt, (datetime, date)) else dt


def parse_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is not None:
        # Store naive UTC consistently.
        from datetime import timezone
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def parse_date(value: str) -> date:
    return date.fromisoformat(value)


def org_tz(db: Session, org_id: int):
    """Organization timezone (attendance dates/times are org-local)."""
    from zoneinfo import ZoneInfo

    from .models import Organization
    org = db.get(Organization, org_id)
    try:
        return ZoneInfo(org.timezone if org and org.timezone else "Asia/Karachi")
    except Exception:
        return ZoneInfo("Asia/Karachi")


def org_today(db: Session, org_id: int) -> date:
    from datetime import datetime as _dt
    return _dt.now(org_tz(db, org_id)).date()


def parse_hhmm(value: str | None, default: str = "08:00") -> dtime:
    try:
        h, m = (value or default).split(":")[:2]
        return dtime(int(h), int(m))
    except Exception:
        h, m = default.split(":")
        return dtime(int(h), int(m))


def haversine_m(lat1, lng1, lat2, lng2) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def audit(db: Session, user: User, action: str, entity_type=None, entity_id=None, details=None):
    db.add(AuditLog(
        organization_id=user.organization_id, user_id=user.id, action=action,
        entity_type=entity_type, entity_id=entity_id, details=details or {},
    ))


def user_name(db: Session, user_id) -> str | None:
    if not user_id:
        return None
    u = db.get(User, user_id)
    return u.full_name if u else None


def teacher_branch(db: Session, user: User) -> Branch | None:
    profile = db.scalar(select(TeacherProfile).where(TeacherProfile.user_id == user.id))
    if profile and profile.branch_id:
        return db.get(Branch, profile.branch_id)
    return None


def schedule_for(db: Session, user: User, branch: Branch | None):
    profile = db.scalar(select(TeacherProfile).where(TeacherProfile.user_id == user.id))
    reporting = (profile.reporting_time if profile else None) or (branch.reporting_time if branch else None)
    closing = (profile.closing_time if profile else None) or (branch.closing_time if branch else None)
    return reporting, closing


# --------------------------------------------------------------- serializers
def user_out(db: Session, user: User) -> dict:
    org = user.organization
    branch = teacher_branch(db, user) if user.role == "teacher" else None
    profile = db.scalar(select(TeacherProfile).where(TeacherProfile.user_id == user.id))
    reporting, closing = schedule_for(db, user, branch)
    return {
        "id": user.id,
        "organization_id": user.organization_id,
        "organization_code": org.code if org else None,
        "organization_name": org.name if org else None,
        "email": user.email,
        "full_name": user.full_name,
        "phone": user.phone,
        "role": user.role,
        "is_active": user.is_active,
        "branch_id": branch.id if branch else None,
        "branch_name": branch.name if branch else None,
        "employee_code": profile.employee_code if profile else None,
        "schedule": {"reporting_time": reporting, "closing_time": closing} if reporting else None,
        "created_at": iso(user.created_at),
    }


def org_out(org) -> dict:
    return {
        "id": org.id, "code": org.code, "name": org.name, "email": org.email,
        "phone": org.phone, "address": org.address, "timezone": org.timezone,
        "notification_settings": org.notification_settings or {},
        "is_active": org.is_active, "created_at": iso(org.created_at),
    }


def branch_out(db: Session, branch: Branch) -> dict:
    count = db.scalar(
        select(func.count(TeacherProfile.id)).where(
            TeacherProfile.branch_id == branch.id,
            TeacherProfile.organization_id == branch.organization_id,
        )
    ) or 0
    return {
        "id": branch.id, "organization_id": branch.organization_id, "name": branch.name,
        "address": branch.address, "latitude": branch.latitude, "longitude": branch.longitude,
        "geofence_radius_m": branch.geofence_radius_m,
        "reporting_time": branch.reporting_time, "closing_time": branch.closing_time,
        "grace_period_minutes": branch.grace_period_minutes,
        "break_duration_minutes": branch.break_duration_minutes,
        "working_days": branch.working_days or [0, 1, 2, 3, 4],
        "late_after_minutes": branch.late_after_minutes,
        "is_active": branch.is_active, "teacher_count": count,
        "created_at": iso(branch.created_at),
    }


def teacher_out(db: Session, user: User) -> dict:
    out = user_out(db, user)
    profile = db.scalar(select(TeacherProfile).where(TeacherProfile.user_id == user.id))
    out["employee_code"] = profile.employee_code if profile else None
    out["reporting_time"] = profile.reporting_time if profile else None
    out["closing_time"] = profile.closing_time if profile else None
    return out


def qr_png_bytes(token: str) -> bytes:
    img = qrcode.make(token)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def qr_out(db: Session, qr: QRCode) -> dict:
    token = decrypt_token(qr.token_encrypted) if qr.is_active else None
    return {
        "id": qr.id, "branch_id": qr.branch_id, "organization_id": qr.organization_id,
        "action": qr.action, "version": qr.version, "is_active": qr.is_active,
        "created_at": iso(qr.created_at), "created_by": qr.created_by,
        "created_by_name": user_name(db, qr.created_by),
        "revoked_at": iso(qr.revoked_at), "revoked_by": qr.revoked_by,
        "revoked_by_name": user_name(db, qr.revoked_by),
        "qr_token": token,
        "png_base64": base64.b64encode(qr_png_bytes(token)).decode() if token else None,
    }


def generate_qr(db: Session, org_id: int, branch: Branch, action: str, actor: User) -> QRCode:
    now = utcnow()
    existing = db.scalars(select(QRCode).where(
        QRCode.branch_id == branch.id, QRCode.action == action, QRCode.is_active.is_(True)
    )).all()
    for old in existing:
        old.is_active = False
        old.revoked_at = now
        old.revoked_by = actor.id
    db.flush()
    max_version = db.scalar(select(func.max(QRCode.version)).where(
        QRCode.branch_id == branch.id, QRCode.action == action)) or 0
    token = new_opaque_token("qr_")
    qr = QRCode(
        organization_id=org_id, branch_id=branch.id, action=action,
        version=max_version + 1, token_hash=sha256_hex(token),
        token_encrypted=encrypt_token(token), is_active=True, created_by=actor.id,
    )
    db.add(qr)
    db.flush()
    return qr


def attendance_out(db: Session, s: AttendanceSession) -> dict:
    return {
        "id": s.id, "organization_id": s.organization_id, "teacher_id": s.teacher_id,
        "teacher_name": s.teacher.full_name if s.teacher else user_name(db, s.teacher_id),
        "branch_id": s.branch_id,
        "branch_name": s.branch.name if s.branch else None,
        "date": iso(s.date), "check_in": iso(s.check_in), "check_out": iso(s.check_out),
        "status": s.status, "is_late": s.is_late, "early_departure": s.early_departure,
        "working_hours": s.working_hours, "source": s.source, "sync_status": s.sync_status,
        "client_event_id": s.client_event_id,
        "check_in_lat": s.check_in_lat, "check_in_lng": s.check_in_lng,
        "check_in_distance_m": s.check_in_distance_m, "check_in_accuracy_m": s.check_in_accuracy_m,
        "check_out_lat": s.check_out_lat, "check_out_lng": s.check_out_lng,
        "check_out_distance_m": s.check_out_distance_m, "check_out_accuracy_m": s.check_out_accuracy_m,
        "created_at": iso(s.created_at), "updated_at": iso(s.updated_at),
    }


def leave_out(db: Session, lv: LeaveApplication) -> dict:
    return {
        "id": lv.id, "teacher_id": lv.teacher_id,
        "teacher_name": lv.teacher.full_name if lv.teacher else user_name(db, lv.teacher_id),
        "branch_id": lv.branch_id,
        "branch_name": lv.branch.name if lv.branch else None,
        "leave_type": lv.leave_type, "start_date": iso(lv.start_date), "end_date": iso(lv.end_date),
        "reason": lv.reason, "status": lv.status, "admin_comment": lv.admin_comment,
        "document_filename": lv.document_filename,
        "created_at": iso(lv.created_at), "reviewed_at": iso(lv.reviewed_at),
    }


def notification_out(n: Notification) -> dict:
    return {"id": n.id, "title": n.title, "body": n.body, "type": n.type,
            "is_read": n.is_read, "created_at": iso(n.created_at)}


# ------------------------------------------------------------- notifications
_firebase_app = None
_firebase_tried = False


def _send_fcm(db: Session, user_id: int, title: str, body: str) -> None:
    """Send FCM only when credentials are configured; otherwise log clearly.
    Never reports/fakes push success."""
    global _firebase_app, _firebase_tried
    if not FIREBASE_CREDENTIALS_PATH:
        logger.info("FCM not configured (FIREBASE_CREDENTIALS_PATH unset); "
                    "in-app notification only for user %s", user_id)
        return
    try:
        import firebase_admin
        from firebase_admin import credentials, messaging
        if not _firebase_tried:
            _firebase_tried = True
            if not firebase_admin._apps:
                cred = credentials.Certificate(FIREBASE_CREDENTIALS_PATH)
                _firebase_app = firebase_admin.initialize_app(cred)
        tokens = [d.fcm_token for d in db.scalars(select(DeviceRegistration).where(
            DeviceRegistration.user_id == user_id)).all() if d.fcm_token]
        if not tokens:
            logger.info("FCM configured but user %s has no device token; in-app only", user_id)
            return
        for tok in tokens:
            messaging.send(messaging.Message(
                notification=messaging.Notification(title=title, body=body), token=tok))
        logger.info("FCM push sent to user %s (%d device(s))", user_id, len(tokens))
    except Exception as exc:  # push failure must not break the request
        logger.warning("FCM send failed for user %s: %s", user_id, exc)


def notify(db: Session, user: User, title: str, body: str, type_: str = "info") -> Notification:
    n = Notification(organization_id=user.organization_id, user_id=user.id,
                     title=title, body=body, type=type_)
    db.add(n)
    db.flush()
    _send_fcm(db, user.id, title, body)
    return n


# ---------------------------------------------------------------- aggregates
def working_day_dates(db: Session, org_id: int, branch: Branch | None,
                      start: date, end: date) -> list[date]:
    if end < start:
        return []
    days = set(branch.working_days or [0, 1, 2, 3, 4]) if branch else {0, 1, 2, 3, 4}
    holidays = set(db.scalars(select(Holiday.date).where(
        Holiday.organization_id == org_id,
        Holiday.date >= start, Holiday.date <= end,
        (Holiday.branch_id.is_(None)) |
        (Holiday.branch_id == (branch.id if branch else -1)),
    )).all())
    out, cur = [], start
    while cur <= end:
        if cur.weekday() in days and cur not in holidays:
            out.append(cur)
        cur += timedelta(days=1)
    return out


def teacher_aggregate(db: Session, teacher: User, start: date, end: date) -> dict:
    branch = teacher_branch(db, teacher)
    today = org_today(db, teacher.organization_id)
    eff_end = min(end, today)
    wdays = working_day_dates(db, teacher.organization_id, branch, start, eff_end)
    wday_set = set(wdays)
    sessions = db.scalars(select(AttendanceSession).where(
        AttendanceSession.organization_id == teacher.organization_id,
        AttendanceSession.teacher_id == teacher.id,
        AttendanceSession.date >= start, AttendanceSession.date <= end,
    )).all()
    present_dates = {s.date for s in sessions if s.check_in}
    late_dates = {s.date for s in sessions if s.is_late}
    early_dates = {s.date for s in sessions if s.early_departure}
    missing = sum(1 for s in sessions if s.check_in and not s.check_out and s.date < today)
    total_hours = round(sum(s.working_hours or 0 for s in sessions), 2)
    leaves = db.scalars(select(LeaveApplication).where(
        LeaveApplication.organization_id == teacher.organization_id,
        LeaveApplication.teacher_id == teacher.id,
        LeaveApplication.status == "approved",
        LeaveApplication.end_date >= start, LeaveApplication.start_date <= eff_end,
    )).all()
    leave_dates = set()
    for lv in leaves:
        cur = max(lv.start_date, start)
        last = min(lv.end_date, eff_end)
        while cur <= last:
            if cur in wday_set and cur not in present_dates:
                leave_dates.add(cur)
            cur += timedelta(days=1)
    present = len(present_dates & wday_set) if wday_set else len(present_dates)
    # Present on a non-working day still counts as present for the teacher.
    present = max(present, len([d for d in present_dates if d <= eff_end]))
    absent = max(0, len(wdays) - len(present_dates & wday_set) - len(leave_dates))
    pct = round(min(100.0, (len(present_dates & wday_set) / len(wdays) * 100) if wdays else 0.0), 2)
    return {
        "teacher_id": teacher.id, "teacher_name": teacher.full_name,
        "branch_id": branch.id if branch else None,
        "branch_name": branch.name if branch else None,
        "present_days": present, "absent_days": absent,
        "late_days": len(late_dates), "early_departures": len(early_dates),
        "missing_checkouts": missing, "on_leave_days": len(leave_dates),
        "total_working_hours": total_hours,
        "attendance_percentage": pct, "working_days": len(wdays),
    }
