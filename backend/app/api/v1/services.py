from decimal import Decimal
from typing import Any, List, Optional
import uuid
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import CurrentUser, require_permission
from app.core.exceptions import conflict, not_found
from app.models.workshop import ServiceCatalog
from app.schemas.common import ok

router = APIRouter(prefix="/services", tags=["Service Catalog"])


class ServiceCreateRequest(BaseModel):
    service_code: str = Field(..., min_length=2, max_length=30)
    category: str = Field(..., min_length=2, max_length=50)
    name_en: str = Field(..., min_length=2, max_length=150)
    name_km: Optional[str] = None
    description: Optional[str] = None
    estimated_hours: Decimal = Field(default=Decimal("1.00"), gt=0)
    standard_price_usd: Decimal = Field(default=Decimal("0.00"), ge=0)
    default_parts_bom: List[dict[str, Any]] = Field(default_factory=list)
    is_taxable: bool = True


class ServiceUpdateRequest(BaseModel):
    category: Optional[str] = None
    name_en: Optional[str] = None
    name_km: Optional[str] = None
    description: Optional[str] = None
    estimated_hours: Optional[Decimal] = Field(default=None, gt=0)
    standard_price_usd: Optional[Decimal] = Field(default=None, ge=0)
    default_parts_bom: Optional[List[dict[str, Any]]] = None
    is_taxable: Optional[bool] = None
    is_active: Optional[bool] = None


@router.get("")
async def list_services(
    q: Optional[str] = None,
    category: Optional[str] = None,
    active_only: bool = False,
    current_user: CurrentUser = Depends(require_permission("services", "view")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(ServiceCatalog).order_by(ServiceCatalog.category, ServiceCatalog.service_code)
    if category:
        stmt = stmt.where(ServiceCatalog.category == category)
    if active_only:
        stmt = stmt.where(ServiceCatalog.is_active == True)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                ServiceCatalog.service_code.ilike(like),
                ServiceCatalog.name_en.ilike(like),
                ServiceCatalog.name_km.ilike(like),
            )
        )
    items = (await db.execute(stmt)).scalars().all()
    return ok(
        [
            {
                "id": str(s.id),
                "service_code": s.service_code,
                "category": s.category,
                "name_en": s.name_en,
                "name_km": s.name_km,
                "description": s.description,
                "estimated_hours": float(s.estimated_hours),
                "standard_price_usd": float(s.standard_price_usd),
                "default_parts_bom": s.default_parts_bom,
                "is_taxable": s.is_taxable,
                "is_active": s.is_active,
            }
            for s in items
        ]
    )


@router.post("", status_code=201)
async def create_service(
    payload: ServiceCreateRequest,
    current_user: CurrentUser = Depends(require_permission("services", "create")),
    db: AsyncSession = Depends(get_db),
):
    dup = (await db.execute(select(ServiceCatalog).where(ServiceCatalog.service_code == payload.service_code.upper()))).scalar_one_or_none()
    if dup:
        raise conflict("ERR_DUPLICATE", f"Service code {payload.service_code} already exists")
    item = ServiceCatalog(
        service_code=payload.service_code.upper(),
        category=payload.category,
        name_en=payload.name_en,
        name_km=payload.name_km,
        description=payload.description,
        estimated_hours=payload.estimated_hours,
        standard_price_usd=payload.standard_price_usd,
        default_parts_bom=payload.default_parts_bom,
        is_taxable=payload.is_taxable,
        created_by=current_user.id,
    )
    db.add(item)
    await db.commit()
    return ok({"id": str(item.id), "service_code": item.service_code})


@router.patch("/{service_id}")
async def update_service(
    service_id: uuid.UUID,
    payload: ServiceUpdateRequest,
    current_user: CurrentUser = Depends(require_permission("services", "update")),
    db: AsyncSession = Depends(get_db),
):
    item = (await db.execute(select(ServiceCatalog).where(ServiceCatalog.id == service_id))).scalar_one_or_none()
    if not item:
        raise not_found("Service")
    for k, val in payload.model_dump(exclude_unset=True).items():
        setattr(item, k, val)
    await db.commit()
    return ok({"id": str(item.id), "updated": True})
