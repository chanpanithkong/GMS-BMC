import uuid
from datetime import datetime, date
from decimal import Decimal
from typing import Optional
from sqlalchemy import Boolean, CheckConstraint, Date, DateTime, ForeignKey, Integer, Numeric, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import JSONType, TimestampMixin, UUIDMixin, utc_now


class Warehouse(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "warehouses"

    code: Mapped[str] = mapped_column(String(20), unique=True, nullable=False)
    name_en: Mapped[str] = mapped_column(String(120), nullable=False)
    name_km: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    branch_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("branches.id", ondelete="SET NULL"), nullable=True)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class SparePart(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "spare_parts"

    sku: Mapped[str] = mapped_column(String(40), unique=True, nullable=False, index=True)
    oem_part_no: Mapped[Optional[str]] = mapped_column(String(60), nullable=True)
    barcode: Mapped[Optional[str]] = mapped_column(String(64), unique=True, nullable=True, index=True)
    name_en: Mapped[str] = mapped_column(String(150), nullable=False, index=True)
    name_km: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    category: Mapped[str] = mapped_column(String(60), nullable=False, index=True)
    compatible_vehicles: Mapped[list[str]] = mapped_column(JSONType, default=list, nullable=False)
    uom: Mapped[str] = mapped_column(String(20), default="PCS", nullable=False)
    wac_cost_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    selling_price_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    min_stock_level: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=Decimal("5.000"), nullable=False)
    warranty_days: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    bin_location: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    stocks: Mapped[list["InventoryStock"]] = relationship(back_populates="spare_part")


class InventoryStock(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "inventory_stocks"
    __table_args__ = (
        UniqueConstraint("warehouse_id", "spare_part_id", name="uq_warehouse_part"),
        CheckConstraint("stock_on_hand >= 0", name="ck_stock_non_negative"),
    )

    warehouse_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("warehouses.id", ondelete="RESTRICT"), nullable=False, index=True)
    spare_part_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("spare_parts.id", ondelete="RESTRICT"), nullable=False, index=True)
    stock_on_hand: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=Decimal("0.000"), nullable=False)
    reserved_qty: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=Decimal("0.000"), nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)

    spare_part: Mapped["SparePart"] = relationship(back_populates="stocks")
    warehouse: Mapped["Warehouse"] = relationship()


class InventoryLedger(Base, UUIDMixin):
    __tablename__ = "inventory_ledger"

    warehouse_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("warehouses.id", ondelete="RESTRICT"), nullable=False, index=True)
    spare_part_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("spare_parts.id", ondelete="RESTRICT"), nullable=False, index=True)
    txn_type: Mapped[str] = mapped_column(String(25), nullable=False, index=True)  # GRN_IN, WO_ISSUE, WO_RETURN, ADJ, XFER_OUT, XFER_IN, SALE_OUT, PO_RETURN
    reference_no: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    reference_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), nullable=True)
    qty_delta: Mapped[Decimal] = mapped_column(Numeric(12, 3), nullable=False)
    balance_after: Mapped[Decimal] = mapped_column(Numeric(12, 3), nullable=False)
    unit_cost_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_by: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False, index=True)


class StockTransfer(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "stock_transfers"

    transfer_no: Mapped[str] = mapped_column(String(25), unique=True, nullable=False)
    from_warehouse_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("warehouses.id", ondelete="RESTRICT"), nullable=False)
    to_warehouse_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("warehouses.id", ondelete="RESTRICT"), nullable=False)
    spare_part_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("spare_parts.id", ondelete="RESTRICT"), nullable=False)
    quantity: Mapped[Decimal] = mapped_column(Numeric(12, 3), nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="COMPLETED", nullable=False)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


class StockAdjustment(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "stock_adjustments"

    adjustment_no: Mapped[str] = mapped_column(String(25), unique=True, nullable=False)
    warehouse_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("warehouses.id", ondelete="RESTRICT"), nullable=False)
    spare_part_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("spare_parts.id", ondelete="RESTRICT"), nullable=False)
    qty_delta: Mapped[Decimal] = mapped_column(Numeric(12, 3), nullable=False)
    reason_code: Mapped[str] = mapped_column(String(30), nullable=False)  # DAMAGE, SHRINKAGE, COUNT_VARIANCE
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


class Supplier(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "suppliers"

    supplier_code: Mapped[str] = mapped_column(String(25), unique=True, nullable=False, index=True)
    company_name: Mapped[str] = mapped_column(String(150), nullable=False, index=True)
    contact_person: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    phone: Mapped[str] = mapped_column(String(30), nullable=False)
    telegram_handle: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    email: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    address: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    tax_id: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    payment_terms_days: Mapped[int] = mapped_column(Integer, default=30, nullable=False)
    currency: Mapped[str] = mapped_column(String(5), default="USD", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class PurchaseRequisition(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "purchase_requisitions"

    pr_number: Mapped[str] = mapped_column(String(25), unique=True, nullable=False)
    spare_part_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("spare_parts.id", ondelete="RESTRICT"), nullable=False)
    requested_qty: Mapped[Decimal] = mapped_column(Numeric(12, 3), nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="PENDING", nullable=False)  # PENDING, APPROVED, CONVERTED, REJECTED
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


class PurchaseOrder(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "purchase_orders"

    po_number: Mapped[str] = mapped_column(String(25), unique=True, nullable=False, index=True)
    supplier_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("suppliers.id", ondelete="RESTRICT"), nullable=False, index=True)
    warehouse_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("warehouses.id", ondelete="RESTRICT"), nullable=False)
    order_date: Mapped[date] = mapped_column(Date, default=date.today, nullable=False)
    expected_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(25), default="DRAFT", nullable=False, index=True)  # DRAFT, APPROVED, PARTIAL_RECEIVED, RECEIVED, CANCELLED
    total_amount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    paid_amount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    cancellation_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    items: Mapped[list["PurchaseOrderItem"]] = relationship(back_populates="purchase_order", cascade="all, delete-orphan")
    supplier: Mapped["Supplier"] = relationship()


class PurchaseOrderItem(Base, UUIDMixin):
    __tablename__ = "purchase_order_items"

    purchase_order_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("purchase_orders.id", ondelete="CASCADE"), nullable=False, index=True)
    spare_part_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("spare_parts.id", ondelete="RESTRICT"), nullable=False)
    ordered_qty: Mapped[Decimal] = mapped_column(Numeric(12, 3), nullable=False)
    received_qty: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=Decimal("0.000"), nullable=False)
    unit_cost_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), nullable=False)
    line_total_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), nullable=False)

    purchase_order: Mapped["PurchaseOrder"] = relationship(back_populates="items")


class GoodsReceivedNote(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "goods_received_notes"

    grn_number: Mapped[str] = mapped_column(String(25), unique=True, nullable=False, index=True)
    purchase_order_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("purchase_orders.id", ondelete="RESTRICT"), nullable=False, index=True)
    warehouse_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("warehouses.id", ondelete="RESTRICT"), nullable=False)
    received_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
    supplier_inv_no: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    total_received_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    items: Mapped[list["GrnItem"]] = relationship(back_populates="grn", cascade="all, delete-orphan")


class GrnItem(Base, UUIDMixin):
    __tablename__ = "grn_items"

    grn_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("goods_received_notes.id", ondelete="CASCADE"), nullable=False)
    spare_part_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("spare_parts.id", ondelete="RESTRICT"), nullable=False)
    received_qty: Mapped[Decimal] = mapped_column(Numeric(12, 3), nullable=False)
    unit_cost_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), nullable=False)
    line_total_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), nullable=False)

    grn: Mapped["GoodsReceivedNote"] = relationship(back_populates="items")


class PurchaseReturn(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "purchase_returns"

    return_number: Mapped[str] = mapped_column(String(25), unique=True, nullable=False)
    purchase_order_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("purchase_orders.id", ondelete="RESTRICT"), nullable=False)
    warehouse_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("warehouses.id", ondelete="RESTRICT"), nullable=False)
    spare_part_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("spare_parts.id", ondelete="RESTRICT"), nullable=False)
    quantity: Mapped[Decimal] = mapped_column(Numeric(12, 3), nullable=False)
    unit_cost_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)


class SupplierPayment(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "supplier_payments"

    payment_ref: Mapped[str] = mapped_column(String(25), unique=True, nullable=False)
    supplier_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("suppliers.id", ondelete="RESTRICT"), nullable=False, index=True)
    purchase_order_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("purchase_orders.id", ondelete="RESTRICT"), nullable=False)
    amount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), nullable=False)
    payment_method: Mapped[str] = mapped_column(String(30), default="BANK_TRANSFER", nullable=False)
    payment_date: Mapped[date] = mapped_column(Date, default=date.today, nullable=False)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


class SupplierInvoice(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "supplier_invoices"

    invoice_no: Mapped[str] = mapped_column(String(25), unique=True, nullable=False, index=True)
    supplier_inv_no: Mapped[str] = mapped_column(String(60), nullable=False, index=True)
    purchase_order_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("purchase_orders.id", ondelete="RESTRICT"), nullable=True, index=True)
    supplier_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("suppliers.id", ondelete="RESTRICT"), nullable=False, index=True)
    invoice_date: Mapped[date] = mapped_column(Date, default=date.today, nullable=False)
    due_date: Mapped[date] = mapped_column(Date, default=date.today, nullable=False)
    amount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), nullable=False)
    paid_amount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    status: Mapped[str] = mapped_column(String(25), default="DRAFT", nullable=False)  # DRAFT, ON_HOLD, POSTED, CANCELLED
    tolerance_ok: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    supplier: Mapped["Supplier"] = relationship("Supplier")
