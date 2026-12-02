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
