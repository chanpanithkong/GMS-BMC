from datetime import date
from decimal import Decimal
from typing import Any, List, Optional
import uuid
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import CurrentUser, get_client_ip, require_permission
from app.core.exceptions import conflict, not_found, unprocessable
from app.core.security import hash_password, validate_password_strength
from app.models.auth import AuditLog, LoginHistory, Role, RolePermission, User
from app.schemas.common import ok
from app.services.common import next_document_number, record_audit_log

router = APIRouter(tags=["Users & Access Control"])


class UserCreateRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=50)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=128)
    full_name_en: str = Field(..., min_length=2, max_length=120)
    full_name_km: Optional[str] = None
    phone: str = Field(..., pattern=r"^(\+855|0)[1-9][0-9]{7,8}$")
    role_id: uuid.UUID
    branch_id: Optional[uuid.UUID] = None
    preferred_lang: str = Field(default="en", pattern="^(en|km)$")
    department: Optional[str] = None
    job_title: Optional[str] = None
    hourly_cost_usd: Decimal = Field(default=Decimal("0.00"), ge=0)
    specializations: List[str] = Field(default_factory=list)


class UserUpdateRequest(BaseModel):
    full_name_en: Optional[str] = None
    full_name_km: Optional[str] = None
    phone: Optional[str] = Field(default=None, pattern=r"^(\+855|0)[1-9][0-9]{7,8}$")
    role_id: Optional[uuid.UUID] = None
    branch_id: Optional[uuid.UUID] = None
    is_active: Optional[bool] = None
    department: Optional[str] = None
    job_title: Optional[str] = None
    hourly_cost_usd: Optional[Decimal] = Field(default=None, ge=0)
    specializations: Optional[List[str]] = None
    reset_password: Optional[str] = None


class PermissionItem(BaseModel):
    module: str
    can_view: bool = False
    can_create: bool = False
    can_update: bool = False
    can_delete: bool = False
    can_approve: bool = False
    can_cancel: bool = False
    can_export: bool = False
    can_manage: bool = False


class RolePermissionsUpdateRequest(BaseModel):
    permissions: List[PermissionItem]


@router.get("/users")
async def list_users(
    current_user: CurrentUser = Depends(require_permission("users", "view")),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(User).options(selectinload(User.role)).order_by(User.created_at.desc()))
    users = res.scalars().all()
    data = [
        {
            "id": str(u.id),
            "username": u.username,
            "email": u.email,
            "full_name_en": u.full_name_en,
            "full_name_km": u.full_name_km,
            "phone": u.phone,
            "role_id": str(u.role_id),
            "role_code": u.role.code if u.role else "",
            "role_name_en": u.role.name_en if u.role else "",
            "branch_id": str(u.branch_id) if u.branch_id else None,
            "preferred_lang": u.preferred_lang,
            "is_active": u.is_active,
            "employee_code": u.employee_code,
            "department": u.department,
            "job_title": u.job_title,
            "hourly_cost_usd": float(u.hourly_cost_usd),
            "specializations": u.specializations,
            "last_login_at": u.last_login_at.isoformat() if u.last_login_at else None,
        }
        for u in users
    ]
    return ok(data, total=len(data))


@router.post("/users", status_code=201)
async def create_user(
    payload: UserCreateRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("users", "create")),
    db: AsyncSession = Depends(get_db),
):
    pwd_err = validate_password_strength(payload.password)
    if pwd_err:
        raise unprocessable("ERR_VALIDATION_FAILED", pwd_err)

    existing = await db.execute(select(User).where((User.username == payload.username) | (User.email == payload.email)))
    if existing.scalar_one_or_none():
        raise conflict("ERR_DUPLICATE", "Username or email already exists")

    role_res = await db.execute(select(Role).where(Role.id == payload.role_id))
    role = role_res.scalar_one_or_none()
    if not role:
        raise not_found("Role")

    emp_code = await next_document_number(db, "EMP", with_year=False, pad=3)
    user = User(
        username=payload.username,
        email=payload.email,
        password_hash=hash_password(payload.password),
        full_name_en=payload.full_name_en,
        full_name_km=payload.full_name_km,
        phone=payload.phone,
        role_id=payload.role_id,
        branch_id=payload.branch_id,
        preferred_lang=payload.preferred_lang,
        employee_code=emp_code,
        department=payload.department,
        job_title=payload.job_title,
        hourly_cost_usd=payload.hourly_cost_usd,
        specializations=payload.specializations,
        hire_date=date.today(),
        created_by=current_user.id,
    )
    db.add(user)
    await db.flush()
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="CREATE",
        entity_type="User",
        entity_id=str(user.id),
        new_values={"username": user.username, "role_code": role.code},
    )
    await db.commit()
    return ok({"id": str(user.id), "username": user.username, "employee_code": user.employee_code})


@router.patch("/users/{user_id}")
async def update_user(
    user_id: uuid.UUID,
    payload: UserUpdateRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("users", "update")),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(User).where(User.id == user_id))
    user = res.scalar_one_or_none()
    if not user:
        raise not_found("User")

    old_snap = {"is_active": user.is_active, "role_id": str(user.role_id), "full_name_en": user.full_name_en}
    if payload.reset_password:
        pwd_err = validate_password_strength(payload.reset_password)
        if pwd_err:
            raise unprocessable("ERR_VALIDATION_FAILED", pwd_err)
        user.password_hash = hash_password(payload.reset_password)

    for field in ["full_name_en", "full_name_km", "phone", "role_id", "branch_id", "is_active", "department", "job_title", "hourly_cost_usd", "specializations"]:
        val = getattr(payload, field)
        if val is not None:
            setattr(user, field, val)

    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="UPDATE",
        entity_type="User",
        entity_id=str(user.id),
        old_values=old_snap,
        new_values={"is_active": user.is_active, "role_id": str(user.role_id), "full_name_en": user.full_name_en},
    )
    await db.commit()
    return ok({"id": str(user.id), "updated": True})


@router.get("/roles")
async def list_roles(
    current_user: CurrentUser = Depends(require_permission("users", "view")),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(Role).options(selectinload(Role.permissions)).order_by(Role.code))
    roles = res.scalars().all()
    return ok(
        [
            {
                "id": str(r.id),
                "code": r.code,
                "name_en": r.name_en,
                "name_km": r.name_km,
                "description": r.description,
                "permissions": [
                    {
                        "module": p.module,
                        "can_view": p.can_view,
                        "can_create": p.can_create,
                        "can_update": p.can_update,
                        "can_delete": p.can_delete,
                        "can_approve": p.can_approve,
                        "can_cancel": p.can_cancel,
                        "can_export": p.can_export,
                        "can_manage": p.can_manage,
                    }
                    for p in r.permissions
                ],
            }
            for r in roles
        ]
    )


@router.patch("/roles/{role_id}/permissions")
async def update_role_permissions(
    role_id: uuid.UUID,
    payload: RolePermissionsUpdateRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("roles", "manage")),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(Role).options(selectinload(Role.permissions)).where(Role.id == role_id))
    role = res.scalar_one_or_none()
    if not role:
        raise not_found("Role")

    existing_map = {p.module: p for p in role.permissions}
    for item in payload.permissions:
        if item.module in existing_map:
            p = existing_map[item.module]
            p.can_view = item.can_view
            p.can_create = item.can_create
            p.can_update = item.can_update
            p.can_delete = item.can_delete
            p.can_approve = item.can_approve
            p.can_cancel = item.can_cancel
            p.can_export = item.can_export
            p.can_manage = item.can_manage
        else:
            db.add(RolePermission(role_id=role.id, **item.model_dump()))

    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="UPDATE",
        entity_type="RolePermissions",
        entity_id=str(role.id),
        new_values={"role_code": role.code, "modules_updated": len(payload.permissions)},
    )
    await db.commit()
    return ok({"role_id": str(role.id), "updated": True})


@router.get("/audit-logs")
async def list_audit_logs(
    entity_type: Optional[str] = None,
    limit: int = 100,
    current_user: CurrentUser = Depends(require_permission("settings", "view")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(AuditLog).order_by(AuditLog.created_at.desc()).limit(min(limit, 500))
    if entity_type:
        stmt = stmt.where(AuditLog.entity_type == entity_type)
    res = await db.execute(stmt)
    logs = res.scalars().all()
    return ok(
        [
            {
                "id": str(l.id),
                "user_id": str(l.user_id) if l.user_id else None,
                "role_code": l.role_code,
                "client_ip": l.client_ip,
                "endpoint": l.endpoint,
                "action": l.action,
                "entity_type": l.entity_type,
                "entity_id": l.entity_id,
                "old_values": l.old_values,
                "new_values": l.new_values,
                "reason": l.reason,
                "created_at": l.created_at.isoformat(),
            }
            for l in logs
        ]
    )


@router.get("/login-history")
async def list_login_history(
    limit: int = 100,
    current_user: CurrentUser = Depends(require_permission("settings", "view")),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(LoginHistory).order_by(LoginHistory.created_at.desc()).limit(min(limit, 500)))
    items = res.scalars().all()
    return ok(
        [
            {
                "id": str(i.id),
                "username_attempted": i.username_attempted,
                "ip_address": i.ip_address,
                "success": i.success,
                "failure_reason": i.failure_reason,
                "created_at": i.created_at.isoformat(),
            }
            for i in items
        ]
    )
