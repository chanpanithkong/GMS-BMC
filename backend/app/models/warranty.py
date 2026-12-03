import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Optional
from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Integer, Numeric, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import TimestampMixin, UUIDMixin, utc_now


class Warranty(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "warranties"

    warranty_no: Mapped[str] = mapped_column(String(25), unique=True, nullable=False, index=True)
    work_order_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("work_orders.id", ondelete="SET NULL"), nullable=True, index=True)
    vehicle_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("vehicles.id", ondelete="RESTRICT"), nullable=False, index=True)
    customer_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False, index=True)
    branch_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("branches.id", ondelete="SET NULL"), nullable=True)
    coverage_type: Mapped[str] = mapped_column(String(30), default="WORKMANSHIP", nullable=False)  # WORKMANSHIP, PARTS, COMPREHENSIVE
    coverage_notes: Mapped[str] = mapped_column(Text, nullable=False)
    warranty_days: Mapped[int] = mapped_column(Integer, default=180, nullable=False)
    start_date: Mapped[date] = mapped_column(Date, default=date.today, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    start_odometer_km: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    mileage_limit_km: Mapped[int] = mapped_column(Integer, default=10000, nullable=False)
    status: Mapped[str] = mapped_column(String(25), default="ACTIVE", nullable=False, index=True)  # ACTIVE, EXPIRED, VOID
    void_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    vehicle: Mapped["Vehicle"] = relationship("Vehicle")
    customer: Mapped["Customer"] = relationship("Customer")
    claims: Mapped[list["WarrantyClaim"]] = relationship(back_populates="warranty", cascade="all, delete-orphan")


class WarrantyClaim(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "warranty_claims"

    claim_no: Mapped[str] = mapped_column(String(25), unique=True, nullable=False, index=True)
    warranty_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("warranties.id", ondelete="RESTRICT"), nullable=False, index=True)
    vehicle_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("vehicles.id", ondelete="RESTRICT"), nullable=False)
    customer_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False)
    claim_date: Mapped[date] = mapped_column(Date, default=date.today, nullable=False)
    mileage_at_claim: Mapped[int] = mapped_column(Integer, nullable=False)
    issue_description: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(25), default="OPEN", nullable=False, index=True)  # OPEN, APPROVED, REJECTED, COMPLETED
    rejection_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    claim_work_order_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("work_orders.id", ondelete="SET NULL"), nullable=True)
    supplier_claim_ref: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    cost_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    reviewed_by: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    warranty: Mapped["Warranty"] = relationship(back_populates="claims")
    vehicle: Mapped["Vehicle"] = relationship("Vehicle")
    customer: Mapped["Customer"] = relationship("Customer")


class MaintenanceSchedule(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "maintenance_schedules"

    vehicle_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("vehicles.id", ondelete="RESTRICT"), nullable=False, index=True)
    customer_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False, index=True)
    work_order_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("work_orders.id", ondelete="SET NULL"), nullable=True)
    service_name: Mapped[str] = mapped_column(String(180), nullable=False)
    interval_km: Mapped[int] = mapped_column(Integer, default=5000, nullable=False)
    interval_months: Mapped[int] = mapped_column(Integer, default=6, nullable=False)
    due_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    due_mileage_km: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(25), default="UPCOMING", nullable=False, index=True)  # UPCOMING, DUE, NOTIFIED, BOOKED, COMPLETED, CANCELLED
    last_notified_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    appointment_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("appointments.id", ondelete="SET NULL"), nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    vehicle: Mapped["Vehicle"] = relationship("Vehicle")
    customer: Mapped["Customer"] = relationship("Customer")
