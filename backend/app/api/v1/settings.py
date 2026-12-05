from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import csv
import io
import json
import os
from typing import Dict, Optional
import uuid
from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db
from app.core.deps import CurrentUser, get_client_ip, require_permission
from app.core.exceptions import conflict, forbidden, not_found
from app.models.auth import Attachment, AuditLog, BackgroundJobRun, Branch, DocumentSequence, TaxCode, Tenant, User
from app.models.crm import Customer, Vehicle
from app.models.finance import Invoice, Notification, NotificationLog, NotificationTemplate
from app.models.inventory import SparePart
from app.models.warranty import MaintenanceSchedule, Warranty
from app.models.workshop import WorkOrder
from app.schemas.common import ok
from app.services.common import get_system_settings, next_document_number, record_audit_log
from app.services.housekeeping_service import run_housekeeping_cycle
from app.services.messaging_service import gateway_health_summary

router = APIRouter(tags=["System Settings & Notifications"])


class TaxCodeCreateRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=20)
    name_en: str = Field(..., min_length=2, max_length=100)
    name_km: Optional[str] = None
    rate_pct: Decimal = Field(..., ge=0, le=100)
    is_inclusive: bool = False


class BranchCreateRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=20)
    name_en: str = Field(..., min_length=2, max_length=120)
    name_km: Optional[str] = None
    address: Optional[str] = None
    phone: Optional[str] = None
    bay_count: int = Field(default=6, ge=1, le=50)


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
    print_template_default: Optional[str] = Field(default=None, pattern="^(A4|A5|80MM)$")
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


@router.post("/branches", status_code=201)
async def create_branch(
    payload: BranchCreateRequest,
    current_user: CurrentUser = Depends(require_permission("settings", "update")),
    db: AsyncSession = Depends(get_db),
):
    b = Branch(**payload.model_dump())
    db.add(b)
    await db.commit()
    return ok({"id": str(b.id), "code": b.code, "name_en": b.name_en})


@router.get("/tax-codes")
async def list_tax_codes(
    current_user: CurrentUser = Depends(require_permission("settings", "view")),
    db: AsyncSession = Depends(get_db),
):
    rows = (await db.execute(select(TaxCode).order_by(TaxCode.code.asc()))).scalars().all()
    return ok(
        [
            {"id": str(t.id), "code": t.code, "name_en": t.name_en, "name_km": t.name_km, "rate_pct": float(t.rate_pct), "is_inclusive": t.is_inclusive, "is_active": t.is_active}
            for t in rows
        ]
    )


@router.post("/tax-codes", status_code=201)
async def create_tax_code(
    payload: TaxCodeCreateRequest,
    current_user: CurrentUser = Depends(require_permission("settings", "update")),
    db: AsyncSession = Depends(get_db),
):
    t = TaxCode(**payload.model_dump())
    db.add(t)
    await db.commit()
    return ok({"id": str(t.id), "code": t.code, "rate_pct": float(t.rate_pct)})


@router.get("/system/health")
async def get_system_health_and_sequences(
    request: Request,
    current_user: CurrentUser = Depends(require_permission("settings", "view")),
    db: AsyncSession = Depends(get_db),
):
    """FR-143 / FR-145 / FR-146: System database health, integrations, background jobs & numbering counters."""
    await db.execute(select(1))
    cfg = get_settings()
    counts = {
        "customers": int((await db.execute(select(func.count(Customer.id)))).scalar() or 0),
        "vehicles": int((await db.execute(select(func.count(Vehicle.id)))).scalar() or 0),
        "work_orders": int((await db.execute(select(func.count(WorkOrder.id)))).scalar() or 0),
        "invoices": int((await db.execute(select(func.count(Invoice.id)))).scalar() or 0),
        "spare_parts": int((await db.execute(select(func.count(SparePart.id)))).scalar() or 0),
        "attachments": int((await db.execute(select(func.count(Attachment.id)))).scalar() or 0),
        "audit_logs": int((await db.execute(select(func.count(AuditLog.id)))).scalar() or 0),
    }
    seqs = (await db.execute(select(DocumentSequence).order_by(DocumentSequence.year.desc(), DocumentSequence.doc_type.asc()))).scalars().all()
    jobs = (await db.execute(select(BackgroundJobRun).order_by(BackgroundJobRun.ran_at.desc()).limit(15))).scalars().all()
    s = await get_system_settings(db)
    backup_files = []
    backup_dir = "/backups"
    if os.path.isdir(backup_dir):
        backup_files = sorted([f for f in os.listdir(backup_dir) if f.endswith(".gz") or f.endswith(".sql")], reverse=True)
    worker_active = bool(getattr(request.app.state, "scheduler_active", False))
    integrations = [
        {"key": "POSTGRESQL", "name": "PostgreSQL Database", "status": "CONNECTED", "endpoint": "postgres:5432"},
        {"key": "MINIO", "name": "MinIO S3 Object Storage", "status": "CONFIGURED" if cfg.MINIO_ENDPOINT else "LOCAL_FALLBACK", "endpoint": cfg.MINIO_ENDPOINT or cfg.UPLOAD_DIR},
        {
            "key": "PG_BACKUP",
            "name": "Scheduled pg_dump Backup",
            "status": "CONFIGURED" if backup_files else "SCHEDULED",
            "endpoint": backup_files[0] if backup_files else f"daily ({s.backup_schedule_cron})",
        },
        *gateway_health_summary(),
        {
            "key": "WORKER",
            "name": "Background Cron Worker",
            "status": "CONFIGURED" if worker_active else "ON_DEMAND",
            "endpoint": f"every {cfg.HOUSEKEEPING_INTERVAL_SECONDS}s",
        },
    ]
    return ok(
        {
            "database": "healthy",
            "worker_active": worker_active,
            "worker_interval_seconds": cfg.HOUSEKEEPING_INTERVAL_SECONDS,
            "counts": counts,
            "number_prefixes": s.number_prefixes,
            "sequences": [{"id": str(sq.id), "doc_type": sq.doc_type, "year": sq.year, "last_number": sq.last_number} for sq in seqs],
            "integrations": integrations,
            "jobs": [{"id": str(j.id), "job_name": j.job_name, "status": j.status, "summary": j.summary, "ran_at": j.ran_at.isoformat()} for j in jobs],
        }
    )


class SequenceUpdateRequest(BaseModel):
    last_number: int = Field(..., ge=0)


@router.patch("/system/sequences/{seq_id}")
async def update_sequence_counter(
    seq_id: uuid.UUID,
    payload: SequenceUpdateRequest,
    current_user: CurrentUser = Depends(require_permission("settings", "manage")),
    db: AsyncSession = Depends(get_db),
):
    sq = (await db.execute(select(DocumentSequence).where(DocumentSequence.id == seq_id))).scalar_one_or_none()
    if not sq:
        raise not_found("DocumentSequence")
    sq.last_number = payload.last_number
    await db.commit()
    return ok({"id": str(sq.id), "doc_type": sq.doc_type, "last_number": sq.last_number})


@router.post("/system/jobs/run")
async def run_background_maintenance_jobs(
    current_user: CurrentUser = Depends(require_permission("settings", "manage")),
    db: AsyncSession = Depends(get_db),
):
    """FR-146 / FR-102 / FR-124 / FR-035: Execute housekeeping cycle immediately."""
    res = await run_housekeeping_cycle(db)
    return ok(res)


@router.get("/system/backup/export")
async def export_system_backup(
    current_user: CurrentUser = Depends(require_permission("settings", "manage")),
    db: AsyncSession = Depends(get_db),
):
    """FR-143: On-demand JSON data snapshot export for backup/archival."""
    s = await get_system_settings(db)
    custs = (await db.execute(select(Customer))).scalars().all()
    vehs = (await db.execute(select(Vehicle))).scalars().all()
    parts = (await db.execute(select(SparePart))).scalars().all()
    payload = {
        "garage": s.garage_name_en,
        "vat_tin": s.vat_tin,
        "exchange_rate_khr": float(s.exchange_rate_khr),
        "customers": [{"code": c.customer_code, "name_en": c.name_en, "phone": c.phone_primary} for c in custs],
        "vehicles": [{"plate": v.license_plate, "make": v.make, "model": v.model, "odometer_km": v.current_odometer_km} for v in vehs],
        "spare_parts": [{"sku": p.sku, "name_en": p.name_en, "selling_price_usd": float(p.selling_price_usd)} for p in parts],
    }
    raw = json.dumps(payload, indent=2, ensure_ascii=False).encode("utf-8")
    return Response(
        content=raw,
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="gms-backup-snapshot.json"'},
    )


class CsvImportRequest(BaseModel):
    entity_type: str = Field(..., pattern="^(CUSTOMERS|SPARE_PARTS)$")
    csv_text: str = Field(..., min_length=5)


@router.post("/system/import/csv")
async def import_csv_records(
    payload: CsvImportRequest,
    current_user: CurrentUser = Depends(require_permission("settings", "manage")),
    db: AsyncSession = Depends(get_db),
):
    """FR-144: Bulk CSV import for Customers or Spare Parts."""
    reader = csv.DictReader(io.StringIO(payload.csv_text.strip()))
    created = 0
    skipped = 0
    if payload.entity_type == "CUSTOMERS":
        for row in reader:
            name = (row.get("name_en") or "").strip()
            phone = (row.get("phone_primary") or row.get("phone") or "").strip()
            if not name or not phone:
                skipped += 1
                continue
            dup = (await db.execute(select(Customer).where(Customer.phone_primary == phone))).scalar_one_or_none()
            if dup:
                skipped += 1
                continue
            code = await next_document_number(db, "CUST")
            db.add(
                Customer(
                    customer_code=code,
                    customer_type=(row.get("customer_type") or "INDIVIDUAL").upper(),
                    name_en=name,
                    name_km=(row.get("name_km") or None),
                    phone_primary=phone,
                    email=(row.get("email") or None),
                    created_by=current_user.id,
                )
            )
            created += 1
    else:
        for row in reader:
            sku = (row.get("sku") or "").strip().upper()
            name = (row.get("name_en") or "").strip()
            if not sku or not name:
                skipped += 1
                continue
            dup = (await db.execute(select(SparePart).where(SparePart.sku == sku))).scalar_one_or_none()
            if dup:
                skipped += 1
                continue
            db.add(
                SparePart(
                    sku=sku,
                    name_en=name,
                    category=(row.get("category") or "General Parts").strip(),
                    uom=(row.get("uom") or "PCS").upper(),
                    wac_cost_usd=Decimal(str(row.get("wac_cost_usd") or "0")),
                    selling_price_usd=Decimal(str(row.get("selling_price_usd") or "0")),
                    created_by=current_user.id,
                )
            )
            created += 1
    await db.commit()
    return ok({"entity_type": payload.entity_type, "created": created, "skipped": skipped})


class TenantCreateRequest(BaseModel):
    tenant_code: str = Field(..., min_length=3, max_length=30)
    name: str = Field(..., min_length=2, max_length=150)
    plan_tier: str = Field(default="PRO", pattern="^(STARTER|PRO|ENTERPRISE)$")
    status: str = Field(default="ACTIVE", pattern="^(ACTIVE|SUSPENDED|TRIAL)$")
    max_branches: int = Field(default=5, ge=1, le=500)
    max_users: int = Field(default=50, ge=1, le=5000)
    contact_email: Optional[str] = None
    domain: Optional[str] = None
    notes: Optional[str] = None


class TenantUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=150)
    plan_tier: Optional[str] = Field(default=None, pattern="^(STARTER|PRO|ENTERPRISE)$")
    status: Optional[str] = Field(default=None, pattern="^(ACTIVE|SUSPENDED|TRIAL)$")
    max_branches: Optional[int] = Field(default=None, ge=1, le=500)
    max_users: Optional[int] = Field(default=None, ge=1, le=5000)
    contact_email: Optional[str] = None
    domain: Optional[str] = None
    notes: Optional[str] = None


def _ensure_platform_admin(user: CurrentUser) -> None:
    if user.role_code not in ("SUPER_ADMIN", "GARAGE_OWNER"):
        raise forbidden("Multi-tenant platform admin requires Super Admin or Garage Owner role")


@router.get("/tenants")
async def list_tenants(
    current_user: CurrentUser = Depends(require_permission("settings", "manage")),
    db: AsyncSession = Depends(get_db),
):
    """FR-147 / UI-ADM-05: List platform tenants and licensed branch/user utilization."""
    _ensure_platform_admin(current_user)
    rows = (await db.execute(select(Tenant).order_by(Tenant.created_at.asc()))).scalars().all()
    total_branches = int((await db.execute(select(func.count(Branch.id)))).scalar() or 0)
    total_users = int((await db.execute(select(func.count(User.id)))).scalar() or 0)
    return ok(
        [
            {
                "id": str(t.id),
                "tenant_code": t.tenant_code,
                "name": t.name,
                "plan_tier": t.plan_tier,
                "status": t.status,
                "max_branches": t.max_branches,
                "max_users": t.max_users,
                "active_branches": total_branches if i == 0 else 0,
                "active_users": total_users if i == 0 else 0,
                "contact_email": t.contact_email,
                "domain": t.domain,
                "notes": t.notes,
                "created_at": t.created_at.isoformat(),
            }
            for i, t in enumerate(rows)
        ]
    )


@router.post("/tenants", status_code=201)
async def create_tenant(
    payload: TenantCreateRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("settings", "manage")),
    db: AsyncSession = Depends(get_db),
):
    """FR-147: Provision a new tenant workspace & quota allocation."""
    _ensure_platform_admin(current_user)
    code = payload.tenant_code.strip().upper()
    dup = (await db.execute(select(Tenant).where(Tenant.tenant_code == code))).scalar_one_or_none()
    if dup:
        raise conflict("ERR_DUPLICATE", f"Tenant code '{code}' already exists")
    t = Tenant(**{**payload.model_dump(), "tenant_code": code})
    db.add(t)
    await db.flush()
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="CREATE",
        entity_type="Tenant",
        entity_id=str(t.id),
        new_values={"tenant_code": t.tenant_code, "plan_tier": t.plan_tier},
    )
    await db.commit()
    return ok({"id": str(t.id), "tenant_code": t.tenant_code, "plan_tier": t.plan_tier, "status": t.status})


@router.patch("/tenants/{tenant_id}")
async def update_tenant(
    tenant_id: uuid.UUID,
    payload: TenantUpdateRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("settings", "manage")),
    db: AsyncSession = Depends(get_db),
):
    """FR-147: Suspend, reactivate, or adjust plan & quotas for a platform tenant."""
    _ensure_platform_admin(current_user)
    t = (await db.execute(select(Tenant).where(Tenant.id == tenant_id))).scalar_one_or_none()
    if not t:
        raise not_found("Tenant")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(t, k, v)
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="UPDATE",
        entity_type="Tenant",
        entity_id=str(t.id),
        new_values=payload.model_dump(exclude_unset=True),
    )
    await db.commit()
    return ok({"id": str(t.id), "tenant_code": t.tenant_code, "status": t.status, "plan_tier": t.plan_tier})
