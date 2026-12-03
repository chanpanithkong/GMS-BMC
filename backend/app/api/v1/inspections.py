from typing import Any, Dict, List, Optional
import uuid
from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import CurrentUser, require_permission
from app.core.exceptions import forbidden, not_found, unprocessable
from app.models.crm import Vehicle
from app.models.workshop import InspectionTemplate, VehicleInspection, WorkOrder
from app.schemas.common import ok
from app.services.common import get_system_settings, next_document_number
from app.services.export_service import render_document_pdf

router = APIRouter(prefix="/inspections", tags=["Vehicle Inspections (MPVI)"])


class InspectionCreateRequest(BaseModel):
    vehicle_id: uuid.UUID
    appointment_id: Optional[uuid.UUID] = None
    odometer_km: int = Field(..., ge=0)
    odometer_override: bool = False
    odometer_override_note: Optional[str] = None
    fuel_level: str = Field(default="HALF", pattern="^(EMPTY|QUARTER|HALF|THREE_QUARTER|FULL)$")
    checklist_results: Dict[str, str] = Field(default_factory=dict)
    damage_notes: Optional[str] = None
    photos: List[Dict[str, Any]] = Field(default_factory=list)
    customer_approved: bool = False
    signature_url: Optional[str] = None


class InspectionApproveRequest(BaseModel):
    signature_url: Optional[str] = None


@router.get("")
async def list_inspections(
    q: Optional[str] = None,
    approved: Optional[bool] = None,
    current_user: CurrentUser = Depends(require_permission("inspections", "view")),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(VehicleInspection)
        .options(selectinload(VehicleInspection.vehicle), selectinload(VehicleInspection.customer))
        .order_by(VehicleInspection.created_at.desc())
    )
    if approved is not None:
        stmt = stmt.where(VehicleInspection.customer_approved == approved)
    items = (await db.execute(stmt)).scalars().all()
    data = []
    for ins in items:
        plate = ins.vehicle.license_plate if ins.vehicle else ""
        if q and q.strip().lower() not in (ins.inspection_no.lower() + " " + plate.lower()):
            continue
        vals = list((ins.checklist_results or {}).values())
        data.append(
            {
                "id": str(ins.id),
                "inspection_no": ins.inspection_no,
                "vehicle_id": str(ins.vehicle_id),
                "license_plate": plate,
                "vehicle_label": f"{ins.vehicle.make} {ins.vehicle.model}" if ins.vehicle else "",
                "customer_id": str(ins.customer_id),
                "customer_name": ins.customer.name_en if ins.customer else "",
                "odometer_km": ins.odometer_km,
                "fuel_level": ins.fuel_level,
                "checklist_results": ins.checklist_results,
                "counts": {
                    "pass": sum(1 for v in vals if v == "PASS"),
                    "attention": sum(1 for v in vals if v == "ATTENTION"),
                    "fail": sum(1 for v in vals if v == "FAIL"),
                },
                "damage_notes": ins.damage_notes,
                "photos": ins.photos,
                "customer_approved": ins.customer_approved,
                "created_at": ins.created_at.isoformat(),
            }
        )
    return ok(data)


@router.post("", status_code=201)
async def create_inspection(
    payload: InspectionCreateRequest,
    current_user: CurrentUser = Depends(require_permission("inspections", "create")),
    db: AsyncSession = Depends(get_db),
):
    veh = (await db.execute(select(Vehicle).where(Vehicle.id == payload.vehicle_id))).scalar_one_or_none()
    if not veh:
        raise not_found("Vehicle")

    # BR-015 & AC-004: Odometer monotonicity validation
    if payload.odometer_km < veh.current_odometer_km:
        if not payload.odometer_override:
            raise unprocessable(
                "ERR_ODOMETER_REGRESSION",
                f"Entered odometer ({payload.odometer_km} km) is lower than previous verified reading ({veh.current_odometer_km} km) (BR-015)",
            )
        if not current_user.has_permission("inspections", "approve") or not payload.odometer_override_note:
            raise forbidden("Odometer override requires Supervisor/Advisor approval permission and an override note")

    ins_no = await next_document_number(db, "INS")
    ins = VehicleInspection(
        inspection_no=ins_no,
        vehicle_id=veh.id,
        customer_id=veh.customer_id,
        appointment_id=payload.appointment_id,
        inspector_id=current_user.id,
        odometer_km=payload.odometer_km,
        odometer_override=payload.odometer_override,
        odometer_override_note=payload.odometer_override_note,
        fuel_level=payload.fuel_level,
        checklist_results=payload.checklist_results,
        damage_notes=payload.damage_notes,
        photos=payload.photos,
        customer_approved=payload.customer_approved,
        signature_url=payload.signature_url,
        created_by=current_user.id,
    )
    veh.current_odometer_km = payload.odometer_km
    db.add(ins)
    await db.commit()
    return ok({"id": str(ins.id), "inspection_no": ins.inspection_no, "odometer_km": ins.odometer_km})


@router.post("/{inspection_id}/approve")
async def approve_inspection(
    inspection_id: uuid.UUID,
    payload: InspectionApproveRequest,
    current_user: CurrentUser = Depends(require_permission("inspections", "update")),
    db: AsyncSession = Depends(get_db),
):
    ins = (await db.execute(select(VehicleInspection).where(VehicleInspection.id == inspection_id))).scalar_one_or_none()
    if not ins:
        raise not_found("Inspection")
    ins.customer_approved = True
    if payload.signature_url:
        ins.signature_url = payload.signature_url
    await db.commit()
    return ok({"id": str(ins.id), "customer_approved": True})


@router.get("/{inspection_id}/pdf")
async def download_inspection_pdf(
    inspection_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("inspections", "view")),
    db: AsyncSession = Depends(get_db),
):
    ins = (
        await db.execute(
            select(VehicleInspection)
            .options(selectinload(VehicleInspection.vehicle), selectinload(VehicleInspection.customer))
            .where(VehicleInspection.id == inspection_id)
        )
    ).scalar_one_or_none()
    if not ins:
        raise not_found("Inspection")
    settings = await get_system_settings(db)

    rows = [[k.replace("_", " ").title(), v] for k, v in (ins.checklist_results or {}).items()]
    if not rows:
        rows = [["General Walk-around", "PASS"]]
    pdf_bytes = render_document_pdf(
        title="VEHICLE CHECK-IN INSPECTION (MPVI)",
        subtitle=ins.inspection_no,
        garage_name=settings.garage_name_en,
        garage_info=f"{settings.address} | Tel: {settings.phone}",
        meta_lines=[
            ("Customer", ins.customer.name_en if ins.customer else "-"),
            ("Vehicle", f"{ins.vehicle.make} {ins.vehicle.model} ({ins.vehicle.license_plate})" if ins.vehicle else "-"),
            ("Odometer", f"{ins.odometer_km:,} km | Fuel: {ins.fuel_level}"),
            ("Damage Notes", ins.damage_notes or "None reported"),
            ("Customer Sign-Off", "Approved" if ins.customer_approved else "Pending"),
        ],
        headers=["Inspection Checkpoint", "Condition Grade"],
        rows=rows,
        totals=[("Photos Captured", str(len(ins.photos or [])))],
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{ins.inspection_no}.pdf"'},
    )


@router.get("/templates/list")
async def list_inspection_templates(
    current_user: CurrentUser = Depends(require_permission("inspections", "view")),
    db: AsyncSession = Depends(get_db),
):
    rows = (await db.execute(select(InspectionTemplate).where(InspectionTemplate.is_active == True))).scalars().all()
    return ok(
        [
            {"id": str(t.id), "code": t.code, "name_en": t.name_en, "name_km": t.name_km, "sections": t.sections, "is_default": t.is_default}
            for t in rows
        ]
    )


class InspectionTemplateCreateRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=30)
    name_en: str = Field(..., min_length=2, max_length=100)
    name_km: Optional[str] = None
    sections: List[str] = Field(default_factory=list)
    is_default: bool = False


@router.post("/templates", status_code=201)
async def create_inspection_template(
    payload: InspectionTemplateCreateRequest,
    current_user: CurrentUser = Depends(require_permission("inspections", "create")),
    db: AsyncSession = Depends(get_db),
):
    tpl = InspectionTemplate(**payload.model_dump())
    db.add(tpl)
    await db.commit()
    return ok({"id": str(tpl.id), "code": tpl.code, "name_en": tpl.name_en})


@router.post("/{inspection_id}/convert-to-wo", status_code=201)
async def convert_inspection_to_work_order(
    inspection_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("work_orders", "create")),
    db: AsyncSession = Depends(get_db),
):
    """FR-041: Convert an inspection into a Draft Work Order."""
    ins = (await db.execute(select(VehicleInspection).where(VehicleInspection.id == inspection_id))).scalar_one_or_none()
    if not ins:
        raise not_found("Inspection")
    settings = await get_system_settings(db)
    findings = [k.replace("_", " ").title() for k, v in (ins.checklist_results or {}).items() if v in ("FAIL", "ATTENTION", "URGENT")]
    complaints = ins.damage_notes or (", ".join(findings) if findings else f"Inspection follow-up ({ins.inspection_no})")
    wo_no = await next_document_number(db, "WO")
    wo = WorkOrder(
        wo_number=wo_no,
        customer_id=ins.customer_id,
        vehicle_id=ins.vehicle_id,
        appointment_id=ins.appointment_id,
        inspection_id=ins.id,
        branch_id=current_user.branch_id,
        service_advisor_id=current_user.id,
        odometer_in_km=ins.odometer_km,
        customer_complaints=complaints,
        status="DRAFT",
        exchange_rate_khr=settings.exchange_rate_khr,
        created_by=current_user.id,
    )
    db.add(wo)
    await db.commit()
    return ok({"work_order_id": str(wo.id), "wo_number": wo_no})
