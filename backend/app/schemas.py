from typing import Any, Optional

from pydantic import BaseModel, Field


class LoginIn(BaseModel):
    organization_code: str
    email: str
    password: str


class RefreshIn(BaseModel):
    refresh_token: str


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=6)


class ResetRequestIn(BaseModel):
    organization_code: str
    email: str


class ResetConfirmIn(BaseModel):
    token: str
    new_password: str = Field(min_length=6)


class RegisterOrgIn(BaseModel):
    school_name: str
    admin_name: str
    admin_email: str
    admin_password: str = Field(min_length=6)
    phone: Optional[str] = None


class OrganizationPatch(BaseModel):
    name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    address: Optional[str] = None
    timezone: Optional[str] = None
    notification_settings: Optional[dict] = None
    is_active: Optional[bool] = None


class BranchIn(BaseModel):
    name: str
    address: Optional[str] = None
    latitude: float
    longitude: float
    geofence_radius_m: float = 100
    reporting_time: str = "08:00"
    closing_time: str = "14:00"
    grace_period_minutes: int = 5
    break_duration_minutes: int = 30
    working_days: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4])
    late_after_minutes: Optional[int] = None


class BranchPatch(BaseModel):
    name: Optional[str] = None
    address: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    geofence_radius_m: Optional[float] = None
    reporting_time: Optional[str] = None
    closing_time: Optional[str] = None
    grace_period_minutes: Optional[int] = None
    break_duration_minutes: Optional[int] = None
    working_days: Optional[list[int]] = None
    late_after_minutes: Optional[int] = None
    is_active: Optional[bool] = None


class TeacherIn(BaseModel):
    full_name: str
    email: str
    phone: Optional[str] = None
    branch_id: int
    password: str = Field(min_length=6)
    employee_code: Optional[str] = None
    reporting_time: Optional[str] = None
    closing_time: Optional[str] = None


class TeacherPatch(BaseModel):
    full_name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    branch_id: Optional[int] = None
    employee_code: Optional[str] = None
    reporting_time: Optional[str] = None
    closing_time: Optional[str] = None
    is_active: Optional[bool] = None


class TransferIn(BaseModel):
    branch_id: int


class ResetPasswordIn(BaseModel):
    new_password: str = Field(min_length=6)


class HolidayIn(BaseModel):
    branch_id: Optional[int] = None
    date: str
    name: str


class QRGenerateIn(BaseModel):
    action: str


class ScanIn(BaseModel):
    qr_token: str
    latitude: float
    longitude: float
    accuracy_m: float
    client_event_id: str
    device_id: Optional[str] = None
    wifi_ssid: Optional[str] = None
    scanned_at: Optional[str] = None


class SyncIn(BaseModel):
    events: list[ScanIn]


class CorrectionIn(BaseModel):
    check_in: Optional[str] = None
    check_out: Optional[str] = None
    status: Optional[str] = None
    reason: str


class LeaveReviewIn(BaseModel):
    status: str
    admin_comment: Optional[str] = None


class AnnouncementIn(BaseModel):
    title: str
    body: str
    branch_id: Optional[int] = None


class DeviceIn(BaseModel):
    device_id: str
    platform: str = "unknown"
    fcm_token: Optional[str] = None
    device_name: Optional[str] = None
