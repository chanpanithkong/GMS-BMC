from decimal import Decimal
from typing import List, Optional
import uuid
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import CurrentUser, get_client_ip, require_permission
from app.core.exceptions import conflict, not_found
from app.models.inventory import InventoryLedger, InventoryStock, SparePart, StockAdjustment, StockTransfer, Warehouse
from app.schemas.common import ok
from app.services.common import next_document_number, record_audit_log

router = APIRouter(tags=["Spare Parts & Inventory"])


class SparePartCreateRequest(BaseModel):
    sku: str = Field(..., min_length=2, max_length=40)
    oem_part_no: Optional[str] = None
    barcode: Optional[str] = None
    name_en: str = Field(..., min_length=2, max_length=150)
    name_km: Optional[str] = None
    category: str = Field(..., min_length=2, max_length=60)
    compatible_vehicles: List[str] = Field(default_factory=list)
    uom: str = Field(default="PCS", pattern="^(PCS|LITER|SET|BOTTLE|METER)$")
    wac_cost_usd: Decimal = Field(default=Decimal("0.00"), ge=0)
    selling_price_usd: Decimal = Field(..., ge=0)
    min_stock_level: Decimal = Field(default=Decimal("5.000"), ge=0)
    bin_location: Optional[str] = None
    initial_stock_qty: Decimal = Field(default=Decimal("0.000"), ge=0)


class SparePartUpdateRequest(BaseModel):
    oem_part_no: Optional[str] = None
    barcode: Optional[str] = None
    name_en: Optional[str] = None
    name_km: Optional[str] = None
    category: Optional[str] = None
    compatible_vehicles: Optional[List[str]] = None
    uom: Optional[str] = None
    selling_price_usd: Optional[Decimal] = Field(default=None, ge=0)
    min_stock_level: Optional[Decimal] = Field(default=None, ge=0)
    bin_location: Optional[str] = None
    is_active: Optional[bool] = None


class StockAdjustmentRequest(BaseModel):
    warehouse_id: uuid.UUID
    part_id: uuid.UUID
    qty_delta: Decimal
    reason_code: str = Field(..., pattern="^(DAMAGE|SHRINKAGE|COUNT_VARIANCE)$")
    notes: Optional[str] = None


class StockTransferRequest(BaseModel):
    from_warehouse_id: uuid.UUID
    to_warehouse_id: uuid.UUID
    part_id: uuid.UUID
    quantity: Decimal = Field(..., gt=0)
    notes: Optional[str] = None


class WarehouseCreateRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=20)
    name_en: str = Field(..., min_length=2, max_length=100)
    name_km: Optional[str] = None
    is_default: bool = False


class CustomerReturnRequest(BaseModel):
    warehouse_id: uuid.UUID
    part_id: uuid.UUID
    quantity: Decimal = Field(..., gt=0)
    reference_no: Optional[str] = None
    notes: Optional[str] = None


@router.get("/warehouses")
async def list_warehouses(
    current_user: CurrentUser = Depends(require_permission("spare_parts", "view")),
    db: AsyncSession = Depends(get_db),
):
    whs = (await db.execute(select(Warehouse).where(Warehouse.is_active == True).order_by(Warehouse.code))).scalars().all()
    return ok([{"id": str(w.id), "code": w.code, "name_en": w.name_en, "name_km": w.name_km, "is_default": w.is_default} for w in whs])


@router.post("/warehouses", status_code=201)
async def create_warehouse(
    payload: WarehouseCreateRequest,
    current_user: CurrentUser = Depends(require_permission("inventory", "create")),
    db: AsyncSession = Depends(get_db),
):
    dup = (await db.execute(select(Warehouse).where(Warehouse.code == payload.code.strip().upper()))).scalar_one_or_none()
    if dup:
        raise conflict("ERR_DUPLICATE", f"Warehouse code {payload.code} already exists")
    wh = Warehouse(
        code=payload.code.strip().upper(),
        name_en=payload.name_en.strip(),
        name_km=payload.name_km,
        is_default=payload.is_default,
        is_active=True,
    )
    db.add(wh)
    await db.commit()
    return ok({"id": str(wh.id), "code": wh.code, "name_en": wh.name_en})


@router.get("/spare-parts")
async def list_spare_parts(
    q: Optional[str] = None,
    category: Optional[str] = None,
    low_stock: bool = False,
    current_user: CurrentUser = Depends(require_permission("spare_parts", "view")),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(SparePart, func.coalesce(func.sum(InventoryStock.stock_on_hand), 0).label("total_stock"))
        .outerjoin(InventoryStock, InventoryStock.spare_part_id == SparePart.id)
        .group_by(SparePart.id)
        .order_by(SparePart.sku)
    )
    if category:
        stmt = stmt.where(SparePart.category == category)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                SparePart.sku.ilike(like),
                SparePart.barcode.ilike(like),
                SparePart.name_en.ilike(like),
                SparePart.name_km.ilike(like),
            )
        )
    rows = (await db.execute(stmt)).all()
    data = []
    for sp, total_stock in rows:
        qty = float(total_stock or 0)
        is_low = qty <= float(sp.min_stock_level)
        if low_stock and not is_low:
            continue
        data.append(
            {
                "id": str(sp.id),
                "sku": sp.sku,
                "oem_part_no": sp.oem_part_no,
                "barcode": sp.barcode,
                "name_en": sp.name_en,
                "name_km": sp.name_km,
                "category": sp.category,
                "compatible_vehicles": sp.compatible_vehicles,
                "uom": sp.uom,
                "wac_cost_usd": float(sp.wac_cost_usd),
                "selling_price_usd": float(sp.selling_price_usd),
                "min_stock_level": float(sp.min_stock_level),
                "bin_location": sp.bin_location,
                "total_stock": qty,
                "is_low_stock": is_low,
                "is_active": sp.is_active,
            }
        )
    return ok(data)


@router.post("/spare-parts", status_code=201)
async def create_spare_part(
    payload: SparePartCreateRequest,
    current_user: CurrentUser = Depends(require_permission("spare_parts", "create")),
    db: AsyncSession = Depends(get_db),
):
    dup = (await db.execute(select(SparePart).where(SparePart.sku == payload.sku.upper()))).scalar_one_or_none()
    if dup:
        raise conflict("ERR_DUPLICATE_SKU", f"SKU {payload.sku} already exists")

    sp = SparePart(
        sku=payload.sku.upper(),
        oem_part_no=payload.oem_part_no,
        barcode=payload.barcode or payload.sku.upper(),
        name_en=payload.name_en,
        name_km=payload.name_km,
        category=payload.category,
        compatible_vehicles=payload.compatible_vehicles,
        uom=payload.uom,
        wac_cost_usd=payload.wac_cost_usd,
        selling_price_usd=payload.selling_price_usd,
        min_stock_level=payload.min_stock_level,
        bin_location=payload.bin_location,
        created_by=current_user.id,
    )
    db.add(sp)
    await db.flush()

    wh = (await db.execute(select(Warehouse).where(Warehouse.is_default == True))).scalar_one_or_none()
    if wh:
        db.add(InventoryStock(warehouse_id=wh.id, spare_part_id=sp.id, stock_on_hand=payload.initial_stock_qty))
        if payload.initial_stock_qty > 0:
            db.add(
                InventoryLedger(
                    warehouse_id=wh.id,
                    spare_part_id=sp.id,
                    txn_type="GRN_IN",
                    reference_no="OPENING",
                    qty_delta=payload.initial_stock_qty,
                    balance_after=payload.initial_stock_qty,
                    unit_cost_usd=payload.wac_cost_usd,
                    notes="Initial part creation stock",
                    created_by=current_user.id,
                )
            )
    await db.commit()
    return ok({"id": str(sp.id), "sku": sp.sku})


@router.patch("/spare-parts/{part_id}")
async def update_spare_part(
    part_id: uuid.UUID,
    payload: SparePartUpdateRequest,
    current_user: CurrentUser = Depends(require_permission("spare_parts", "update")),
    db: AsyncSession = Depends(get_db),
):
    sp = (await db.execute(select(SparePart).where(SparePart.id == part_id))).scalar_one_or_none()
    if not sp:
        raise not_found("Spare Part")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(sp, k, v)
    await db.commit()
    return ok({"id": str(sp.id), "updated": True})


@router.get("/inventory/stocks")
async def list_inventory_stocks(
    warehouse_id: Optional[uuid.UUID] = None,
    current_user: CurrentUser = Depends(require_permission("inventory", "view")),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(InventoryStock, SparePart, Warehouse)
        .join(SparePart, SparePart.id == InventoryStock.spare_part_id)
        .join(Warehouse, Warehouse.id == InventoryStock.warehouse_id)
    )
    if warehouse_id:
        stmt = stmt.where(InventoryStock.warehouse_id == warehouse_id)
    rows = (await db.execute(stmt)).all()
    return ok(
        [
            {
                "id": str(st.id),
                "warehouse_id": str(wh.id),
                "warehouse_name": wh.name_en,
                "spare_part_id": str(sp.id),
                "sku": sp.sku,
                "part_name_en": sp.name_en,
                "uom": sp.uom,
                "stock_on_hand": float(st.stock_on_hand),
                "reserved_qty": float(st.reserved_qty),
                "available_qty": float(st.stock_on_hand - st.reserved_qty),
                "wac_cost_usd": float(sp.wac_cost_usd),
                "total_value_usd": round(float(st.stock_on_hand * sp.wac_cost_usd), 2),
            }
            for st, sp, wh in rows
        ]
    )


@router.get("/inventory/ledger")
async def list_inventory_ledger(
    warehouse_id: Optional[uuid.UUID] = None,
    txn_type: Optional[str] = None,
    limit: int = 200,
    current_user: CurrentUser = Depends(require_permission("inventory", "view")),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(InventoryLedger, SparePart, Warehouse)
        .join(SparePart, SparePart.id == InventoryLedger.spare_part_id)
        .join(Warehouse, Warehouse.id == InventoryLedger.warehouse_id)
        .order_by(InventoryLedger.created_at.desc())
        .limit(min(limit, 500))
    )
    if warehouse_id:
        stmt = stmt.where(InventoryLedger.warehouse_id == warehouse_id)
    if txn_type:
        stmt = stmt.where(InventoryLedger.txn_type == txn_type.upper())
    rows = (await db.execute(stmt)).all()
    return ok(
        [
            {
                "id": str(l.id),
                "created_at": l.created_at.isoformat(),
                "reference_no": l.reference_no,
                "txn_type": l.txn_type,
                "sku": sp.sku,
                "part_name": sp.name_en,
                "warehouse_name": wh.name_en,
                "qty_delta": float(l.qty_delta),
                "balance_after": float(l.balance_after),
                "unit_cost_usd": float(l.unit_cost_usd),
                "notes": l.notes,
            }
            for l, sp, wh in rows
        ]
    )


@router.post("/inventory/adjustments", status_code=201)
async def create_stock_adjustment(
    payload: StockAdjustmentRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("inventory", "approve")),
    db: AsyncSession = Depends(get_db),
):
    sp = (await db.execute(select(SparePart).where(SparePart.id == payload.part_id))).scalar_one_or_none()
    if not sp:
        raise not_found("Spare Part")

    stock = (
        await db.execute(
            select(InventoryStock).where(
                InventoryStock.warehouse_id == payload.warehouse_id,
                InventoryStock.spare_part_id == payload.part_id,
            )
        )
    ).scalar_one_or_none()
    if not stock:
        stock = InventoryStock(warehouse_id=payload.warehouse_id, spare_part_id=payload.part_id, stock_on_hand=Decimal("0.000"))
        db.add(stock)
        await db.flush()

    new_bal = stock.stock_on_hand + payload.qty_delta
    if new_bal < 0:
        raise conflict("ERR_INSUFFICIENT_STOCK", "Stock adjustment cannot result in negative balance (BR-005)")

    stock.stock_on_hand = new_bal
    adj_no = await next_document_number(db, "ADJ")
    adj = StockAdjustment(
        adjustment_no=adj_no,
        warehouse_id=payload.warehouse_id,
        spare_part_id=payload.part_id,
        qty_delta=payload.qty_delta,
        reason_code=payload.reason_code,
        notes=payload.notes,
        created_by=current_user.id,
    )
    db.add(adj)
    db.add(
        InventoryLedger(
            warehouse_id=payload.warehouse_id,
            spare_part_id=payload.part_id,
            txn_type="ADJ",
            reference_no=adj_no,
            qty_delta=payload.qty_delta,
            balance_after=new_bal,
            unit_cost_usd=sp.wac_cost_usd,
            notes=f"{payload.reason_code}: {payload.notes or ''}",
            created_by=current_user.id,
        )
    )
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="ADJUSTMENT",
        entity_type="InventoryStock",
        entity_id=str(stock.id),
        new_values={"adjustment_no": adj_no, "qty_delta": str(payload.qty_delta), "balance_after": str(new_bal)},
    )
    await db.commit()
    return ok({"adjustment_no": adj_no, "balance_after": float(new_bal)})


@router.post("/inventory/transfers", status_code=201)
async def create_stock_transfer(
    payload: StockTransferRequest,
    current_user: CurrentUser = Depends(require_permission("inventory", "create")),
    db: AsyncSession = Depends(get_db),
):
    if payload.from_warehouse_id == payload.to_warehouse_id:
        raise conflict("ERR_SAME_WAREHOUSE", "Source and destination warehouses must differ")

    sp = (await db.execute(select(SparePart).where(SparePart.id == payload.part_id))).scalar_one_or_none()
    if not sp:
        raise not_found("Spare Part")

    src = (
        await db.execute(
            select(InventoryStock).where(
                InventoryStock.warehouse_id == payload.from_warehouse_id,
                InventoryStock.spare_part_id == payload.part_id,
            )
        )
    ).scalar_one_or_none()
    if not src or src.stock_on_hand < payload.quantity:
        raise conflict("ERR_INSUFFICIENT_STOCK", "Insufficient source warehouse stock for transfer")

    dst = (
        await db.execute(
            select(InventoryStock).where(
                InventoryStock.warehouse_id == payload.to_warehouse_id,
                InventoryStock.spare_part_id == payload.part_id,
            )
        )
    ).scalar_one_or_none()
    if not dst:
        dst = InventoryStock(warehouse_id=payload.to_warehouse_id, spare_part_id=payload.part_id, stock_on_hand=Decimal("0.000"))
        db.add(dst)
        await db.flush()

    src.stock_on_hand -= payload.quantity
    dst.stock_on_hand += payload.quantity
    xfer_no = await next_document_number(db, "XFER")
    db.add(
        StockTransfer(
            transfer_no=xfer_no,
            from_warehouse_id=payload.from_warehouse_id,
            to_warehouse_id=payload.to_warehouse_id,
            spare_part_id=payload.part_id,
            quantity=payload.quantity,
            notes=payload.notes,
            created_by=current_user.id,
        )
    )
    db.add_all([
        InventoryLedger(warehouse_id=payload.from_warehouse_id, spare_part_id=payload.part_id, txn_type="XFER_OUT", reference_no=xfer_no, qty_delta=-payload.quantity, balance_after=src.stock_on_hand, unit_cost_usd=sp.wac_cost_usd, notes=payload.notes, created_by=current_user.id),
        InventoryLedger(warehouse_id=payload.to_warehouse_id, spare_part_id=payload.part_id, txn_type="XFER_IN", reference_no=xfer_no, qty_delta=payload.quantity, balance_after=dst.stock_on_hand, unit_cost_usd=sp.wac_cost_usd, notes=payload.notes, created_by=current_user.id),
    ])
    await db.commit()
    return ok({"transfer_no": xfer_no, "src_balance": float(src.stock_on_hand), "dst_balance": float(dst.stock_on_hand)})


@router.post("/inventory/customer-returns", status_code=201)
async def customer_part_return(
    payload: CustomerReturnRequest,
    current_user: CurrentUser = Depends(require_permission("inventory", "create")),
    db: AsyncSession = Depends(get_db),
):
    """FR-075: Return spare parts from customer back into warehouse stock."""
    sp = (await db.execute(select(SparePart).where(SparePart.id == payload.part_id))).scalar_one_or_none()
    if not sp:
        raise not_found("Spare Part")
    stock = (
        await db.execute(
            select(InventoryStock).where(
                InventoryStock.warehouse_id == payload.warehouse_id,
                InventoryStock.spare_part_id == payload.part_id,
            )
        )
    ).scalar_one_or_none()
    if not stock:
        stock = InventoryStock(warehouse_id=payload.warehouse_id, spare_part_id=payload.part_id, stock_on_hand=Decimal("0.000"))
        db.add(stock)
        await db.flush()

    stock.stock_on_hand += payload.quantity
    ref_no = payload.reference_no.strip() if payload.reference_no else await next_document_number(db, "CRET")
    db.add(
        InventoryLedger(
            warehouse_id=payload.warehouse_id,
            spare_part_id=payload.part_id,
            txn_type="CUST_RET",
            reference_no=ref_no,
            qty_delta=payload.quantity,
            balance_after=stock.stock_on_hand,
            unit_cost_usd=sp.wac_cost_usd,
            notes=payload.notes or "Customer counter/repair part return",
            created_by=current_user.id,
        )
    )
    await db.commit()
    return ok({"reference_no": ref_no, "balance_after": float(stock.stock_on_hand)})
