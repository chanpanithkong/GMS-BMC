from decimal import Decimal
from typing import Dict, Optional
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import CurrentUser, get_client_ip, require_permission
from app.models.auth import Branch
from app.models.finance import NotificationLog, NotificationTemplate
from app.schemas.common import ok
from app.services.common import get_system_settings, record_audit_log

router = APIRouter(tags=["System Settings & Notifications"])


class SettingsUpdateRequest(BaseModel):
    garage_name_en: Optional[str] = None
    garage_name_km: Optional[str] = None
    address: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    vat_tin: Optional[str] = None
    default_lang: Optional[str] = Field(default=None, pattern="^(en|km)$")
    exchange_rate_khr: Optional[Decimal] = Field(default=None, ge=3500, le=5000)
    vat_rate_pct: Optional[Decimal] = Field(default=None, ge=0, le=100)
    khr_rounding_step: Optional[int] = Field(default=None, ge=1, le=1000)
    express_lube_mode: Optional[bool] = None
    print_template_default: Optional[str] = Field(default=None, pattern="^(A4|80MM)$")
    backup_schedule_cron: Optional[str] = None
    number_prefixes: Optional[Dict[str, str]] = None


class TestNotifyRequest(BaseModel):
    event_key: str
    recipient: str
    channel: str = "TELEGRAM"
    message_body: str


@router.get("/settings")
async def get_settings_endpoint(
    current_user: CurrentUser = Depends(require_permission("dashboard", "view")),
    db: AsyncSession = Depends(get_db),
):
    s = await get_system_settings(db)
    return ok(
        {
            "garage_name_en": s.garage_name_en,
            "garage_name_km": s.garage_name_km,
            "logo_url": s.logo_url,
            "address": s.address,
            "phone": s.phone,
            "email": s.email,
            "vat_tin": s.vat_tin,
            "default_lang": s.default_lang,
            "primary_currency": s.primary_currency,
            "secondary_currency": s.secondary_currency,
            "exchange_rate_khr": float(s.exchange_rate_khr),
            "vat_rate_pct": float(s.vat_rate_pct),
            "khr_rounding_step": s.khr_rounding_step,
            "express_lube_mode": s.express_lube_mode,
            "print_template_default": s.print_template_default,
            "backup_schedule_cron": s.backup_schedule_cron,
            "number_prefixes": s.number_prefixes,
        }
    )


@router.patch("/settings")
async def update_settings_endpoint(
    payload: SettingsUpdateRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("settings", "update")),
    db: AsyncSession = Depends(get_db),
):
    s = await get_system_settings(db)
    old_rate = str(s.exchange_rate_khr)
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(s, k, v)
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="UPDATE",
        entity_type="SystemSetting",
        entity_id=str(s.id),
        old_values={"exchange_rate_khr": old_rate},
        new_values={"exchange_rate_khr": str(s.exchange_rate_khr)},
    )
    await db.commit()
    return ok({"updated": True, "exchange_rate_khr": float(s.exchange_rate_khr)})


@router.get("/branches")
async def list_branches(
    current_user: CurrentUser = Depends(require_permission("dashboard", "view")),
    db: AsyncSession = Depends(get_db),
):
    rows = (await db.execute(select(Branch).where(Branch.is_active == True))).scalars().all()
    return ok(
        [
            {
                "id": str(b.id),
                "code": b.code,
                "name_en": b.name_en,
                "name_km": b.name_km,
                "bay_count": b.bay_count,
                "phone": b.phone,
            }
            for b in rows
        ]
    )


@router.get("/notifications/templates")
async def list_notification_templates(
    current_user: CurrentUser = Depends(require_permission("settings", "view")),
    db: AsyncSession = Depends(get_db),
):
    rows = (await db.execute(select(NotificationTemplate))).scalars().all()
    return ok(
        [
            {
                "id": str(t.id),
                "event_key": t.event_key,
                "channel": t.channel,
                "template_en": t.template_en,
                "template_km": t.template_km,
                "is_active": t.is_active,
            }
            for t in rows
        ]
    )


@router.post("/notifications/send", status_code=201)
async def queue_notification(
    payload: TestNotifyRequest,
    current_user: CurrentUser = Depends(require_permission("settings", "update")),
    db: AsyncSession = Depends(get_db),
):
    log = NotificationLog(
        event_key=payload.event_key,
        channel=payload.channel,
        recipient=payload.recipient,
        message_body=payload.message_body,
        status="QUEUED",
    )
    db.add(log)
    await db.commit()
    return ok({"id": str(log.id), "status": log.status})
