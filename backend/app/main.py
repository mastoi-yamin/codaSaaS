import io
import logging
import re
import secrets
import uuid
from calendar import monthrange
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import models as m
from .config import (
    AUTO_CREATE_TABLES, CORS_ORIGINS, EXPOSE_RESET_TOKEN, MAX_UPLOAD_BYTES,
    REFRESH_TOKEN_EXPIRE_DAYS, ENVIRONMENT,
)
from .database import Base, engine, get_db
from .schemas import (
    AnnouncementIn, BranchIn, BranchPatch, ChangePasswordIn, CorrectionIn,
    DeviceIn, HolidayIn, LeaveReviewIn, LoginIn, OrganizationPatch,
    QRGenerateIn, RefreshIn, RegisterOrgIn, ResetConfirmIn, ResetPasswordIn,
    ResetRequestIn, ScanIn, SyncIn, TeacherIn, TeacherPatch, TransferIn,
)
from .security import (
    create_access_token, decode_access_token, hash_password, new_opaque_token,
    sha256_hex, verify_password,
)
from .services import (
    attendance_out, audit, branch_out, clear_attempts, generate_qr, haversine_m,
    iso, leave_out, notification_out, notify, org_out, org_today, org_tz,
    parse_date, parse_dt,
    parse_hhmm, qr_out, qr_png_bytes, rate_limited, record_attempt,
    schedule_for, teacher_aggregate, teacher_branch, teacher_out, user_name,
    user_out, working_day_dates,
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("school_attendance")

app = FastAPI(
    title="CodaSaaS API", version="1.0.0",
    docs_url=None if ENVIRONMENT == "production" else "/docs",
    redoc_url=None if ENVIRONMENT == "production" else "/redoc",
    openapi_url=None if ENVIRONMENT == "production" else "/openapi.json",
)
if AUTO_CREATE_TABLES:
    Base.metadata.create_all(bind=engine)


# --------------------------------------------------------------------- auth
def get_current_user(request: Request, db: Session = Depends(get_db)) -> m.User:
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer "):
        raise HTTPException(401, "Not authenticated.")
    try:
        payload = decode_access_token(header[7:].strip())
    except Exception:
        raise HTTPException(401, "Invalid or expired token.")
    user = db.get(m.User, int(payload.get("sub", 0)))
    if not user or user.organization_id != payload.get("org") or not user.is_active:
        raise HTTPException(401, "Invalid or expired token.")
    return user


def require_admin(user: m.User = Depends(get_current_user)) -> m.User:
    if user.role != "super_admin":
        raise HTTPException(403, "Admin access required.")
    return user


def require_teacher(user: m.User = Depends(get_current_user)) -> m.User:
    if user.role != "teacher":
        raise HTTPException(403, "Teacher access required.")
    return user


def issue_tokens(db: Session, user: m.User) -> dict:
    refresh = new_opaque_token()
    db.add(m.RefreshToken(
        user_id=user.id, organization_id=user.organization_id,
        token_hash=sha256_hex(refresh),
        expires_at=m.utcnow() + timedelta(days=REFRESH_TOKEN_EXPIRE_DAYS),
    ))
    db.flush()
    return {
        "access_token": create_access_token(user),
        "refresh_token": refresh,
        "token_type": "bearer",
        "user": user_out(db, user),
    }


@app.get("/health")
@app.get("/api/v1/health")
def health():
    return {"status": "ok"}


@app.post("/api/v1/auth/login")
def login(payload: LoginIn, request: Request, db: Session = Depends(get_db)):
    key = f"login:{request.client.host if request.client else '?'}:{payload.organization_code.upper()}:{payload.email.lower()}"
    if rate_limited(db, key, limit=10, window_seconds=300):
        raise HTTPException(429, "Too many failed login attempts. Please try again later.")
    org = db.scalar(select(m.Organization).where(
        func.upper(m.Organization.code) == payload.organization_code.strip().upper()))
    user = None
    if org:
        user = db.scalar(select(m.User).where(
            m.User.organization_id == org.id,
            func.lower(m.User.email) == payload.email.strip().lower()))
    if not org or not user or not verify_password(payload.password, user.password_hash):
        if record_attempt(db, key, limit=10, window_seconds=300):
            raise HTTPException(429, "Too many failed login attempts. Please try again later.")
        raise HTTPException(401, "Invalid organization code, email or password.")
    if not user.is_active or not org.is_active:
        raise HTTPException(403, "Account is inactive.")
    clear_attempts(db, key)
    result = issue_tokens(db, user)
    db.commit()
    return result


@app.post("/api/v1/auth/refresh")
def refresh(payload: RefreshIn, db: Session = Depends(get_db)):
    row = db.scalar(select(m.RefreshToken).where(
        m.RefreshToken.token_hash == sha256_hex(payload.refresh_token)))
    if not row or row.revoked_at or row.expires_at < m.utcnow():
        raise HTTPException(401, "Invalid or expired refresh token.")
    user = db.get(m.User, row.user_id)
    if not user or not user.is_active:
        raise HTTPException(401, "Invalid or expired refresh token.")
    row.revoked_at = m.utcnow()  # rotation: old token can never be reused
    result = issue_tokens(db, user)
    db.commit()
    return result


@app.post("/api/v1/auth/logout")
def logout(payload: RefreshIn, db: Session = Depends(get_db)):
    row = db.scalar(select(m.RefreshToken).where(
        m.RefreshToken.token_hash == sha256_hex(payload.refresh_token)))
    if row and not row.revoked_at:
        row.revoked_at = m.utcnow()
        db.commit()
    return {"detail": "Logged out."}


@app.get("/api/v1/auth/me")
def me(user: m.User = Depends(get_current_user), db: Session = Depends(get_db)):
    return user_out(db, user)


@app.post("/api/v1/auth/change-password")
def change_password(payload: ChangePasswordIn, user: m.User = Depends(get_current_user),
                    db: Session = Depends(get_db)):
    if not verify_password(payload.current_password, user.password_hash):
        raise HTTPException(400, "Current password is incorrect.")
    user.password_hash = hash_password(payload.new_password)
    db.commit()
    return {"detail": "Password changed."}


@app.post("/api/v1/auth/password-reset/request")
def reset_request(payload: ResetRequestIn, request: Request, db: Session = Depends(get_db)):
    key = f"reset:{request.client.host if request.client else '?'}:{payload.email.lower()}"
    if rate_limited(db, key, limit=10, window_seconds=3600):
        raise HTTPException(429, "Too many password reset requests. Please try again later.")
    if record_attempt(db, key, limit=10, window_seconds=3600):
        raise HTTPException(429, "Too many password reset requests. Please try again later.")
    result = {"detail": "If an account exists for that organization and email, a password reset token has been issued."}
    org = db.scalar(select(m.Organization).where(
        func.upper(m.Organization.code) == payload.organization_code.strip().upper()))
    user = None
    if org:
        user = db.scalar(select(m.User).where(
            m.User.organization_id == org.id,
            func.lower(m.User.email) == payload.email.strip().lower()))
    if user:
        token = new_opaque_token()
        db.add(m.PasswordResetToken(
            user_id=user.id, organization_id=org.id, token_hash=sha256_hex(token),
            expires_at=m.utcnow() + timedelta(hours=1)))
        db.commit()
        # No email service is configured by default; in production wire an
        # email provider here. Token is never returned unless explicitly enabled.
        logger.info("Password reset token issued for user %s (org %s)", user.id, org.code)
        if EXPOSE_RESET_TOKEN:
            result["reset_token"] = token
    return result


@app.post("/api/v1/auth/password-reset/confirm")
def reset_confirm(payload: ResetConfirmIn, db: Session = Depends(get_db)):
    row = db.scalar(select(m.PasswordResetToken).where(
        m.PasswordResetToken.token_hash == sha256_hex(payload.token)))
    if not row or row.used_at or row.expires_at < m.utcnow():
        raise HTTPException(400, "Invalid or expired reset token.")
    user = db.get(m.User, row.user_id)
    user.password_hash = hash_password(payload.new_password)
    row.used_at = m.utcnow()
    # Revoke all refresh tokens for safety.
    for rt in db.scalars(select(m.RefreshToken).where(
            m.RefreshToken.user_id == user.id, m.RefreshToken.revoked_at.is_(None))).all():
        rt.revoked_at = m.utcnow()
    db.commit()
    return {"detail": "Password reset successfully."}


@app.post("/api/v1/organizations/register", status_code=201)
def register_organization(payload: RegisterOrgIn, db: Session = Depends(get_db)):
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", payload.admin_email.strip()):
        raise HTTPException(422, "Invalid email address.")
    for _ in range(50):
        code = f"SCH-{secrets.randbelow(9000) + 1000}"
        if not db.scalar(select(m.Organization).where(m.Organization.code == code)):
            break
    org = m.Organization(code=code, name=payload.school_name.strip(), phone=payload.phone,
                         email=payload.admin_email.strip().lower())
    db.add(org)
    db.flush()
    admin = m.User(organization_id=org.id, email=payload.admin_email.strip().lower(),
                   full_name=payload.admin_name.strip(), phone=payload.phone,
                   password_hash=hash_password(payload.admin_password), role="super_admin")
    db.add(admin)
    db.flush()
    tokens = issue_tokens(db, admin)
    db.commit()
    return {"organization": org_out(org), "user": tokens["user"],
            "access_token": tokens["access_token"], "refresh_token": tokens["refresh_token"],
            "token_type": "bearer"}


# ------------------------------------------------------------ organization
@app.get("/api/v1/organization")
def get_organization(user: m.User = Depends(get_current_user), db: Session = Depends(get_db)):
    return org_out(db.get(m.Organization, user.organization_id))


@app.patch("/api/v1/organization")
def patch_organization(payload: OrganizationPatch, admin: m.User = Depends(require_admin),
                       db: Session = Depends(get_db)):
    org = db.get(m.Organization, admin.organization_id)
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(org, field, value)
    audit(db, admin, "organization.update", "organization", org.id,
          {"fields": list(payload.model_dump(exclude_unset=True).keys())})
    db.commit()
    return org_out(org)


# ----------------------------------------------------------------- branches
def get_branch_or_404(db: Session, org_id: int, branch_id: int) -> m.Branch:
    branch = db.scalar(select(m.Branch).where(
        m.Branch.id == branch_id, m.Branch.organization_id == org_id))
    if not branch:
        raise HTTPException(404, "Branch not found.")
    return branch


@app.get("/api/v1/branches")
def list_branches(include_inactive: bool = False, user: m.User = Depends(get_current_user),
                  db: Session = Depends(get_db)):
    q = select(m.Branch).where(m.Branch.organization_id == user.organization_id)
    if not include_inactive:
        q = q.where(m.Branch.is_active.is_(True))
    return [branch_out(db, b) for b in db.scalars(q.order_by(m.Branch.id)).all()]


@app.post("/api/v1/branches", status_code=201)
def create_branch(payload: BranchIn, admin: m.User = Depends(require_admin),
                  db: Session = Depends(get_db)):
    branch = m.Branch(organization_id=admin.organization_id, **payload.model_dump())
    db.add(branch)
    db.flush()
    audit(db, admin, "branch.create", "branch", branch.id, {"name": branch.name})
    db.commit()
    return branch_out(db, branch)


@app.get("/api/v1/branches/{branch_id}")
def get_branch(branch_id: int, user: m.User = Depends(get_current_user),
               db: Session = Depends(get_db)):
    return branch_out(db, get_branch_or_404(db, user.organization_id, branch_id))


@app.patch("/api/v1/branches/{branch_id}")
def patch_branch(branch_id: int, payload: BranchPatch, admin: m.User = Depends(require_admin),
                 db: Session = Depends(get_db)):
    branch = get_branch_or_404(db, admin.organization_id, branch_id)
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(branch, field, value)
    audit(db, admin, "branch.update", "branch", branch.id,
          {"fields": list(payload.model_dump(exclude_unset=True).keys())})
    db.commit()
    return branch_out(db, branch)


@app.post("/api/v1/branches/{branch_id}/activate")
@app.post("/api/v1/branches/{branch_id}/deactivate")
def toggle_branch(branch_id: int, request: Request, admin: m.User = Depends(require_admin),
                  db: Session = Depends(get_db)):
    branch = get_branch_or_404(db, admin.organization_id, branch_id)
    branch.is_active = request.url.path.endswith("/activate")
    audit(db, admin, "branch.activate" if branch.is_active else "branch.deactivate",
          "branch", branch.id)
    db.commit()
    return branch_out(db, branch)


# ----------------------------------------------------------------- teachers
def get_teacher_or_404(db: Session, org_id: int, teacher_id: int) -> m.User:
    teacher = db.scalar(select(m.User).where(
        m.User.id == teacher_id, m.User.organization_id == org_id, m.User.role == "teacher"))
    if not teacher:
        raise HTTPException(404, "Teacher not found.")
    return teacher


def assign_branch(db: Session, teacher: m.User, branch: m.Branch, actor: m.User):
    profile = db.scalar(select(m.TeacherProfile).where(m.TeacherProfile.user_id == teacher.id))
    if profile is None:
        profile = m.TeacherProfile(user_id=teacher.id, organization_id=teacher.organization_id)
        db.add(profile)
        db.flush()
    if profile.branch_id == branch.id:
        return profile
    for old in db.scalars(select(m.BranchAssignment).where(
            m.BranchAssignment.teacher_id == teacher.id,
            m.BranchAssignment.ended_at.is_(None))).all():
        old.ended_at = m.utcnow()
    profile.branch_id = branch.id
    db.add(m.BranchAssignment(organization_id=teacher.organization_id, teacher_id=teacher.id,
                              branch_id=branch.id, assigned_by=actor.id))
    db.flush()
    return profile


@app.get("/api/v1/teachers")
def list_teachers(branch_id: int | None = None, search: str | None = None,
                  include_inactive: bool = False, admin: m.User = Depends(require_admin),
                  db: Session = Depends(get_db)):
    q = select(m.User).where(m.User.organization_id == admin.organization_id,
                             m.User.role == "teacher")
    if not include_inactive:
        q = q.where(m.User.is_active.is_(True))
    if search:
        like = f"%{search.lower()}%"
        q = q.where(func.lower(m.User.full_name).like(like) | func.lower(m.User.email).like(like))
    teachers = db.scalars(q.order_by(m.User.id)).all()
    out = [teacher_out(db, t) for t in teachers]
    if branch_id is not None:
        out = [t for t in out if t["branch_id"] == branch_id]
    return out


@app.post("/api/v1/teachers", status_code=201)
def create_teacher(payload: TeacherIn, admin: m.User = Depends(require_admin),
                   db: Session = Depends(get_db)):
    branch = get_branch_or_404(db, admin.organization_id, payload.branch_id)
    email = payload.email.strip().lower()
    if db.scalar(select(m.User).where(m.User.organization_id == admin.organization_id,
                                      func.lower(m.User.email) == email)):
        raise HTTPException(409, "A user with this email already exists in this organization.")
    teacher = m.User(organization_id=admin.organization_id, email=email,
                     full_name=payload.full_name.strip(), phone=payload.phone,
                     password_hash=hash_password(payload.password), role="teacher")
    db.add(teacher)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "A user with this email already exists in this organization.")
    profile = assign_branch(db, teacher, branch, admin)
    profile.employee_code = payload.employee_code
    profile.reporting_time = payload.reporting_time
    profile.closing_time = payload.closing_time
    audit(db, admin, "teacher.create", "teacher", teacher.id, {"email": email})
    db.commit()
    return teacher_out(db, teacher)


@app.get("/api/v1/teachers/{teacher_id}")
def get_teacher(teacher_id: int, admin: m.User = Depends(require_admin),
                db: Session = Depends(get_db)):
    return teacher_out(db, get_teacher_or_404(db, admin.organization_id, teacher_id))


@app.patch("/api/v1/teachers/{teacher_id}")
def patch_teacher(teacher_id: int, payload: TeacherPatch, admin: m.User = Depends(require_admin),
                  db: Session = Depends(get_db)):
    teacher = get_teacher_or_404(db, admin.organization_id, teacher_id)
    data = payload.model_dump(exclude_unset=True)
    if "email" in data and data["email"]:
        data["email"] = data["email"].strip().lower()
        clash = db.scalar(select(m.User).where(
            m.User.organization_id == admin.organization_id,
            func.lower(m.User.email) == data["email"], m.User.id != teacher.id))
        if clash:
            raise HTTPException(409, "A user with this email already exists in this organization.")
    branch_id = data.pop("branch_id", None)
    profile_fields = {k: data.pop(k) for k in ("employee_code", "reporting_time", "closing_time")
                      if k in data}
    for field, value in data.items():
        setattr(teacher, field, value)
    profile = db.scalar(select(m.TeacherProfile).where(m.TeacherProfile.user_id == teacher.id))
    if profile:
        for field, value in profile_fields.items():
            setattr(profile, field, value)
    if branch_id is not None:
        assign_branch(db, teacher, get_branch_or_404(db, admin.organization_id, branch_id), admin)
    audit(db, admin, "teacher.update", "teacher", teacher.id, {"fields": list(data.keys())})
    db.commit()
    return teacher_out(db, teacher)


@app.post("/api/v1/teachers/{teacher_id}/activate")
@app.post("/api/v1/teachers/{teacher_id}/deactivate")
def toggle_teacher(teacher_id: int, request: Request, admin: m.User = Depends(require_admin),
                   db: Session = Depends(get_db)):
    teacher = get_teacher_or_404(db, admin.organization_id, teacher_id)
    teacher.is_active = request.url.path.endswith("/activate")
    audit(db, admin, "teacher.activate" if teacher.is_active else "teacher.deactivate",
          "teacher", teacher.id)
    db.commit()
    return teacher_out(db, teacher)


@app.post("/api/v1/teachers/{teacher_id}/reset-password")
def admin_reset_teacher_password(teacher_id: int, payload: ResetPasswordIn,
                                 admin: m.User = Depends(require_admin),
                                 db: Session = Depends(get_db)):
    teacher = get_teacher_or_404(db, admin.organization_id, teacher_id)
    teacher.password_hash = hash_password(payload.new_password)
    audit(db, admin, "teacher.reset_password", "teacher", teacher.id)
    db.commit()
    return {"detail": "Password reset."}


@app.post("/api/v1/teachers/{teacher_id}/transfer")
def transfer_teacher(teacher_id: int, payload: TransferIn, admin: m.User = Depends(require_admin),
                     db: Session = Depends(get_db)):
    teacher = get_teacher_or_404(db, admin.organization_id, teacher_id)
    branch = get_branch_or_404(db, admin.organization_id, payload.branch_id)
    old_branch = teacher_branch(db, teacher)
    assign_branch(db, teacher, branch, admin)
    audit(db, admin, "teacher.transfer", "teacher", teacher.id,
          {"from_branch_id": old_branch.id if old_branch else None, "to_branch_id": branch.id})
    db.commit()
    return teacher_out(db, teacher)


# ----------------------------------------------------------------- holidays
@app.get("/api/v1/holidays")
def list_holidays(user: m.User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(m.Holiday).where(
        m.Holiday.organization_id == user.organization_id).order_by(m.Holiday.date)).all()
    return [{"id": h.id, "branch_id": h.branch_id, "date": iso(h.date), "name": h.name}
            for h in rows]


@app.post("/api/v1/holidays", status_code=201)
def create_holiday(payload: HolidayIn, admin: m.User = Depends(require_admin),
                   db: Session = Depends(get_db)):
    if payload.branch_id is not None:
        get_branch_or_404(db, admin.organization_id, payload.branch_id)
    try:
        day = parse_date(payload.date)
    except ValueError:
        raise HTTPException(422, "Invalid date. Use YYYY-MM-DD.")
    holiday = m.Holiday(organization_id=admin.organization_id, branch_id=payload.branch_id,
                        date=day, name=payload.name)
    db.add(holiday)
    db.flush()
    audit(db, admin, "holiday.create", "holiday", holiday.id, {"date": payload.date})
    db.commit()
    return {"id": holiday.id, "branch_id": holiday.branch_id, "date": iso(holiday.date),
            "name": holiday.name}


@app.delete("/api/v1/holidays/{holiday_id}")
def delete_holiday(holiday_id: int, admin: m.User = Depends(require_admin),
                   db: Session = Depends(get_db)):
    holiday = db.scalar(select(m.Holiday).where(
        m.Holiday.id == holiday_id, m.Holiday.organization_id == admin.organization_id))
    if not holiday:
        raise HTTPException(404, "Holiday not found.")
    db.delete(holiday)
    audit(db, admin, "holiday.delete", "holiday", holiday_id)
    db.commit()
    return {"detail": "Holiday deleted."}


# ----------------------------------------------------------------------- QR
@app.get("/api/v1/qr/branches/{branch_id}")
def list_branch_qr(branch_id: int, admin: m.User = Depends(require_admin),
                   db: Session = Depends(get_db)):
    get_branch_or_404(db, admin.organization_id, branch_id)
    rows = db.scalars(select(m.QRCode).where(
        m.QRCode.organization_id == admin.organization_id,
        m.QRCode.branch_id == branch_id, m.QRCode.is_active.is_(True))
        .order_by(m.QRCode.action)).all()
    return [qr_out(db, qr) for qr in rows]


@app.post("/api/v1/qr/branches/{branch_id}/generate", status_code=201)
def generate_branch_qr(branch_id: int, payload: QRGenerateIn,
                       admin: m.User = Depends(require_admin), db: Session = Depends(get_db)):
    if payload.action not in ("check_in", "check_out"):
        raise HTTPException(422, "action must be check_in or check_out.")
    branch = get_branch_or_404(db, admin.organization_id, branch_id)
    qr = generate_qr(db, admin.organization_id, branch, payload.action, admin)
    audit(db, admin, "qr.generate", "qr_code", qr.id,
          {"branch_id": branch_id, "action": payload.action, "version": qr.version})
    db.commit()
    return qr_out(db, qr)


@app.post("/api/v1/qr/{qr_id}/revoke")
def revoke_qr(qr_id: int, admin: m.User = Depends(require_admin), db: Session = Depends(get_db)):
    qr = db.scalar(select(m.QRCode).where(
        m.QRCode.id == qr_id, m.QRCode.organization_id == admin.organization_id))
    if not qr:
        raise HTTPException(404, "QR code not found.")
    if qr.is_active:
        qr.is_active = False
        qr.revoked_at = m.utcnow()
        qr.revoked_by = admin.id
    audit(db, admin, "qr.revoke", "qr_code", qr.id, {"branch_id": qr.branch_id, "action": qr.action})
    db.commit()
    return qr_out(db, qr)


@app.get("/api/v1/qr/history")
def qr_history(branch_id: int | None = None, admin: m.User = Depends(require_admin),
               db: Session = Depends(get_db)):
    q = select(m.QRCode).where(m.QRCode.organization_id == admin.organization_id)
    if branch_id is not None:
        get_branch_or_404(db, admin.organization_id, branch_id)
        q = q.where(m.QRCode.branch_id == branch_id)
    rows = db.scalars(q.order_by(m.QRCode.id.desc())).all()
    return [qr_out(db, qr) for qr in rows]


def _active_qr_or_404(db: Session, org_id: int, qr_id: int) -> m.QRCode:
    qr = db.scalar(select(m.QRCode).where(
        m.QRCode.id == qr_id, m.QRCode.organization_id == org_id,
        m.QRCode.is_active.is_(True)))
    if not qr:
        raise HTTPException(404, "QR code not found.")
    return qr


@app.get("/api/v1/qr/{qr_id}/png")
def qr_png(qr_id: int, admin: m.User = Depends(require_admin), db: Session = Depends(get_db)):
    from .security import decrypt_token
    qr = _active_qr_or_404(db, admin.organization_id, qr_id)
    token = decrypt_token(qr.token_encrypted)
    return Response(content=qr_png_bytes(token), media_type="image/png",
                    headers={"Content-Disposition": f'attachment; filename="qr-{qr_id}.png"'})


@app.get("/api/v1/qr/{qr_id}/pdf")
def qr_pdf(qr_id: int, admin: m.User = Depends(require_admin), db: Session = Depends(get_db)):
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.units import mm
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen import canvas

    from .security import decrypt_token
    qr = _active_qr_or_404(db, admin.organization_id, qr_id)
    branch = db.get(m.Branch, qr.branch_id)
    org = db.get(m.Organization, qr.organization_id)
    token = decrypt_token(qr.token_encrypted)
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    width, height = A4
    label = "CHECK IN" if qr.action == "check_in" else "CHECK OUT"
    c.setFont("Helvetica-Bold", 26)
    c.drawCentredString(width / 2, height - 40 * mm, org.name if org else "School")
    c.setFont("Helvetica", 18)
    c.drawCentredString(width / 2, height - 52 * mm, branch.name if branch else "")
    c.setFont("Helvetica-Bold", 30)
    c.drawCentredString(width / 2, height - 68 * mm, label)
    c.drawImage(ImageReader(io.BytesIO(qr_png_bytes(token))),
                width / 2 - 55 * mm, height - 190 * mm, 110 * mm, 110 * mm)
    c.setFont("Helvetica", 12)
    c.drawCentredString(width / 2, height - 202 * mm,
                        "Scan with the attendance app while inside the school location.")
    c.setFont("Helvetica", 10)
    c.drawCentredString(width / 2, height - 210 * mm, f"Version {qr.version}")
    c.showPage()
    c.save()
    return Response(content=buf.getvalue(), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="qr-{qr_id}.pdf"'})


# --------------------------------------------------------------- attendance
class ScanError(Exception):
    def __init__(self, status_code: int, message: str, sync_status: str = "rejected"):
        self.status_code = status_code
        self.message = message
        self.sync_status = sync_status


def _log_event(db, teacher, payload: ScanIn, status, message, session_id=None, action=None, scanned_at=None):
    existing = db.scalar(select(m.AttendanceEvent).where(
        m.AttendanceEvent.organization_id == teacher.organization_id,
        m.AttendanceEvent.client_event_id == payload.client_event_id))
    if existing:
        return existing
    event = m.AttendanceEvent(
        organization_id=teacher.organization_id, teacher_id=teacher.id,
        client_event_id=payload.client_event_id, action=action, status=status,
        message=message, session_id=session_id, payload=payload.model_dump(),
        scanned_at=scanned_at if scanned_at is not None else parse_dt(payload.scanned_at))
    db.add(event)
    db.flush()
    return event


def process_scan(db: Session, teacher: m.User, payload: ScanIn, offline: bool) -> dict:
    """Core scan validation. Raises ScanError; caller commits/rolls back log."""
    # Idempotency: replay returns the original result, never double-records.
    existing = db.scalar(select(m.AttendanceEvent).where(
        m.AttendanceEvent.organization_id == teacher.organization_id,
        m.AttendanceEvent.client_event_id == payload.client_event_id))
    if existing:
        if existing.teacher_id != teacher.id:
            raise ScanError(409, "client_event_id already used.")
        if existing.status == "synced" and existing.session_id:
            session = db.get(m.AttendanceSession, existing.session_id)
            return {"status": "synced", "action": existing.action, "duplicate": True,
                    "attendance": attendance_out(db, session),
                    "message": "Attendance marked successfully."}
        raise ScanError(409 if existing.status == "rejected" else 400,
                        existing.message or "Event already processed.",
                        sync_status=existing.status)

    # Attendance dates/times are organization-local. scanned_at may carry a
    # timezone offset (converted to org time) or be naive (assumed org-local).
    tz = org_tz(db, teacher.organization_id)
    now_aware = datetime.now(timezone.utc)
    scanned_aware = None
    scanned_at = None  # org-local naive
    if payload.scanned_at:
        try:
            parsed = datetime.fromisoformat(payload.scanned_at.replace("Z", "+00:00"))
        except ValueError:
            raise ScanError(422, "Invalid scanned_at timestamp.")
        scanned_aware = parsed if parsed.tzinfo else parsed.replace(tzinfo=tz)
        scanned_at = scanned_aware.astimezone(tz).replace(tzinfo=None)
    event_time = scanned_at or now_aware.astimezone(tz).replace(tzinfo=None)

    if offline and scanned_aware:
        if scanned_aware > now_aware + timedelta(minutes=15) or \
                scanned_aware < now_aware - timedelta(days=7):
            msg = "Event time is outside the allowed sync window and requires verification."
            _log_event(db, teacher, payload, "verification_required", msg,
                       scanned_at=scanned_at)
            raise ScanError(400, msg, sync_status="verification_required")

    qr = db.scalar(select(m.QRCode).where(
        m.QRCode.token_hash == sha256_hex(payload.qr_token),
        m.QRCode.organization_id == teacher.organization_id))
    if not qr:
        _log_event(db, teacher, payload, "rejected", "Invalid or expired QR code.")
        raise ScanError(400, "Invalid or expired QR code.")
    if not qr.is_active:
        revoked_local = qr.revoked_at.replace(tzinfo=timezone.utc).astimezone(tz) \
            .replace(tzinfo=None) if qr.revoked_at else None
        if offline and scanned_at and revoked_local and scanned_at < revoked_local:
            msg = "QR code was revoked after this scan and requires verification."
            _log_event(db, teacher, payload, "verification_required", msg, action=qr.action)
            raise ScanError(400, msg, sync_status="verification_required")
        _log_event(db, teacher, payload, "rejected", "Invalid or expired QR code.", action=qr.action)
        raise ScanError(400, "Invalid or expired QR code.")

    branch = db.get(m.Branch, qr.branch_id)
    assigned = teacher_branch(db, teacher)
    if not branch or not branch.is_active or not assigned or assigned.id != branch.id:
        _log_event(db, teacher, payload, "rejected",
                   "You are outside the school location.", action=qr.action)
        raise ScanError(403, "You are outside the school location.")

    radius = branch.geofence_radius_m or 100
    if payload.accuracy_m is None or payload.accuracy_m > 50 or payload.accuracy_m > radius:
        _log_event(db, teacher, payload, "rejected",
                   "GPS accuracy is too low. Please try again.", action=qr.action)
        raise ScanError(400, "GPS accuracy is too low. Please try again.")

    distance = haversine_m(payload.latitude, payload.longitude, branch.latitude, branch.longitude)
    if distance > radius:
        _log_event(db, teacher, payload, "rejected",
                   "You are outside the school location.", action=qr.action)
        raise ScanError(403, "You are outside the school location.")

    day = event_time.date()
    open_session = db.scalar(select(m.AttendanceSession).where(
        m.AttendanceSession.organization_id == teacher.organization_id,
        m.AttendanceSession.teacher_id == teacher.id,
        m.AttendanceSession.date == day,
        m.AttendanceSession.check_in.is_not(None),
        m.AttendanceSession.check_out.is_(None)).order_by(m.AttendanceSession.id.desc()))

    reporting, closing = schedule_for(db, teacher, branch)
    if qr.action == "check_in":
        if open_session:
            _log_event(db, teacher, payload, "rejected",
                       "You are already checked in.", action=qr.action)
            raise ScanError(409, "You are already checked in.")
        grace = branch.late_after_minutes if branch.late_after_minutes is not None \
            else (branch.grace_period_minutes or 0)
        late_threshold = datetime.combine(day, parse_hhmm(reporting)) + timedelta(minutes=grace)
        is_late = event_time > late_threshold
        session = m.AttendanceSession(
            organization_id=teacher.organization_id, teacher_id=teacher.id,
            branch_id=branch.id, date=day, check_in=event_time,
            status="late" if is_late else "present", is_late=is_late,
            source="offline_sync" if offline else "qr", sync_status="synced",
            client_event_id=payload.client_event_id,
            check_in_lat=payload.latitude, check_in_lng=payload.longitude,
            check_in_distance_m=round(distance, 2), check_in_accuracy_m=payload.accuracy_m,
            device_id=payload.device_id, wifi_ssid=payload.wifi_ssid)
        db.add(session)
        db.flush()
    else:  # check_out
        if not open_session:
            _log_event(db, teacher, payload, "rejected",
                       "No open check-in session found for today.", action=qr.action)
            raise ScanError(409, "No open check-in session found for today.")
        session = open_session
        session.check_out = event_time
        session.check_out_lat = payload.latitude
        session.check_out_lng = payload.longitude
        session.check_out_distance_m = round(distance, 2)
        session.check_out_accuracy_m = payload.accuracy_m
        if payload.device_id:
            session.device_id = payload.device_id
        if payload.wifi_ssid:
            session.wifi_ssid = payload.wifi_ssid
        if offline:
            session.source = "offline_sync"
        closing_dt = datetime.combine(day, parse_hhmm(closing, "14:00"))
        session.early_departure = event_time < closing_dt
        if session.check_in:
            session.working_hours = round(
                max(0.0, (event_time - session.check_in).total_seconds() / 3600), 2)
        session.updated_at = m.utcnow()
        db.flush()

    _log_event(db, teacher, payload, "synced", "Attendance marked successfully.",
               session_id=session.id, action=qr.action)
    return {"status": "synced", "action": qr.action, "duplicate": False,
            "attendance": attendance_out(db, session),
            "message": "Attendance marked successfully."}


@app.post("/api/v1/attendance/scan", status_code=201)
def scan(payload: ScanIn, teacher: m.User = Depends(require_teacher),
         db: Session = Depends(get_db)):
    try:
        result = process_scan(db, teacher, payload, offline=False)
    except ScanError as exc:
        db.commit()  # persist the sync/idempotency log row
        raise HTTPException(exc.status_code, exc.message)
    db.commit()
    if result.get("duplicate"):
        return Response(content=__import__("json").dumps(result), media_type="application/json",
                        status_code=200)
    return result


@app.post("/api/v1/attendance/sync")
def sync(payload: SyncIn, teacher: m.User = Depends(require_teacher),
         db: Session = Depends(get_db)):
    results = []
    for event in payload.events:
        try:
            result = process_scan(db, teacher, event, offline=True)
            db.commit()
            results.append({"client_event_id": event.client_event_id, "status": "synced",
                            "message": result["message"], "action": result.get("action"),
                            "duplicate": result.get("duplicate", False),
                            "attendance": result.get("attendance")})
        except ScanError as exc:
            db.commit()
            results.append({"client_event_id": event.client_event_id,
                            "status": exc.sync_status, "message": exc.message})
    return {"results": results}


def _month_range(month: str | None) -> tuple[date, date]:
    today = m.utcnow().date()
    if not month:
        year, mon = today.year, today.month
    else:
        try:
            year, mon = (int(p) for p in month.split("-"))
            date(year, mon, 1)
        except Exception:
            raise HTTPException(422, "month must be YYYY-MM.")
    return date(year, mon, 1), date(year, mon, monthrange(year, mon)[1])


@app.get("/api/v1/attendance/me")
def my_attendance(month: str | None = None, teacher: m.User = Depends(require_teacher),
                  db: Session = Depends(get_db)):
    start, end = _month_range(month)
    rows = db.scalars(select(m.AttendanceSession).where(
        m.AttendanceSession.organization_id == teacher.organization_id,
        m.AttendanceSession.teacher_id == teacher.id,
        m.AttendanceSession.date >= start, m.AttendanceSession.date <= end)
        .order_by(m.AttendanceSession.date, m.AttendanceSession.id)).all()
    return [attendance_out(db, s) for s in rows]


@app.get("/api/v1/attendance/me/today")
def my_today(teacher: m.User = Depends(require_teacher), db: Session = Depends(get_db)):
    today = org_today(db, teacher.organization_id)
    rows = db.scalars(select(m.AttendanceSession).where(
        m.AttendanceSession.organization_id == teacher.organization_id,
        m.AttendanceSession.teacher_id == teacher.id,
        m.AttendanceSession.date == today).order_by(m.AttendanceSession.id)).all()
    check_ins = [s.check_in for s in rows if s.check_in]
    check_outs = [s.check_out for s in rows if s.check_out]
    hours = round(sum(s.working_hours or 0 for s in rows), 2)
    if not rows:
        status = "absent"
    elif any(s.check_in and not s.check_out for s in rows):
        status = "checked_in"
    else:
        status = "checked_out"
    return {"date": iso(today), "sessions": [attendance_out(db, s) for s in rows],
            "check_in": iso(min(check_ins)) if check_ins else None,
            "check_out": iso(max(check_outs)) if check_outs else None,
            "working_hours": hours, "status": status}


@app.get("/api/v1/attendance/me/summary")
def my_summary(month: str | None = None, teacher: m.User = Depends(require_teacher),
               db: Session = Depends(get_db)):
    start, end = _month_range(month)
    agg = teacher_aggregate(db, teacher, start, end)
    return {k: agg[k] for k in ("present_days", "absent_days", "late_days", "early_departures",
                                "missing_checkouts", "total_working_hours",
                                "attendance_percentage", "working_days", "on_leave_days")}


@app.get("/api/v1/attendance/me/calendar")
def my_calendar(month: str | None = None, teacher: m.User = Depends(require_teacher),
                db: Session = Depends(get_db)):
    start, end = _month_range(month)
    branch = teacher_branch(db, teacher)
    wdays = set(working_day_dates(db, teacher.organization_id, branch, start, end))
    sessions = db.scalars(select(m.AttendanceSession).where(
        m.AttendanceSession.organization_id == teacher.organization_id,
        m.AttendanceSession.teacher_id == teacher.id,
        m.AttendanceSession.date >= start, m.AttendanceSession.date <= end)).all()
    by_date: dict[date, list] = {}
    for s in sessions:
        by_date.setdefault(s.date, []).append(s)
    leaves = db.scalars(select(m.LeaveApplication).where(
        m.LeaveApplication.organization_id == teacher.organization_id,
        m.LeaveApplication.teacher_id == teacher.id,
        m.LeaveApplication.status == "approved",
        m.LeaveApplication.end_date >= start, m.LeaveApplication.start_date <= end)).all()
    leave_dates = set()
    for lv in leaves:
        cur = max(lv.start_date, start)
        while cur <= min(lv.end_date, end):
            leave_dates.add(cur)
            cur += timedelta(days=1)
    today = org_today(db, teacher.organization_id)
    days = []
    cur = start
    while cur <= end:
        day_sessions = by_date.get(cur, [])
        if day_sessions:
            status = "late" if any(s.is_late for s in day_sessions) else "present"
        elif cur in leave_dates:
            status = "on_leave"
        elif cur not in wdays:
            status = "holiday"
        elif cur > today:
            status = "upcoming"
        else:
            status = "absent"
        days.append({"date": iso(cur), "status": status,
                     "sessions": [attendance_out(db, s) for s in day_sessions]})
        cur += timedelta(days=1)
    return {"month": f"{start.year:04d}-{start.month:02d}", "days": days}


@app.get("/api/v1/attendance/live")
def live_attendance(branch_id: int | None = None, admin: m.User = Depends(require_admin),
                    db: Session = Depends(get_db)):
    today = org_today(db, admin.organization_id)
    q = select(m.AttendanceSession).where(
        m.AttendanceSession.organization_id == admin.organization_id,
        m.AttendanceSession.date == today)
    if branch_id is not None:
        get_branch_or_404(db, admin.organization_id, branch_id)
        q = q.where(m.AttendanceSession.branch_id == branch_id)
    rows = db.scalars(q.order_by(m.AttendanceSession.id)).all()
    teachers_q = select(m.User).where(m.User.organization_id == admin.organization_id,
                                      m.User.role == "teacher", m.User.is_active.is_(True))
    teachers = db.scalars(teachers_q).all()
    if branch_id is not None:
        teachers = [t for t in teachers
                    if (teacher_branch(db, t) and teacher_branch(db, t).id == branch_id)]
    present_ids = {s.teacher_id for s in rows if s.check_in}
    late_ids = {s.teacher_id for s in rows if s.is_late}
    on_leave = _on_leave_teacher_ids(db, admin.organization_id, today)
    counts = {
        "total_teachers": len(teachers), "present": len(present_ids),
        "present_today": len(present_ids), "late": len(late_ids), "late_today": len(late_ids),
        "checked_in": sum(1 for s in rows if s.check_in and not s.check_out),
        "checked_out": sum(1 for s in rows if s.check_out),
        "missing_checkouts": sum(1 for s in rows if s.check_in and not s.check_out),
        "on_leave": len(on_leave & {t.id for t in teachers}),
        "absent": max(0, len(teachers) - len(present_ids) - len(on_leave & {t.id for t in teachers})),
    }
    return {"date": iso(today), "records": [attendance_out(db, s) for s in rows],
            "counts": counts, **counts}


def _on_leave_teacher_ids(db: Session, org_id: int, day: date) -> set[int]:
    return set(db.scalars(select(m.LeaveApplication.teacher_id).where(
        m.LeaveApplication.organization_id == org_id,
        m.LeaveApplication.status == "approved",
        m.LeaveApplication.start_date <= day,
        m.LeaveApplication.end_date >= day)).all())


@app.get("/api/v1/attendance/corrections")
def list_corrections(admin: m.User = Depends(require_admin), db: Session = Depends(get_db)):
    rows = db.scalars(select(m.AttendanceCorrection).where(
        m.AttendanceCorrection.organization_id == admin.organization_id)
        .order_by(m.AttendanceCorrection.id.desc())).all()
    return [{"id": c.id, "attendance_id": c.session_id, "session_id": c.session_id,
             "teacher_id": c.teacher_id, "teacher_name": user_name(db, c.teacher_id),
             "original": c.original_values, "original_values": c.original_values,
             "new": c.new_values, "new_values": c.new_values, "reason": c.reason,
             "corrected_by": c.corrected_by, "corrected_by_name": user_name(db, c.corrected_by),
             "created_at": iso(c.created_at)} for c in rows]


@app.get("/api/v1/attendance")
def list_attendance(date: str | None = Query(default=None), date_from: str | None = None,
                    date_to: str | None = None, branch_id: int | None = None,
                    teacher_id: int | None = None, status: str | None = None,
                    admin: m.User = Depends(require_admin), db: Session = Depends(get_db)):
    q = select(m.AttendanceSession).where(
        m.AttendanceSession.organization_id == admin.organization_id)
    try:
        if date:
            q = q.where(m.AttendanceSession.date == parse_date(date))
        if date_from:
            q = q.where(m.AttendanceSession.date >= parse_date(date_from))
        if date_to:
            q = q.where(m.AttendanceSession.date <= parse_date(date_to))
    except ValueError:
        raise HTTPException(422, "Invalid date. Use YYYY-MM-DD.")
    if branch_id is not None:
        get_branch_or_404(db, admin.organization_id, branch_id)
        q = q.where(m.AttendanceSession.branch_id == branch_id)
    if teacher_id is not None:
        get_teacher_or_404(db, admin.organization_id, teacher_id)
        q = q.where(m.AttendanceSession.teacher_id == teacher_id)
    if status:
        q = q.where(m.AttendanceSession.status == status)
    rows = db.scalars(q.order_by(m.AttendanceSession.date.desc(),
                                 m.AttendanceSession.id.desc())).all()
    return [attendance_out(db, s) for s in rows]


@app.get("/api/v1/attendance/{attendance_id}")
def get_attendance(attendance_id: int, user: m.User = Depends(get_current_user),
                   db: Session = Depends(get_db)):
    session = db.scalar(select(m.AttendanceSession).where(
        m.AttendanceSession.id == attendance_id,
        m.AttendanceSession.organization_id == user.organization_id))
    if not session or (user.role == "teacher" and session.teacher_id != user.id):
        raise HTTPException(404, "Attendance record not found.")
    return attendance_out(db, session)


@app.post("/api/v1/attendance/{attendance_id}/correct")
def correct_attendance(attendance_id: int, payload: CorrectionIn,
                       admin: m.User = Depends(require_admin), db: Session = Depends(get_db)):
    if not payload.reason or not payload.reason.strip():
        raise HTTPException(422, "A correction reason is required.")
    session = db.scalar(select(m.AttendanceSession).where(
        m.AttendanceSession.id == attendance_id,
        m.AttendanceSession.organization_id == admin.organization_id))
    if not session:
        raise HTTPException(404, "Attendance record not found.")
    original = {"check_in": iso(session.check_in), "check_out": iso(session.check_out),
                "status": session.status, "working_hours": session.working_hours,
                "is_late": session.is_late, "early_departure": session.early_departure}
    if payload.check_in is not None:
        parsed = parse_dt(payload.check_in)
        if parsed is None:
            raise HTTPException(422, "Invalid check_in timestamp.")
        session.check_in = parsed
        session.date = parsed.date()
    if payload.check_out is not None:
        parsed = parse_dt(payload.check_out)
        if parsed is None:
            raise HTTPException(422, "Invalid check_out timestamp.")
        session.check_out = parsed
    if payload.status is not None:
        if payload.status not in ("present", "late", "absent", "on_leave", "half_day"):
            raise HTTPException(422, "Invalid status.")
        session.status = payload.status
    branch = db.get(m.Branch, session.branch_id)
    teacher = db.get(m.User, session.teacher_id)
    reporting, closing = schedule_for(db, teacher, branch)
    if session.check_in and branch:
        grace = branch.late_after_minutes if branch.late_after_minutes is not None \
            else (branch.grace_period_minutes or 0)
        threshold = datetime.combine(session.date, parse_hhmm(reporting)) + timedelta(minutes=grace)
        session.is_late = session.check_in > threshold
        if payload.status is None:
            session.status = "late" if session.is_late else "present"
    if session.check_out:
        session.early_departure = session.check_out < datetime.combine(
            session.date, parse_hhmm(closing, "14:00"))
    if session.check_in and session.check_out:
        session.working_hours = round(
            max(0.0, (session.check_out - session.check_in).total_seconds() / 3600), 2)
    session.source = "manual_correction"
    session.updated_at = m.utcnow()
    new_values = {"check_in": iso(session.check_in), "check_out": iso(session.check_out),
                  "status": session.status, "working_hours": session.working_hours,
                  "is_late": session.is_late, "early_departure": session.early_departure}
    db.add(m.AttendanceCorrection(
        organization_id=admin.organization_id, session_id=session.id,
        teacher_id=session.teacher_id, original_values=original, new_values=new_values,
        reason=payload.reason.strip(), corrected_by=admin.id))
    audit(db, admin, "attendance.correct", "attendance_session", session.id,
          {"reason": payload.reason.strip()})
    db.commit()
    return attendance_out(db, session)


# -------------------------------------------------------------------- leave
@app.post("/api/v1/leave", status_code=201)
async def apply_leave(request: Request, teacher: m.User = Depends(require_teacher),
                      db: Session = Depends(get_db)):
    """Multipart form (leave_type, start_date, end_date, reason, document?).
    A JSON body with the same fields (no document) is also accepted."""
    content_type = request.headers.get("content-type", "")
    document = None
    if "application/json" in content_type:
        data = await request.json()
    else:
        form = await request.form()
        data = dict(form)
        document = form.get("document")
        if document is not None and not hasattr(document, "read"):
            document = None
        if document is not None and not getattr(document, "filename", ""):
            document = None
    leave_type = str(data.get("leave_type") or "").strip()
    reason = str(data.get("reason") or "").strip()
    if not leave_type or not reason:
        raise HTTPException(422, "leave_type and reason are required.")
    try:
        start = parse_date(str(data.get("start_date")))
        end = parse_date(str(data.get("end_date")))
    except Exception:
        raise HTTPException(422, "start_date and end_date must be YYYY-MM-DD.")
    if end < start:
        raise HTTPException(422, "end_date cannot be before start_date.")

    document_filename = document_path = None
    document_data = None
    if document is not None:
        filename = document.filename or ""
        ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
        if ext not in ("pdf", "png", "jpg", "jpeg"):
            raise HTTPException(422, "Document must be a PDF, PNG or JPG file.")
        content = await document.read()
        if len(content) > MAX_UPLOAD_BYTES:
            raise HTTPException(422, "Document must be 4MB or smaller.")
        # Vercel's function filesystem is ephemeral. Store small leave documents
        # in PostgreSQL so they survive cold starts and redeployments.
        safe_name = f"leave-{teacher.organization_id}-{teacher.id}-{uuid.uuid4().hex}.{ext}"
        document_filename = safe_name
        document_data = content

    branch = teacher_branch(db, teacher)
    leave = m.LeaveApplication(
        organization_id=teacher.organization_id, teacher_id=teacher.id,
        branch_id=branch.id if branch else None, leave_type=leave_type,
        start_date=start, end_date=end, reason=reason,
        document_filename=document_filename, document_path=document_path,
        document_data=document_data)
    db.add(leave)
    db.flush()
    # Notify the super admin in-app.
    admin = db.scalar(select(m.User).where(
        m.User.organization_id == teacher.organization_id, m.User.role == "super_admin"))
    if admin:
        notify(db, admin, "New leave application",
               f"{teacher.full_name} applied for {leave_type} leave "
               f"({iso(start)} to {iso(end)}).", "leave")
    db.commit()
    return leave_out(db, leave)


@app.get("/api/v1/leave/me")
def my_leave(teacher: m.User = Depends(require_teacher), db: Session = Depends(get_db)):
    rows = db.scalars(select(m.LeaveApplication).where(
        m.LeaveApplication.organization_id == teacher.organization_id,
        m.LeaveApplication.teacher_id == teacher.id)
        .order_by(m.LeaveApplication.id.desc())).all()
    return [leave_out(db, lv) for lv in rows]


@app.get("/api/v1/leave")
def list_leave(status: str | None = None, branch_id: int | None = None,
               teacher_id: int | None = None, admin: m.User = Depends(require_admin),
               db: Session = Depends(get_db)):
    q = select(m.LeaveApplication).where(
        m.LeaveApplication.organization_id == admin.organization_id)
    if status:
        q = q.where(m.LeaveApplication.status == status)
    if branch_id is not None:
        get_branch_or_404(db, admin.organization_id, branch_id)
        q = q.where(m.LeaveApplication.branch_id == branch_id)
    if teacher_id is not None:
        get_teacher_or_404(db, admin.organization_id, teacher_id)
        q = q.where(m.LeaveApplication.teacher_id == teacher_id)
    rows = db.scalars(q.order_by(m.LeaveApplication.id.desc())).all()
    return [leave_out(db, lv) for lv in rows]


@app.get("/api/v1/leave/{leave_id}")
def get_leave(leave_id: int, user: m.User = Depends(get_current_user),
              db: Session = Depends(get_db)):
    leave = db.scalar(select(m.LeaveApplication).where(
        m.LeaveApplication.id == leave_id,
        m.LeaveApplication.organization_id == user.organization_id))
    if not leave or (user.role == "teacher" and leave.teacher_id != user.id):
        raise HTTPException(404, "Leave application not found.")
    return leave_out(db, leave)


@app.patch("/api/v1/leave/{leave_id}/review")
def review_leave(leave_id: int, payload: LeaveReviewIn,
                 admin: m.User = Depends(require_admin), db: Session = Depends(get_db)):
    if payload.status not in ("approved", "rejected"):
        raise HTTPException(422, "status must be approved or rejected.")
    leave = db.scalar(select(m.LeaveApplication).where(
        m.LeaveApplication.id == leave_id,
        m.LeaveApplication.organization_id == admin.organization_id))
    if not leave:
        raise HTTPException(404, "Leave application not found.")
    if leave.status != "pending":
        raise HTTPException(409, "Leave application has already been reviewed.")
    leave.status = payload.status
    leave.admin_comment = payload.admin_comment
    leave.reviewed_by = admin.id
    leave.reviewed_at = m.utcnow()
    teacher = db.get(m.User, leave.teacher_id)
    if teacher:
        notify(db, teacher, f"Leave {payload.status}",
               payload.admin_comment or
               f"Your {leave.leave_type} leave ({iso(leave.start_date)} to "
               f"{iso(leave.end_date)}) was {payload.status}.", "leave")
    audit(db, admin, "leave.review", "leave_application", leave.id, {"status": payload.status})
    db.commit()
    return leave_out(db, leave)


# ------------------------------------------------------- dashboard / reports
@app.get("/api/v1/dashboard/overview")
def dashboard_overview(branch_id: int | None = None, date: str | None = Query(default=None),
                       admin: m.User = Depends(require_admin), db: Session = Depends(get_db)):
    try:
        day = parse_date(date) if date else org_today(db, admin.organization_id)
    except ValueError:
        raise HTTPException(422, "Invalid date. Use YYYY-MM-DD.")
    branches = db.scalars(select(m.Branch).where(
        m.Branch.organization_id == admin.organization_id,
        m.Branch.is_active.is_(True)).order_by(m.Branch.id)).all()
    if branch_id is not None:
        branches = [get_branch_or_404(db, admin.organization_id, branch_id)]
    teachers = db.scalars(select(m.User).where(
        m.User.organization_id == admin.organization_id, m.User.role == "teacher",
        m.User.is_active.is_(True))).all()
    sessions = db.scalars(select(m.AttendanceSession).where(
        m.AttendanceSession.organization_id == admin.organization_id,
        m.AttendanceSession.date == day)).all()
    on_leave_ids = _on_leave_teacher_ids(db, admin.organization_id, day)
    branch_rows = []
    total = present = late = absent = on_leave = 0
    for branch in branches:
        b_teachers = [t for t in teachers
                      if teacher_branch(db, t) and teacher_branch(db, t).id == branch.id]
        b_ids = {t.id for t in b_teachers}
        b_sessions = [s for s in sessions if s.branch_id == branch.id]
        b_present = {s.teacher_id for s in b_sessions if s.check_in} & b_ids
        b_late = {s.teacher_id for s in b_sessions if s.is_late} & b_ids
        b_leave = on_leave_ids & b_ids
        is_working = day in working_day_dates(db, admin.organization_id, branch, day, day)
        b_absent = max(0, len(b_teachers) - len(b_present) - len(b_leave)) if is_working else 0
        branch_rows.append({"branch_id": branch.id, "branch_name": branch.name,
                            "total": len(b_teachers), "present": len(b_present),
                            "late": len(b_late), "absent": b_absent,
                            "on_leave": len(b_leave)})
        total += len(b_teachers)
        present += len(b_present)
        late += len(b_late)
        absent += b_absent
        on_leave += len(b_leave)
    if branch_id is None:
        # Teachers without a branch still count in the org total.
        unassigned = [t for t in teachers if not teacher_branch(db, t)]
        total += len(unassigned)
    relevant_sessions = sessions if branch_id is None else \
        [s for s in sessions if s.branch_id == branch_id]
    missing = sum(1 for s in relevant_sessions
                  if s.check_in and not s.check_out and day < org_today(db, admin.organization_id))
    pct = round(present / total * 100, 2) if total else 0.0
    return {"date": iso(day), "total_teachers": total, "present_today": present,
            "absent_today": absent, "late_today": late, "on_leave_today": on_leave,
            "missing_checkouts": missing, "attendance_percentage": pct,
            "branches": branch_rows}


def _report_rows(db: Session, admin: m.User, date_from, date_to, branch_id, teacher_id):
    today = org_today(db, admin.organization_id)
    try:
        start = parse_date(date_from) if date_from else today.replace(day=1)
        end = parse_date(date_to) if date_to else today
    except ValueError:
        raise HTTPException(422, "Invalid date. Use YYYY-MM-DD.")
    if end < start:
        raise HTTPException(422, "date_to cannot be before date_from.")
    q = select(m.User).where(m.User.organization_id == admin.organization_id,
                             m.User.role == "teacher")
    if teacher_id is not None:
        get_teacher_or_404(db, admin.organization_id, teacher_id)
        q = q.where(m.User.id == teacher_id)
    teachers = db.scalars(q.order_by(m.User.id)).all()
    if branch_id is not None:
        get_branch_or_404(db, admin.organization_id, branch_id)
        teachers = [t for t in teachers
                    if teacher_branch(db, t) and teacher_branch(db, t).id == branch_id]
    rows = [teacher_aggregate(db, t, start, end) for t in teachers]
    return start, end, rows


def _report_totals(rows: list[dict]) -> dict:
    totals = {k: sum(r[k] for r in rows) for k in
              ("present_days", "absent_days", "late_days", "early_departures",
               "missing_checkouts", "on_leave_days", "working_days")}
    totals["total_working_hours"] = round(sum(r["total_working_hours"] for r in rows), 2)
    totals["attendance_percentage"] = round(
        sum(r["attendance_percentage"] for r in rows) / len(rows), 2) if rows else 0.0
    totals["teacher_count"] = len(rows)
    return totals


@app.get("/api/v1/reports/summary")
def reports_summary(date_from: str | None = None, date_to: str | None = None,
                    branch_id: int | None = None, teacher_id: int | None = None,
                    admin: m.User = Depends(require_admin), db: Session = Depends(get_db)):
    start, end, rows = _report_rows(db, admin, date_from, date_to, branch_id, teacher_id)
    return {"date_from": iso(start), "date_to": iso(end), "rows": rows,
            "totals": _report_totals(rows)}


@app.get("/api/v1/reports/export")
def reports_export(format: str = "pdf", date_from: str | None = None,
                   date_to: str | None = None, branch_id: int | None = None,
                   teacher_id: int | None = None, report_type: str = "monthly",
                   admin: m.User = Depends(require_admin), db: Session = Depends(get_db)):
    if format not in ("pdf", "xlsx"):
        raise HTTPException(422, "format must be pdf or xlsx.")
    if report_type not in ("daily", "weekly", "monthly", "teacher", "branch", "late",
                           "working_hours"):
        raise HTTPException(422, "Invalid report_type.")
    start, end, rows = _report_rows(db, admin, date_from, date_to, branch_id, teacher_id)
    if report_type == "late":
        rows = [r for r in rows if r["late_days"] > 0]
    if report_type == "working_hours":
        rows = sorted(rows, key=lambda r: r["total_working_hours"], reverse=True)
    org = db.get(m.Organization, admin.organization_id)
    title = f"{report_type.replace('_', ' ').title()} Attendance Report"
    headers = ["Teacher", "Branch", "Present", "Absent", "Late", "Early",
               "Missing CO", "On Leave", "Working Hours", "Attendance %"]
    table = [[r["teacher_name"], r["branch_name"] or "-", r["present_days"], r["absent_days"],
              r["late_days"], r["early_departures"], r["missing_checkouts"],
              r["on_leave_days"], r["total_working_hours"], r["attendance_percentage"]]
             for r in rows]
    filename = f"attendance-{report_type}-{iso(start)}-to-{iso(end)}.{format}"
    if format == "xlsx":
        from openpyxl import Workbook
        wb = Workbook()
        ws = wb.active
        ws.title = "Attendance"
        ws.append([title])
        ws.append([org.name if org else "", f"{iso(start)} to {iso(end)}"])
        ws.append(headers)
        for row in table:
            ws.append(row)
        for col in ws.columns:
            ws.column_dimensions[col[0].column_letter].width = 16
        buf = io.BytesIO()
        wb.save(buf)
        return Response(
            content=buf.getvalue(),
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'})
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.units import mm
    from reportlab.platypus import SimpleDocTemplate, Spacer, Table, TableStyle, Paragraph
    from reportlab.lib.styles import getSampleStyleSheet
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=landscape(A4),
                            leftMargin=12 * mm, rightMargin=12 * mm,
                            topMargin=12 * mm, bottomMargin=12 * mm,
                            title=title)
    styles = getSampleStyleSheet()
    story = [Paragraph(title, styles["Title"]),
             Paragraph(f"{org.name if org else ''} &middot; {iso(start)} to {iso(end)}",
                       styles["Normal"]), Spacer(1, 6 * mm)]
    pdf_table = Table([headers] + [[str(c) for c in row] for row in table], repeatRows=1)
    pdf_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#42584B")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#B9C0AE")),
        ("FONTSIZE", (0, 0), (-1, -1), 9),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F2F3EC")]),
    ]))
    story.append(pdf_table)
    doc.build(story)
    return Response(content=buf.getvalue(), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})


# ---------------------------------------------- notifications/devices/audit
@app.get("/api/v1/notifications")
def list_notifications(user: m.User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(m.Notification).where(
        m.Notification.organization_id == user.organization_id,
        m.Notification.user_id == user.id)
        .order_by(m.Notification.id.desc()).limit(200)).all()
    return [notification_out(n) for n in rows]


@app.patch("/api/v1/notifications/{notification_id}/read")
def read_notification(notification_id: int, user: m.User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    n = db.scalar(select(m.Notification).where(
        m.Notification.id == notification_id,
        m.Notification.organization_id == user.organization_id,
        m.Notification.user_id == user.id))
    if not n:
        raise HTTPException(404, "Notification not found.")
    n.is_read = True
    db.commit()
    return notification_out(n)


@app.post("/api/v1/notifications/read-all")
def read_all_notifications(user: m.User = Depends(get_current_user),
                           db: Session = Depends(get_db)):
    for n in db.scalars(select(m.Notification).where(
            m.Notification.user_id == user.id,
            m.Notification.is_read.is_(False))).all():
        n.is_read = True
    db.commit()
    return {"detail": "All notifications marked as read."}


@app.post("/api/v1/notifications/announcement", status_code=201)
def announcement(payload: AnnouncementIn, admin: m.User = Depends(require_admin),
                 db: Session = Depends(get_db)):
    teachers = db.scalars(select(m.User).where(
        m.User.organization_id == admin.organization_id, m.User.role == "teacher",
        m.User.is_active.is_(True))).all()
    if payload.branch_id is not None:
        get_branch_or_404(db, admin.organization_id, payload.branch_id)
        teachers = [t for t in teachers
                    if teacher_branch(db, t) and teacher_branch(db, t).id == payload.branch_id]
    for teacher in teachers:
        notify(db, teacher, payload.title, payload.body, "announcement")
    audit(db, admin, "notification.announcement", "notification", None,
          {"title": payload.title, "recipients": len(teachers),
           "branch_id": payload.branch_id})
    db.commit()
    return {"detail": "Announcement sent.", "created": len(teachers),
            "created_count": len(teachers)}


@app.post("/api/v1/devices/register", status_code=201)
def register_device(payload: DeviceIn, user: m.User = Depends(get_current_user),
                    db: Session = Depends(get_db)):
    device = db.scalar(select(m.DeviceRegistration).where(
        m.DeviceRegistration.user_id == user.id,
        m.DeviceRegistration.device_id == payload.device_id))
    if device:
        device.platform = payload.platform
        device.fcm_token = payload.fcm_token
        device.device_name = payload.device_name
        device.updated_at = m.utcnow()
    else:
        device = m.DeviceRegistration(
            organization_id=user.organization_id, user_id=user.id,
            device_id=payload.device_id, platform=payload.platform,
            fcm_token=payload.fcm_token, device_name=payload.device_name)
        db.add(device)
    db.commit()
    return {"id": device.id, "device_id": device.device_id, "platform": device.platform,
            "device_name": device.device_name}


@app.get("/api/v1/audit-logs")
def list_audit_logs(action: str | None = None, limit: int = 100,
                    admin: m.User = Depends(require_admin), db: Session = Depends(get_db)):
    q = select(m.AuditLog).where(m.AuditLog.organization_id == admin.organization_id)
    if action:
        q = q.where(m.AuditLog.action == action)
    rows = db.scalars(q.order_by(m.AuditLog.id.desc()).limit(max(1, min(limit, 500)))).all()
    return [{"id": a.id, "action": a.action, "entity_type": a.entity_type,
             "entity_id": a.entity_id, "user_id": a.user_id,
             "user_name": user_name(db, a.user_id), "details": a.details or {},
             "created_at": iso(a.created_at)} for a in rows]


# Wrap FastAPI externally so CORS headers are present even on unhandled 500 errors.
# This prevents browser CORS errors from hiding backend exceptions.
app = CORSMiddleware(
    app=app,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
