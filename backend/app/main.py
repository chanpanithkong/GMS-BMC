import asyncio
from contextlib import asynccontextmanager
import logging
import uuid
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.api.v1 import (
    appointments,
    attachments,
    auth,
    billing,
    customers,
    dashboard,
    employees,
    expenses,
    inspections,
    inventory,
    notifications,
    purchasing,
    quotations,
    reports,
    services,
    settings as settings_router,
    users,
    vehicles,
    warranties,
    work_orders,
    workshop,
)
from app.core.config import get_settings
from app.core.database import AsyncSessionLocal, Base, engine
from app.core.exceptions import GMSException
from app.services.seed import seed_initial_data
import app.models  # noqa: F401

settings = get_settings()


async def _ensure_schema_columns(conn) -> None:
    """Idempotently add new SRS v1.0 columns to pre-existing PostgreSQL/SQLite tables."""
    statements = [
        ("service_catalog", "warranty_days", "INTEGER NOT NULL DEFAULT 0"),
        ("service_catalog", "maintenance_interval_km", "INTEGER NOT NULL DEFAULT 0"),
        ("service_catalog", "maintenance_interval_months", "INTEGER NOT NULL DEFAULT 0"),
        ("spare_parts", "warranty_days", "INTEGER NOT NULL DEFAULT 0"),
        ("work_orders", "progress_token", "VARCHAR(64)"),
        ("work_orders", "credit_authorized", "BOOLEAN NOT NULL DEFAULT FALSE"),
        ("work_orders", "credit_authorized_by", "UUID"),
        ("work_orders", "credit_reason", "TEXT"),
        ("work_order_parts", "is_customer_supplied", "BOOLEAN NOT NULL DEFAULT FALSE"),
        ("payments", "tendered_amount", "NUMERIC(18, 2)"),
        ("payments", "change_amount", "NUMERIC(18, 2)"),
        ("payments", "rounding_diff_khr", "NUMERIC(12, 2) NOT NULL DEFAULT 0.00"),
        ("expenses", "status", "VARCHAR(25) NOT NULL DEFAULT 'PAID'"),
        ("expenses", "approved_by", "UUID"),
        ("expenses", "rejection_reason", "TEXT"),
        ("users", "mfa_enabled", "BOOLEAN NOT NULL DEFAULT FALSE"),
        ("users", "mfa_secret", "VARCHAR(64)"),
    ]
    dialect = conn.dialect.name
    for table, col, ddl in statements:
        if dialect == "postgresql":
            await conn.execute(text(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {col} {ddl}"))
        else:
            existing = {r[1] for r in (await conn.execute(text(f"PRAGMA table_info({table})"))).fetchall()}
            if col not in existing:
                sqlite_ddl = ddl.replace("UUID", "CHAR(32)").replace("FALSE", "0")
                await conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {col} {sqlite_ddl}"))


logger = logging.getLogger("gms.worker")


async def _housekeeping_loop(app_ref: FastAPI) -> None:
    """Periodic asyncio worker running overdue invoice checks, 24h reminders & outbound sweep."""
    from app.services.housekeeping_service import run_housekeeping_cycle

    interval = max(30, int(settings.HOUSEKEEPING_INTERVAL_SECONDS))
    try:
        await asyncio.sleep(5)
        while True:
            try:
                async with AsyncSessionLocal() as db:
                    res = await run_housekeeping_cycle(db)
                    app_ref.state.last_housekeeping_summary = res.get("summary")
            except Exception as exc:
                logger.warning("Background housekeeping iteration failed: %s", exc)
            await asyncio.sleep(interval)
    except asyncio.CancelledError:
        return


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await _ensure_schema_columns(conn)
    async with AsyncSessionLocal() as db:
        await seed_initial_data(db)

    worker_task = None
    app.state.scheduler_active = False
    if settings.ENABLE_BACKGROUND_WORKER and settings.ENVIRONMENT != "test":
        app.state.scheduler_active = True
        worker_task = asyncio.create_task(_housekeeping_loop(app))
    try:
        yield
    finally:
        app.state.scheduler_active = False
        if worker_task is not None:
            worker_task.cancel()
            try:
                await worker_task
            except asyncio.CancelledError:
                pass


app = FastAPI(
    title=settings.APP_NAME,
    version=settings.APP_VERSION,
    openapi_url=f"{settings.API_V1_PREFIX}/openapi.json",
    docs_url="/docs",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_request_id_header(request: Request, call_next):
    req_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
    response = await call_next(request)
    response.headers["X-Request-ID"] = req_id
    return response


@app.exception_handler(GMSException)
async def gms_exception_handler(request: Request, exc: GMSException):
    return JSONResponse(status_code=exc.status_code, content=exc.detail)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    errs = [
        {
            "field": ".".join(str(x) for x in e.get("loc", [])),
            "message_en": e.get("msg", "Invalid input"),
            "message_km": "ទិន្នន័យបញ្ចូលមិនត្រឹមត្រូវ",
        }
        for e in exc.errors()
    ]
    return JSONResponse(
        status_code=422,
        content={
            "success": False,
            "error": {
                "code": "ERR_VALIDATION_FAILED",
                "message": "Input validation failed",
                "details": errs,
            },
        },
    )


@app.get("/health/live")
async def health_live():
    return {"status": "live", "service": "gms-backend"}


@app.get("/health/ready")
async def health_ready():
    return {"status": "ready", "version": settings.APP_VERSION}


api_routers = [
    auth.router,
    attachments.router,
    dashboard.router,
    users.router,
    customers.router,
    vehicles.router,
    appointments.router,
    services.router,
    inspections.router,
    quotations.router,
    work_orders.router,
    workshop.router,
    inventory.router,
    purchasing.router,
    billing.router,
    expenses.router,
    employees.router,
    reports.router,
    warranties.router,
    notifications.router,
    settings_router.router,
]
for r in api_routers:
    app.include_router(r, prefix=settings.API_V1_PREFIX)
