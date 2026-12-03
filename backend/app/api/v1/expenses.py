import csv
import io
from datetime import date
from decimal import Decimal
from typing import Optional
import uuid
from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import CurrentUser, get_client_ip, require_permission
from app.core.exceptions import bad_request, conflict, not_found
from app.core.security import to_khr
from app.models.finance import Expense
from app.schemas.common import ok
from app.services.common import get_system_settings, next_document_number, record_audit_log

router = APIRouter(prefix="/expenses", tags=["Operational Expenses"])


class ExpenseCreateRequest(BaseModel):
    expense_date: Optional[date] = None
    category: str = Field(..., min_length=2, max_length=60)
    payee_vendor: str = Field(..., min_length=2, max_length=150)
    description: str = Field(..., min_length=2)
    amount_usd: Decimal = Field(..., gt=0)
    payment_method: str = Field(default="CASH_USD", pattern="^(CASH_USD|CASH_KHR|BANK|CARD|KHQR)$")
    receipt_url: Optional[str] = None
    status: str = Field(default="SUBMITTED", pattern="^(DRAFT|SUBMITTED)$")


class ExpenseRejectRequest(BaseModel):
    reason: str = Field(..., min_length=4)


@router.get("")
async def list_expenses(
    category: Optional[str] = None,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    current_user: CurrentUser = Depends(require_permission("expenses", "view")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Expense).order_by(Expense.expense_date.desc(), Expense.created_at.desc())
    if category:
        stmt = stmt.where(Expense.category == category.upper())
    if start_date:
        stmt = stmt.where(Expense.expense_date >= start_date)
    if end_date:
        stmt = stmt.where(Expense.expense_date <= end_date)
    rows = (await db.execute(stmt)).scalars().all()
    return ok(
        [
            {
                "id": str(e.id),
                "expense_no": e.expense_no,
                "expense_date": e.expense_date.isoformat(),
                "category": e.category,
                "payee_vendor": e.payee_vendor,
                "description": e.description,
                "amount_usd": float(e.amount_usd),
                "exchange_rate_khr": float(e.exchange_rate_khr),
                "amount_khr": float(e.amount_khr),
                "payment_method": e.payment_method,
                "receipt_url": e.receipt_url,
                "status": e.status,
                "rejection_reason": e.rejection_reason,
            }
            for e in rows
        ]
    )


@router.get("/export")
async def export_expenses_csv(
    category: Optional[str] = None,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    current_user: CurrentUser = Depends(require_permission("expenses", "view")),
    db: AsyncSession = Depends(get_db),
):
    """FR-113: Export filtered operational expenses to CSV."""
    stmt = select(Expense).order_by(Expense.expense_date.desc())
    if category:
        stmt = stmt.where(Expense.category == category.upper())
    if start_date:
        stmt = stmt.where(Expense.expense_date >= start_date)
    if end_date:
        stmt = stmt.where(Expense.expense_date <= end_date)
    rows = (await db.execute(stmt)).scalars().all()
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Expense #", "Date", "Category", "Payee", "Description", "Amount USD", "Amount KHR", "Method", "Status"])
    for e in rows:
        w.writerow([e.expense_no, e.expense_date.isoformat(), e.category, e.payee_vendor, e.description, float(e.amount_usd), float(e.amount_khr), e.payment_method, e.status])
    return Response(
        content=buf.getvalue().encode("utf-8-sig"),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="expenses.csv"'},
    )


@router.post("", status_code=201)
async def create_expense(
    payload: ExpenseCreateRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("expenses", "create")),
    db: AsyncSession = Depends(get_db),
):
    settings = await get_system_settings(db)
    rate = settings.exchange_rate_khr
    exp_no = await next_document_number(db, "EXP")
    exp = Expense(
        expense_no=exp_no,
        expense_date=payload.expense_date or date.today(),
        category=payload.category.upper(),
        payee_vendor=payload.payee_vendor,
        description=payload.description,
        amount_usd=payload.amount_usd,
        exchange_rate_khr=rate,
        amount_khr=to_khr(payload.amount_usd, rate, settings.khr_rounding_step),
        payment_method=payload.payment_method,
        receipt_url=payload.receipt_url,
        status=payload.status,
        created_by=current_user.id,
    )
    db.add(exp)
    await db.flush()
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="CREATE",
        entity_type="Expense",
        entity_id=str(exp.id),
        new_values={"expense_no": exp_no, "amount_usd": str(payload.amount_usd), "status": exp.status},
    )
    await db.commit()
    return ok({"id": str(exp.id), "expense_no": exp_no, "amount_usd": float(exp.amount_usd), "amount_khr": float(exp.amount_khr), "status": exp.status})


@router.post("/{expense_id}/submit")
async def submit_expense(
    expense_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("expenses", "create")),
    db: AsyncSession = Depends(get_db),
):
    exp = (await db.execute(select(Expense).where(Expense.id == expense_id))).scalar_one_or_none()
    if not exp:
        raise not_found("Expense")
    if exp.status not in ("DRAFT", "REJECTED"):
        raise bad_request("ERR_INVALID_STATE_TRANSITION", f"Cannot submit expense in status {exp.status}")
    exp.status = "SUBMITTED"
    await db.commit()
    return ok({"id": str(exp.id), "status": exp.status})


@router.post("/{expense_id}/approve")
async def approve_expense(
    expense_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("expenses", "approve")),
    db: AsyncSession = Depends(get_db),
):
    exp = (await db.execute(select(Expense).where(Expense.id == expense_id))).scalar_one_or_none()
    if not exp:
        raise not_found("Expense")
    if exp.status not in ("DRAFT", "SUBMITTED"):
        raise bad_request("ERR_INVALID_STATE_TRANSITION", f"Cannot approve expense in status {exp.status}")
    if exp.created_by == current_user.id and current_user.role_code not in ("SUPER_ADMIN", "GARAGE_OWNER"):
        raise conflict("ERR_SOD_VIOLATION", "Segregation of duties: submitter cannot approve own expense (BR-EXP-01)")
    exp.status = "APPROVED"
    exp.approved_by = current_user.id
    await db.commit()
    return ok({"id": str(exp.id), "status": exp.status})


@router.post("/{expense_id}/reject")
async def reject_expense(
    expense_id: uuid.UUID,
    payload: ExpenseRejectRequest,
    current_user: CurrentUser = Depends(require_permission("expenses", "approve")),
    db: AsyncSession = Depends(get_db),
):
    exp = (await db.execute(select(Expense).where(Expense.id == expense_id))).scalar_one_or_none()
    if not exp:
        raise not_found("Expense")
    exp.status = "REJECTED"
    exp.rejection_reason = payload.reason
    await db.commit()
    return ok({"id": str(exp.id), "status": exp.status})


@router.post("/{expense_id}/pay")
async def pay_expense(
    expense_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("expenses", "approve")),
    db: AsyncSession = Depends(get_db),
):
    exp = (await db.execute(select(Expense).where(Expense.id == expense_id))).scalar_one_or_none()
    if not exp:
        raise not_found("Expense")
    if exp.status not in ("APPROVED", "SUBMITTED"):
        raise bad_request("ERR_INVALID_STATE_TRANSITION", f"Cannot mark {exp.status} expense as paid")
    exp.status = "PAID"
    await db.commit()
    return ok({"id": str(exp.id), "status": exp.status})
