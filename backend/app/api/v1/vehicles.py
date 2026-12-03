import re
from typing import List, Optional
import uuid
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import CurrentUser, get_client_ip, require_permission
from app.core.exceptions import conflict, not_found, unprocessable
from app.models.crm import Customer, Vehicle, VehicleMake, VehicleModel, VehicleOwnershipTransfer
from app.models.workshop import VehicleInspection, WorkOrder
from app.schemas.common import ok
from app.services.common import record_audit_log

router = APIRouter(prefix="/vehicles", tags=["Vehicles"])


class VehicleCreateRequest(BaseModel):
    customer_id: uuid.UUID
    license_plate: str = Field(..., min_length=4, max_length=20)
    vin: Optional[str] = None
    vin_classic_override: bool = False
    engine_number: Optional[str] = None
    make: str = Field(..., min_length=1, max_length=60)
    model: str = Field(..., min_length=1, max_length=60)
    trim: Optional[str] = None
    manufacture_year: Optional[int] = Field(default=None, ge=1950, le=2030)
    vehicle_type: str = Field(default="SEDAN", pattern="^(SEDAN|SUV|PICKUP|VAN|TRUCK|EV|HYBRID)$")
    fuel_type: str = Field(default="PETROL", pattern="^(PETROL|DIESEL|HYBRID|ELECTRIC)$")
    transmission: str = Field(default="AUTOMATIC", pattern="^(AUTOMATIC|MANUAL|CVT|DCT)$")
    color: Optional[str] = None
    current_odometer_km: int = Field(default=0, ge=0)
    photo_urls: List[str] = Field(default_factory=list)

    @field_validator("license_plate")
    @classmethod
    def normalize_plate(cls, v: str) -> str:
        cleaned = v.strip().upper()
        if len(cleaned) < 4 or len(cleaned) > 20:
            raise ValueError("License plate must be 4-20 characters")
        return cleaned


class VehicleUpdateRequest(BaseModel):
    license_plate: Optional[str] = None
    vin: Optional[str] = None
    engine_number: Optional[str] = None
    make: Optional[str] = None
    model: Optional[str] = None
    trim: Optional[str] = None
    manufacture_year: Optional[int] = None
    vehicle_type: Optional[str] = None
    fuel_type: Optional[str] = None
    transmission: Optional[str] = None
    color: Optional[str] = None
    current_odometer_km: Optional[int] = Field(default=None, ge=0)
    photo_urls: Optional[List[str]] = None


class VehicleTransferRequest(BaseModel):
    new_customer_id: uuid.UUID
    transfer_notes: Optional[str] = None


def _validate_vin(vin: Optional[str], override: bool) -> Optional[str]:
    if not vin:
        return None
    v = vin.strip().upper()
    if not override and not re.match(r"^[A-HJ-NPR-Z0-9]{17}$", v):
        raise unprocessable(
            "ERR_VALIDATION_FAILED",
            "VIN must be 17 alphanumeric characters excluding I, O, Q (ISO 3779)",
        )
    return v


@router.get("")
async def list_vehicles(
    q: Optional[str] = None,
    make: Optional[str] = None,
    fuel_type: Optional[str] = None,
    vehicle_type: Optional[str] = None,
    customer_id: Optional[uuid.UUID] = None,
    current_user: CurrentUser = Depends(require_permission("vehicles", "view")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Vehicle).options(selectinload(Vehicle.customer)).order_by(Vehicle.created_at.desc())
    if customer_id:
        stmt = stmt.where(Vehicle.customer_id == customer_id)
    if make:
        stmt = stmt.where(Vehicle.make.ilike(f"%{make}%"))
    if fuel_type:
        stmt = stmt.where(Vehicle.fuel_type == fuel_type.upper())
    if vehicle_type:
        stmt = stmt.where(Vehicle.vehicle_type == vehicle_type.upper())
    if q:
        like = f"%{q.strip()}%"
        cust_subq = select(Customer.id).where(Customer.name_en.ilike(like))
        stmt = stmt.where(
            or_(
                Vehicle.license_plate.ilike(like),
                Vehicle.vin.ilike(like),
                Vehicle.make.ilike(like),
                Vehicle.model.ilike(like),
                Vehicle.customer_id.in_(cust_subq),
            )
        )

    vehicles = (await db.execute(stmt)).scalars().all()
    data = [
        {
            "id": str(v.id),
            "customer_id": str(v.customer_id),
            "owner_name_en": v.customer.name_en if v.customer else "",
            "owner_phone": v.customer.phone_primary if v.customer else "",
            "license_plate": v.license_plate,
            "vin": v.vin,
            "engine_number": v.engine_number,
            "make": v.make,
            "model": v.model,
            "trim": v.trim,
            "manufacture_year": v.manufacture_year,
            "vehicle_type": v.vehicle_type,
            "fuel_type": v.fuel_type,
            "transmission": v.transmission,
            "color": v.color,
            "current_odometer_km": v.current_odometer_km,
            "photo_urls": v.photo_urls,
        }
        for v in vehicles
    ]
    return ok(data, total=len(data))


@router.post("", status_code=201)
async def create_vehicle(
    payload: VehicleCreateRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("vehicles", "create")),
    db: AsyncSession = Depends(get_db),
):
    # BR-001: Mandatory Customer ID
    cust = (await db.execute(select(Customer).where(Customer.id == payload.customer_id, Customer.is_active == True))).scalar_one_or_none()
    if not cust:
        raise unprocessable("ERR_VALIDATION_FAILED", "Valid active customer_id is mandatory (BR-001)")

    clean_vin = _validate_vin(payload.vin, payload.vin_classic_override)
    dup = (await db.execute(select(Vehicle).where(Vehicle.license_plate == payload.license_plate))).scalar_one_or_none()
    if dup:
        raise conflict("ERR_DUPLICATE_PLATE", f"License plate {payload.license_plate} is already registered")

    if clean_vin:
        dup_vin = (await db.execute(select(Vehicle).where(Vehicle.vin == clean_vin))).scalar_one_or_none()
        if dup_vin:
            raise conflict("ERR_DUPLICATE_VIN", f"VIN {clean_vin} is already registered")

    v = Vehicle(
        customer_id=payload.customer_id,
        license_plate=payload.license_plate,
        vin=clean_vin,
        engine_number=payload.engine_number,
        make=payload.make,
        model=payload.model,
        trim=payload.trim,
        manufacture_year=payload.manufacture_year,
        vehicle_type=payload.vehicle_type,
        fuel_type=payload.fuel_type,
        transmission=payload.transmission,
        color=payload.color,
        current_odometer_km=payload.current_odometer_km,
        photo_urls=payload.photo_urls,
        created_by=current_user.id,
    )
    db.add(v)
    await db.flush()
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="CREATE",
        entity_type="Vehicle",
        entity_id=str(v.id),
        new_values={"license_plate": v.license_plate, "customer_id": str(v.customer_id)},
    )
    await db.commit()
    return ok({"id": str(v.id), "license_plate": v.license_plate, "customer_id": str(v.customer_id)})


@router.get("/{vehicle_id}/history")
async def get_vehicle_history(
    vehicle_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("vehicles", "view")),
    db: AsyncSession = Depends(get_db),
):
    v = (await db.execute(select(Vehicle).options(selectinload(Vehicle.customer)).where(Vehicle.id == vehicle_id))).scalar_one_or_none()
    if not v:
        raise not_found("Vehicle")

    wos = (
        await db.execute(
            select(WorkOrder)
            .options(selectinload(WorkOrder.services), selectinload(WorkOrder.parts))
            .where(WorkOrder.vehicle_id == v.id)
            .order_by(WorkOrder.created_at.desc())
        )
    ).scalars().all()
    transfers = (
        await db.execute(
            select(VehicleOwnershipTransfer)
            .where(VehicleOwnershipTransfer.vehicle_id == v.id)
            .order_by(VehicleOwnershipTransfer.transferred_at.desc())
        )
    ).scalars().all()
    inspections = (
        await db.execute(
            select(VehicleInspection)
            .where(VehicleInspection.vehicle_id == v.id)
            .order_by(VehicleInspection.created_at.desc())
        )
    ).scalars().all()
    mileage_history = sorted(
        [{"source": "WO", "ref": w.wo_number, "km": w.odometer_in_km, "date": w.created_at.isoformat()} for w in wos]
        + [{"source": "INSP", "ref": i.inspection_no, "km": i.odometer_km, "date": i.created_at.isoformat()} for i in inspections]
        + ([{"source": "CURRENT", "ref": v.license_plate, "km": v.current_odometer_km, "date": v.updated_at.isoformat()}] if v.updated_at else []),
        key=lambda x: x["date"],
    )

    return ok(
        {
            "vehicle": {
                "id": str(v.id),
                "license_plate": v.license_plate,
                "vin": v.vin,
                "make": v.make,
                "model": v.model,
                "manufacture_year": v.manufacture_year,
                "current_odometer_km": v.current_odometer_km,
                "owner_name_en": v.customer.name_en if v.customer else "",
                "photo_urls": v.photo_urls,
            },
            "work_orders": [
                {
                    "id": str(w.id),
                    "wo_number": w.wo_number,
                    "status": w.status,
                    "odometer_in_km": w.odometer_in_km,
                    "odometer_out_km": w.odometer_out_km,
                    "customer_complaints": w.customer_complaints,
                    "diagnostic_notes": w.diagnostic_notes,
                    "created_at": w.created_at.isoformat(),
                    "services": [s.description_en for s in w.services],
                    "parts": [{"name": p.description_en, "qty": float(p.issued_qty or p.requested_qty)} for p in w.parts],
                }
                for w in wos
            ],
            "inspections": [
                {
                    "id": str(i.id),
                    "inspection_no": i.inspection_no,
                    "odometer_km": i.odometer_km,
                    "fuel_level": i.fuel_level,
                    "customer_approved": i.customer_approved,
                    "damage_notes": i.damage_notes,
                    "created_at": i.created_at.isoformat(),
                }
                for i in inspections
            ],
            "mileage_history": mileage_history,
            "ownership_transfers": [
                {
                    "from_customer_id": str(t.from_customer_id),
                    "to_customer_id": str(t.to_customer_id),
                    "transfer_notes": t.transfer_notes,
                    "transferred_at": t.transferred_at.isoformat(),
                }
                for t in transfers
            ],
        }
    )


@router.post("/{vehicle_id}/transfer")
async def transfer_vehicle_ownership(
    vehicle_id: uuid.UUID,
    payload: VehicleTransferRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("vehicles", "update")),
    db: AsyncSession = Depends(get_db),
):
    v = (await db.execute(select(Vehicle).where(Vehicle.id == vehicle_id))).scalar_one_or_none()
    if not v:
        raise not_found("Vehicle")
    new_owner = (await db.execute(select(Customer).where(Customer.id == payload.new_customer_id, Customer.is_active == True))).scalar_one_or_none()
    if not new_owner:
        raise not_found("Target Customer")

    old_cust_id = v.customer_id
    v.customer_id = new_owner.id
    db.add(
        VehicleOwnershipTransfer(
            vehicle_id=v.id,
            from_customer_id=old_cust_id,
            to_customer_id=new_owner.id,
            transferred_by=current_user.id,
            transfer_notes=payload.transfer_notes,
        )
    )
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="TRANSFER",
        entity_type="Vehicle",
        entity_id=str(v.id),
        old_values={"customer_id": str(old_cust_id)},
        new_values={"customer_id": str(new_owner.id)},
        reason=payload.transfer_notes,
    )
    await db.commit()
    return ok({"vehicle_id": str(v.id), "new_customer_id": str(new_owner.id), "ownership_updated": True})


@router.patch("/{vehicle_id}")
async def update_vehicle(
    vehicle_id: uuid.UUID,
    payload: VehicleUpdateRequest,
    current_user: CurrentUser = Depends(require_permission("vehicles", "update")),
    db: AsyncSession = Depends(get_db),
):
    v = (await db.execute(select(Vehicle).where(Vehicle.id == vehicle_id))).scalar_one_or_none()
    if not v:
        raise not_found("Vehicle")
    for k, val in payload.model_dump(exclude_unset=True).items():
        if k == "license_plate" and val:
            val = val.strip().upper()
        setattr(v, k, val)
    await db.commit()
    return ok({"id": str(v.id), "updated": True})


@router.get("/makes/catalog")
async def list_vehicle_makes_and_models(
    current_user: CurrentUser = Depends(require_permission("vehicles", "view")),
    db: AsyncSession = Depends(get_db),
):
    makes = (await db.execute(select(VehicleMake).options(selectinload(VehicleMake.models)).order_by(VehicleMake.name.asc()))).scalars().all()
    return ok(
        [
            {
                "id": str(m.id),
                "name": m.name,
                "country": m.country,
                "models": [{"id": str(md.id), "name": md.name, "vehicle_type": md.vehicle_type} for md in m.models if md.is_active],
            }
            for m in makes
            if m.is_active
        ]
    )


class MakeCatalogCreateRequest(BaseModel):
    make_name: str = Field(..., min_length=1, max_length=60)
    country: Optional[str] = None
    model_name: str = Field(..., min_length=1, max_length=60)
    vehicle_type: str = Field(default="SEDAN", pattern="^(SEDAN|SUV|PICKUP|VAN|TRUCK|EV|HYBRID)$")


@router.post("/makes/catalog", status_code=201)
async def add_vehicle_make_model(
    payload: MakeCatalogCreateRequest,
    current_user: CurrentUser = Depends(require_permission("vehicles", "update")),
    db: AsyncSession = Depends(get_db),
):
    make = (await db.execute(select(VehicleMake).where(VehicleMake.name.ilike(payload.make_name.strip())))).scalar_one_or_none()
    if not make:
        make = VehicleMake(name=payload.make_name.strip(), country=payload.country, is_active=True)
        db.add(make)
        await db.flush()
    model = VehicleModel(make_id=make.id, name=payload.model_name.strip(), vehicle_type=payload.vehicle_type, is_active=True)
    db.add(model)
    await db.commit()
    return ok({"make_id": str(make.id), "model_id": str(model.id), "make": make.name, "model": model.name})
