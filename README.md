# Garage Management System (GMS) — ICT BMC

Implementation of **ICTBMC-GMS-SRS-2026-001** (Version 1.0): Enterprise Web-Based Automotive Workshop, Repair Order, Spare Parts Inventory, CRM, and Dual-Currency (USD/KHR) Financial Management Platform for the Kingdom of Cambodia.

## Architecture
- **Frontend (`frontend/`)**: Next.js (App Router, TypeScript, Tailwind CSS, shadcn/ui-style primitives, Lucide icons, Recharts, EN/KM bilingual dictionary).
- **Backend (`backend/`)**: Python FastAPI (async SQLAlchemy 2.0, Pydantic v2, Alembic, Argon2id, JWT + HttpOnly Refresh Cookies, RBAC across 10 roles, WeasyPrint/ReportLab PDF & OpenPyXL Excel exports).
- **Database**: PostgreSQL 16 (with `pg_trgm`, `NUMERIC(15,4)` USD & `NUMERIC(18,2)` KHR precision, row-level locking `SELECT FOR UPDATE`, immutable audit/inventory ledgers).
- **Storage & Edge**: MinIO S3-compatible object storage + Nginx reverse proxy (`nginx/nginx.conf`).

## Quick Start (Docker Compose)
```bash
cp .env.example .env
docker compose up --build
```

## Local Development
### Backend
```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

### Frontend
```bash
cd frontend
pnpm install
pnpm dev
```

## Default Seed Accounts
- Super Admin: `admin` / `Admin@2026!`
- Garage Owner: `owner` / `Owner@2026!`
- General Manager: `manager` / `Manager@2026!`
- Service Advisor: `advisor` / `Advisor@2026!`
- Workshop Supervisor: `supervisor` / `Super@2026!`
- Mechanic: `mechanic` / `Mech@2026!`
- Inventory Manager: `inventory` / `Inv@2026!`
- Cashier: `cashier` / `Cashier@2026!`
- Accountant: `accountant` / `Acc@2026!`
- Receptionist: `receptionist` / `Recep@2026!`
