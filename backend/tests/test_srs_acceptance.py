from datetime import datetime, timedelta, timezone
import pytest
from httpx import AsyncClient
from tests.conftest import login_as


@pytest.mark.asyncio
async def test_ac001_auth_and_rbac(client: AsyncClient):
    # Unauthenticated call -> 401
    r_unauth = await client.get("/api/v1/customers")
    assert r_unauth.status_code == 401

    # Mechanic attempting POST /invoices -> 403
    mech_token = await login_as(client, "mechanic", "Mech@2026!")
    r_forbid = await client.post(
        "/api/v1/invoices",
        headers={"Authorization": f"Bearer {mech_token}"},
        json={"items": []},
    )
    assert r_forbid.status_code == 403

    # Admin login returns JWT + permissions
    admin_resp = await client.post("/api/v1/auth/login", json={"username": "admin", "password": "Admin@2026!"})
    assert admin_resp.status_code == 200
    data = admin_resp.json()["data"]
    assert data["access_token"]
    assert "work_orders" in data["permissions"]


@pytest.mark.asyncio
async def test_ac002_customer_vehicle_and_ac003_appointment_conflict(client: AsyncClient):
    token = await login_as(client, "advisor", "Advisor@2026!")
    hdrs = {"Authorization": f"Bearer {token}"}

    # Vehicle without customer_id -> 422
    r_bad = await client.post("/api/v1/vehicles", headers=hdrs, json={"license_plate": "PP 2XY-9999", "make": "Toyota", "model": "Prius"})
    assert r_bad.status_code == 422

    # Valid customer + vehicle
    r_cust = await client.post(
        "/api/v1/customers",
        headers=hdrs,
        json={"customer_type": "INDIVIDUAL", "name_en": "Dara Test", "name_km": "តារា តេស្ត", "phone_primary": "012998877"},
    )
    assert r_cust.status_code == 201
    cust_id = r_cust.json()["data"]["id"]

    r_veh = await client.post(
        "/api/v1/vehicles",
        headers=hdrs,
        json={"customer_id": cust_id, "license_plate": "PP 2XY-9999", "make": "Toyota", "model": "Prius", "current_odometer_km": 52000},
    )
    assert r_veh.status_code == 201
    veh_id = r_veh.json()["data"]["id"]

    # AC-003: Overlapping appointment -> 409 Conflict
    start = (datetime.now(timezone.utc) + timedelta(days=1)).replace(hour=9, minute=0, second=0, microsecond=0)
    end = start + timedelta(hours=2)
    r_apt1 = await client.post(
        "/api/v1/appointments",
        headers=hdrs,
        json={"customer_id": cust_id, "vehicle_id": veh_id, "scheduled_start": start.isoformat(), "scheduled_end": end.isoformat()},
    )
    assert r_apt1.status_code == 201

    r_apt2 = await client.post(
        "/api/v1/appointments",
        headers=hdrs,
        json={"customer_id": cust_id, "vehicle_id": veh_id, "scheduled_start": (start + timedelta(minutes=30)).isoformat(), "scheduled_end": (end + timedelta(minutes=30)).isoformat()},
    )
    assert r_apt2.status_code == 409

    # AC-004: Odometer regression blocked unless override
    r_ins_bad = await client.post(
        "/api/v1/inspections",
        headers=hdrs,
        json={"vehicle_id": veh_id, "odometer_km": 45000, "fuel_level": "HALF", "checklist_results": {"tires": "PASS"}},
    )
    assert r_ins_bad.status_code == 422

    r_ins_ok = await client.post(
        "/api/v1/inspections",
        headers=hdrs,
        json={"vehicle_id": veh_id, "odometer_km": 52500, "fuel_level": "FULL", "checklist_results": {"tires": "PASS"}},
    )
    assert r_ins_ok.status_code == 201
    ins_id = r_ins_ok.json()["data"]["id"]

    r_pdf = await client.get(f"/api/v1/inspections/{ins_id}/pdf", headers=hdrs)
    assert r_pdf.status_code == 200
    assert r_pdf.content.startswith(b"%PDF")


@pytest.mark.asyncio
async def test_ts001_ts002_ts003_ts005_end_to_end_lifecycle(client: AsyncClient):
    adv_token = await login_as(client, "advisor", "Advisor@2026!")
    inv_token = await login_as(client, "inventory", "Inv@2026!")
    mech_token = await login_as(client, "mechanic", "Mech@2026!")
    sup_token = await login_as(client, "supervisor", "Super@2026!")
    cash_token = await login_as(client, "cashier", "Cashier@2026!")
    admin_token = await login_as(client, "admin", "Admin@2026!")

    adv_h = {"Authorization": f"Bearer {adv_token}"}
    inv_h = {"Authorization": f"Bearer {inv_token}"}
    mech_h = {"Authorization": f"Bearer {mech_token}"}
    sup_h = {"Authorization": f"Bearer {sup_token}"}
    cash_h = {"Authorization": f"Bearer {cash_token}"}
    adm_h = {"Authorization": f"Bearer {admin_token}"}

    # Fetch seeded customer, vehicle, and part
    custs = (await client.get("/api/v1/customers", headers=adv_h)).json()["data"]
    cust_id = custs[0]["id"]
    vehs = (await client.get(f"/api/v1/vehicles?customer_id={cust_id}", headers=adv_h)).json()["data"]
    veh_id = vehs[0]["id"]

    parts = (await client.get("/api/v1/spare-parts?q=OIL-5W30-4L", headers=inv_h)).json()["data"]
    oil_part = parts[0]
    initial_stock = oil_part["total_stock"]

    # AC-006: Empty Draft Work Order cannot transition to APPROVED -> 400
    r_empty_wo = await client.post(
        "/api/v1/work-orders",
        headers=adm_h,
        json={"customer_id": cust_id, "vehicle_id": veh_id, "customer_complaints": "Check noise", "allow_multiple_wo_override": True},
    )
    assert r_empty_wo.status_code == 201
    empty_wo_id = r_empty_wo.json()["data"]["id"]
    r_empty_trans = await client.patch(f"/api/v1/work-orders/{empty_wo_id}/status", headers=adm_h, json={"new_status": "APPROVED"})
    assert r_empty_trans.status_code == 400

    # Cancel empty WO cleanly (BR-011 requires >=10 chars reason)
    r_cancel_empty = await client.patch(
        f"/api/v1/work-orders/{empty_wo_id}/status",
        headers=adm_h,
        json={"new_status": "CANCELLED", "reason": "Duplicate test draft work order"},
    )
    assert r_cancel_empty.status_code == 200

    # AC-005: Quotation -> Revise -> Approve -> Convert to WO
    r_qt1 = await client.post(
        "/api/v1/quotations",
        headers=adv_h,
        json={
            "customer_id": cust_id,
            "vehicle_id": veh_id,
            "items": [
                {"item_type": "SERVICE", "description_en": "Synthetic Oil Service", "quantity": 1, "unit_price_usd": 20},
                {"item_type": "PART", "spare_part_id": oil_part["id"], "description_en": oil_part["name_en"], "quantity": 4, "unit_price_usd": 13.5},
            ],
        },
    )
    assert r_qt1.status_code == 201
    qt1_id = r_qt1.json()["data"]["id"]

    r_qt2 = await client.post(
        f"/api/v1/quotations/{qt1_id}/revise",
        headers=adv_h,
        json={
            "items": [
                {"item_type": "SERVICE", "description_en": "Synthetic Oil Service", "quantity": 1, "unit_price_usd": 25},
                {"item_type": "PART", "spare_part_id": oil_part["id"], "description_en": oil_part["name_en"], "quantity": 4, "unit_price_usd": 13.5},
            ],
            "notes": "Updated labor price",
        },
    )
    assert r_qt2.status_code == 201
    qt2_data = r_qt2.json()["data"]
    assert qt2_data["revision_no"] == 2
    qt2_id = qt2_data["id"]

    r_app = await client.post(f"/api/v1/quotations/{qt2_id}/approve", headers=adv_h, json={"approved_by_name": "Customer Walk-In"})
    assert r_app.status_code == 200

    r_conv = await client.post(f"/api/v1/quotations/{qt2_id}/convert-to-wo", headers=adv_h)
    assert r_conv.status_code == 201
    wo_id = r_conv.json()["data"]["id"]

    # AC-007: Atomic stock issue + Zero-stock block
    r_issue = await client.post(
        f"/api/v1/work-orders/{wo_id}/parts/issue",
        headers=inv_h,
        json={"items": [{"part_id": oil_part["id"], "qty": 4}]},
    )
    assert r_issue.status_code == 200
    assert r_issue.json()["data"]["issued"][0]["remaining_stock"] == pytest.approx(60.0)
    updated_oil = (await client.get("/api/v1/spare-parts?q=OIL-5W30-4L", headers=inv_h)).json()["data"][0]
    assert updated_oil["total_stock"] == pytest.approx(initial_stock - 4.0)

    r_over_issue = await client.post(
        f"/api/v1/work-orders/{wo_id}/parts/issue",
        headers=inv_h,
        json={"items": [{"part_id": oil_part["id"], "qty": 9999}]},
    )
    assert r_over_issue.status_code == 409

    # AC-008: Supplemental line requires approval before mechanic clock-in
    r_supp = await client.post(
        f"/api/v1/work-orders/{wo_id}/services",
        headers=adv_h,
        json={"description_en": "Supplemental Brake Flush", "estimated_hours": 1, "unit_price_usd": 15, "is_supplemental": True},
    )
    assert r_supp.status_code == 201
    supp_id = r_supp.json()["data"]["id"]

    r_timer_blk = await client.post(f"/api/v1/workshop/tasks/{supp_id}/timer", headers=mech_h, json={"action": "START"})
    assert r_timer_blk.status_code == 400

    r_supp_ok = await client.post(f"/api/v1/work-orders/{wo_id}/supplemental/approve", headers=adv_h, json={"approved_by_name": "Customer Phone Approval"})
    assert r_supp_ok.status_code == 200

    # Complete all tasks -> WO moves to QUALITY_INSPECTION
    wo_detail = (await client.get(f"/api/v1/work-orders/{wo_id}", headers=mech_h)).json()["data"]
    for svc in wo_detail["services"]:
        assert (await client.post(f"/api/v1/workshop/tasks/{svc['id']}/timer", headers=mech_h, json={"action": "START"})).status_code == 200
        assert (await client.post(f"/api/v1/workshop/tasks/{svc['id']}/timer", headers=mech_h, json={"action": "COMPLETE"})).status_code == 200

    # TS-002 / AC-009: Cannot deliver without QC sign-off -> 422
    r_no_qc = await client.patch(f"/api/v1/work-orders/{wo_id}/status", headers=adv_h, json={"new_status": "READY_FOR_PICKUP"})
    assert r_no_qc.status_code == 422

    # Supervisor QC signoff
    r_qc = await client.post(f"/api/v1/work-orders/{wo_id}/qc-signoff", headers=sup_h, json={"qc_checklist": {"test_drive": "PASS"}, "passed": True})
    assert r_qc.status_code == 200
    assert r_qc.json()["data"]["status"] == "READY_FOR_PICKUP"

    # AC-010 & TS-003: Generate invoice -> locks WO (TS-005) -> Split USD + KHR payment
    r_inv = await client.post("/api/v1/invoices", headers=cash_h, json={"work_order_id": wo_id})
    assert r_inv.status_code == 201
    inv_data = r_inv.json()["data"]
    inv_id = inv_data["id"]
    total_usd = inv_data["grand_total_usd"]

    # TS-005: Editing locked WO fails
    r_locked = await client.post(
        f"/api/v1/work-orders/{wo_id}/services",
        headers=adv_h,
        json={"description_en": "Post-Invoice Edit", "estimated_hours": 1, "unit_price_usd": 10},
    )
    assert r_locked.status_code == 400

    # Partial USD payment
    half = round(total_usd / 2, 2)
    r_p1 = await client.post(
        f"/api/v1/invoices/{inv_id}/payments",
        headers=cash_h,
        json={"method": "CASH_USD", "currency": "USD", "amount_native": half},
    )
    assert r_p1.status_code == 201
    assert r_p1.json()["data"]["status"] == "PARTIAL"

    # Remaining in KHR (locked rate 4050)
    rem_usd = r_p1.json()["data"]["balance_due_usd"]
    rem_khr = round(rem_usd * 4050)
    r_p2 = await client.post(
        f"/api/v1/invoices/{inv_id}/payments",
        headers=cash_h,
        json={"method": "CASH_KHR", "currency": "KHR", "amount_native": rem_khr},
    )
    assert r_p2.status_code == 201
    assert r_p2.json()["data"]["status"] == "PAID"

    # AC-014: Audit log + Invoice cancellation
    r_inv_cancel = await client.post(
        f"/api/v1/invoices/{inv_id}/cancel",
        headers=adm_h,
        json={"reason": "Customer requested re-billing under corporate TIN"},
    )
    assert r_inv_cancel.status_code == 200
    assert r_inv_cancel.json()["data"]["status"] == "CANCELLED"

    audits = (await client.get("/api/v1/audit-logs?entity_type=Invoice", headers=adm_h)).json()["data"]
    assert any(a["action"] == "CANCEL" and a["entity_id"] == inv_id for a in audits)


@pytest.mark.asyncio
async def test_ac011_grn_wac_and_ac012_cash_closing_and_reports(client: AsyncClient):
    inv_token = await login_as(client, "inventory", "Inv@2026!")
    cash_token = await login_as(client, "cashier", "Cashier@2026!")
    acc_token = await login_as(client, "accountant", "Acc@2026!")
    inv_h = {"Authorization": f"Bearer {inv_token}"}
    cash_h = {"Authorization": f"Bearer {cash_token}"}
    acc_h = {"Authorization": f"Bearer {acc_token}"}

    # AC-011: Create part with 10 units @ $10.00, receive 10 units @ $12.00 -> WAC = $11.00
    r_sp = await client.post(
        "/api/v1/spare-parts",
        headers=inv_h,
        json={"sku": "WAC-TEST-01", "name_en": "WAC Test Filter", "category": "Filters", "uom": "PCS", "wac_cost_usd": 10.0, "selling_price_usd": 18.0, "initial_stock_qty": 10.0},
    )
    assert r_sp.status_code == 201
    sp_id = r_sp.json()["data"]["id"]

    sups = (await client.get("/api/v1/suppliers", headers=inv_h)).json()["data"]
    r_po = await client.post(
        "/api/v1/purchase-orders",
        headers=inv_h,
        json={"supplier_id": sups[0]["id"], "items": [{"part_id": sp_id, "qty": 10, "unit_cost_usd": 12.0}]},
    )
    assert r_po.status_code == 201
    po_id = r_po.json()["data"]["id"]

    r_grn = await client.post(
        "/api/v1/grn",
        headers=inv_h,
        json={"po_id": po_id, "supplier_inv_no": "SUP-INV-77", "items": [{"part_id": sp_id, "received_qty": 10, "unit_cost_usd": 12.0}]},
    )
    assert r_grn.status_code == 201
    assert r_grn.json()["data"]["po_status"] == "RECEIVED"

    updated_sp = (await client.get("/api/v1/spare-parts?q=WAC-TEST-01", headers=inv_h)).json()["data"][0]
    assert updated_sp["total_stock"] == pytest.approx(20.0)
    assert updated_sp["wac_cost_usd"] == pytest.approx(11.0)

    # AC-012: Cash closing with huge discrepancy -> PENDING_SUPERVISOR_APPROVAL
    r_close = await client.post(
        "/api/v1/cash-closings",
        headers=cash_h,
        json={"shift_date": datetime.now(timezone.utc).date().isoformat(), "counted_usd": 500.0, "counted_khr": 0.0, "notes": "Over test"},
    )
    assert r_close.status_code == 201
    assert r_close.json()["data"]["status"] == "PENDING_SUPERVISOR_APPROVAL"

    # Reports PDF & XLSX export (AC-013 / RPT-001..014)
    r_pdf = await client.get("/api/v1/reports/inventory-valuation/export?format=pdf", headers=acc_h)
    assert r_pdf.status_code == 200 and r_pdf.content.startswith(b"%PDF")

    r_xlsx = await client.get("/api/v1/reports/revenue-summary/export?format=xlsx", headers=acc_h)
    assert r_xlsx.status_code == 200 and len(r_xlsx.content) > 500


@pytest.mark.asyncio
async def test_srs_v1_warranty_refund_journal_and_reports(client: AsyncClient):
    adv_h = {"Authorization": f"Bearer {await login_as(client, 'advisor', 'Advisor@2026!')}"}
    acc_h = {"Authorization": f"Bearer {await login_as(client, 'accountant', 'Acc@2026!')}"}
    own_h = {"Authorization": f"Bearer {await login_as(client, 'owner', 'Owner@2026!')}"}
    cash_h = {"Authorization": f"Bearer {await login_as(client, 'cashier', 'Cashier@2026!')}"}

    vehs = (await client.get("/api/v1/vehicles", headers=adv_h)).json()["data"]
    veh = vehs[0]

    # FR-119 / FR-120 / FR-121: Register warranty, check coverage, submit claim -> approve creates zero-price WO
    r_war = await client.post(
        "/api/v1/warranties",
        headers=adv_h,
        json={
            "vehicle_id": veh["id"],
            "coverage_type": "COMPREHENSIVE",
            "coverage_notes": "Brake pads & workmanship warranty",
            "warranty_days": 180,
            "mileage_limit_km": 10000,
            "start_odometer_km": veh["current_odometer_km"],
        },
    )
    assert r_war.status_code == 201
    war_id = r_war.json()["data"]["id"]

    r_chk = await client.get(f"/api/v1/warranties/check?q={veh['license_plate']}", headers=adv_h)
    assert r_chk.status_code == 200 and len(r_chk.json()["data"]) >= 1

    r_clm = await client.post(
        "/api/v1/warranties/claims",
        headers=adv_h,
        json={"warranty_id": war_id, "mileage_at_claim": veh["current_odometer_km"] + 500, "issue_description": "Brake squeal comeback within coverage"},
    )
    assert r_clm.status_code == 201
    clm_id = r_clm.json()["data"]["id"]

    r_clm_app = await client.post(f"/api/v1/warranties/claims/{clm_id}/approve", headers=own_h)
    assert r_clm_app.status_code == 200
    assert r_clm_app.json()["data"]["claim_wo_number"].startswith("WO-")

    # FR-106 / BR-BIL-05 & SoD: Create invoice, collect payment, create & approve/post refund
    custs = (await client.get("/api/v1/customers", headers=adv_h)).json()["data"]
    r_inv = await client.post(
        "/api/v1/invoices",
        headers=cash_h,
        json={
            "customer_id": custs[0]["id"],
            "items": [{"item_type": "SERVICE", "description_en": "Diagnostic Check", "quantity": 1, "unit_price_usd": 40.0}],
        },
    )
    assert r_inv.status_code == 201
    inv_id = r_inv.json()["data"]["id"]
    total = r_inv.json()["data"]["grand_total_usd"]
    assert (await client.post(f"/api/v1/invoices/{inv_id}/payments", headers=cash_h, json={"method": "CASH_USD", "currency": "USD", "amount_native": total})).status_code == 201

    r_rfd = await client.post(
        "/api/v1/payments/refunds",
        headers=cash_h,
        json={"invoice_id": inv_id, "amount_usd": 10.0, "method": "CASH_USD", "currency": "USD", "reason": "Goodwill service fee adjustment"},
    )
    assert r_rfd.status_code == 201
    rfd_id = r_rfd.json()["data"]["id"]
    assert (await client.post(f"/api/v1/payments/refunds/{rfd_id}/approve", headers=acc_h)).status_code == 200
    assert (await client.post(f"/api/v1/payments/refunds/{rfd_id}/post", headers=acc_h)).status_code == 200

    # RPT-01..24 catalog + balanced Accounting Journal Export (Appendix F)
    r_cat = await client.get("/api/v1/reports", headers=acc_h)
    assert r_cat.status_code == 200 and len(r_cat.json()["data"]) == 24

    r_jnl = await client.get("/api/v1/reports/accounting-journal", headers=acc_h)
    assert r_jnl.status_code == 200
    assert r_jnl.json()["data"]["balanced"] is True

    # FR-016: Customer Statement PDF + BR-EXP-01 Expense Approval + SoD + Pay
    r_stmt = await client.get(f"/api/v1/customers/{custs[0]['id']}/statement", headers=adv_h)
    assert r_stmt.status_code == 200 and r_stmt.content.startswith(b"%PDF")

    r_exp = await client.post(
        "/api/v1/expenses",
        headers=acc_h,
        json={"category": "UTILITIES", "payee_vendor": "EDC Phnom Penh", "description": "Electricity Bill", "amount_usd": 120.0, "status": "SUBMITTED"},
    )
    assert r_exp.status_code == 201 and r_exp.json()["data"]["status"] == "SUBMITTED"
    exp_id = r_exp.json()["data"]["id"]
    # SoD: submitter (accountant) cannot approve own expense -> 409
    assert (await client.post(f"/api/v1/expenses/{exp_id}/approve", headers=acc_h)).status_code == 409
    # Owner approves and marks paid
    assert (await client.post(f"/api/v1/expenses/{exp_id}/approve", headers=own_h)).status_code == 200
    assert (await client.post(f"/api/v1/expenses/{exp_id}/pay", headers=acc_h)).status_code == 200
    assert (await client.post(f"/api/v1/expenses/{exp_id}/pay", headers=acc_h)).status_code == 400

    # FR-092 / FR-105 / UI-IAM-04: PO PDF, Void Payment, and Account login-history + catalogs
    pos = (await client.get("/api/v1/purchase-orders", headers=own_h)).json()["data"]
    if pos:
        r_po_pdf = await client.get(f"/api/v1/purchase-orders/{pos[0]['id']}/pdf", headers=own_h)
        assert r_po_pdf.status_code == 200 and r_po_pdf.content.startswith(b"%PDF")

    r_pay_new = await client.post(
        "/api/v1/invoices",
        headers=cash_h,
        json={"customer_id": custs[0]["id"], "items": [{"item_type": "SERVICE", "description_en": "Void Test", "quantity": 1, "unit_price_usd": 25.0}]},
    )
    assert r_pay_new.status_code == 201
    inv2_id = r_pay_new.json()["data"]["id"]
    inv2_tot = r_pay_new.json()["data"]["grand_total_usd"]
    assert (await client.post(f"/api/v1/invoices/{inv2_id}/payments", headers=cash_h, json={"method": "CASH_USD", "currency": "USD", "amount_native": inv2_tot})).status_code == 201
    pays = (await client.get("/api/v1/payments", headers=acc_h)).json()["data"]
    latest_pay = [p for p in pays if p["invoice_id"] == inv2_id][0]
    r_void = await client.post(f"/api/v1/payments/{latest_pay['id']}/void", headers=acc_h, json={"reason": "Cashier typo test"})
    assert r_void.status_code == 200 and r_void.json()["data"]["is_voided"] is True

    assert (await client.get("/api/v1/auth/login-history", headers=adv_h)).status_code == 200
    assert (await client.post("/api/v1/vehicles/makes/catalog", headers=adv_h, json={"make_name": "Lexus", "country": "Japan", "model_name": "RX350", "vehicle_type": "SUV"})).status_code == 201
    assert (await client.post("/api/v1/inspections/templates", headers=adv_h, json={"code": "HYBRID-30", "name_en": "Hybrid Battery & Brake Check", "sections": ["HV Battery", "Brakes"]})).status_code == 201

    # FR-075 / FR-143 / FR-146 / UI-AUT-02: Warehouses, Customer Return, System Health/Backup, Password Reset
    r_wh = await client.post("/api/v1/warehouses", headers=own_h, json={"code": "BAY-SUB", "name_en": "Express Bay Sub-Store"})
    assert r_wh.status_code == 201
    wh_id = r_wh.json()["data"]["id"]
    parts_list = (await client.get("/api/v1/spare-parts", headers=own_h)).json()["data"]
    assert (await client.post("/api/v1/inventory/customer-returns", headers=own_h, json={"warehouse_id": wh_id, "part_id": parts_list[0]["id"], "quantity": 1, "notes": "Unused return"})).status_code == 201

    r_hlth = await client.get("/api/v1/system/health", headers=own_h)
    assert r_hlth.status_code == 200 and r_hlth.json()["data"]["database"] == "healthy"
    r_bkp = await client.get("/api/v1/system/backup/export", headers=own_h)
    assert r_bkp.status_code == 200 and b"customers" in r_bkp.content

    r_rst = await client.post("/api/v1/auth/password-reset/request", json={"username_or_email": "mechanic"})
    assert r_rst.status_code == 200 and r_rst.json()["data"].get("reset_token")
    tok = r_rst.json()["data"]["reset_token"]
    assert (await client.post("/api/v1/auth/password-reset/confirm", json={"token": tok, "new_password": "Mech@2026!"})).status_code == 200

    # FR-144: Bulk CSV Data Import
    r_imp = await client.post(
        "/api/v1/system/import/csv",
        headers=own_h,
        json={"entity_type": "CUSTOMERS", "csv_text": "name_en,phone_primary,customer_type\nCSV Import Cust,012776655,INDIVIDUAL"},
    )
    assert r_imp.status_code == 200 and r_imp.json()["data"]["created"] == 1

    # Phase 1 Foundations: FR-129 TOTP MFA, FR-134 Sessions, FR-151 Attachments, FR-150 Retry, FR-140 Sequence, FR-146 Jobs
    from app.core.security import generate_totp_code

    r_mfa_setup = await client.post("/api/v1/auth/mfa/setup", headers=own_h)
    assert r_mfa_setup.status_code == 200
    secret = r_mfa_setup.json()["data"]["secret"]
    code = generate_totp_code(secret)
    assert (await client.post("/api/v1/auth/mfa/enable", headers=own_h, json={"code": code})).status_code == 200

    r_mfa_challenge = await client.post("/api/v1/auth/login", json={"username": "owner", "password": "Owner@2026!"})
    assert r_mfa_challenge.status_code == 200 and r_mfa_challenge.json()["data"]["mfa_required"] is True

    r_mfa_login = await client.post("/api/v1/auth/login", json={"username": "owner", "password": "Owner@2026!", "totp_code": generate_totp_code(secret)})
    assert r_mfa_login.status_code == 200 and r_mfa_login.json()["data"]["access_token"]
    assert (await client.post("/api/v1/auth/mfa/disable", headers=own_h, json={"password": "Owner@2026!"})).status_code == 200

    r_sess = await client.get("/api/v1/auth/sessions", headers=own_h)
    assert r_sess.status_code == 200 and len(r_sess.json()["data"]) >= 1
    assert (await client.delete(f"/api/v1/auth/sessions/{r_sess.json()['data'][0]['id']}", headers=own_h)).status_code == 200

    r_att = await client.post(
        "/api/v1/attachments",
        headers=own_h,
        data={"entity_type": "INSPECTION", "entity_id": "test-insp"},
        files={"file": ("check.png", b"\x89PNG\r\n\x1a\nfakeimg", "image/png")},
    )
    assert r_att.status_code == 201 and r_att.json()["data"]["url"]
    assert (await client.get(r_att.json()["data"]["url"], headers=own_h)).status_code == 200

    r_delivs = (await client.get("/api/v1/notifications/deliveries", headers=own_h)).json()["data"]
    if r_delivs:
        assert (await client.post(f"/api/v1/notifications/deliveries/{r_delivs[0]['id']}/retry", headers=own_h)).status_code == 200

    seqs = (await client.get("/api/v1/system/health", headers=own_h)).json()["data"]["sequences"]
    if seqs:
        assert (await client.patch(f"/api/v1/system/sequences/{seqs[0]['id']}", headers=own_h, json={"last_number": seqs[0]["last_number"] + 1})).status_code == 200

    r_job = await client.post("/api/v1/system/jobs/run", headers=own_h)
    assert r_job.status_code == 200 and r_job.json()["data"]["status"] == "SUCCESS"

    # Phase 2 Workshop Ops: FR-010/012 Customers, FR-029/030/035 Appointments, FR-044/045/047/052/055/058 Work Orders
    r_c1 = await client.post("/api/v1/customers", headers=adv_h, json={"name_en": "Phase2 Cust", "phone_primary": "012889900", "customer_type": "INDIVIDUAL"})
    assert r_c1.status_code == 201
    c1_id = r_c1.json()["data"]["id"]
    r_cdup = await client.post("/api/v1/customers", headers=adv_h, json={"name_en": "Phase2 Dup", "phone_primary": "012889900", "customer_type": "INDIVIDUAL"})
    assert r_cdup.status_code == 409
    r_cdel = await client.delete(f"/api/v1/customers/{c1_id}", headers=own_h)
    assert r_cdel.status_code == 200 and r_cdel.json()["data"]["mode"] == "hard_deleted"

    apts = (await client.get("/api/v1/appointments", headers=adv_h)).json()["data"]
    if apts:
        apt_id = apts[0]["id"]
        assert (await client.post(f"/api/v1/appointments/{apt_id}/confirm", headers=adv_h)).status_code in (200, 400)
        assert (await client.post(f"/api/v1/appointments/{apt_id}/reminder", headers=adv_h)).status_code == 200

    vehs_p2 = (await client.get("/api/v1/vehicles", headers=adv_h)).json()["data"]
    cust_p2 = (await client.get("/api/v1/customers", headers=adv_h)).json()["data"]
    r_wo2 = await client.post(
        "/api/v1/work-orders",
        headers=own_h,
        json={
            "customer_id": cust_p2[0]["id"],
            "vehicle_id": vehs_p2[0]["id"],
            "customer_complaints": "Phase 2 suspension noise",
            "allow_multiple_wo_override": True,
            "services": [{"description_en": "Suspension Diagnosis", "estimated_hours": 1, "unit_price_usd": 40}],
            "parts": [{"spare_part_id": parts_list[0]["id"], "requested_qty": 99999}],
        },
    )
    assert r_wo2.status_code == 201
    wo2_id = r_wo2.json()["data"]["id"]

    # FR-044 diagnosis + FR-047 discount authority cap (advisor > 5% rejected, owner allowed)
    assert (await client.patch(f"/api/v1/work-orders/{wo2_id}", headers=adv_h, json={"discount_usd": 500000.0})).status_code == 403
    assert (await client.patch(f"/api/v1/work-orders/{wo2_id}", headers=adv_h, json={"diagnostic_notes": "Worn bushing", "discount_usd": 1.0})).status_code == 200

    # FR-045 sublets & FR-052 shortage PO creation
    r_sub = await client.post(f"/api/v1/work-orders/{wo2_id}/sublets", headers=adv_h, json={"vendor_name": "Wheel Align Co", "description": "3D Alignment", "cost_usd": 15, "charge_usd": 25})
    assert r_sub.status_code == 201
    assert (await client.post(f"/api/v1/work-orders/{wo2_id}/create-po", headers=own_h)).status_code == 201

    # FR-058 cancel cleanly returns order
    assert (await client.patch(f"/api/v1/work-orders/{wo2_id}/status", headers=own_h, json={"new_status": "CANCELLED", "reason": "Phase 2 test cancellation complete"})).status_code == 200

    # Phase 3 Purchasing & Finance: FR-081/082/083/085 Suppliers, FR-088 Cancel PO, FR-108 Send Invoice, FR-113 Expense CSV
    r_sup3 = await client.post("/api/v1/suppliers", headers=own_h, json={"company_name": "Phase3 Test Auto Parts", "phone": "012778899", "payment_terms_days": 30})
    assert r_sup3.status_code == 201
    sup3_id = r_sup3.json()["data"]["id"]
    assert (await client.get(f"/api/v1/suppliers/{sup3_id}", headers=own_h)).status_code == 200
    assert (await client.patch(f"/api/v1/suppliers/{sup3_id}", headers=own_h, json={"contact_person": "Mr. Sok"})).status_code == 200
    r_po3 = await client.post("/api/v1/purchase-orders", headers=own_h, json={"supplier_id": sup3_id, "items": [{"part_id": parts_list[0]["id"], "qty": 2, "unit_cost_usd": 9.0}]})
    assert r_po3.status_code == 201
    po3_id = r_po3.json()["data"]["id"]
    assert (await client.post(f"/api/v1/purchase-orders/{po3_id}/cancel", headers=own_h, json={"reason": "No longer required"})).status_code == 200
    assert (await client.delete(f"/api/v1/suppliers/{sup3_id}", headers=own_h)).json()["data"]["mode"] == "soft_deactivated"

    assert (await client.post(f"/api/v1/invoices/{inv2_id}/send", headers=adv_h)).status_code == 200
    r_exp_csv = await client.get("/api/v1/expenses/export", headers=acc_h)
    assert r_exp_csv.status_code == 200 and b"Expense #" in r_exp_csv.content

    # Phase 4 Warranty & After-Service + EX-06/EX-07 Customer Advance Deposits
    r_w4 = await client.post(
        "/api/v1/warranties",
        headers=own_h,
        json={"vehicle_id": vehs_p2[0]["id"], "coverage_type": "WORKMANSHIP", "coverage_notes": "Phase 4 AC Compressor Guarantee", "warranty_days": 15, "mileage_limit_km": 1000},
    )
    assert r_w4.status_code == 201
    w4_id = r_w4.json()["data"]["id"]
    assert (await client.post("/api/v1/warranties/notify-expiring?days=30", headers=adv_h)).json()["data"]["notified_count"] >= 1
    r_c4 = await client.post(
        "/api/v1/warranties/claims",
        headers=own_h,
        json={"warranty_id": w4_id, "mileage_at_claim": 999999, "issue_description": "Goodwill warranty override check", "goodwill_override": True, "supplier_claim_ref": "OEM-77"},
    )
    assert r_c4.status_code == 201
    c4_id = r_c4.json()["data"]["id"]
    assert (await client.post(f"/api/v1/warranties/claims/{c4_id}/approve", headers=own_h)).status_code == 200
    assert (await client.post(f"/api/v1/warranties/claims/{c4_id}/complete", headers=own_h, json={"cost_usd": 12.50})).status_code == 200

    r_m4 = await client.post(
        "/api/v1/maintenance-schedules",
        headers=adv_h,
        json={"vehicle_id": vehs_p2[0]["id"], "service_name": "Brake Fluid Flush", "due_date": "2027-01-15", "due_mileage_km": 60000},
    )
    assert r_m4.status_code == 201

    r_dep = await client.post(
        "/api/v1/deposits",
        headers=own_h,
        json={"customer_id": cust_p2[0]["id"], "amount_usd": 25.00, "method": "CASH_USD", "notes": "Parts advance"},
    )
    assert r_dep.status_code == 201
    dep_id = r_dep.json()["data"]["id"]
    r_inv_open = await client.post(
        "/api/v1/invoices",
        headers=own_h,
        json={"customer_id": cust_p2[0]["id"], "items": [{"item_type": "SERVICE", "description_en": "AC Leak Check", "quantity": 1, "unit_price_usd": 40.0}]},
    )
    assert r_inv_open.status_code == 201
    open_inv_id = r_inv_open.json()["data"]["id"]
    r_app = await client.post(f"/api/v1/deposits/{dep_id}/apply", headers=own_h, json={"invoice_id": open_inv_id})
    assert r_app.status_code == 200 and r_app.json()["data"]["applied_usd"] == 25.0
    r_jrn = await client.get("/api/v1/reports/accounting-journal", headers=acc_h)
    assert r_jrn.status_code == 200 and r_jrn.json()["data"]["balanced"] is True

    # FR-147 Multi-Tenant Platform Admin + FR-034 Time-Grid Reschedule Conflict Guard
    assert (await client.get("/api/v1/tenants", headers=adv_h)).status_code == 403
    r_tns = await client.get("/api/v1/tenants", headers=own_h)
    assert r_tns.status_code == 200 and any(t["tenant_code"] == "TNT-ICTBMC" for t in r_tns.json()["data"])
    r_tn_new = await client.post(
        "/api/v1/tenants",
        headers=own_h,
        json={"tenant_code": "TNT-SR02", "name": "Siem Reap Auto Branch Tenant", "plan_tier": "PRO", "max_branches": 3, "max_users": 25},
    )
    assert r_tn_new.status_code == 201
    tn_id = r_tn_new.json()["data"]["id"]
    assert (await client.patch(f"/api/v1/tenants/{tn_id}", headers=own_h, json={"status": "SUSPENDED", "plan_tier": "ENTERPRISE"})).json()["data"]["status"] == "SUSPENDED"

    if len(vehs_p2) >= 2 and len(cust_p2) >= 2:
        r_a1 = await client.post(
            "/api/v1/appointments",
            headers=adv_h,
            json={
                "customer_id": cust_p2[0]["id"],
                "vehicle_id": vehs_p2[0]["id"],
                "bay_number": "BAY-01",
                "scheduled_start": "2027-02-01T09:00:00Z",
                "scheduled_end": "2027-02-01T10:00:00Z",
            },
        )
        r_a2 = await client.post(
            "/api/v1/appointments",
            headers=adv_h,
            json={
                "customer_id": cust_p2[1]["id"],
                "vehicle_id": vehs_p2[1]["id"],
                "bay_number": "BAY-02",
                "scheduled_start": "2027-02-01T11:00:00Z",
                "scheduled_end": "2027-02-01T12:00:00Z",
            },
        )
        if r_a1.status_code == 201 and r_a2.status_code == 201:
            a2_id = r_a2.json()["data"]["id"]
            assert (
                await client.patch(
                    f"/api/v1/appointments/{a2_id}",
                    headers=adv_h,
                    json={"bay_number": "BAY-01", "scheduled_start": "2027-02-01T09:00:00Z", "scheduled_end": "2027-02-01T10:00:00Z"},
                )
            ).status_code == 409
            r_resched = await client.patch(
                f"/api/v1/appointments/{a2_id}",
                headers=adv_h,
                json={"bay_number": "BAY-03", "scheduled_start": "2027-02-01T14:00:00Z", "scheduled_end": "2027-02-01T15:00:00Z"},
            )
            assert r_resched.status_code == 200 and r_resched.json()["data"]["bay_number"] == "BAY-03"

    # Option 2: Automated 24h Appointment Reminders (FR-035) + Outbound Sweep & SMTP/SMS Dispatcher Health (FR-145/146/150)
    from datetime import datetime, timedelta, timezone

    soon_start = (datetime.now(timezone.utc) + timedelta(hours=6)).replace(microsecond=0)
    soon_end = soon_start + timedelta(hours=1)
    r_apt_soon = await client.post(
        "/api/v1/appointments",
        headers=adv_h,
        json={
            "customer_id": cust_p2[0]["id"],
            "vehicle_id": vehs_p2[0]["id"],
            "bay_number": "BAY-05",
            "scheduled_start": soon_start.isoformat(),
            "scheduled_end": soon_end.isoformat(),
        },
    )
    assert r_apt_soon.status_code == 201
    r_job2 = await client.post("/api/v1/system/jobs/run", headers=own_h)
    assert r_job2.status_code == 200
    j_data = r_job2.json()["data"]
    assert j_data["reminders_queued"] >= 1 and j_data["deliveries_dispatched"] >= 1

    r_hlth2 = await client.get("/api/v1/system/health", headers=own_h)
    integ_keys = {i["key"] for i in r_hlth2.json()["data"]["integrations"]}
    assert {"POSTGRESQL", "MINIO", "TELEGRAM", "SMTP_EMAIL", "SMS_WEBHOOK", "WORKER"}.issubset(integ_keys)

    r_em = await client.post(
        "/api/v1/notifications/send",
        headers=own_h,
        json={"event_key": "INVOICE_SENT", "channel": "EMAIL", "recipient": "owner@ictbmc-gms.com", "message_body": "Email receipt check"},
    )
    assert r_em.status_code == 201
    em_id = r_em.json()["data"]["id"]
    r_em_retry = await client.post(f"/api/v1/notifications/deliveries/{em_id}/retry", headers=own_h)
    assert r_em_retry.status_code == 200 and r_em_retry.json()["data"]["gateway_mode"] in ("LIVE", "SANDBOX")


@pytest.mark.asyncio
async def test_srs_functional_gaps_completed(client):
    """Verify date filtering on reports, X-Branch-Id scoping, Cash Closing PDF, PR->PO, Quotation revisions & Express Lube self-QC."""
    from tests.conftest import login_as
    from datetime import date, timedelta

    own_tok = await login_as(client, "owner", "Owner@2026!")
    own_h = {"Authorization": f"Bearer {own_tok}"}
    adv_tok = await login_as(client, "advisor", "Advisor@2026!")
    adv_h = {"Authorization": f"Bearer {adv_tok}"}
    cash_tok = await login_as(client, "cashier", "Cashier@2026!")
    cash_h = {"Authorization": f"Bearer {cash_tok}"}

    # 1. VAL-006 + date filtering across standard reports
    r_bad_dates = await client.get("/api/v1/reports/revenue-summary?start_date=2026-12-10&end_date=2026-12-01", headers=own_h)
    assert r_bad_dates.status_code == 400
    r_future = await client.get("/api/v1/reports/revenue-summary?start_date=2099-01-01&end_date=2099-01-31", headers=own_h)
    assert r_future.status_code == 200 and r_future.json()["data"]["rows"] == []

    # 2. Multi-branch X-Branch-Id filtering on Dashboard & Work Orders
    branches = (await client.get("/api/v1/branches", headers=own_h)).json()["data"]
    assert len(branches) >= 1
    r_dash_b = await client.get("/api/v1/dashboard/summary?period=mtd", headers={**own_h, "X-Branch-Id": branches[-1]["id"]})
    assert r_dash_b.status_code == 200
    r_wo_b = await client.get("/api/v1/work-orders", headers={**own_h, "X-Branch-Id": branches[-1]["id"]})
    assert r_wo_b.status_code == 200

    # 3. Cash Closing PDF export (Workflow 11)
    r_cc = await client.post(
        "/api/v1/cash-closings",
        headers=cash_h,
        json={"shift_date": (date.today() - timedelta(days=1)).isoformat(), "counted_usd": 0.0, "counted_khr": 0.0, "notes": "Audit check"},
    )
    assert r_cc.status_code == 201
    cc_id = r_cc.json()["data"]["id"]
    r_cc_pdf = await client.get(f"/api/v1/cash-closings/{cc_id}/pdf", headers=cash_h)
    assert r_cc_pdf.status_code == 200 and r_cc_pdf.content.startswith(b"%PDF")

    # 4. Purchase Requisition -> Convert to Draft PO (FR-039)
    parts = (await client.get("/api/v1/spare-parts", headers=own_h)).json()["data"]
    sups = (await client.get("/api/v1/suppliers", headers=own_h)).json()["data"]
    r_pr = await client.post(
        "/api/v1/purchase-requisitions",
        headers=own_h,
        json={"spare_part_id": parts[0]["id"], "requested_qty": 4, "notes": "Low stock refill"},
    )
    assert r_pr.status_code == 201
    pr_id = r_pr.json()["data"]["id"]
    r_conv = await client.post(
        f"/api/v1/purchase-requisitions/{pr_id}/convert-to-po",
        headers=own_h,
        json={"supplier_id": sups[0]["id"], "unit_cost_usd": 12.5},
    )
    assert r_conv.status_code == 201 and r_conv.json()["data"]["po_number"].startswith("PO-")

    # 5. Quotation Revision History comparison endpoint (FR-043)
    vehs = (await client.get("/api/v1/vehicles", headers=adv_h)).json()["data"]
    r_qt = await client.post(
        "/api/v1/quotations",
        headers=adv_h,
        json={"customer_id": vehs[0]["customer_id"], "vehicle_id": vehs[0]["id"], "items": [{"item_type": "SERVICE", "description_en": "Brake Flush", "quantity": 1, "unit_price_usd": 35.0}]},
    )
    assert r_qt.status_code == 201
    qt_id = r_qt.json()["data"]["id"]
    r_qt2 = await client.post(
        f"/api/v1/quotations/{qt_id}/revise",
        headers=adv_h,
        json={"items": [{"item_type": "SERVICE", "description_en": "Brake Flush + Pads", "quantity": 1, "unit_price_usd": 85.0}], "notes": "Customer requested pads"},
    )
    assert r_qt2.status_code == 201
    qt2_id = r_qt2.json()["data"]["id"]
    r_revs = await client.get(f"/api/v1/quotations/{qt2_id}/revisions", headers=adv_h)
    assert r_revs.status_code == 200 and len(r_revs.json()["data"]) >= 2

    # 6. Express Lube Self-QC Mode (BR-007)
    assert (await client.patch("/api/v1/settings", headers=own_h, json={"express_lube_mode": True})).status_code == 200
    r_wo = await client.post(
        "/api/v1/work-orders",
        headers=adv_h,
        json={
            "customer_id": vehs[0]["customer_id"],
            "vehicle_id": vehs[0]["id"],
            "allow_multiple_wo_override": True,
            "customer_complaints": "Express lube service",
            "services": [{"description_en": "Express Oil Service", "estimated_hours": 0.5, "unit_price_usd": 20.0}],
        },
    )
    if r_wo.status_code == 201:
        wo_id = r_wo.json()["data"]["id"]
        tk_id = r_wo.json()["data"]["services"][0]["id"]
        assert (await client.post(f"/api/v1/workshop/tasks/{tk_id}/timer", headers=adv_h, json={"action": "COMPLETE"})).status_code == 200
        r_ready = await client.patch(f"/api/v1/work-orders/{wo_id}/status", headers=adv_h, json={"new_status": "READY_FOR_PICKUP"})
        assert r_ready.status_code == 200 and r_ready.json()["data"]["status"] == "READY_FOR_PICKUP"
    assert (await client.patch("/api/v1/settings", headers=own_h, json={"express_lube_mode": False})).status_code == 200


@pytest.mark.asyncio
async def test_srs_technical_security_infra(client):
    """Verify SEC-004 magic-byte upload check, SEC-005 presigned URLs, and PG_BACKUP health entry."""
    from tests.conftest import login_as
    from app.services import storage_service

    own_tok = await login_as(client, "owner", "Owner@2026!")
    own_h = {"Authorization": f"Bearer {own_tok}"}

    # SEC-004: Spoofed binary header rejected
    r_bad = await client.post(
        "/api/v1/attachments",
        headers=own_h,
        files={"file": ("spoof.png", b"MZ\x90\x00not-a-real-png", "image/png")},
        data={"entity_type": "INSPECTION"},
    )
    assert r_bad.status_code == 400 and r_bad.json()["error"]["code"] == "ERR_INVALID_FILE_SIGNATURE"

    # SEC-004 & SEC-005: Valid PDF upload + presigned endpoint
    r_ok = await client.post(
        "/api/v1/attachments",
        headers=own_h,
        files={"file": ("report.pdf", b"%PDF-1.4\n%Valid test\n", "application/pdf")},
        data={"entity_type": "EXPENSE"},
    )
    assert r_ok.status_code == 201
    att_id = r_ok.json()["data"]["id"]
    r_pre = await client.get(f"/api/v1/attachments/{att_id}/presigned", headers=own_h)
    assert r_pre.status_code == 200 and r_pre.json()["data"]["expires_in_seconds"] == 900

    # SigV4 presigned helper unit check
    orig_ep, orig_ak, orig_sk = storage_service.get_settings().MINIO_ENDPOINT, storage_service.get_settings().MINIO_ACCESS_KEY, storage_service.get_settings().MINIO_SECRET_KEY
    try:
        s = storage_service.get_settings()
        s.MINIO_ENDPOINT = "minio:9000"
        s.MINIO_ACCESS_KEY = "ak_test"
        s.MINIO_SECRET_KEY = "sk_test"
        url = storage_service.generate_presigned_url("expense/sample.pdf", 900)
        assert url and "X-Amz-Expires=900" in url and "X-Amz-Signature=" in url
    finally:
        s.MINIO_ENDPOINT, s.MINIO_ACCESS_KEY, s.MINIO_SECRET_KEY = orig_ep, orig_ak, orig_sk

    # PG_BACKUP integration in /system/health
    r_hlth = await client.get("/api/v1/system/health", headers=own_h)
    assert any(i["key"] == "PG_BACKUP" for i in r_hlth.json()["data"]["integrations"])


