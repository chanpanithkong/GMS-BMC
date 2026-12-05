from datetime import datetime, timedelta
from typing import Any, List, Optional
import uuid
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import CurrentUser, get_client_ip, require_permission, resolve_branch_id
from app.core.exceptions import bad_request, conflict, not_found, unprocessable
from app.models.crm import Appointment, Customer, Vehicle
from app.models.finance import NotificationLog
from app.models.workshop import VehicleInspection, WorkOrder
from app.schemas.common import ok
from app.services.common import get_system_settings, next_document_number, record_audit_log

router = APIRouter(prefix="/appointments", tags=["Appointments"])


class AppointmentCreateRequest(BaseModel):
    customer_id: uuid.UUID
    vehicle_id: uuid.UUID
    service_advisor_id: Optional[uuid.UUID] = None
    branch_id: Optional[uuid.UUID] = None
    bay_number: Optional[str] = None
    scheduled_start: datetime
    scheduled_end: datetime
    requested_services: List[Any] = Field(default_factory=list)
    notes: Optional[str] = None


class AppointmentUpdateRequest(BaseModel):
    service_advisor_id: Optional[uuid.UUID] = None
    bay_number: Optional[str] = None
    scheduled_start: Optional[datetime] = None
    scheduled_end: Optional[datetime] = None
    requested_services: Optional[List[Any]] = None
    notes: Optional[str] = None
    status: Optional[str] = None


class CheckInRequest(BaseModel):
    target_type: str = Field(..., pattern="^(INSPECTION|WORK_ORDER)$")
    odometer_km: Optional[int] = Field(default=None, ge=0)
    customer_complaints: Optional[str] = None


class CancelRequest(BaseModel):
    cancellation_reason: str = Field(..., min_length=5)


@router.get("")
async def list_appointments(
    request: Request,
    start: Optional[datetime] = None,
    end: Optional[datetime] = None,
    advisor_id: Optional[uuid.UUID] = None,
    status: Optional[str] = None,
    branch_id: Optional[uuid.UUID] = None,
    current_user: CurrentUser = Depends(require_permission("appointments", "view")),
    db: AsyncSession = Depends(get_db),
):
    active_branch = resolve_branch_id(request, branch_id)
    stmt = (
        select(Appointment)
        .options(selectinload(Appointment.customer), selectinload(Appointment.vehicle))
        .order_by(Appointment.scheduled_start.asc())
    )
    if active_branch:
        stmt = stmt.where(Appointment.branch_id == active_branch)
    if start:
        stmt = stmt.where(Appointment.scheduled_start >= start)
    if end:
        stmt = stmt.where(Appointment.scheduled_end <= end)
    if advisor_id:
        stmt = stmt.where(Appointment.service_advisor_id == advisor_id)
    if status:
        stmt = stmt.where(Appointment.status == status.upper())

    apts = (await db.execute(stmt)).scalars().all()
    return ok(
        [
            {
                "id": str(a.id),
                "appointment_no": a.appointment_no,
                "customer_id": str(a.customer_id),
                "customer_name": a.customer.name_en if a.customer else "",
                "customer_phone": a.customer.phone_primary if a.customer else "",
                "vehicle_id": str(a.vehicle_id),
                "license_plate": a.vehicle.license_plate if a.vehicle else "",
                "vehicle_label": f"{a.vehicle.make} {a.vehicle.model}" if a.vehicle else "",
                "service_advisor_id": str(a.service_advisor_id) if a.service_advisor_id else None,
                "bay_number": a.bay_number,
                "scheduled_start": a.scheduled_start.isoformat(),
                "scheduled_end": a.scheduled_end.isoformat(),
                "requested_services": a.requested_services,
                "notes": a.notes,
                "status": a.status,
                "cancellation_reason": a.cancellation_reason,
            }
            for a in apts
        ]
    )


async def _suggest_free_slots(
    db: AsyncSession,
    base_start: datetime,
    duration: timedelta,
    vehicle_id: uuid.UUID,
    bay_number: Optional[str],
    limit: int = 3,
) -> List[dict[str, str]]:
    """FR-029: Find next non-overlapping appointment slots."""
    suggestions: List[dict[str, str]] = []
    probe = base_start.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    for _ in range(48):
        if 8 <= probe.hour < 17:
            probe_end = probe + duration
            cond = [
                Appointment.status.notin_(["CANCELLED", "NO_SHOW", "COMPLETED"]),
                Appointment.scheduled_start < probe_end,
                Appointment.scheduled_end > probe,
            ]
            if bay_number:
                cond.append(or_(Appointment.vehicle_id == vehicle_id, Appointment.bay_number == bay_number))
            else:
                cond.append(Appointment.vehicle_id == vehicle_id)
            busy = (await db.execute(select(Appointment.id).where(and_(*cond)))).first()
            if not busy:
                suggestions.append({"start": probe.isoformat(), "end": probe_end.isoformat()})
                if len(suggestions) >= limit:
                    break
        probe += timedelta(hours=1)
    return suggestions


@router.get("/suggestions")
async def get_slot_suggestions(
    scheduled_start: datetime,
    duration_minutes: int = 60,
    vehicle_id: Optional[uuid.UUID] = None,
    bay_number: Optional[str] = None,
    current_user: CurrentUser = Depends(require_permission("appointments", "view")),
    db: AsyncSession = Depends(get_db),
):
    dummy_veh = vehicle_id or uuid.UUID("00000000-0000-0000-0000-000000000000")
    slots = await _suggest_free_slots(db, scheduled_start, timedelta(minutes=max(30, duration_minutes)), dummy_veh, bay_number)
    return ok(slots)


async def _ensure_no_conflicts(
    db: AsyncSession,
    *,
    vehicle_id: uuid.UUID,
    bay_number: Optional[str],
    scheduled_start: datetime,
    scheduled_end: datetime,
    exclude_appointment_id: Optional[uuid.UUID] = None,
) -> None:
    """FR-029 / FR-034: Prevent overlapping bookings on the same vehicle or bay."""
    duration = scheduled_end - scheduled_start
    veh_conds = [
        Appointment.vehicle_id == vehicle_id,
        Appointment.status.notin_(["CANCELLED", "NO_SHOW", "COMPLETED"]),
        and_(Appointment.scheduled_start < scheduled_end, Appointment.scheduled_end > scheduled_start),
    ]
    if exclude_appointment_id:
        veh_conds.append(Appointment.id != exclude_appointment_id)
    if (await db.execute(select(Appointment.id).where(*veh_conds))).scalar_one_or_none():
        slots = await _suggest_free_slots(db, scheduled_start, duration, vehicle_id, bay_number)
        hint = ", ".join(s["start"][:16].replace("T", " ") for s in slots)
        raise conflict("ERR_APPOINTMENT_CONFLICT", f"Vehicle already has an overlapping appointment. Next free slots: {hint}")

    if bay_number:
        bay_conds = [
            Appointment.bay_number == bay_number,
            Appointment.status.notin_(["CANCELLED", "NO_SHOW", "COMPLETED"]),
            and_(Appointment.scheduled_start < scheduled_end, Appointment.scheduled_end > scheduled_start),
        ]
        if exclude_appointment_id:
            bay_conds.append(Appointment.id != exclude_appointment_id)
        if (await db.execute(select(Appointment.id).where(*bay_conds))).scalar_one_or_none():
            slots = await _suggest_free_slots(db, scheduled_start, duration, vehicle_id, bay_number)
            hint = ", ".join(s["start"][:16].replace("T", " ") for s in slots)
            raise conflict("ERR_BAY_CONFLICT", f"Bay {bay_number} is already booked. Next free slots: {hint}")


@router.post("", status_code=201)
async def create_appointment(
    payload: AppointmentCreateRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("appointments", "create")),
    db: AsyncSession = Depends(get_db),
):
    if payload.scheduled_end <= payload.scheduled_start:
        raise unprocessable("ERR_VALIDATION_FAILED", "scheduled_end must be strictly after scheduled_start (VAL-006)")

    cust = (await db.execute(select(Customer).where(Customer.id == payload.customer_id))).scalar_one_or_none()
    veh = (await db.execute(select(Vehicle).where(Vehicle.id == payload.vehicle_id))).scalar_one_or_none()
    if not cust or not veh:
        raise not_found("Customer or Vehicle")

    await _ensure_no_conflicts(
        db,
        vehicle_id=payload.vehicle_id,
        bay_number=payload.bay_number,
        scheduled_start=payload.scheduled_start,
        scheduled_end=payload.scheduled_end,
    )

    apt_no = await next_document_number(db, "APT")
    apt = Appointment(
        appointment_no=apt_no,
        **payload.model_dump(),
        status="SCHEDULED",
        created_by=current_user.id,
    )
    db.add(apt)
    await db.flush()
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="CREATE",
        entity_type="Appointment",
        entity_id=str(apt.id),
        new_values={"appointment_no": apt_no, "vehicle_id": str(payload.vehicle_id)},
    )
    await db.commit()
    return ok({"id": str(apt.id), "appointment_no": apt.appointment_no, "status": apt.status})


@router.patch("/{appointment_id}")
async def update_appointment(
    appointment_id: uuid.UUID,
    payload: AppointmentUpdateRequest,
    current_user: CurrentUser = Depends(require_permission("appointments", "update")),
    db: AsyncSession = Depends(get_db),
):
    apt = (await db.execute(select(Appointment).where(Appointment.id == appointment_id))).scalar_one_or_none()
    if not apt:
        raise not_found("Appointment")

    start = payload.scheduled_start or apt.scheduled_start
    end = payload.scheduled_end or apt.scheduled_end
    if end <= start:
        raise unprocessable("ERR_VALIDATION_FAILED", "scheduled_end must be after scheduled_start")

    target_bay = payload.bay_number if payload.bay_number is not None else apt.bay_number
    next_status = (payload.status or apt.status).upper()
    if next_status not in ("CANCELLED", "NO_SHOW", "COMPLETED") and (
        payload.scheduled_start is not None or payload.scheduled_end is not None or payload.bay_number is not None
    ):
        await _ensure_no_conflicts(
            db,
            vehicle_id=apt.vehicle_id,
            bay_number=target_bay,
            scheduled_start=start,
            scheduled_end=end,
            exclude_appointment_id=apt.id,
        )

    for k, val in payload.model_dump(exclude_unset=True).items():
        setattr(apt, k, val)
    await db.commit()
    return ok(
        {
            "id": str(apt.id),
            "status": apt.status,
            "bay_number": apt.bay_number,
            "scheduled_start": apt.scheduled_start.isoformat(),
            "scheduled_end": apt.scheduled_end.isoformat(),
            "updated": True,
        }
    )


@router.post("/{appointment_id}/confirm")
async def confirm_appointment(
    appointment_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("appointments", "update")),
    db: AsyncSession = Depends(get_db),
):
    """FR-030: Confirm appointment & queue confirmation notification."""
    apt = (
        await db.execute(
            select(Appointment).options(selectinload(Appointment.customer)).where(Appointment.id == appointment_id)
        )
    ).scalar_one_or_none()
    if not apt:
        raise not_found("Appointment")
    if apt.status in ("CANCELLED", "NO_SHOW", "COMPLETED"):
        raise bad_request("ERR_INVALID_STATE_TRANSITION", f"Cannot confirm a {apt.status} appointment")
    apt.status = "CONFIRMED"
    cust = apt.customer
    ch = "TELEGRAM" if (cust and cust.telegram_chat_id) else "SMS"
    rcpt = (cust.telegram_chat_id or cust.phone_primary) if cust else "-"
    db.add(
        NotificationLog(
            event_key="APPOINTMENT_CONFIRMED",
            channel=ch,
            recipient=rcpt,
            message_body=f"Appointment {apt.appointment_no} confirmed for {apt.scheduled_start.strftime('%Y-%m-%d %H:%M')} ({apt.bay_number or 'Bay TBA'}).",
            status="QUEUED",
        )
    )
    await db.commit()
    return ok({"id": str(apt.id), "appointment_no": apt.appointment_no, "status": apt.status})


@router.post("/{appointment_id}/reminder")
async def send_appointment_reminder(
    appointment_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("appointments", "update")),
    db: AsyncSession = Depends(get_db),
):
    """FR-035: Queue customer reminder notification ahead of scheduled appointment."""
    apt = (
        await db.execute(
            select(Appointment).options(selectinload(Appointment.customer)).where(Appointment.id == appointment_id)
        )
    ).scalar_one_or_none()
    if not apt:
        raise not_found("Appointment")
    cust = apt.customer
    ch = "TELEGRAM" if (cust and cust.telegram_chat_id) else "SMS"
    rcpt = (cust.telegram_chat_id or cust.phone_primary) if cust else "-"
    log = NotificationLog(
        event_key="APPOINTMENT_REMINDER",
        channel=ch,
        recipient=rcpt,
        message_body=f"Reminder: Your vehicle service appointment {apt.appointment_no} is scheduled at {apt.scheduled_start.strftime('%Y-%m-%d %H:%M')}.",
        status="QUEUED",
    )
    db.add(log)
    await db.commit()
    return ok({"id": str(log.id), "appointment_no": apt.appointment_no, "status": "QUEUED"})


@router.post("/{appointment_id}/cancel")
async def cancel_appointment(
    appointment_id: uuid.UUID,
    payload: CancelRequest,
    current_user: CurrentUser = Depends(require_permission("appointments", "cancel")),
    db: AsyncSession = Depends(get_db),
):
    apt = (await db.execute(select(Appointment).where(Appointment.id == appointment_id))).scalar_one_or_none()
    if not apt:
        raise not_found("Appointment")
    apt.status = "CANCELLED"
    apt.cancellation_reason = payload.cancellation_reason
    await db.commit()
    return ok({"id": str(apt.id), "status": apt.status})


@router.post("/{appointment_id}/noshow")
async def mark_appointment_noshow(
    appointment_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("appointments", "update")),
    db: AsyncSession = Depends(get_db),
):
    """FR-033: Mark overdue un-checked-in appointment as No Show."""
    apt = (await db.execute(select(Appointment).where(Appointment.id == appointment_id))).scalar_one_or_none()
    if not apt:
        raise not_found("Appointment")
    apt.status = "NO_SHOW"
    await db.commit()
    return ok({"id": str(apt.id), "status": apt.status})


@router.post("/{appointment_id}/check-in", status_code=201)
async def check_in_appointment(
    appointment_id: uuid.UUID,
    payload: CheckInRequest,
    current_user: CurrentUser = Depends(require_permission("appointments", "update")),
    db: AsyncSession = Depends(get_db),
):
    apt = (await db.execute(select(Appointment).options(selectinload(Appointment.vehicle)).where(Appointment.id == appointment_id))).scalar_one_or_none()
    if not apt:
        raise not_found("Appointment")
    if apt.status in ("CANCELLED", "NO_SHOW"):
        raise bad_request("ERR_INVALID_STATE_TRANSITION", f"Cannot check in a {apt.status} appointment")

    odo = payload.odometer_km if payload.odometer_km is not None else apt.vehicle.current_odometer_km
    apt.status = "CHECKED_IN"

    if payload.target_type == "INSPECTION":
        ins_no = await next_document_number(db, "INS")
        ins = VehicleInspection(
            inspection_no=ins_no,
            vehicle_id=apt.vehicle_id,
            customer_id=apt.customer_id,
            appointment_id=apt.id,
            inspector_id=current_user.id,
            odometer_km=odo,
            fuel_level="HALF",
            checklist_results={
                "exterior_body": "PASS",
                "glass_lights": "PASS",
                "tires_brakes": "PASS",
                "engine_fluids": "PASS",
                "battery": "PASS",
                "interior_ac": "PASS",
                "dashboard_warnings": "PASS",
            },
            created_by=current_user.id,
        )
        db.add(ins)
        await db.commit()
        return ok({"created_type": "INSPECTION", "created_id": str(ins.id), "document_no": ins.inspection_no})

    settings = await get_system_settings(db)
    wo_no = await next_document_number(db, "WO")
    wo = WorkOrder(
        wo_number=wo_no,
        customer_id=apt.customer_id,
        vehicle_id=apt.vehicle_id,
        appointment_id=apt.id,
        branch_id=apt.branch_id,
        service_advisor_id=apt.service_advisor_id or current_user.id,
        bay_number=apt.bay_number,
        odometer_in_km=odo,
        customer_complaints=payload.customer_complaints or apt.notes or "Scheduled service check-in",
        status="DRAFT",
        exchange_rate_khr=settings.exchange_rate_khr,
        created_by=current_user.id,
    )
    db.add(wo)
    await db.commit()
    return ok({"created_type": "WORK_ORDER", "created_id": str(wo.id), "document_no": wo.wo_number})
