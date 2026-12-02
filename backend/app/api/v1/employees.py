from datetime import date, datetime, timezone
from typing import Optional
import uuid
from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import CurrentUser, require_permission
from app.models.auth import User
from app.models.finance import EmployeeAttendance
from app.models.workshop import WorkOrderService
from app.schemas.common import ok

router = APIRouter(prefix="/employees", tags=["Employees & Mechanic Productivity"])


class AttendanceCheckRequest(BaseModel):
    user_id: Optional[uuid.UUID] = None
    action: str = "CHECK_IN"  # CHECK_IN or CHECK_OUT
    notes: Optional[str] = None


@router.get("")
async def list_employees(
    role_code: Optional[str] = None,
    specialization: Optional[str] = None,
    current_user: CurrentUser = Depends(require_permission("employees", "view")),
    db: AsyncSession = Depends(get_db),
):
    users = (await db.execute(select(User).options(selectinload(User.role)).order_by(User.employee_code))).scalars().all()
    tasks = (await db.execute(select(WorkOrderService))).scalars().all()

    data = []
    for u in users:
        if role_code and u.role.code != role_code.upper():
            continue
        if specialization and specialization not in (u.specializations or []):
            continue
        u_tasks = [t for t in tasks if t.mechanic_id == u.id]
        billed_hrs = sum(float(t.estimated_hours) for t in u_tasks if t.task_status == "COMPLETED")
        actual_hrs = sum(float(t.actual_hours) for t in u_tasks if t.task_status == "COMPLETED")
        eff = round((billed_hrs / actual_hrs * 100), 1) if actual_hrs > 0 else 100.0
        data.append(
            {
                "id": str(u.id),
                "employee_code": u.employee_code or "-",
                "full_name_en": u.full_name_en,
                "full_name_km": u.full_name_km,
                "phone": u.phone,
                "role_code": u.role.code if u.role else "",
                "role_name_en": u.role.name_en if u.role else "",
                "department": u.department,
                "job_title": u.job_title,
                "hourly_cost_usd": float(u.hourly_cost_usd),
                "specializations": u.specializations,
                "assigned_jobs": len(u_tasks),
                "billed_hours": round(billed_hrs, 2),
                "actual_hours": round(actual_hrs, 2),
                "efficiency_pct": eff,
                "is_active": u.is_active,
            }
        )
    return ok(data)


@router.get("/attendance")
async def list_attendance(
    work_date: Optional[date] = None,
    current_user: CurrentUser = Depends(require_permission("employees", "view")),
    db: AsyncSession = Depends(get_db),
):
    target_date = work_date or date.today()
    rows = (
        await db.execute(select(EmployeeAttendance).where(EmployeeAttendance.work_date == target_date))
    ).scalars().all()
    users = {u.id: u for u in (await db.execute(select(User))).scalars().all()}
    return ok(
        [
            {
                "id": str(r.id),
                "user_id": str(r.user_id),
                "employee_name": users[r.user_id].full_name_en if r.user_id in users else "",
                "work_date": r.work_date.isoformat(),
                "check_in_at": r.check_in_at.isoformat(),
                "check_out_at": r.check_out_at.isoformat() if r.check_out_at else None,
                "status": r.status,
                "notes": r.notes,
            }
            for r in rows
        ]
    )


@router.post("/attendance", status_code=201)
async def record_attendance(
    payload: AttendanceCheckRequest,
    current_user: CurrentUser = Depends(require_permission("employees", "view")),
    db: AsyncSession = Depends(get_db),
):
    uid = payload.user_id or current_user.id
    today = date.today()
    existing = (
        await db.execute(
            select(EmployeeAttendance).where(EmployeeAttendance.user_id == uid, EmployeeAttendance.work_date == today)
        )
    ).scalar_one_or_none()

    now = datetime.now(timezone.utc)
    if payload.action.upper() == "CHECK_OUT" and existing:
        existing.check_out_at = now
        await db.commit()
        return ok({"id": str(existing.id), "action": "CHECK_OUT", "time": now.isoformat()})

    if not existing:
        existing = EmployeeAttendance(user_id=uid, work_date=today, check_in_at=now, notes=payload.notes, created_by=current_user.id)
        db.add(existing)
        await db.commit()
    return ok({"id": str(existing.id), "action": "CHECK_IN", "time": existing.check_in_at.isoformat()})


@router.get("/productivity")
async def get_productivity_report(
    current_user: CurrentUser = Depends(require_permission("employees", "view")),
    db: AsyncSession = Depends(get_db),
):
    users = (await db.execute(select(User).options(selectinload(User.role)))).scalars().all()
    tasks = (await db.execute(select(WorkOrderService))).scalars().all()
    rows = []
    for u in users:
        if u.role and u.role.code not in ("MECHANIC", "WORKSHOP_SUPERVISOR"):
            continue
        u_tasks = [t for t in tasks if t.mechanic_id == u.id]
        completed = [t for t in u_tasks if t.task_status == "COMPLETED"]
        billed_hrs = sum(float(t.estimated_hours) for t in completed)
        actual_hrs = sum(float(t.actual_hours) for t in completed)
        labor_rev = sum(float(t.line_total_usd) for t in completed)
        rows.append(
            {
                "employee_code": u.employee_code or u.username,
                "mechanic_name": u.full_name_en,
                "assigned_jobs": len(u_tasks),
                "completed_jobs": len(completed),
                "billed_hours": round(billed_hrs, 2),
                "actual_hours": round(actual_hrs, 2),
                "efficiency_pct": round((billed_hrs / actual_hrs * 100), 1) if actual_hrs > 0 else 100.0,
                "labor_revenue_usd": round(labor_rev, 2),
            }
        )
    return ok(rows)
