from datetime import datetime
from typing import Any, List, Optional
import uuid
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import CurrentUser, get_client_ip, require_permission
from app.core.exceptions import bad_request, conflict, not_found, unprocessable
from app.models.crm import Appointment, Customer, Vehicle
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
    start: Optional[datetime] = None,
    end: Optional[datetime] = None,
    advisor_id: Optional[uuid.UUID] = None,
    status: Optional[str] = None,
    current_user: CurrentUser = Depends(require_permission("appointments", "view")),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(Appointment)
        .options(selectinload(Appointment.customer), selectinload(Appointment.vehicle))
        .order_by(Appointment.scheduled_start.asc())
    )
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

    # FR-020 & AC-003: Check overlapping appointment for the same vehicle
    overlap_stmt = select(Appointment).where(
        Appointment.vehicle_id == payload.vehicle_id,
        Appointment.status.notin_(["CANCELLED", "NO_SHOW", "COMPLETED"]),
        and_(
            Appointment.scheduled_start < payload.scheduled_end,
            Appointment.scheduled_end > payload.scheduled_start,
        ),
    )
    if (await db.execute(overlap_stmt)).scalar_one_or_none():
        raise conflict("ERR_APPOINTMENT_CONFLICT", "Vehicle already has an overlapping appointment at this time")

    if payload.bay_number:
        bay_overlap = select(Appointment).where(
            Appointment.bay_number == payload.bay_number,
            Appointment.status.notin_(["CANCELLED", "NO_SHOW", "COMPLETED"]),
            and_(
                Appointment.scheduled_start < payload.scheduled_end,
                Appointment.scheduled_end > payload.scheduled_start,
            ),
        )
        if (await db.execute(bay_overlap)).scalar_one_or_none():
            raise conflict("ERR_BAY_CONFLICT", f"Bay {payload.bay_number} is already booked during this slot")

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

    for k, val in payload.model_dump(exclude_unset=True).items():
        setattr(apt, k, val)
    await db.commit()
    return ok({"id": str(apt.id), "status": apt.status, "updated": True})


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
