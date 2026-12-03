import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any, Optional
from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, Numeric, SmallInteger, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import JSONType, TimestampMixin, UUIDMixin, utc_now


class Customer(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "customers"

    customer_code: Mapped[str] = mapped_column(String(25), unique=True, nullable=False, index=True)
    customer_type: Mapped[str] = mapped_column(String(20), default="INDIVIDUAL", nullable=False)
    name_en: Mapped[str] = mapped_column(String(150), nullable=False, index=True)
    name_km: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    phone_primary: Mapped[str] = mapped_column(String(30), nullable=False, index=True)
    phone_secondary: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    telegram_chat_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    email: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    vat_tin: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    address: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    credit_limit_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    payment_terms_days: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    vehicles: Mapped[list["Vehicle"]] = relationship(back_populates="customer")


class Vehicle(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "vehicles"

    customer_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False, index=True)
    license_plate: Mapped[str] = mapped_column(String(30), unique=True, nullable=False, index=True)
    vin: Mapped[Optional[str]] = mapped_column(String(30), unique=True, nullable=True, index=True)
    engine_number: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    make: Mapped[str] = mapped_column(String(60), nullable=False, index=True)
    model: Mapped[str] = mapped_column(String(60), nullable=False, index=True)
    trim: Mapped[Optional[str]] = mapped_column(String(60), nullable=True)
    manufacture_year: Mapped[Optional[int]] = mapped_column(SmallInteger, nullable=True)
    vehicle_type: Mapped[str] = mapped_column(String(30), default="SEDAN", nullable=False)
    fuel_type: Mapped[str] = mapped_column(String(20), default="PETROL", nullable=False)
    transmission: Mapped[str] = mapped_column(String(20), default="AUTOMATIC", nullable=False)
    color: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    current_odometer_km: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    photo_urls: Mapped[list[str]] = mapped_column(JSONType, default=list, nullable=False)

    customer: Mapped["Customer"] = relationship(back_populates="vehicles")


class VehicleOwnershipTransfer(Base, UUIDMixin):
    __tablename__ = "vehicle_ownership_transfers"

    vehicle_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("vehicles.id", ondelete="RESTRICT"), nullable=False, index=True)
    from_customer_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False)
    to_customer_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False)
    transferred_by: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    transfer_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    transferred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)


class Appointment(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "appointments"

    appointment_no: Mapped[str] = mapped_column(String(25), unique=True, nullable=False, index=True)
    customer_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False, index=True)
    vehicle_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("vehicles.id", ondelete="RESTRICT"), nullable=False, index=True)
    service_advisor_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    branch_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("branches.id", ondelete="SET NULL"), nullable=True)
    bay_number: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    scheduled_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    scheduled_end: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    requested_services: Mapped[list[Any]] = mapped_column(JSONType, default=list, nullable=False)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(25), default="SCHEDULED", nullable=False, index=True)
    cancellation_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    customer: Mapped["Customer"] = relationship()
    vehicle: Mapped["Vehicle"] = relationship()


class VehicleMake(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "vehicle_makes"

    name: Mapped[str] = mapped_column(String(60), unique=True, nullable=False)
    country: Mapped[Optional[str]] = mapped_column(String(60), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    models: Mapped[list["VehicleModel"]] = relationship(back_populates="make", cascade="all, delete-orphan")


class VehicleModel(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "vehicle_models"

    make_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("vehicle_makes.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    vehicle_type: Mapped[str] = mapped_column(String(30), default="SEDAN", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    make: Mapped["VehicleMake"] = relationship(back_populates="models")
