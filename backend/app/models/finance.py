import uuid
from datetime import datetime, date
from decimal import Decimal
from typing import Optional
from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Integer, Numeric, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import TimestampMixin, UUIDMixin, utc_now


class Invoice(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "invoices"

    invoice_number: Mapped[str] = mapped_column(String(25), unique=True, nullable=False, index=True)
    work_order_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("work_orders.id", ondelete="RESTRICT"), nullable=True, index=True)
    customer_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False, index=True)
    branch_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("branches.id", ondelete="SET NULL"), nullable=True)
    exchange_rate_khr: Mapped[Decimal] = mapped_column(Numeric(12, 4), default=Decimal("4050.0000"), nullable=False)
    subtotal_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    discount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    tax_rate_pct: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal("10.00"), nullable=False)
    tax_amount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    grand_total_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    grand_total_khr: Mapped[Decimal] = mapped_column(Numeric(18, 2), default=Decimal("0.00"), nullable=False)
    paid_amount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    balance_due_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    payment_terms_days: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    due_date: Mapped[date] = mapped_column(Date, default=date.today, nullable=False)
    status: Mapped[str] = mapped_column(String(25), default="UNPAID", nullable=False, index=True)  # UNPAID, PARTIAL, PAID, OVERDUE, CANCELLED
    credit_override_approved: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    cancellation_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)

    items: Mapped[list["InvoiceItem"]] = relationship(back_populates="invoice", cascade="all, delete-orphan")
    payments: Mapped[list["Payment"]] = relationship(back_populates="invoice")
    customer: Mapped["Customer"] = relationship("Customer")


class InvoiceItem(Base, UUIDMixin):
    __tablename__ = "invoice_items"

    invoice_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("invoices.id", ondelete="CASCADE"), nullable=False, index=True)
    item_type: Mapped[str] = mapped_column(String(20), nullable=False)  # SERVICE, PART, SUBLET
    spare_part_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("spare_parts.id", ondelete="SET NULL"), nullable=True)
    description_en: Mapped[str] = mapped_column(String(200), nullable=False)
    description_km: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    quantity: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=Decimal("1.000"), nullable=False)
    unit_cost_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    unit_price_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    discount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    is_taxable: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    line_total_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)

    invoice: Mapped["Invoice"] = relationship(back_populates="items")


class Payment(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "payments"

    payment_no: Mapped[str] = mapped_column(String(25), unique=True, nullable=False, index=True)
    invoice_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("invoices.id", ondelete="RESTRICT"), nullable=False, index=True)
    customer_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False)
    cashier_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    cash_closing_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("cash_closings.id", ondelete="SET NULL"), nullable=True)
    method: Mapped[str] = mapped_column(String(30), nullable=False)  # CASH_USD, CASH_KHR, KHQR, BANK, CARD
    currency: Mapped[str] = mapped_column(String(5), default="USD", nullable=False)  # USD or KHR
    amount_native: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    exchange_rate_khr: Mapped[Decimal] = mapped_column(Numeric(12, 4), default=Decimal("4050.0000"), nullable=False)
    amount_usd_equiv: Mapped[Decimal] = mapped_column(Numeric(15, 4), nullable=False)
    tendered_amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(18, 2), nullable=True)
    change_amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(18, 2), nullable=True)
    rounding_diff_khr: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0.00"), nullable=False)
    is_voided: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    void_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    paid_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False, index=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    invoice: Mapped["Invoice"] = relationship(back_populates="payments")


class CreditNote(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "credit_notes"

    credit_note_no: Mapped[str] = mapped_column(String(25), unique=True, nullable=False)
    invoice_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("invoices.id", ondelete="RESTRICT"), nullable=False)
    customer_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False)
    amount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)


class CashClosing(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "cash_closings"

    closing_no: Mapped[str] = mapped_column(String(25), unique=True, nullable=False)
    shift_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    cashier_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    exchange_rate_khr: Mapped[Decimal] = mapped_column(Numeric(12, 4), default=Decimal("4050.0000"), nullable=False)
    expected_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    expected_khr: Mapped[Decimal] = mapped_column(Numeric(18, 2), default=Decimal("0.00"), nullable=False)
    counted_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    counted_khr: Mapped[Decimal] = mapped_column(Numeric(18, 2), default=Decimal("0.00"), nullable=False)
    variance_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    status: Mapped[str] = mapped_column(String(35), default="POSTED", nullable=False)  # POSTED, PENDING_SUPERVISOR_APPROVAL, APPROVED
    approved_by: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


class Expense(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "expenses"

    expense_no: Mapped[str] = mapped_column(String(25), unique=True, nullable=False, index=True)
    expense_date: Mapped[date] = mapped_column(Date, default=date.today, nullable=False, index=True)
    category: Mapped[str] = mapped_column(String(60), nullable=False, index=True)  # RENT, UTILITIES, CONSUMABLES, TOOLING, SUBCONTRACTOR, MARKETING, OTHER
    payee_vendor: Mapped[str] = mapped_column(String(150), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    amount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), nullable=False)
    exchange_rate_khr: Mapped[Decimal] = mapped_column(Numeric(12, 4), default=Decimal("4050.0000"), nullable=False)
    amount_khr: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    payment_method: Mapped[str] = mapped_column(String(30), default="CASH_USD", nullable=False)
    receipt_url: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(25), default="PAID", nullable=False, index=True)  # DRAFT, SUBMITTED, APPROVED, REJECTED, PAID, CANCELLED
    approved_by: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    rejection_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


class EmployeeAttendance(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "employee_attendance"

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    work_date: Mapped[date] = mapped_column(Date, default=date.today, nullable=False, index=True)
    check_in_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
    check_out_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="PRESENT", nullable=False)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


class NotificationTemplate(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "notification_templates"

    event_key: Mapped[str] = mapped_column(String(60), unique=True, nullable=False)
    channel: Mapped[str] = mapped_column(String(20), default="TELEGRAM", nullable=False)
    template_en: Mapped[str] = mapped_column(Text, nullable=False)
    template_km: Mapped[str] = mapped_column(Text, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class NotificationLog(Base, UUIDMixin):
    __tablename__ = "notification_logs"

    event_key: Mapped[str] = mapped_column(String(60), nullable=False)
    channel: Mapped[str] = mapped_column(String(20), nullable=False)
    recipient: Mapped[str] = mapped_column(String(120), nullable=False)
    message_body: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="QUEUED", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)


class Refund(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "refunds"

    refund_no: Mapped[str] = mapped_column(String(25), unique=True, nullable=False, index=True)
    payment_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("payments.id", ondelete="RESTRICT"), nullable=True)
    invoice_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("invoices.id", ondelete="RESTRICT"), nullable=False, index=True)
    customer_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False)
    amount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), nullable=False)
    method: Mapped[str] = mapped_column(String(30), default="BANK", nullable=False)
    currency: Mapped[str] = mapped_column(String(5), default="USD", nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(25), default="DRAFT", nullable=False, index=True)  # DRAFT, APPROVED, POSTED, CANCELLED
    approved_by: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    customer: Mapped["Customer"] = relationship("Customer")
    invoice: Mapped["Invoice"] = relationship("Invoice")


class Notification(Base, UUIDMixin):
    __tablename__ = "notifications"

    user_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    severity: Mapped[str] = mapped_column(String(20), default="INFO", nullable=False)  # CRITICAL, WARNING, INFO
    title: Mapped[str] = mapped_column(String(150), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    href: Mapped[str] = mapped_column(String(150), default="/", nullable=False)
    is_read: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    read_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False, index=True)


class CustomerDeposit(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "customer_deposits"

    deposit_no: Mapped[str] = mapped_column(String(25), unique=True, nullable=False, index=True)
    customer_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False, index=True)
    amount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), nullable=False)
    applied_amount_usd: Mapped[Decimal] = mapped_column(Numeric(15, 4), default=Decimal("0.0000"), nullable=False)
    method: Mapped[str] = mapped_column(String(30), default="CASH_USD", nullable=False)
    currency: Mapped[str] = mapped_column(String(5), default="USD", nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="OPEN", nullable=False, index=True)  # OPEN, PARTIAL, APPLIED
    applied_invoice_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid(as_uuid=True), ForeignKey("invoices.id", ondelete="SET NULL"), nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    customer: Mapped["Customer"] = relationship("Customer")
