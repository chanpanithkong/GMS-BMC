from datetime import datetime, timezone
from decimal import Decimal
from typing import Optional
import uuid
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import CurrentUser, require_permission
from app.core.exceptions import bad_request, not_found
from app.models.auth import User
from app.models.workshop import WorkOrder, WorkOrderService, WorkOrderTimeLog
from app.schemas.common import ok

router = APIRouter(prefix="/workshop", tags=["Workshop & Bay Control"])


class AssignTaskRequest(BaseModel):
    mechanic_id: Optional[uuid.UUID] = None
    bay_number: Optional[str] = None


class TaskTimerRequest(BaseModel):
    action: str = Field(..., pattern="^(START|PAUSE|COMPLETE)$")
    notes: Optional[str] = None


@router.get("/board")
async def get_workshop_board(
    mechanic_id: Optional[uuid.UUID] = None,
    bay_number: Optional[str] = None,
    current_user: CurrentUser = Depends(require_permission("workshop", "view")),
    db: AsyncSession = Depends(get_db),
):
    active_statuses = ["APPROVED", "WAITING_FOR_PARTS", "IN_PROGRESS", "ON_HOLD", "COMPLETED", "QUALITY_INSPECTION", "READY_FOR_PICKUP"]
    stmt = (
        select(WorkOrder)
        .options(selectinload(WorkOrder.customer), selectinload(WorkOrder.vehicle), selectinload(WorkOrder.services))
        .where(WorkOrder.status.in_(active_statuses))
        .order_by(WorkOrder.created_at.desc())
    )
    if bay_number:
        stmt = stmt.where(WorkOrder.bay_number == bay_number)
    wos = (await db.execute(stmt)).scalars().all()

    mech_users = (await db.execute(select(User))).scalars().all()
    mech_map = {str(u.id): u.full_name_en for u in mech_users}

    board = []
    for wo in wos:
        tasks = wo.services
        if mechanic_id:
            tasks = [t for t in tasks if t.mechanic_id == mechanic_id]
            if not tasks:
                continue
        board.append(
            {
                "id": str(wo.id),
                "wo_number": wo.wo_number,
                "status": wo.status,
                "priority": wo.priority,
                "bay_number": wo.bay_number,
                "license_plate": wo.vehicle.license_plate if wo.vehicle else "",
                "vehicle_label": f"{wo.vehicle.make} {wo.vehicle.model}" if wo.vehicle else "",
                "customer_name": wo.customer.name_en if wo.customer else "",
                "estimated_completion": wo.estimated_completion.isoformat() if wo.estimated_completion else None,
                "tasks": [
                    {
                        "id": str(t.id),
                        "description_en": t.description_en,
                        "mechanic_id": str(t.mechanic_id) if t.mechanic_id else None,
                        "mechanic_name": mech_map.get(str(t.mechanic_id), "Unassigned") if t.mechanic_id else "Unassigned",
                        "task_status": t.task_status,
                        "estimated_hours": float(t.estimated_hours),
                        "actual_hours": float(t.actual_hours),
                        "elapsed_seconds": t.elapsed_seconds,
                        "timer_started_at": t.timer_started_at.isoformat() if t.timer_started_at else None,
                        "is_supplemental": t.is_supplemental,
                        "supplemental_approved": t.supplemental_approved,
                    }
                    for t in tasks
                ],
            }
        )
    return ok(board)


@router.post("/tasks/{task_id}/assign")
async def assign_task(
    task_id: uuid.UUID,
    payload: AssignTaskRequest,
    current_user: CurrentUser = Depends(require_permission("workshop", "update")),
    db: AsyncSession = Depends(get_db),
):
    task = (await db.execute(select(WorkOrderService).where(WorkOrderService.id == task_id))).scalar_one_or_none()
    if not task:
        raise not_found("Work Order Task")
    wo = (await db.execute(select(WorkOrder).where(WorkOrder.id == task.work_order_id))).scalar_one_or_none()
    if payload.mechanic_id:
        task.mechanic_id = payload.mechanic_id
    if payload.bay_number and wo:
        wo.bay_number = payload.bay_number
    if wo and wo.status == "APPROVED":
        wo.status = "IN_PROGRESS"
    await db.commit()
    return ok({"task_id": str(task.id), "mechanic_id": str(task.mechanic_id) if task.mechanic_id else None, "bay_number": wo.bay_number if wo else None})


@router.post("/tasks/{task_id}/timer")
async def task_timer_action(
    task_id: uuid.UUID,
    payload: TaskTimerRequest,
    current_user: CurrentUser = Depends(require_permission("workshop", "update")),
    db: AsyncSession = Depends(get_db),
):
    task = (await db.execute(select(WorkOrderService).where(WorkOrderService.id == task_id))).scalar_one_or_none()
    if not task:
        raise not_found("Work Order Task")

    # BR-006 & AC-008: Supplemental line cannot be worked on before customer approval
    if task.is_supplemental and not task.supplemental_approved:
        raise bad_request(
            "ERR_SUPPLEMENTAL_UNAPPROVED",
            "Customer supplemental approval is required before starting this task (BR-006)",
        )

    wo = (
        await db.execute(select(WorkOrder).options(selectinload(WorkOrder.services)).where(WorkOrder.id == task.work_order_id))
    ).scalar_one_or_none()
    now = datetime.now(timezone.utc)
    if task.mechanic_id is None:
        task.mechanic_id = current_user.id

    if payload.action == "START":
        if task.task_status != "IN_PROGRESS":
            task.timer_started_at = now
            task.task_status = "IN_PROGRESS"
        if wo and wo.status in ("APPROVED", "WAITING_FOR_PARTS", "ON_HOLD"):
            wo.status = "IN_PROGRESS"
    elif payload.action == "PAUSE":
        if task.timer_started_at:
            start = task.timer_started_at.replace(tzinfo=timezone.utc) if task.timer_started_at.tzinfo is None else task.timer_started_at
            delta = max(0, int((now - start).total_seconds()))
            task.elapsed_seconds += delta
            task.timer_started_at = None
        task.task_status = "PAUSED"
    elif payload.action == "COMPLETE":
        if task.timer_started_at:
            start = task.timer_started_at.replace(tzinfo=timezone.utc) if task.timer_started_at.tzinfo is None else task.timer_started_at
            delta = max(0, int((now - start).total_seconds()))
            task.elapsed_seconds += delta
            task.timer_started_at = None
        task.task_status = "COMPLETED"
        task.actual_hours = round(Decimal(str(task.elapsed_seconds)) / Decimal("3600"), 3)
        if task.actual_hours == Decimal("0.000"):
            task.actual_hours = Decimal("0.250")

    if payload.notes:
        task.technician_notes = payload.notes

    db.add(
        WorkOrderTimeLog(
            work_order_service_id=task.id,
            mechanic_id=current_user.id,
            action=payload.action,
            notes=payload.notes,
        )
    )

    # FR-033: Transition WO to QUALITY_INSPECTION when all tasks complete
    if wo and payload.action == "COMPLETE" and all(s.task_status == "COMPLETED" for s in wo.services):
        wo.status = "QUALITY_INSPECTION"
        wo.completed_at = now

    await db.commit()
    return ok(
        {
            "task_id": str(task.id),
            "task_status": task.task_status,
            "elapsed_seconds": task.elapsed_seconds,
            "elapsed_minutes": round(task.elapsed_seconds / 60, 2),
            "wo_status": wo.status if wo else None,
        }
    )
