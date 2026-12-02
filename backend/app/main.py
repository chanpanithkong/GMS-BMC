from contextlib import asynccontextmanager
import uuid
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.v1 import (
    appointments,
    auth,
    billing,
    customers,
    dashboard,
    employees,
    expenses,
    inspections,
    inventory,
    purchasing,
    quotations,
    reports,
    services,
    settings as settings_router,
    users,
    vehicles,
    work_orders,
    workshop,
)
from app.core.config import get_settings
from app.core.database import AsyncSessionLocal, Base, engine
from app.core.exceptions import GMSException
from app.services.seed import seed_initial_data
import app.models  # noqa: F401

settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with AsyncSessionLocal() as db:
        await seed_initial_data(db)
    yield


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
    settings_router.router,
]
for r in api_routers:
    app.include_router(r, prefix=settings.API_V1_PREFIX)
