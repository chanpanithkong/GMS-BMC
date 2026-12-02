import asyncio
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import AsyncSessionLocal
from app.core.security import to_khr
from app.models.auth import Branch, User
from app.models.crm import Appointment, Customer, Vehicle
from app.models.finance import (
    CashClosing,
    EmployeeAttendance,
    Expense,
    Invoice,
    InvoiceItem,
    Payment,
)
from app.models.inventory import (
    GoodsReceivedNote,
    GrnItem,
    InventoryLedger,
    InventoryStock,
    PurchaseOrder,
    PurchaseOrderItem,
    PurchaseRequisition,
    SparePart,
    StockAdjustment,
    StockTransfer,
    Supplier,
    SupplierPayment,
    Warehouse,
)
from app.models.workshop import (
    Quotation,
    QuotationItem,
    ServiceCatalog,
    VehicleInspection,
    WorkOrder,
    WorkOrderPart,
    WorkOrderService,
)
from app.services.common import next_document_number


async def seed_rich_demo_data(db: AsyncSession) -> dict[str, int]:
    """Idempotently populate realistic 6-month Cambodian workshop dataset across all 18 modules."""
    existing_check = (await db.execute(select(Customer).where(Customer.phone_primary == "015889900"))).scalar_one_or_none()
    if existing_check is not None:
        return {"status": 0, "message": 1}

    now = datetime.now(timezone.utc)
    rate = Decimal("4050.0000")

    branches = {b.code: b for b in (await db.execute(select(Branch))).scalars().all()}
    main_branch = branches.get("PP-HQ")
    whs = {w.code: w for w in (await db.execute(select(Warehouse))).scalars().all()}
    wh_main = whs.get("WH-MAIN")
    wh_sr = whs.get("WH-SR")
    users = {u.username: u for u in (await db.execute(select(User))).scalars().all()}

    advisor = users["advisor"]
    supervisor = users["supervisor"]
    mech1 = users["mechanic"]
    mech2 = users["mechanic2"]
    inv_mgr = users["inventory"]
    cashier = users["cashier"]
    accountant = users["accountant"]

    # 1. Additional Spare Parts (9 more SKUs -> 15 total)
    more_parts = [
        ("TIR-265-65R17", "8850123000073", "Bridgestone Dueler A/T 265/65R17", "សំបកកង់ Bridgestone 265/65R17", "Tires", "PCS", Decimal("115.0000"), Decimal("165.0000"), Decimal("8.000"), "E-01-01", Decimal("6.000")),  # Low stock
        ("SPK-IRID-04", "8850123000080", "Denso Iridium Spark Plug (Set of 4)", "ប៊ូហ្ស៊ី Iridium ១ឈុត (៤គ្រាប់)", "Engine", "SET", Decimal("26.0000"), Decimal("44.0000"), Decimal("6.000"), "B-02-01", Decimal("14.000")),
        ("TIM-BELT-K01", "8850123000097", "Timing Belt & Water Pump Kit", "ខ្សែពានម៉ាស៊ីន និងបូមទឹក", "Engine", "SET", Decimal("92.0000"), Decimal("155.0000"), Decimal("3.000"), "B-03-04", Decimal("5.000")),
        ("ATF-WS-4L", "8850123000103", "Toyota ATF-WS Transmission Fluid (4L)", "ប្រេងប្រអប់លេខ ATF-WS (៤លីត្រ)", "Lubricants", "BOTTLE", Decimal("24.0000"), Decimal("39.0000"), Decimal("6.000"), "A-01-05", Decimal("11.000")),
        ("BRK-DSC-F02", "8850123000110", "Ventilated Front Brake Rotor Pair", "ឌីសហ្វ្រាំងមុខ ១គូ", "Brakes", "SET", Decimal("68.0000"), Decimal("110.0000"), Decimal("4.000"), "B-01-06", Decimal("6.000")),
        ("WIP-BLD-24", "8850123000127", "Bosch AeroTwin Wiper Blade Set", "ផ្លិតទឹកមុខ Bosch", "Body & Glass", "SET", Decimal("14.0000"), Decimal("25.0000"), Decimal("5.000"), "F-01-02", Decimal("15.000")),
        ("CLN-CAB-11", "8850123000134", "HEPA Cabin Air Filter (Charcoal)", "តម្រងខ្យល់ម៉ាស៊ីនត្រជាក់ក្នុងឡាន", "Filters", "PCS", Decimal("7.5000"), Decimal("15.0000"), Decimal("10.000"), "A-02-09", Decimal("22.000")),
        ("CLT-RED-4L", "8850123000141", "Super Long Life Coolant Pink (4L)", "ទឹកស្អំម៉ាស៊ីនពណ៌ផ្កាឈូក (៤លីត្រ)", "Lubricants", "BOTTLE", Decimal("15.0000"), Decimal("26.0000"), Decimal("6.000"), "A-01-08", Decimal("4.000")),  # Low stock
        ("ALT-12V-130A", "8850123000158", "Denso 130A Alternator Assembly", "ឌីណាម៉ូភ្លើង 130A", "Electrical", "PCS", Decimal("145.0000"), Decimal("230.0000"), Decimal("2.000"), "D-02-03", Decimal("3.000")),
    ]
    part_map = {p.sku: p for p in (await db.execute(select(SparePart))).scalars().all()}
    for sku, bc, n_en, n_km, cat, uom, cost, price, min_l, bin_l, qty in more_parts:
        if sku not in part_map:
            sp = SparePart(
                sku=sku,
                barcode=bc,
                name_en=n_en,
                name_km=n_km,
                category=cat,
                uom=uom,
                wac_cost_usd=cost,
                selling_price_usd=price,
                min_stock_level=min_l,
                bin_location=bin_l,
                compatible_vehicles=["Toyota Camry", "Toyota Hilux", "Lexus RX350", "Ford Ranger", "Honda CR-V"],
                created_by=inv_mgr.id,
            )
            db.add(sp)
            await db.flush()
            part_map[sku] = sp
            if wh_main:
                db.add(InventoryStock(warehouse_id=wh_main.id, spare_part_id=sp.id, stock_on_hand=qty))
                db.add(InventoryLedger(warehouse_id=wh_main.id, spare_part_id=sp.id, txn_type="GRN_IN", reference_no="GRN-SEED-02", qty_delta=qty, balance_after=qty, unit_cost_usd=cost, notes="Warehouse initial stock", created_by=inv_mgr.id))
            if wh_sr:
                db.add(InventoryStock(warehouse_id=wh_sr.id, spare_part_id=sp.id, stock_on_hand=Decimal("2.000")))

    # 2. Additional Service Catalog items (7 more -> 12 total)
    more_services = [
        ("SRV-TIRE-04", "Tire Replacement", "4-Tire Mounting, Balancing & Laser Alignment", "ប្តូរសំបកកង់ ៤គ្រាប់ ថ្លឹងកង់ និងតម្រង់កង់", Decimal("2.00"), Decimal("45.0000"), [{"spare_part_id": str(part_map["TIR-265-65R17"].id), "qty": 4}]),
        ("SRV-ENG-TIM", "Engine Repair", "Timing Belt, Tensioner & Water Pump Overhaul", "ប្តូរខ្សែពានម៉ាស៊ីន និងបូមទឹក", Decimal("4.50"), Decimal("110.0000"), [{"spare_part_id": str(part_map["TIM-BELT-K01"].id), "qty": 1}]),
        ("SRV-ELC-BAT", "Electrical Repairs", "Battery Replacement & Charging System Diagnostics", "ប្តូរអាគុយ និងត្រួតពិនិត្យប្រព័ន្ធសាកភ្លើង", Decimal("0.75"), Decimal("18.0000"), [{"spare_part_id": str(part_map["BAT-AGM-75"].id), "qty": 1}]),
        ("SRV-ELC-ALT", "Electrical Repairs", "Alternator Replacement & Belt Tension Check", "ប្តូរឌីណាម៉ូភ្លើង និងពិនិត្យខ្សែពាន", Decimal("2.00"), Decimal("48.0000"), [{"spare_part_id": str(part_map["ALT-12V-130A"].id), "qty": 1}]),
        ("SRV-MAINT-40K", "General Maintenance", "40,000 km Major Service (ATF, Spark Plugs, Cabin & Air Filters)", "សេវាថែទាំធំ ៤០,០០០ គ.ម", Decimal("3.00"), Decimal("75.0000"), [{"spare_part_id": str(part_map["ATF-WS-4L"].id), "qty": 1}, {"spare_part_id": str(part_map["SPK-IRID-04"].id), "qty": 1}]),
        ("SRV-BRK-DSC", "Brake Services", "Front Brake Pads & Ventilated Rotor Replacement", "ប្តូរស្បែកហ្វ្រាំង និងឌីសហ្វ្រាំងមុខ", Decimal("2.00"), Decimal("50.0000"), [{"spare_part_id": str(part_map["BRK-TOY-F01"].id), "qty": 1}, {"spare_part_id": str(part_map["BRK-DSC-F02"].id), "qty": 1}]),
        ("SRV-BODY-01", "Bodywork & Painting", "Front Bumper Scratch Repair & 2K Paint Refinish", "ជួសជុល និងបាញ់ថ្នាំកាងមុខ", Decimal("5.00"), Decimal("120.0000"), []),
    ]
    srv_map = {s.service_code: s for s in (await db.execute(select(ServiceCatalog))).scalars().all()}
    for code, cat, n_en, n_km, hrs, price, bom in more_services:
        if code not in srv_map:
            sc = ServiceCatalog(service_code=code, category=cat, name_en=n_en, name_km=n_km, description=n_en, estimated_hours=hrs, standard_price_usd=price, default_parts_bom=bom, created_by=advisor.id)
            db.add(sc)
            await db.flush()
            srv_map[code] = sc

    # 3. Additional Customers (7 more -> 10 total)
    new_custs_spec = [
        ("CORPORATE", "Phnom Penh Express Delivery", "ក្រុមហ៊ុន ភ្នំពេញ អ៊ិចប្រេស", "015889900", "@ppexpress", "fleet@ppexpress.kh", "K004-55667788", "St. 2004, Sen Sok, Phnom Penh", Decimal("8000.00"), 30),
        ("CORPORATE", "Angkor Beverage Distribution", "ក្រុមហ៊ុន ចែកចាយភេសជ្ជៈ អង្គរ", "023667788", None, "ops@angkorbev.kh", "K001-33445566", "Veng Sreng Blvd, Meanchey, Phnom Penh", Decimal("10000.00"), 30),
        ("INDIVIDUAL", "Borey Chea", "បុរី ជា", "077445566", "@boreychea", None, None, "Boeung Keng Kang 1, Phnom Penh", Decimal("0.00"), 0),
        ("INDIVIDUAL", "Sovannara Kheng", "សុវណ្ណារ៉ា ខេង", "016223399", "@sovannara", "sovannara@gmail.com", None, "Toul Tompoung, Chamkarmon, Phnom Penh", Decimal("0.00"), 0),
        ("INDIVIDUAL", "Chanthou Mao", "ចន្ធូ ម៉ៅ", "089334411", None, None, None, "Chbar Ampov, Phnom Penh", Decimal("0.00"), 0),
        ("INDIVIDUAL", "Piseth Phan", "ពិសិដ្ឋ ផាន់", "096554422", "@pisethp", None, None, "Svay Dangkum, Siem Reap", Decimal("0.00"), 0),
        ("INDIVIDUAL", "Rattanak Ouk", "រតនៈ អ៊ុក", "010778899", "@rattanak", "rattanak.ouk@yahoo.com", None, "Toul Kork, Phnom Penh", Decimal("0.00"), 0),
    ]
    custs = []
    for ctype, n_en, n_km, phone, tg, email, tin, addr, clim, terms in new_custs_spec:
        c = Customer(
            customer_code=await next_document_number(db, "CUST", with_year=False),
            customer_type=ctype,
            name_en=n_en,
            name_km=n_km,
            phone_primary=phone,
            telegram_chat_id=tg,
            email=email,
            vat_tin=tin,
            address=addr,
            credit_limit_usd=clim,
            payment_terms_days=terms,
            created_by=users["receptionist"].id,
        )
        db.add(c)
        await db.flush()
        custs.append(c)

    # 4. Additional Vehicles (11 more -> 14 total)
    new_vehs_spec = [
        (custs[0].id, "PP 2DE-9012", "MR0KB8CD900112233", "Toyota", "Hilux Revo", "Rocco 2.8", 2023, "PICKUP", "DIESEL", "AUTOMATIC", "Attitude Black", 44200),
        (custs[0].id, "PP 2EF-3344", "KMHSH81XDCU445566", "Hyundai", "Porter II", "Cargo Van", 2021, "VAN", "DIESEL", "MANUAL", "Cream White", 91800),
        (custs[1].id, "PP 2FG-5566", "JTEBR3FJ90K778899", "Toyota", "Land Cruiser Prado", "TX-L", 2022, "SUV", "PETROL", "AUTOMATIC", "Pearl White", 37600),
        (custs[1].id, "PP 2GH-1122", "MMBJNKL10LH990011", "Mitsubishi", "Triton", "Athlete", 2021, "PICKUP", "DIESEL", "AUTOMATIC", "Sunflare Orange", 72300),
        (custs[2].id, "PP 2HI-7788", "JTDKN3DU7F0223344", "Toyota", "Prius", "Hybrid Touring", 2018, "SEDAN", "HYBRID", "CVT", "Silver Metallic", 118500),
        (custs[3].id, "PP 2IJ-4455", "5J6RW2H89KA556677", "Honda", "CR-V", "Touring AWD", 2020, "SUV", "PETROL", "CVT", "Modern Steel", 59400),
        (custs[4].id, "PP 2JK-6677", "KNAMB81ABLA889900", "Kia", "Carnival", "Signature", 2022, "VAN", "DIESEL", "AUTOMATIC", "Snow White", 48900),
        (custs[5].id, "SR 2A-7788", "JM3KFBCM6K0114477", "Mazda", "CX-5", "Grand Touring", 2021, "SUV", "PETROL", "AUTOMATIC", "Soul Red", 51200),
        (custs[6].id, "PP 2KL-9900", "WDC0G4KB7KF225588", "Mercedes-Benz", "GLC 300", "4MATIC", 2021, "SUV", "PETROL", "AUTOMATIC", "Graphite Grey", 33100),
        (custs[2].id, "PP 2LM-2026", "JTNGF3DH0K0336699", "Toyota", "Alphard", "Executive Lounge", 2023, "VAN", "HYBRID", "CVT", "Black", 21500),
        (custs[3].id, "PP 2MN-3090", "MNTCB4D23Z0447711", "Nissan", "Navara", "Pro-4X", 2022, "PICKUP", "DIESEL", "AUTOMATIC", "Stealth Grey", 63800),
    ]
    vehs = []
    for cid, plate, vin, make, model, trim, yr, vtype, fuel, trans, color, odo in new_vehs_spec:
        v = Vehicle(
            customer_id=cid,
            license_plate=plate,
            vin=vin,
            make=make,
            model=model,
            trim=trim,
            manufacture_year=yr,
            vehicle_type=vtype,
            fuel_type=fuel,
            transmission=trans,
            color=color,
            current_odometer_km=odo,
            created_by=users["receptionist"].id,
        )
        db.add(v)
        await db.flush()
        vehs.append(v)

    # 5. Suppliers, POs, GRNs, Stock Adjustments & Transfers
    sup3 = Supplier(supplier_code="SUP-0003", company_name="Indochina Tire & Battery Import", contact_person="Mr. Vibol Seng", phone="012445566", email="orders@indochinatire.kh", payment_terms_days=30, created_by=inv_mgr.id)
    sup4 = Supplier(supplier_code="SUP-0004", company_name="Siem Reap OEM Spares", contact_person="Ms. Sopheak Mean", phone="063889977", payment_terms_days=15, created_by=inv_mgr.id)
    db.add_all([sup3, sup4])
    await db.flush()

    po1 = PurchaseOrder(po_number=await next_document_number(db, "PO"), supplier_id=sup3.id, warehouse_id=wh_main.id, order_date=date.today() - timedelta(days=12), expected_date=date.today() - timedelta(days=5), status="RECEIVED", total_amount_usd=Decimal("1080.0000"), paid_amount_usd=Decimal("1080.0000"), created_by=inv_mgr.id)
    po2 = PurchaseOrder(po_number=await next_document_number(db, "PO"), supplier_id=sup4.id, warehouse_id=wh_main.id, order_date=date.today() - timedelta(days=2), expected_date=date.today() + timedelta(days=4), status="APPROVED", total_amount_usd=Decimal("410.0000"), paid_amount_usd=Decimal("0.0000"), created_by=inv_mgr.id)
    db.add_all([po1, po2])
    await db.flush()

    db.add(PurchaseOrderItem(purchase_order_id=po1.id, spare_part_id=part_map["TIR-265-65R17"].id, ordered_qty=Decimal("6.000"), received_qty=Decimal("6.000"), unit_cost_usd=Decimal("115.0000"), line_total_usd=Decimal("690.0000")))
    db.add(PurchaseOrderItem(purchase_order_id=po1.id, spare_part_id=part_map["BAT-AGM-75"].id, ordered_qty=Decimal("4.000"), received_qty=Decimal("4.000"), unit_cost_usd=Decimal("97.5000"), line_total_usd=Decimal("390.0000")))
    db.add(PurchaseOrderItem(purchase_order_id=po2.id, spare_part_id=part_map["AC-R134A-KG"].id, ordered_qty=Decimal("20.000"), received_qty=Decimal("0.000"), unit_cost_usd=Decimal("9.0000"), line_total_usd=Decimal("180.0000")))
    db.add(PurchaseOrderItem(purchase_order_id=po2.id, spare_part_id=part_map["TIM-BELT-K01"].id, ordered_qty=Decimal("2.000"), received_qty=Decimal("0.000"), unit_cost_usd=Decimal("115.0000"), line_total_usd=Decimal("230.0000")))

    grn1 = GoodsReceivedNote(grn_number=await next_document_number(db, "GRN"), purchase_order_id=po1.id, warehouse_id=wh_main.id, received_date=now - timedelta(days=6), supplier_inv_no="IND-2026-881", total_received_usd=Decimal("1080.0000"), created_by=inv_mgr.id)
    db.add(grn1)
    await db.flush()
    db.add(GrnItem(grn_id=grn1.id, spare_part_id=part_map["TIR-265-65R17"].id, received_qty=Decimal("6.000"), unit_cost_usd=Decimal("115.0000"), line_total_usd=Decimal("690.0000")))
    db.add(GrnItem(grn_id=grn1.id, spare_part_id=part_map["BAT-AGM-75"].id, received_qty=Decimal("4.000"), unit_cost_usd=Decimal("97.5000"), line_total_usd=Decimal("390.0000")))
    db.add(SupplierPayment(payment_ref=await next_document_number(db, "SPAY"), supplier_id=sup3.id, purchase_order_id=po1.id, amount_usd=Decimal("1080.0000"), payment_method="BANK_TRANSFER", payment_date=date.today() - timedelta(days=4), created_by=accountant.id))
    db.add(PurchaseRequisition(pr_number=await next_document_number(db, "PR"), spare_part_id=part_map["CLT-RED-4L"].id, requested_qty=Decimal("12.000"), status="PENDING", notes="Low coolant stock alert", created_by=inv_mgr.id))

    if wh_main and wh_sr:
        db.add(StockTransfer(transfer_no=await next_document_number(db, "XFER"), from_warehouse_id=wh_main.id, to_warehouse_id=wh_sr.id, spare_part_id=part_map["FLT-TOY-091"].id, quantity=Decimal("3.000"), notes="Siem Reap monthly replenishment", created_by=inv_mgr.id))
        db.add(StockAdjustment(adjustment_no=await next_document_number(db, "ADJ"), warehouse_id=wh_main.id, spare_part_id=part_map["WIP-BLD-24"].id, qty_delta=Decimal("-1.000"), reason_code="DAMAGE", notes="Damaged packaging during shelf audit", created_by=inv_mgr.id))

    # 6. Appointments (6 new)
    apts_spec = [
        (custs[2].id, vehs[4].id, "BAY-03", now + timedelta(hours=1), "CONFIRMED", "Hybrid battery & inverter coolant check"),
        (custs[3].id, vehs[5].id, "BAY-05", now + timedelta(hours=3), "SCHEDULED", "40,000km major maintenance"),
        (custs[4].id, vehs[6].id, "BAY-06", now + timedelta(days=1, hours=2), "SCHEDULED", "AC warm air & cabin filter"),
        (custs[0].id, vehs[0].id, "BAY-01", now - timedelta(hours=4), "CHECKED_IN", "Fleet brake & tire inspection"),
        (custs[1].id, vehs[2].id, "BAY-02", now - timedelta(days=2), "COMPLETED", "Oil change & diagnostics"),
        (custs[5].id, vehs[7].id, "BAY-04", now - timedelta(days=1), "CANCELLED", "Customer rescheduled trip"),
    ]
    for cid, vid, bay, start_dt, st, notes in apts_spec:
        db.add(
            Appointment(
                appointment_no=await next_document_number(db, "APT"),
                customer_id=cid,
                vehicle_id=vid,
                service_advisor_id=advisor.id,
                branch_id=main_branch.id if main_branch else None,
                bay_number=bay,
                scheduled_start=start_dt,
                scheduled_end=start_dt + timedelta(hours=2),
                notes=notes,
                status=st,
                cancellation_reason="Customer travelling to Siem Reap" if st == "CANCELLED" else None,
                created_by=users["receptionist"].id,
            )
        )

    # 7. Vehicle Inspections (MPVI)
    ins1 = VehicleInspection(
        inspection_no=await next_document_number(db, "INS"),
        vehicle_id=vehs[0].id,
        customer_id=custs[0].id,
        inspector_id=advisor.id,
        odometer_km=44200,
        fuel_level="THREE_QUARTER",
        checklist_results={"exterior_body": "PASS", "glass_lights": "PASS", "tires_brakes": "FAIL", "engine_fluids": "ATTENTION", "battery": "PASS", "interior_ac": "PASS", "dashboard_warnings": "PASS"},
        damage_notes="Front brake pads worn to 2mm; minor stone chip on hood",
        customer_approved=True,
        created_by=advisor.id,
    )
    ins2 = VehicleInspection(
        inspection_no=await next_document_number(db, "INS"),
        vehicle_id=vehs[4].id,
        customer_id=custs[2].id,
        inspector_id=advisor.id,
        odometer_km=118500,
        fuel_level="HALF",
        checklist_results={"exterior_body": "ATTENTION", "glass_lights": "PASS", "tires_brakes": "PASS", "engine_fluids": "PASS", "battery": "ATTENTION", "interior_ac": "FAIL", "dashboard_warnings": "PASS"},
        damage_notes="Weak AC airflow and light scuff on rear left quarter panel",
        customer_approved=True,
        created_by=advisor.id,
    )
    db.add_all([ins1, ins2])
    await db.flush()

    # 8. Quotations (4 realistic quotes across statuses)
    q_specs = [
        (custs[0].id, vehs[0].id, ins1.id, "APPROVED", Decimal("228.0000"), "Approved by Fleet Manager"),
        (custs[2].id, vehs[4].id, ins2.id, "SENT", Decimal("91.0000"), "Awaiting customer WhatsApp/Telegram confirmation"),
        (custs[3].id, vehs[5].id, None, "DRAFT", Decimal("138.0000"), "40k major service estimate"),
        (custs[6].id, vehs[8].id, None, "REJECTED", Decimal("278.0000"), "Customer deferred alternator job"),
    ]
    for cid, vid, iid, st, sub, note in q_specs:
        tax = (sub * Decimal("0.10")).quantize(Decimal("0.0001"))
        grand = sub + tax
        qt = Quotation(
            quotation_no=await next_document_number(db, "QT"),
            revision_no=1,
            customer_id=cid,
            vehicle_id=vid,
            inspection_id=iid,
            branch_id=main_branch.id if main_branch else None,
            exchange_rate_khr=rate,
            subtotal_usd=sub,
            tax_rate_pct=Decimal("10.00"),
            tax_amount_usd=tax,
            grand_total_usd=grand,
            grand_total_khr=to_khr(grand, rate),
            valid_until=date.today() + timedelta(days=14),
            status=st,
            approved_by_name="Fleet Operations" if st == "APPROVED" else None,
            approved_at=now - timedelta(hours=2) if st == "APPROVED" else None,
            notes=note,
            created_by=advisor.id,
        )
        db.add(qt)
        await db.flush()
        db.add(QuotationItem(quotation_id=qt.id, item_type="SERVICE", description_en="Inspection & Diagnostic Service Package", quantity=Decimal("1.000"), unit_price_usd=sub, line_total_usd=sub))

    # 9. Active Shop-Floor Work Orders across statuses
    active_wos = [
        (custs[0].id, vehs[0].id, "IN_PROGRESS", "BAY-03", "HIGH", 44200, "Front brake squeal & rotor vibration under load", srv_map["SRV-BRK-DSC"], mech1, "IN_PROGRESS", part_map["BRK-TOY-F01"], Decimal("1.000")),
        (custs[4].id, vehs[6].id, "QUALITY_INSPECTION", "BAY-04", "NORMAL", 48900, "AC blowing warm air in Phnom Penh traffic", srv_map["SRV-AC-01"], mech2, "COMPLETED", part_map["AC-R134A-KG"], Decimal("1.000")),
        (custs[1].id, vehs[3].id, "WAITING_FOR_PARTS", "BAY-05", "URGENT", 72300, "Timing belt 100k replacement & coolant flush", srv_map["SRV-ENG-TIM"], mech1, "PAUSED", part_map["TIM-BELT-K01"], Decimal("1.000")),
        (custs[2].id, vehs[9].id, "READY_FOR_PICKUP", "BAY-06", "NORMAL", 21500, "10,000km Executive Hybrid maintenance", srv_map["SRV-MAINT-10K"], mech2, "COMPLETED", part_map["FLT-AIR-220"], Decimal("1.000")),
        (custs[3].id, vehs[10].id, "APPROVED", "BAY-02", "NORMAL", 63800, "4-tire replacement and laser wheel alignment", srv_map["SRV-TIRE-04"], mech1, "PENDING", part_map["TIR-265-65R17"], Decimal("4.000")),
    ]
    for cid, vid, st, bay, prio, odo, comp, srv, mech, tst, part, pqty in active_wos:
        wo = WorkOrder(
            wo_number=await next_document_number(db, "WO"),
            customer_id=cid,
            vehicle_id=vid,
            branch_id=main_branch.id if main_branch else None,
            service_advisor_id=advisor.id,
            supervisor_id=supervisor.id,
            bay_number=bay,
            priority=prio,
            odometer_in_km=odo,
            customer_complaints=comp,
            status=st,
            estimated_completion=now + timedelta(hours=4),
            qc_passed_by=supervisor.id if st == "READY_FOR_PICKUP" else None,
            qc_passed_at=now - timedelta(minutes=30) if st == "READY_FOR_PICKUP" else None,
            qc_checklist={"road_test": "PASS", "cleanliness": "PASS"} if st == "READY_FOR_PICKUP" else {},
            exchange_rate_khr=rate,
            created_by=advisor.id,
        )
        db.add(wo)
        await db.flush()
        db.add(WorkOrderService(
            work_order_id=wo.id,
            service_id=srv.id,
            mechanic_id=mech.id,
            description_en=srv.name_en,
            description_km=srv.name_km,
            estimated_hours=srv.estimated_hours,
            actual_hours=srv.estimated_hours if tst == "COMPLETED" else Decimal("0.000"),
            unit_price_usd=srv.standard_price_usd,
            line_total_usd=srv.standard_price_usd,
            task_status=tst,
            timer_started_at=(now - timedelta(minutes=35)) if tst == "IN_PROGRESS" else None,
            elapsed_seconds=int(float(srv.estimated_hours) * 3400) if tst == "COMPLETED" else 900,
            created_by=advisor.id,
        ))
        db.add(WorkOrderPart(
            work_order_id=wo.id,
            spare_part_id=part.id,
            description_en=part.name_en,
            requested_qty=pqty,
            issued_qty=pqty if st in ("QUALITY_INSPECTION", "READY_FOR_PICKUP", "IN_PROGRESS") else Decimal("0.000"),
            unit_cost_usd=part.wac_cost_usd,
            unit_price_usd=part.selling_price_usd,
            line_total_usd=(pqty * part.selling_price_usd).quantize(Decimal("0.0001")),
            created_by=advisor.id,
        ))

    # 10. Historical 6-Month Delivered WOs, Invoices, Multi-Currency Payments & Expenses (makes charts & all 14 reports rich!)
    historical_jobs = [
        (145, custs[0].id, vehs[0].id, srv_map["SRV-MAINT-40K"], part_map["ATF-WS-4L"], Decimal("2.000"), Decimal("153.00"), "PAID", "CASH_USD", mech1),
        (115, custs[1].id, vehs[2].id, srv_map["SRV-ENG-TIM"], part_map["TIM-BELT-K01"], Decimal("1.000"), Decimal("265.00"), "PAID", "BANK", mech1),
        (85, custs[2].id, vehs[4].id, srv_map["SRV-ELC-BAT"], part_map["BAT-AGM-75"], Decimal("1.000"), Decimal("153.00"), "PAID", "KHQR", mech2),
        (55, custs[5].id, vehs[7].id, srv_map["SRV-TIRE-04"], part_map["TIR-265-65R17"], Decimal("4.000"), Decimal("705.00"), "PAID", "CARD", mech1),
        (32, custs[6].id, vehs[8].id, srv_map["SRV-ELC-ALT"], part_map["ALT-12V-130A"], Decimal("1.000"), Decimal("278.00"), "PAID", "KHQR", mech2),
        (12, custs[0].id, vehs[1].id, srv_map["SRV-BRK-DSC"], part_map["BRK-DSC-F02"], Decimal("1.000"), Decimal("160.00"), "PARTIAL", "CASH_KHR", mech1),
        (3, custs[1].id, vehs[2].id, srv_map["SRV-OIL-01"], part_map["OIL-5W30-4L"], Decimal("6.000"), Decimal("101.00"), "UNPAID", "NONE", mech2),
    ]
    for days_ago, cid, vid, srv, part, pqty, sub_val, inv_status, pay_method, mech in historical_jobs:
        ts = now - timedelta(days=days_ago)
        wo = WorkOrder(
            wo_number=await next_document_number(db, "WO"),
            customer_id=cid,
            vehicle_id=vid,
            branch_id=main_branch.id if main_branch else None,
            service_advisor_id=advisor.id,
            supervisor_id=supervisor.id,
            bay_number="BAY-01",
            odometer_in_km=45000,
            odometer_out_km=45005,
            customer_complaints=f"Scheduled {srv.name_en}",
            diagnostic_notes="Completed per factory spec",
            status="DELIVERED",
            completed_at=ts,
            delivered_at=ts,
            qc_passed_by=supervisor.id,
            qc_passed_at=ts,
            qc_checklist={"road_test": "PASS", "safety": "PASS"},
            is_financially_locked=True,
            exchange_rate_khr=rate,
            created_at=ts - timedelta(hours=3),
            created_by=advisor.id,
        )
        db.add(wo)
        await db.flush()
        db.add(WorkOrderService(work_order_id=wo.id, service_id=srv.id, mechanic_id=mech.id, description_en=srv.name_en, estimated_hours=srv.estimated_hours, actual_hours=srv.estimated_hours, unit_price_usd=srv.standard_price_usd, line_total_usd=srv.standard_price_usd, task_status="COMPLETED", elapsed_seconds=int(float(srv.estimated_hours) * 3500)))
        db.add(WorkOrderPart(work_order_id=wo.id, spare_part_id=part.id, description_en=part.name_en, requested_qty=pqty, issued_qty=pqty, unit_cost_usd=part.wac_cost_usd, unit_price_usd=part.selling_price_usd, line_total_usd=(pqty * part.selling_price_usd).quantize(Decimal("0.0001"))))

        tax = (sub_val * Decimal("0.10")).quantize(Decimal("0.0001"))
        grand = sub_val + tax
        paid_amt = grand if inv_status == "PAID" else (Decimal("80.0000") if inv_status == "PARTIAL" else Decimal("0.0000"))
        bal = grand - paid_amt
        inv = Invoice(
            invoice_number=await next_document_number(db, "INV"),
            work_order_id=wo.id,
            customer_id=cid,
            branch_id=main_branch.id if main_branch else None,
            exchange_rate_khr=rate,
            subtotal_usd=sub_val,
            tax_rate_pct=Decimal("10.00"),
            tax_amount_usd=tax,
            grand_total_usd=grand,
            grand_total_khr=to_khr(grand, rate),
            paid_amount_usd=paid_amt,
            balance_due_usd=bal,
            payment_terms_days=30,
            due_date=(ts + timedelta(days=15)).date(),
            status=inv_status,
            created_at=ts,
            created_by=cashier.id,
        )
        db.add(inv)
        await db.flush()
        db.add(InvoiceItem(invoice_id=inv.id, item_type="SERVICE", description_en=srv.name_en, quantity=Decimal("1.000"), unit_price_usd=srv.standard_price_usd, line_total_usd=srv.standard_price_usd))
        db.add(InvoiceItem(invoice_id=inv.id, item_type="PART", spare_part_id=part.id, description_en=part.name_en, quantity=pqty, unit_cost_usd=part.wac_cost_usd, unit_price_usd=part.selling_price_usd, line_total_usd=(pqty * part.selling_price_usd).quantize(Decimal("0.0001"))))

        if paid_amt > 0 and pay_method != "NONE":
            cur = "KHR" if pay_method == "CASH_KHR" else "USD"
            native = to_khr(paid_amt, rate) if cur == "KHR" else paid_amt.quantize(Decimal("0.01"))
            db.add(
                Payment(
                    payment_no=await next_document_number(db, "PAY"),
                    invoice_id=inv.id,
                    customer_id=cid,
                    cashier_id=cashier.id,
                    method=pay_method,
                    currency=cur,
                    amount_native=native,
                    exchange_rate_khr=rate,
                    amount_usd_equiv=paid_amt,
                    paid_at=ts,
                    created_by=cashier.id,
                )
            )

    # Monthly Expenses across 5 months
    exp_specs = [
        (140, "RENT", "Phnom Penh Property Holdings", "Workshop land & 12-bay facility rent", Decimal("1800.00"), "BANK"),
        (110, "RENT", "Phnom Penh Property Holdings", "Workshop facility monthly rent", Decimal("1800.00"), "BANK"),
        (80, "UTILITIES", "EDC & Phnom Penh Water", "Electricity & compressed air power", Decimal("320.00"), "KHQR"),
        (50, "TOOLING", "Bosch Diagnostic Equipment KH", "OBD-II scanner annual license renewal", Decimal("240.00"), "CARD"),
        (25, "CONSUMABLES", "Workshop Shop Supplies", "Degreaser, rags, nitrile gloves & brake cleaner", Decimal("95.00"), "CASH_USD"),
        (5, "MARKETING", "Khmer24 & Facebook Ads", "Monthly digital service promo campaign", Decimal("150.00"), "CARD"),
    ]
    for d_ago, cat, payee, desc, amt, pm in exp_specs:
        db.add(
            Expense(
                expense_no=await next_document_number(db, "EXP"),
                expense_date=(now - timedelta(days=d_ago)).date(),
                category=cat,
                payee_vendor=payee,
                description=desc,
                amount_usd=amt,
                exchange_rate_khr=rate,
                amount_khr=to_khr(amt, rate),
                payment_method=pm,
                created_by=accountant.id,
            )
        )

    # Daily Cash Closing & Attendance
    db.add(
        CashClosing(
            closing_no=await next_document_number(db, "CLO"),
            shift_date=date.today() - timedelta(days=1),
            cashier_id=cashier.id,
            exchange_rate_khr=rate,
            expected_usd=Decimal("150.0000"),
            expected_khr=Decimal("405000.00"),
            counted_usd=Decimal("150.0000"),
            counted_khr=Decimal("405000.00"),
            variance_usd=Decimal("0.0000"),
            status="POSTED",
            notes="Shift closed cleanly",
            created_by=cashier.id,
        )
    )
    for u in [advisor, supervisor, mech1, mech2, cashier, inv_mgr]:
        db.add(EmployeeAttendance(user_id=u.id, work_date=date.today(), check_in_at=now.replace(hour=1, minute=0), status="PRESENT", created_by=u.id))

    await db.commit()
    return {"status": 1}


async def _run():
    async with AsyncSessionLocal() as db:
        res = await seed_rich_demo_data(db)
        print("SEED_RICH_RESULT:", res)


if __name__ == "__main__":
    asyncio.run(_run())
