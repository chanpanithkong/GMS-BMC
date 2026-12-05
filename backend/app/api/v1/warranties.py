from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Optional
import uuid
from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import CurrentUser, get_client_ip, require_permission, resolve_branch_id
from app.core.exceptions import bad_request, not_found
from app.models.crm import Appointment, Customer, Vehicle
from app.models.finance import Notification, NotificationLog
from app.models.warranty import MaintenanceSchedule, Warranty, WarrantyClaim
from app.models.workshop import WorkOrder, WorkOrderService
from app.schemas.common import ok
from app.services.common import get_system_settings, next_document_number, record_audit_log
from app.services.export_service import render_document_pdf

router = APIRouter(tags=["Warranty & After-Service (M15)"])


class WarrantyCreateRequest(BaseModel):
    work_order_id: Optional[uuid.UUID] = None
    vehicle_id: uuid.UUID
    customer_id: Optional[uuid.UUID] = None
    coverage_type: str = Field(default="WORKMANSHIP", pattern="^(WORKMANSHIP|PARTS|COMPREHENSIVE)$")
    coverage_notes: str = Field(..., min_length=3)
    warranty_days: int = Field(default=180, ge=1, le=3650)
    mileage_limit_km: int = Field(default=10000, ge=0)
    start_date: Optional[date] = None
    start_odometer_km: Optional[int] = Field(default=None, ge=0)


class VoidWarrantyRequest(BaseModel):
    reason: str = Field(..., min_length=5)


class WarrantyClaimCreateRequest(BaseModel):
    warranty_id: uuid.UUID
    mileage_at_claim: int = Field(..., ge=0)
    issue_description: str = Field(..., min_length=5)
    supplier_claim_ref: Optional[str] = None
    goodwill_override: bool = False


class ClaimDecisionRequest(BaseModel):
    reason: Optional[str] = None
    cost_usd: Optional[Decimal] = Field(default=None, ge=0)


class MaintenanceCreateRequest(BaseModel):
    vehicle_id: uuid.UUID
    service_name: str = Field(..., min_length=2, max_length=180)
    interval_km: int = Field(default=5000, ge=500)
    interval_months: int = Field(default=6, ge=1)
    due_date: date
    due_mileage_km: int = Field(..., ge=0)
    notes: Optional[str] = None


class MaintenanceBookRequest(BaseModel):
    scheduled_start: datetime
    bay_number: str = "BAY-01"


def _effective_status(w: Warranty) -> str:
    if w.status == "VOID":
        return "VOID"
    if w.end_date < date.today():
        return "EXPIRED"
    return "ACTIVE"


@router.get("/warranties")
async def list_warranties(
    request: Request,
    status: Optional[str] = None,
    q: Optional[str] = None,
    branch_id: Optional[uuid.UUID] = None,
    current_user: CurrentUser = Depends(require_permission("warranty", "view")),
    db: AsyncSession = Depends(get_db),
):
    active_branch = resolve_branch_id(request, branch_id)
    stmt = (
        select(Warranty)
        .options(selectinload(Warranty.vehicle), selectinload(Warranty.customer), selectinload(Warranty.claims))
        .order_by(Warranty.start_date.desc())
    )
    if active_branch:
        stmt = stmt.where(Warranty.branch_id == active_branch)
    rows = (await db.execute(stmt)).scalars().all()
    ql = (q or "").strip().lower()
    data = []
    for w in rows:
        eff = _effective_status(w)
        if status and eff != status.upper():
            continue
        plate = w.vehicle.license_plate if w.vehicle else ""
        cname = w.customer.name_en if w.customer else ""
        if ql and ql not in w.warranty_no.lower() and ql not in plate.lower() and ql not in cname.lower():
            continue
        data.append(
            {
                "id": str(w.id),
                "warranty_no": w.warranty_no,
                "work_order_id": str(w.work_order_id) if w.work_order_id else None,
                "vehicle_id": str(w.vehicle_id),
                "license_plate": plate,
                "vehicle_label": f"{w.vehicle.make} {w.vehicle.model}" if w.vehicle else "",
                "customer_id": str(w.customer_id),
                "customer_name": cname,
                "coverage_type": w.coverage_type,
                "coverage_notes": w.coverage_notes,
                "warranty_days": w.warranty_days,
                "start_date": w.start_date.isoformat(),
                "end_date": w.end_date.isoformat(),
                "start_odometer_km": w.start_odometer_km,
                "mileage_limit_km": w.mileage_limit_km,
                "max_odometer_km": w.start_odometer_km + w.mileage_limit_km,
                "status": eff,
                "claims_count": len(w.claims),
            }
        )
    return ok(data)


@router.post("/warranties", status_code=201)
async def create_warranty(
    payload: WarrantyCreateRequest,
    current_user: CurrentUser = Depends(require_permission("warranty", "create")),
    db: AsyncSession = Depends(get_db),
):
    veh = (await db.execute(select(Vehicle).where(Vehicle.id == payload.vehicle_id))).scalar_one_or_none()
    if not veh:
        raise not_found("Vehicle")
    cust_id = payload.customer_id or veh.customer_id
    start_dt = payload.start_date or date.today()
    end_dt = start_dt + timedelta(days=max(0, payload.warranty_days - 1))
    start_odo = payload.start_odometer_km if payload.start_odometer_km is not None else veh.current_odometer_km
    war_no = await next_document_number(db, "WAR")
    w = Warranty(
        warranty_no=war_no,
        work_order_id=payload.work_order_id,
        vehicle_id=veh.id,
        customer_id=cust_id,
        branch_id=current_user.branch_id,
        coverage_type=payload.coverage_type,
        coverage_notes=payload.coverage_notes,
        warranty_days=payload.warranty_days,
        start_date=start_dt,
        end_date=end_dt,
        start_odometer_km=start_odo,
        mileage_limit_km=payload.mileage_limit_km,
        status="ACTIVE",
        created_by=current_user.id,
    )
    db.add(w)
    await db.commit()
    return ok({"id": str(w.id), "warranty_no": war_no, "end_date": end_dt.isoformat(), "status": "ACTIVE"})


@router.get("/warranties/check")
async def check_warranty_coverage(
    q: str,
    current_user: CurrentUser = Depends(require_permission("warranty", "view")),
    db: AsyncSession = Depends(get_db),
):
    ql = q.strip().lower()
    stmt = (
        select(Warranty)
        .options(selectinload(Warranty.vehicle), selectinload(Warranty.customer))
        .order_by(Warranty.end_date.desc())
    )
    rows = (await db.execute(stmt)).scalars().all()
    matches = []
    for w in rows:
        plate = (w.vehicle.license_plate if w.vehicle else "").lower()
        vin = (w.vehicle.vin if w.vehicle and w.vehicle.vin else "").lower()
        if ql in w.warranty_no.lower() or ql in plate or (vin and ql in vin):
            matches.append(
                {
                    "id": str(w.id),
                    "warranty_no": w.warranty_no,
                    "license_plate": w.vehicle.license_plate if w.vehicle else "",
                    "customer_name": w.customer.name_en if w.customer else "",
                    "coverage_type": w.coverage_type,
                    "coverage_notes": w.coverage_notes,
                    "start_date": w.start_date.isoformat(),
                    "end_date": w.end_date.isoformat(),
                    "max_odometer_km": w.start_odometer_km + w.mileage_limit_km,
                    "status": _effective_status(w),
                }
            )
    return ok(matches)


@router.post("/warranties/{warranty_id}/void")
async def void_warranty(
    warranty_id: uuid.UUID,
    payload: VoidWarrantyRequest,
    current_user: CurrentUser = Depends(require_permission("warranty", "cancel")),
    db: AsyncSession = Depends(get_db),
):
    w = (await db.execute(select(Warranty).where(Warranty.id == warranty_id))).scalar_one_or_none()
    if not w:
        raise not_found("Warranty")
    w.status = "VOID"
    w.void_reason = payload.reason
    await db.commit()
    return ok({"id": str(w.id), "warranty_no": w.warranty_no, "status": "VOID"})


@router.post("/warranties/notify-expiring")
async def notify_expiring_warranties(
    current_user: CurrentUser = Depends(require_permission("warranty", "create")),
    db: AsyncSession = Depends(get_db),
):
    """FR-122: Dispatch customer and staff alerts for active warranties expiring within 30 days."""
    today = date.today()
    soon = today + timedelta(days=30)
    rows = (
        await db.execute(
            select(Warranty)
            .options(selectinload(Warranty.vehicle), selectinload(Warranty.customer))
            .where(Warranty.status == "ACTIVE", Warranty.end_date >= today, Warranty.end_date <= soon)
        )
    ).scalars().all()
    for w in rows:
        plate = w.vehicle.license_plate if w.vehicle else ""
        cname = w.customer.name_en if w.customer else "Customer"
        rcpt = (w.customer.telegram_chat_id or w.customer.phone_primary) if w.customer else "-"
        msg = f"Warranty {w.warranty_no} for {plate} expires on {w.end_date.isoformat()}."
        db.add(
            NotificationLog(
                event_key="WARRANTY_EXPIRING",
                channel="TELEGRAM" if (w.customer and w.customer.telegram_chat_id) else "SMS",
                recipient=rcpt,
                message_body=msg,
                status="QUEUED",
            )
        )
        db.add(
            Notification(
                user_id=current_user.id,
                severity="WARNING",
                title=f"Warranty Expiring: {w.warranty_no}",
                message=f"{cname} ({plate}) expires {w.end_date.isoformat()}",
                href="/warranty",
            )
        )
    await db.commit()
    return ok({"notified_count": len(rows)})


@router.get("/warranties/{warranty_id}/pdf")
async def download_warranty_certificate(
    warranty_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("warranty", "view")),
    db: AsyncSession = Depends(get_db),
):
    w = (
        await db.execute(
            select(Warranty).options(selectinload(Warranty.vehicle), selectinload(Warranty.customer)).where(Warranty.id == warranty_id)
        )
    ).scalar_one_or_none()
    if not w:
        raise not_found("Warranty")
    settings = await get_system_settings(db)
    eff = _effective_status(w)
    pdf_bytes = render_document_pdf(
        title="SERVICE & PARTS WARRANTY CERTIFICATE",
        subtitle=w.warranty_no,
        garage_name=settings.garage_name_en,
        garage_info=f"{settings.address} | Tel: {settings.phone}",
        meta_lines=[
            ("Customer", w.customer.name_en if w.customer else "-"),
            ("Vehicle", f"{w.vehicle.license_plate} ({w.vehicle.make} {w.vehicle.model})" if w.vehicle else "-"),
            ("Status", eff),
        ],
        headers=["Coverage Type", "Scope / Terms", "Valid Period", "Mileage Cap"],
        rows=[
            [
                w.coverage_type,
                w.coverage_notes,
                f"{w.start_date.isoformat()} to {w.end_date.isoformat()} ({w.warranty_days}d)",
                f"Up to {w.start_odometer_km + w.mileage_limit_km:,} km",
            ]
        ],
        totals=[("Start Odometer", f"{w.start_odometer_km:,} km"), ("Mileage Allowance", f"+{w.mileage_limit_km:,} km")],
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{w.warranty_no}.pdf"'},
    )


@router.get("/warranties/claims")
async def list_warranty_claims(
    status: Optional[str] = None,
    current_user: CurrentUser = Depends(require_permission("warranty", "view")),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(WarrantyClaim)
        .options(selectinload(WarrantyClaim.warranty), selectinload(WarrantyClaim.vehicle), selectinload(WarrantyClaim.customer))
        .order_by(WarrantyClaim.claim_date.desc())
    )
    if status:
        stmt = stmt.where(WarrantyClaim.status == status.upper())
    rows = (await db.execute(stmt)).scalars().all()
    return ok(
        [
            {
                "id": str(c.id),
                "claim_no": c.claim_no,
                "warranty_id": str(c.warranty_id),
                "warranty_no": c.warranty.warranty_no if c.warranty else "",
                "license_plate": c.vehicle.license_plate if c.vehicle else "",
                "customer_name": c.customer.name_en if c.customer else "",
                "claim_date": c.claim_date.isoformat(),
                "mileage_at_claim": c.mileage_at_claim,
                "issue_description": c.issue_description,
                "status": c.status,
                "claim_work_order_id": str(c.claim_work_order_id) if c.claim_work_order_id else None,
                "supplier_claim_ref": c.supplier_claim_ref,
                "cost_usd": float(c.cost_usd),
            }
            for c in rows
        ]
    )


@router.post("/warranties/claims", status_code=201)
async def submit_warranty_claim(
    payload: WarrantyClaimCreateRequest,
    current_user: CurrentUser = Depends(require_permission("warranty", "create")),
    db: AsyncSession = Depends(get_db),
):
    w = (await db.execute(select(Warranty).where(Warranty.id == payload.warranty_id))).scalar_one_or_none()
    if not w:
        raise not_found("Warranty")
    eff = _effective_status(w)
    today = date.today()
    max_odo = w.start_odometer_km + w.mileage_limit_km

    # BR-WAR-02: Validate period and mileage unless Garage Owner/Manager goodwill override
    is_override_role = current_user.role_code in ("SUPER_ADMIN", "GARAGE_OWNER", "GENERAL_MANAGER")
    if not (payload.goodwill_override and is_override_role):
        if eff != "ACTIVE":
            raise bad_request("ERR_WARRANTY_INVALID", f"Warranty {w.warranty_no} is {eff} and cannot be claimed")
        if w.mileage_limit_km > 0 and payload.mileage_at_claim > max_odo:
            raise bad_request(
                "ERR_WARRANTY_MILEAGE_EXCEEDED",
                f"Claim odometer {payload.mileage_at_claim:,} km exceeds warranty limit {max_odo:,} km",
            )

    claim_no = await next_document_number(db, "WC", pad=4)
    c = WarrantyClaim(
        claim_no=claim_no,
        warranty_id=w.id,
        vehicle_id=w.vehicle_id,
        customer_id=w.customer_id,
        claim_date=today,
        mileage_at_claim=payload.mileage_at_claim,
        issue_description=payload.issue_description,
        supplier_claim_ref=payload.supplier_claim_ref,
        status="OPEN",
        created_by=current_user.id,
    )
    db.add(c)
    await db.commit()
    return ok({"id": str(c.id), "claim_no": claim_no, "status": c.status})


@router.post("/warranties/claims/{claim_id}/approve")
async def approve_warranty_claim(
    claim_id: uuid.UUID,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("warranty", "approve")),
    db: AsyncSession = Depends(get_db),
):
    c = (await db.execute(select(WarrantyClaim).options(selectinload(WarrantyClaim.warranty)).where(WarrantyClaim.id == claim_id))).scalar_one_or_none()
    if not c:
        raise not_found("Warranty Claim")
    if c.status != "OPEN":
        raise bad_request("ERR_INVALID_STATE_TRANSITION", f"Claim is already {c.status}")

    # FR-121 & BR-WAR-02: Create a zero-price Work Order linked to the approved warranty claim
    settings = await get_system_settings(db)
    wo_no = await next_document_number(db, "WO")
    wo = WorkOrder(
        wo_number=wo_no,
        customer_id=c.customer_id,
        vehicle_id=c.vehicle_id,
        branch_id=current_user.branch_id,
        service_advisor_id=current_user.id,
        priority="HIGH",
        odometer_in_km=c.mileage_at_claim,
        customer_complaints=f"[WARRANTY CLAIM {c.claim_no}] {c.issue_description}",
        status="APPROVED",
        exchange_rate_khr=settings.exchange_rate_khr,
        created_by=current_user.id,
    )
    db.add(wo)
    await db.flush()
    db.add(
        WorkOrderService(
            work_order_id=wo.id,
            description_en=f"Warranty Rectification ({c.claim_no} / {c.warranty.warranty_no})",
            estimated_hours=Decimal("1.00"),
            unit_price_usd=Decimal("0.0000"),
            line_total_usd=Decimal("0.0000"),
            task_status="PENDING",
            created_by=current_user.id,
        )
    )

    c.status = "APPROVED"
    c.claim_work_order_id = wo.id
    c.reviewed_by = current_user.id
    c.reviewed_at = datetime.now(timezone.utc)

    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="APPROVE_WARRANTY_CLAIM",
        entity_type="WarrantyClaim",
        entity_id=str(c.id),
        new_values={"claim_no": c.claim_no, "zero_price_wo": wo_no},
    )
    await db.commit()
    return ok({"id": str(c.id), "status": c.status, "claim_wo_number": wo_no, "claim_work_order_id": str(wo.id)})


@router.post("/warranties/claims/{claim_id}/reject")
async def reject_warranty_claim(
    claim_id: uuid.UUID,
    payload: ClaimDecisionRequest,
    current_user: CurrentUser = Depends(require_permission("warranty", "approve")),
    db: AsyncSession = Depends(get_db),
):
    c = (await db.execute(select(WarrantyClaim).where(WarrantyClaim.id == claim_id))).scalar_one_or_none()
    if not c:
        raise not_found("Warranty Claim")
    if c.status != "OPEN":
        raise bad_request("ERR_INVALID_STATE_TRANSITION", f"Claim is already {c.status}")
    c.status = "REJECTED"
    c.rejection_reason = payload.reason or "Outside coverage criteria"
    c.reviewed_by = current_user.id
    c.reviewed_at = datetime.now(timezone.utc)
    await db.commit()
    return ok({"id": str(c.id), "status": c.status})


@router.post("/warranties/claims/{claim_id}/complete")
async def complete_warranty_claim(
    claim_id: uuid.UUID,
    payload: ClaimDecisionRequest,
    current_user: CurrentUser = Depends(require_permission("warranty", "update")),
    db: AsyncSession = Depends(get_db),
):
    c = (await db.execute(select(WarrantyClaim).where(WarrantyClaim.id == claim_id))).scalar_one_or_none()
    if not c:
        raise not_found("Warranty Claim")
    c.status = "COMPLETED"
    if payload.cost_usd is not None:
        c.cost_usd = payload.cost_usd
    await db.commit()
    return ok({"id": str(c.id), "status": c.status, "cost_usd": float(c.cost_usd)})


@router.get("/maintenance-schedules")
async def list_maintenance_schedules(
    due_only: bool = False,
    current_user: CurrentUser = Depends(require_permission("warranty", "view")),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(MaintenanceSchedule)
        .options(selectinload(MaintenanceSchedule.vehicle), selectinload(MaintenanceSchedule.customer))
        .order_by(MaintenanceSchedule.due_date.asc())
    )
    rows = (await db.execute(stmt)).scalars().all()
    today = date.today()
    cutoff = today + timedelta(days=14)
    data = []
    for m in rows:
        eff_status = m.status
        if eff_status == "UPCOMING" and (m.due_date <= cutoff or (m.vehicle and m.vehicle.current_odometer_km >= m.due_mileage_km - 500)):
            eff_status = "DUE"
        if due_only and eff_status not in ("DUE", "NOTIFIED"):
            continue
        data.append(
            {
                "id": str(m.id),
                "vehicle_id": str(m.vehicle_id),
                "license_plate": m.vehicle.license_plate if m.vehicle else "",
                "vehicle_label": f"{m.vehicle.make} {m.vehicle.model}" if m.vehicle else "",
                "current_odometer_km": m.vehicle.current_odometer_km if m.vehicle else 0,
                "customer_id": str(m.customer_id),
                "customer_name": m.customer.name_en if m.customer else "",
                "customer_phone": m.customer.phone_primary if m.customer else "",
                "service_name": m.service_name,
                "interval_km": m.interval_km,
                "interval_months": m.interval_months,
                "due_date": m.due_date.isoformat(),
                "due_mileage_km": m.due_mileage_km,
                "status": eff_status,
                "last_notified_at": m.last_notified_at.isoformat() if m.last_notified_at else None,
            }
        )
    return ok(data)


@router.post("/maintenance-schedules", status_code=201)
async def create_maintenance_schedule(
    payload: MaintenanceCreateRequest,
    current_user: CurrentUser = Depends(require_permission("warranty", "create")),
    db: AsyncSession = Depends(get_db),
):
    """FR-124: Create a manual preventive maintenance schedule for a vehicle."""
    veh = (await db.execute(select(Vehicle).where(Vehicle.id == payload.vehicle_id))).scalar_one_or_none()
    if not veh:
        raise not_found("Vehicle")
    m = MaintenanceSchedule(
        vehicle_id=veh.id,
        customer_id=veh.customer_id,
        service_name=payload.service_name,
        interval_km=payload.interval_km,
        interval_months=payload.interval_months,
        due_date=payload.due_date,
        due_mileage_km=payload.due_mileage_km,
        notes=payload.notes,
        status="UPCOMING",
        created_by=current_user.id,
    )
    db.add(m)
    await db.commit()
    return ok({"id": str(m.id), "service_name": m.service_name, "due_date": m.due_date.isoformat(), "status": m.status})


@router.post("/maintenance-schedules/{schedule_id}/notify")
async def notify_maintenance_due(
    schedule_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("warranty", "create")),
    db: AsyncSession = Depends(get_db),
):
    m = (
        await db.execute(
            select(MaintenanceSchedule)
            .options(selectinload(MaintenanceSchedule.vehicle), selectinload(MaintenanceSchedule.customer))
            .where(MaintenanceSchedule.id == schedule_id)
        )
    ).scalar_one_or_none()
    if not m:
        raise not_found("Maintenance Schedule")
    now = datetime.now(timezone.utc)
    m.status = "NOTIFIED"
    m.last_notified_at = now
    msg = f"Reminder sent to {m.customer.name_en} ({m.customer.phone_primary}): {m.service_name} due for {m.vehicle.license_plate} by {m.due_date.isoformat()} or {m.due_mileage_km:,} km."
    db.add(
        NotificationLog(
            event_key="MAINTENANCE_REMINDER",
            channel="TELEGRAM",
            recipient=m.customer.telegram_chat_id or m.customer.phone_primary,
            message_body=msg,
            status="SENT",
        )
    )
    db.add(
        Notification(
            user_id=current_user.id,
            severity="INFO",
            title="Maintenance Reminder Dispatched",
            message=msg,
            href="/warranty/maintenance",
        )
    )
    await db.commit()
    return ok({"id": str(m.id), "status": m.status})


@router.post("/maintenance-schedules/{schedule_id}/book", status_code=201)
async def book_appointment_from_maintenance(
    schedule_id: uuid.UUID,
    payload: MaintenanceBookRequest,
    current_user: CurrentUser = Depends(require_permission("appointments", "create")),
    db: AsyncSession = Depends(get_db),
):
    m = (await db.execute(select(MaintenanceSchedule).where(MaintenanceSchedule.id == schedule_id))).scalar_one_or_none()
    if not m:
        raise not_found("Maintenance Schedule")
    apt_no = await next_document_number(db, "APT")
    apt = Appointment(
        appointment_no=apt_no,
        customer_id=m.customer_id,
        vehicle_id=m.vehicle_id,
        service_advisor_id=current_user.id,
        branch_id=current_user.branch_id,
        bay_number=payload.bay_number,
        scheduled_start=payload.scheduled_start,
        scheduled_end=payload.scheduled_start + timedelta(hours=2),
        notes=f"Scheduled from maintenance reminder: {m.service_name}",
        status="CONFIRMED",
        created_by=current_user.id,
    )
    db.add(apt)
    await db.flush()
    m.status = "BOOKED"
    m.appointment_id = apt.id
    await db.commit()
    return ok({"schedule_id": str(m.id), "appointment_id": str(apt.id), "appointment_no": apt_no, "status": "BOOKED"})
