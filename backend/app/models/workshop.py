import uuid
from datetime import datetime, date
from decimal import Decimal
from typing import Any, Optional
from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Integer, Numeric, SmallInteger, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import JSONType, TimestampMixin, UUIDMixin, utc_now


class ServiceCatalog(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "service_catalog"

    service_code: Mapped[str] = mapped_column(String(30), unique=True, nullable=False, index=True)
    category: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    name_en: Mapped[str] = mapped_column(String(150), nullable=False)
    name_km: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    estimated_hours: Mapped[Decimal] = mapped_column(Numeric(6, 2), default=Decimal("1.00"), nullable=False)
    standard_price_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    default_parts_bom: Mapped[list[dict[str, Any]]] = mapped_column(JSONType, default=list, nullable=False)
    warranty_days: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    maintenance_interval_km: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    maintenance_interval_months: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_taxable: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class InspectionTemplate(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "inspection_templates"

    code: Mapped[str] = mapped_column(String(30), unique=True, nullable=False)
    name_en: Mapped[str] = mapped_column(String(120), nullable=False)
    name_km: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    sections: Mapped[list[dict[str, Any]]] = mapped_column(JSONType, default=list, nullable=False)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class VehicleInspection(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "vehicle_inspections"

    inspection_no: Mapped[str] = mapped_column(String(25), unique=True, nullable=False, index=True)
    vehicle_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("vehicles.id", ondelete="RESTRICT"), nullable=False, index=True)
    customer_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False, index=True)
    appointment_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("appointments.id", ondelete="SET NULL"), nullable=True)
    inspector_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    odometer_km: Mapped[int] = mapped_column(Integer, nullable=False)
    odometer_override: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    odometer_override_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    fuel_level: Mapped[str] = mapped_column(String(15), default="HALF", nullable=False)
    checklist_results: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict, nullable=False)
    damage_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    photos: Mapped[list[dict[str, Any]]] = mapped_column(JSONType, default=list, nullable=False)
    customer_approved: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    signature_url: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    vehicle: Mapped["Vehicle"] = relationship("Vehicle")
    customer: Mapped["Customer"] = relationship("Customer")


class Quotation(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "quotations"

    quotation_no: Mapped[str] = mapped_column(String(25), unique=True, nullable=False, index=True)
    revision_no: Mapped[int] = mapped_column(SmallInteger, default=1, nullable=False)
    parent_quotation_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("quotations.id", ondelete="SET NULL"), nullable=True)
    customer_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False, index=True)
    vehicle_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("vehicles.id", ondelete="RESTRICT"), nullable=False, index=True)
    inspection_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("vehicle_inspections.id", ondelete="SET NULL"), nullable=True)
    branch_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("branches.id", ondelete="SET NULL"), nullable=True)
    exchange_rate_khr: Mapped[Decimal] = mapped_column(Numeric(12, 4), default=Decimal("4050.0000"), nullable=False)
    subtotal_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    discount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    tax_rate_pct: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal("10.00"), nullable=False)
    tax_amount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    grand_total_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    grand_total_khr: Mapped[Decimal] = mapped_column(Numeric(18, 2), default=Decimal("0.00"), nullable=False)
    valid_until: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(25), default="DRAFT", nullable=False, index=True)
    approved_by_name: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    cancellation_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    items: Mapped[list["QuotationItem"]] = relationship(back_populates="quotation", cascade="all, delete-orphan")
    customer: Mapped["Customer"] = relationship("Customer")
    vehicle: Mapped["Vehicle"] = relationship("Vehicle")


class QuotationItem(Base, UUIDMixin):
    __tablename__ = "quotation_items"

    quotation_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("quotations.id", ondelete="CASCADE"), nullable=False, index=True)
    item_type: Mapped[str] = mapped_column(String(20), nullable=False)  # SERVICE, PART, SUBLET
    service_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("service_catalog.id", ondelete="SET NULL"), nullable=True)
    spare_part_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("spare_parts.id", ondelete="SET NULL"), nullable=True)
    description_en: Mapped[str] = mapped_column(String(200), nullable=False)
    description_km: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    quantity: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=Decimal("1.000"), nullable=False)
    unit_price_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    discount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    is_taxable: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    line_total_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)

    quotation: Mapped["Quotation"] = relationship(back_populates="items")


class WorkOrder(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "work_orders"

    wo_number: Mapped[str] = mapped_column(String(25), unique=True, nullable=False, index=True)
    customer_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False, index=True)
    vehicle_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("vehicles.id", ondelete="RESTRICT"), nullable=False, index=True)
    appointment_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("appointments.id", ondelete="SET NULL"), nullable=True)
    inspection_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("vehicle_inspections.id", ondelete="SET NULL"), nullable=True)
    quotation_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("quotations.id", ondelete="SET NULL"), nullable=True)
    branch_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("branches.id", ondelete="SET NULL"), nullable=True)
    service_advisor_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    supervisor_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    bay_number: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    priority: Mapped[str] = mapped_column(String(15), default="NORMAL", nullable=False)
    odometer_in_km: Mapped[int] = mapped_column(Integer, nullable=False)
    odometer_out_km: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    customer_complaints: Mapped[str] = mapped_column(Text, nullable=False)
    diagnostic_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(30), default="DRAFT", nullable=False, index=True)
    estimated_completion: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    delivered_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    qc_passed_by: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    qc_passed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    qc_checklist: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict, nullable=False)
    qc_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_financially_locked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    exchange_rate_khr: Mapped[Decimal] = mapped_column(Numeric(12, 4), default=Decimal("4050.0000"), nullable=False)
    discount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    progress_token: Mapped[Optional[str]] = mapped_column(String(64), unique=True, nullable=True, index=True)
    credit_authorized: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    credit_authorized_by: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    credit_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    cancellation_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)

    services: Mapped[list["WorkOrderService"]] = relationship(back_populates="work_order", cascade="all, delete-orphan")
    parts: Mapped[list["WorkOrderPart"]] = relationship(back_populates="work_order", cascade="all, delete-orphan")
    sublets: Mapped[list["WorkOrderSublet"]] = relationship(back_populates="work_order", cascade="all, delete-orphan")
    events: Mapped[list["WorkOrderEvent"]] = relationship(back_populates="work_order", cascade="all, delete-orphan")
    customer: Mapped["Customer"] = relationship("Customer")
    vehicle: Mapped["Vehicle"] = relationship("Vehicle")


class WorkOrderService(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "work_order_services"

    work_order_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("work_orders.id", ondelete="CASCADE"), nullable=False, index=True)
    service_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("service_catalog.id", ondelete="SET NULL"), nullable=True)
    mechanic_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    description_en: Mapped[str] = mapped_column(String(200), nullable=False)
    description_km: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    estimated_hours: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=Decimal("1.000"), nullable=False)
    actual_hours: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=Decimal("0.000"), nullable=False)
    unit_price_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    line_total_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    task_status: Mapped[str] = mapped_column(String(25), default="PENDING", nullable=False)  # PENDING, IN_PROGRESS, PAUSED, COMPLETED
    timer_started_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    elapsed_seconds: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    technician_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_supplemental: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    supplemental_approved: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    supplemental_approved_by: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    supplemental_approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    work_order: Mapped["WorkOrder"] = relationship(back_populates="services")


class WorkOrderPart(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "work_order_parts"

    work_order_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("work_orders.id", ondelete="CASCADE"), nullable=False, index=True)
    spare_part_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("spare_parts.id", ondelete="RESTRICT"), nullable=False, index=True)
    description_en: Mapped[str] = mapped_column(String(200), nullable=False)
    requested_qty: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=Decimal("1.000"), nullable=False)
    issued_qty: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=Decimal("0.000"), nullable=False)
    returned_qty: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=Decimal("0.000"), nullable=False)
    unit_cost_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    unit_price_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    line_total_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    is_customer_supplied: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_supplemental: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    supplemental_approved: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    supplemental_approved_by: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    supplemental_approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    work_order: Mapped["WorkOrder"] = relationship(back_populates="parts")


class WorkOrderSublet(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "work_order_sublets"

    work_order_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("work_orders.id", ondelete="CASCADE"), nullable=False, index=True)
    vendor_name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str] = mapped_column(String(200), nullable=False)
    cost_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    charge_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)

    work_order: Mapped["WorkOrder"] = relationship(back_populates="sublets")


class WorkOrderTimeLog(Base, UUIDMixin):
    __tablename__ = "work_order_time_logs"

    work_order_service_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("work_order_services.id", ondelete="CASCADE"), nullable=False, index=True)
    mechanic_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    action: Mapped[str] = mapped_column(String(20), nullable=False)  # START, PAUSE, COMPLETE
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    logged_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)


class WorkOrderEvent(Base, UUIDMixin):
    __tablename__ = "work_order_events"

    work_order_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("work_orders.id", ondelete="CASCADE"), nullable=False, index=True)
    actor_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    actor_name: Mapped[str] = mapped_column(String(120), default="System", nullable=False)
    event_type: Mapped[str] = mapped_column(String(40), nullable=False)  # STATUS, NOTE, DIAGNOSIS, APPROVAL, QC, PARTS
    message: Mapped[str] = mapped_column(Text, nullable=False)
    is_customer_visible: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)

    work_order: Mapped["WorkOrder"] = relationship(back_populates="events")
