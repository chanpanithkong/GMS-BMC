import asyncio
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import random
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import AsyncSessionLocal
from app.core.security import to_khr
from app.models.auth import AuditLog, Branch, DocumentSequence, User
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
    SparePart,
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


class _FastSeq:
    """Batch-safe sequential document number generator synchronized with DocumentSequence."""

    def __init__(self, year: int):
        self.year = year
        self.seqs: dict[tuple[str, int], DocumentSequence] = {}
        self.counters: dict[tuple[str, int], int] = {}

    async def load(self, db: AsyncSession) -> None:
        rows = (await db.execute(select(DocumentSequence))).scalars().all()
        for row in rows:
            key = (row.doc_type, row.year)
            self.seqs[key] = row
            self.counters[key] = row.last_number

    def next_no(self, db: AsyncSession, doc_type: str, with_year: bool = True, pad: int = 5) -> str:
        seq_year = self.year if with_year else 0
        key = (doc_type, seq_year)
        if key not in self.counters:
            seq = DocumentSequence(doc_type=doc_type, year=seq_year, last_number=0)
            db.add(seq)
            self.seqs[key] = seq
            self.counters[key] = 0
        self.counters[key] += 1
        num = self.counters[key]
        self.seqs[key].last_number = num
        if with_year:
            return f"{doc_type}-{self.year}-{num:0{pad}d}"
        return f"{doc_type}-{num:0{pad}d}"


async def seed_year_demo_data(db: AsyncSession) -> dict[str, int]:
    """Idempotently populate a full 365-day multi-month operational dataset across all GMS modules."""
    marker_phone = "011900101"
    existing = (await db.execute(select(Customer).where(Customer.phone_primary == marker_phone))).scalar_one_or_none()
    if existing is not None:
        return {"status": 0, "already_seeded": 1}

    rng = random.Random(20261202)
    now = datetime.now(timezone.utc)
    today = date.today()
    rate = Decimal("4050.0000")

    seq = _FastSeq(now.year)
    await seq.load(db)

    branches = {b.code: b for b in (await db.execute(select(Branch))).scalars().all()}
    main_branch = branches.get("PP-HQ")
    whs = {w.code: w for w in (await db.execute(select(Warehouse))).scalars().all()}
    wh_main = whs.get("WH-MAIN")
    wh_sr = whs.get("WH-SR")

    users = {u.username: u for u in (await db.execute(select(User))).scalars().all()}
    advisor = users["advisor"]
    supervisor = users["supervisor"]
    receptionist = users["receptionist"]
    mech1 = users["mechanic"]
    mech2 = users["mechanic2"]
    inv_mgr = users["inventory"]
    cashier = users["cashier"]
    accountant = users["accountant"]

    services = (await db.execute(select(ServiceCatalog).where(ServiceCatalog.is_active == True))).scalars().all()
    parts = (await db.execute(select(SparePart).where(SparePart.is_active == True))).scalars().all()
    suppliers = (await db.execute(select(Supplier))).scalars().all()
    stocks = (await db.execute(select(InventoryStock))).scalars().all()

    if not services or not parts:
        raise RuntimeError("Run initial seed and seed_rich before running seed_year")

    # Stock balance tracker on WH-MAIN to keep InventoryLedger exact and stock_on_hand >= 0
    stock_bal: dict[str, Decimal] = {}
    if wh_main:
        for st in stocks:
            if st.warehouse_id == wh_main.id:
                stock_bal[str(st.spare_part_id)] = st.stock_on_hand

    # 1. Additional Suppliers (+3) - seed/seed_rich hardcoded SUP-0001..0004 without DocumentSequence
    max_sup = max(
        [int(s.supplier_code.split("-")[-1]) for s in suppliers if s.supplier_code.split("-")[-1].isdigit()] + [0]
    )
    if ("SUP", 0) not in seq.counters:
        sup_seq = DocumentSequence(doc_type="SUP", year=0, last_number=max_sup)
        db.add(sup_seq)
        seq.seqs[("SUP", 0)] = sup_seq
        seq.counters[("SUP", 0)] = max_sup
    else:
        seq.counters[("SUP", 0)] = max(seq.counters[("SUP", 0)], max_sup)

    extra_suppliers = [
        ("Bosch Automotive Cambodia", "Mr. Makara Keo", "012771122", "sales@bosch-auto.kh", 30),
        ("Kampuchea Lubricants Co.", "Ms. Dara Ros", "023991144", "supply@kamplube.kh", 45),
        ("Mekong Glass & Body Parts", "Mr. Channa Lim", "077553311", "parts@mekongbody.kh", 15),
    ]
    for cname, cp, ph, em, terms in extra_suppliers:
        sup = Supplier(
            supplier_code=seq.next_no(db, "SUP", with_year=False, pad=4),
            company_name=cname,
            contact_person=cp,
            phone=ph,
            email=em,
            payment_terms_days=terms,
            created_by=inv_mgr.id,
        )
        db.add(sup)
        suppliers.append(sup)
    await db.flush()

    # 2. Additional Customers (+16 across Corporate Fleets & Private Owners)
    customer_specs = [
        ("CORPORATE", "Smart Axiata Fleet Ops", "ក្រុមហ៊ុន ស្មាត អាស្យាតា", marker_phone, "@smartfleet", "fleet@smart.com.kh", "K002-11229900", "Monivong Blvd, Phnom Penh", Decimal("15000.00"), 30),
        ("CORPORATE", "Cambodia Post Logistics", "ប្រៃសណីយ៍កម្ពុជា", "023445599", None, "logistics@cambodiapost.kh", "K003-88776655", "Wat Phnom, Daun Penh", Decimal("12000.00"), 30),
        ("CORPORATE", "ABA Bank Executive Fleet", "ធនាគារ អេប៊ីអេ", "023225333", "@abaops", "admin@ababank.com", "K001-10002233", "Preah Sihanouk Blvd, Phnom Penh", Decimal("20000.00"), 45),
        ("CORPORATE", "J&T Express Cambodia", "ជេ និង ធី អ៊ិចប្រេស", "015900202", "@jtfleet", "fleet@jtexpress.kh", "K005-99881122", "Chaom Chau, Por Sen Chey", Decimal("10000.00"), 30),
        ("CORPORATE", "Chip Mong Retail Logistics", "ជីប ម៉ុង រីថេល", "017900303", None, "supply@chipmong.com", "K001-44559900", "271 Street, Meanchey", Decimal("18000.00"), 30),
        ("INDIVIDUAL", "Sothea Meas", "សុធា មាស", "012900404", "@sotheameas", "sothea.m@gmail.com", None, "BKK 3, Chamkarmon, Phnom Penh", Decimal("0.00"), 0),
        ("INDIVIDUAL", "Vannak Chhim", "វណ្ណៈ ឈឹម", "016900505", "@vannakc", None, None, "Toul Kork, Phnom Penh", Decimal("0.00"), 0),
        ("INDIVIDUAL", "Kalyan Sun", "កល្យាណ ស៊ុន", "077900606", "@kalyansun", "kalyan.sun@yahoo.com", None, "Chroy Changvar, Phnom Penh", Decimal("0.00"), 0),
        ("INDIVIDUAL", "Phirum Nhem", "ភិរម្យ ញ៉ែម", "089900707", None, None, None, "Russey Keo, Phnom Penh", Decimal("0.00"), 0),
        ("INDIVIDUAL", "Monyrath Prak", "មុនីរ័ត្ន ប្រាក់", "096900808", "@monyrath", None, None, "Sen Sok, Phnom Penh", Decimal("0.00"), 0),
        ("INDIVIDUAL", "Sophorn Tuy", "សុភ័ណ ទុយ", "010900909", "@sophornt", None, None, "Takhmao, Kandal", Decimal("0.00"), 0),
        ("INDIVIDUAL", "Daraheng Seng", "តារាហេង សេង", "081901010", None, "daraheng@gmail.com", None, "Prek Pra, Chbar Ampov", Decimal("0.00"), 0),
        ("INDIVIDUAL", "Lida Khoun", "លីដា ខួន", "092901111", "@lidakh", None, None, "7 Makara, Phnom Penh", Decimal("0.00"), 0),
        ("INDIVIDUAL", "Rithy Touch", "រិទ្ធី ទូច", "015901212", "@rithyt", None, None, "Svay Dangkum, Siem Reap", Decimal("0.00"), 0),
        ("INDIVIDUAL", "Narith Eang", "ណារិទ្ធ អៀង", "012901313", None, None, None, "Kambol, Phnom Penh", Decimal("0.00"), 0),
        ("INDIVIDUAL", "Samnang Ly", "សំណាង លី", "070901414", "@samnangly", "samnang.ly@gmail.com", None, "Meanchey, Phnom Penh", Decimal("0.00"), 0),
    ]
    new_custs: list[Customer] = []
    for ctype, n_en, n_km, phone, tg, email, tin, addr, clim, terms in customer_specs:
        c = Customer(
            customer_code=seq.next_no(db, "CUST", with_year=False),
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
            created_at=now - timedelta(days=365),
            created_by=receptionist.id,
        )
        db.add(c)
        new_custs.append(c)
    await db.flush()

    # 3. Additional Vehicles (+24 diverse Cambodian plates & makes)
    veh_specs = [
        (0, "PP 2OA-1001", "MR0HA3CD100201001", "Toyota", "Hilux Revo", "2.4G", 2022, "PICKUP", "DIESEL", "AUTOMATIC", "White", 42000),
        (0, "PP 2OA-1002", "MR0HA3CD100201002", "Toyota", "Hilux Revo", "2.4G", 2022, "PICKUP", "DIESEL", "AUTOMATIC", "Silver", 39000),
        (1, "PP 2OB-2001", "KMHSH81XDCU202001", "Hyundai", "Staria", "Cargo", 2023, "VAN", "DIESEL", "AUTOMATIC", "White", 29500),
        (2, "PP 2OC-3001", "JTJBM7FX105203001", "Lexus", "LX 570", "Super Sport", 2021, "SUV", "PETROL", "AUTOMATIC", "Black", 36000),
        (2, "PP 2OC-3002", "JTDKARFU3J3203002", "Toyota", "Camry", "XLE Hybrid", 2023, "SEDAN", "HYBRID", "CVT", "Pearl White", 18000),
        (3, "PP 2OD-4001", "LFV3A28K5J3204001", "Isuzu", "NMR 85", "Box Truck", 2021, "TRUCK", "DIESEL", "MANUAL", "White", 85000),
        (3, "PP 2OD-4002", "MP1TFR87H00204002", "Isuzu", "D-Max", "Hi-Lander", 2022, "PICKUP", "DIESEL", "AUTOMATIC", "Grey", 53000),
        (4, "PP 2OE-5001", "MHRGK5850K0205001", "Ford", "Transit", "Van", 2022, "VAN", "DIESEL", "MANUAL", "Frozen White", 61000),
        (4, "PP 2OE-5002", "MNCLMFF60MW205002", "Ford", "Ranger", "Wildtrak", 2023, "PICKUP", "DIESEL", "AUTOMATIC", "Meteor Grey", 27000),
        (5, "PP 2OF-6001", "2T2BZMCA8KC206001", "Lexus", "RX 300", "F-Sport", 2020, "SUV", "PETROL", "AUTOMATIC", "Sonic Titanium", 48000),
        (6, "PP 2OG-7001", "4T1B11HK2KU207001", "Toyota", "Camry", "SE", 2020, "SEDAN", "PETROL", "AUTOMATIC", "Celestial Silver", 62000),
        (7, "PP 2OH-8001", "5UXCR6C55KL208001", "BMW", "X5", "xDrive40i", 2021, "SUV", "PETROL", "AUTOMATIC", "Phytonic Blue", 34500),
        (8, "PP 2OI-9001", "1HGCV1F34JA209001", "Honda", "Accord", "Touring", 2019, "SEDAN", "PETROL", "CVT", "Platinum White", 74000),
        (9, "PP 2OJ-1101", "KM8J3CA46KU211001", "Hyundai", "Tucson", "Limited", 2022, "SUV", "PETROL", "AUTOMATIC", "Amazon Grey", 31000),
        (10, "KD 2A-1201", "JTMWFREV5KD212001", "Toyota", "RAV4", "Hybrid Limited", 2022, "SUV", "HYBRID", "CVT", "Blueprint", 29000),
        (11, "PP 2OK-1301", "KL1PM5C51CK213001", "Chevrolet", "Colorado", "High Country", 2021, "PICKUP", "DIESEL", "AUTOMATIC", "Red", 66000),
        (12, "PP 2OL-1401", "SALGS2SE5LA214001", "Land Rover", "Range Rover", "Velar", 2020, "SUV", "PETROL", "AUTOMATIC", "Santorini Black", 41000),
        (13, "SR 2B-1501", "JTEBU5JR5L5215001", "Toyota", "4Runner", "TRD Off-Road", 2021, "SUV", "PETROL", "AUTOMATIC", "Magnetic Grey", 55000),
        (14, "PP 2OM-1601", "MMBGYKR10NH216001", "Mitsubishi", "Pajero Sport", "GT-Premium", 2022, "SUV", "DIESEL", "AUTOMATIC", "White Diamond", 38000),
        (15, "PP 2ON-1701", "KNAGU413BK5217001", "Kia", "Sorento", "Signature", 2022, "SUV", "DIESEL", "AUTOMATIC", "Gravity Blue", 44000),
        (5, "PP 2OP-1801", "JTDKN3DU9E1218001", "Toyota", "Prius", "Limited", 2017, "SEDAN", "HYBRID", "CVT", "White", 129000),
        (6, "PP 2OQ-1901", "MR2B29F35N1219001", "Toyota", "Yaris Cross", "HEV", 2024, "SUV", "HYBRID", "CVT", "Jade Green", 11000),
        (7, "PP 2OR-2001", "2HKRW2H82MH220001", "Honda", "CR-V", "Black Edition", 2021, "SUV", "PETROL", "CVT", "Crystal Black", 47000),
        (10, "KD 2B-2101", "MNTCC4D23Z0221001", "Nissan", "Terra", "VL 4WD", 2021, "SUV", "DIESEL", "AUTOMATIC", "Brown", 58000),
    ]
    new_vehs: list[Vehicle] = []
    veh_odo: dict[str, int] = {}
    for c_idx, plate, vin, make, model, trim, yr, vtype, fuel, trans, color, odo in veh_specs:
        v = Vehicle(
            customer_id=new_custs[c_idx].id,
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
            created_at=now - timedelta(days=365),
            created_by=receptionist.id,
        )
        db.add(v)
        new_vehs.append(v)
        veh_odo[plate] = odo
    await db.flush()

    all_customers = (await db.execute(select(Customer))).scalars().all()
    all_vehicles = (await db.execute(select(Vehicle))).scalars().all()
    cust_by_id = {c.id: c for c in all_customers}
    for v in all_vehicles:
        veh_odo.setdefault(v.license_plate, v.current_odometer_km)

    # 4. Monthly Purchase Orders, GRNs & Supplier Payments over 12 months (maintains realistic stock inflow)
    for m_idx in range(12):
        days_ago = max(3, 355 - m_idx * 30)
        po_date = today - timedelta(days=days_ago)
        rec_ts = now - timedelta(days=max(1, days_ago - 3), hours=3)
        sup = suppliers[m_idx % len(suppliers)]
        chosen_parts = [parts[(m_idx * 2) % len(parts)], parts[(m_idx * 2 + 3) % len(parts)]]

        po_items_data = []
        po_total = Decimal("0.0000")
        for pt in chosen_parts:
            qty = Decimal(str(rng.choice([8, 10, 12, 16])))
            ltot = (qty * pt.wac_cost_usd).quantize(Decimal("0.0001"))
            po_total += ltot
            po_items_data.append((pt, qty, pt.wac_cost_usd, ltot))

        po = PurchaseOrder(
            po_number=seq.next_no(db, "PO"),
            supplier_id=sup.id,
            warehouse_id=wh_main.id,
            order_date=po_date,
            expected_date=po_date + timedelta(days=4),
            status="RECEIVED",
            total_amount_usd=po_total,
            paid_amount_usd=po_total if m_idx < 10 else Decimal("0.0000"),
            notes=f"Monthly scheduled stock replenishment #{m_idx + 1}",
            created_at=rec_ts - timedelta(days=3),
            created_by=inv_mgr.id,
        )
        db.add(po)
        await db.flush()

        grn_no = seq.next_no(db, "GRN")
        grn = GoodsReceivedNote(
            grn_number=grn_no,
            purchase_order_id=po.id,
            warehouse_id=wh_main.id,
            received_date=rec_ts,
            supplier_inv_no=f"SUPINV-{po_date.strftime('%Y%m')}-{m_idx + 10:02d}",
            total_received_usd=po_total,
            created_at=rec_ts,
            created_by=inv_mgr.id,
        )
        db.add(grn)
        await db.flush()

        for pt, qty, cost, ltot in po_items_data:
            db.add(PurchaseOrderItem(purchase_order_id=po.id, spare_part_id=pt.id, ordered_qty=qty, received_qty=qty, unit_cost_usd=cost, line_total_usd=ltot))
            db.add(GrnItem(grn_id=grn.id, spare_part_id=pt.id, received_qty=qty, unit_cost_usd=cost, line_total_usd=ltot))
            if wh_main:
                prev_bal = stock_bal.get(str(pt.id), Decimal("0.000"))
                new_bal = prev_bal + qty
                stock_bal[str(pt.id)] = new_bal
                db.add(
                    InventoryLedger(
                        warehouse_id=wh_main.id,
                        spare_part_id=pt.id,
                        txn_type="GRN_IN",
                        reference_no=grn_no,
                        reference_id=grn.id,
                        qty_delta=qty,
                        balance_after=new_bal,
                        unit_cost_usd=cost,
                        notes=f"Received under {po.po_number}",
                        created_at=rec_ts,
                        created_by=inv_mgr.id,
                    )
                )

        if m_idx < 10:
            db.add(
                SupplierPayment(
                    payment_ref=seq.next_no(db, "SPAY"),
                    supplier_id=sup.id,
                    purchase_order_id=po.id,
                    amount_usd=po_total,
                    payment_method="BANK_TRANSFER",
                    payment_date=po_date + timedelta(days=7),
                    created_at=rec_ts + timedelta(days=4),
                    created_by=accountant.id,
                )
            )

    # 5. Daily Operating Data Across 365 Days (~250 distinct working days across 12 months)
    pay_methods = ["CASH_USD", "CASH_USD", "KHQR", "KHQR", "BANK", "CARD", "CASH_KHR"]
    bays = ["BAY-01", "BAY-02", "BAY-03", "BAY-04", "BAY-05", "BAY-06"]
    mechanics = [mech1, mech2]
    complaints_pool = [
        "Periodic mileage maintenance & fluid check",
        "Front brake vibration and squealing sound",
        "Air conditioning cooling weak at idle",
        "Check engine light / OBD diagnostic scan",
        "Rough engine idle and spark plug service",
        "Suspension clunk over speed bumps & alignment",
        "Battery weak crank on morning cold start",
        "Automatic transmission fluid & filter service",
    ]
    fuels = ["EMPTY", "QUARTER", "HALF", "THREE_QUARTER", "FULL"]

    # Iterate forward chronologically from 364 days ago up to yesterday (so odometer climbs monotonically)
    active_days_count = 0
    for days_ago in range(364, 0, -1):
        day_dt = now - timedelta(days=days_ago)
        # Skip Sundays and ~18% of slower weekdays so there are ~255 realistic active shop days over 1 year
        if day_dt.weekday() == 6:
            continue
        if days_ago > 14 and rng.random() < 0.18:
            continue

        active_days_count += 1
        shift_date = day_dt.date()

        # 5a. Attendance for workshop staff (sample every 2nd working day to keep row count crisp ~500 rows)
        if active_days_count % 2 == 0:
            for staff in [advisor, supervisor, mech1, mech2, cashier, inv_mgr]:
                check_in = day_dt.replace(hour=1, minute=rng.randint(0, 20), second=0, microsecond=0)
                check_out = day_dt.replace(hour=10, minute=rng.randint(0, 30), second=0, microsecond=0)
                db.add(
                    EmployeeAttendance(
                        user_id=staff.id,
                        work_date=shift_date,
                        check_in_at=check_in,
                        check_out_at=check_out,
                        status="PRESENT",
                        created_at=check_in,
                        created_by=staff.id,
                    )
                )

        # 5b. Daily 1 to 2 Customer Jobs (Appointment -> MPVI -> Quotation -> WorkOrder -> Invoice -> Payment)
        jobs_today = 2 if (day_dt.weekday() in (1, 4, 5) and rng.random() < 0.45) else 1
        daily_cash_usd = Decimal("0.0000")
        daily_cash_khr = Decimal("0.00")

        for j in range(jobs_today):
            veh = rng.choice(all_vehicles)
            cust = cust_by_id[veh.customer_id]
            mech = mechanics[(active_days_count + j) % len(mechanics)]
            srv = rng.choice(services)
            part = rng.choice(parts)
            pqty = Decimal(str(rng.choice([1, 1, 2, 4])))
            bay = bays[(active_days_count + j) % len(bays)]

            # Monotonic odometer progression per vehicle
            prev_odo = veh_odo[veh.license_plate]
            in_odo = prev_odo + rng.randint(120, 650)
            out_odo = in_odo + rng.randint(2, 12)
            veh_odo[veh.license_plate] = out_odo
            veh.current_odometer_km = out_odo

            job_start = day_dt.replace(hour=2 + j * 3, minute=rng.randint(0, 45), second=0, microsecond=0)
            job_done = job_start + timedelta(hours=rng.randint(2, 4))
            complaint = rng.choice(complaints_pool)

            # Appointment on ~70% of jobs
            apt_id = None
            if rng.random() < 0.70:
                apt = Appointment(
                    appointment_no=seq.next_no(db, "APT"),
                    customer_id=cust.id,
                    vehicle_id=veh.id,
                    service_advisor_id=advisor.id,
                    branch_id=main_branch.id if main_branch else None,
                    bay_number=bay,
                    scheduled_start=job_start,
                    scheduled_end=job_start + timedelta(hours=2),
                    notes=complaint,
                    status="COMPLETED",
                    created_at=job_start - timedelta(days=2),
                    created_by=receptionist.id,
                )
                db.add(apt)
                await db.flush()
                apt_id = apt.id

            # MPVI inspection on ~50% of jobs
            ins_id = None
            if rng.random() < 0.50:
                ins = VehicleInspection(
                    inspection_no=seq.next_no(db, "INS"),
                    vehicle_id=veh.id,
                    customer_id=cust.id,
                    appointment_id=apt_id,
                    inspector_id=advisor.id,
                    odometer_km=in_odo,
                    fuel_level=rng.choice(fuels),
                    checklist_results={
                        "exterior_body": "PASS",
                        "glass_lights": "PASS",
                        "tires_brakes": rng.choice(["PASS", "PASS", "ATTENTION", "FAIL"]),
                        "engine_fluids": rng.choice(["PASS", "ATTENTION"]),
                        "battery": rng.choice(["PASS", "ATTENTION"]),
                        "interior_ac": "PASS",
                        "dashboard_warnings": "PASS",
                    },
                    damage_notes="Pre-service walkaround verified",
                    customer_approved=True,
                    created_at=job_start,
                    created_by=advisor.id,
                )
                db.add(ins)
                await db.flush()
                ins_id = ins.id

            srv_price = srv.standard_price_usd
            part_line = (pqty * part.selling_price_usd).quantize(Decimal("0.0001"))
            sub_val = (srv_price + part_line).quantize(Decimal("0.0001"))
            disc_val = Decimal("5.0000") if (cust.customer_type == "CORPORATE" and sub_val > Decimal("80.00")) else Decimal("0.0000")
            taxable_base = sub_val - disc_val
            tax_val = (taxable_base * Decimal("0.10")).quantize(Decimal("0.0001"))
            grand = taxable_base + tax_val

            # Quotation on ~40% of jobs
            qt_id = None
            if rng.random() < 0.40:
                qt = Quotation(
                    quotation_no=seq.next_no(db, "QT"),
                    revision_no=1,
                    customer_id=cust.id,
                    vehicle_id=veh.id,
                    inspection_id=ins_id,
                    branch_id=main_branch.id if main_branch else None,
                    exchange_rate_khr=rate,
                    subtotal_usd=sub_val,
                    discount_usd=disc_val,
                    tax_rate_pct=Decimal("10.00"),
                    tax_amount_usd=tax_val,
                    grand_total_usd=grand,
                    grand_total_khr=to_khr(grand, rate),
                    valid_until=(job_start + timedelta(days=14)).date(),
                    status="APPROVED",
                    approved_by_name=cust.name_en,
                    approved_at=job_start + timedelta(minutes=20),
                    notes="Customer approved repair estimate",
                    created_at=job_start,
                    created_by=advisor.id,
                )
                db.add(qt)
                await db.flush()
                qt_id = qt.id
                db.add(QuotationItem(quotation_id=qt.id, item_type="SERVICE", service_id=srv.id, description_en=srv.name_en, quantity=Decimal("1.000"), unit_price_usd=srv_price, line_total_usd=srv_price))
                db.add(QuotationItem(quotation_id=qt.id, item_type="PART", spare_part_id=part.id, description_en=part.name_en, quantity=pqty, unit_price_usd=part.selling_price_usd, line_total_usd=part_line))

            # Delivered WorkOrder
            wo_no = seq.next_no(db, "WO")
            wo = WorkOrder(
                wo_number=wo_no,
                customer_id=cust.id,
                vehicle_id=veh.id,
                appointment_id=apt_id,
                inspection_id=ins_id,
                quotation_id=qt_id,
                branch_id=main_branch.id if main_branch else None,
                service_advisor_id=advisor.id,
                supervisor_id=supervisor.id,
                bay_number=bay,
                priority="HIGH" if cust.customer_type == "CORPORATE" else "NORMAL",
                odometer_in_km=in_odo,
                odometer_out_km=out_odo,
                customer_complaints=complaint,
                diagnostic_notes="Completed & road-tested",
                status="DELIVERED",
                estimated_completion=job_done,
                completed_at=job_done,
                delivered_at=job_done + timedelta(minutes=25),
                qc_passed_by=supervisor.id,
                qc_passed_at=job_done + timedelta(minutes=10),
                qc_checklist={"road_test": "PASS", "safety": "PASS"},
                is_financially_locked=True,
                exchange_rate_khr=rate,
                discount_usd=disc_val,
                created_at=job_start,
                created_by=advisor.id,
            )
            db.add(wo)
            await db.flush()

            act_hrs = (srv.estimated_hours * Decimal(str(rng.uniform(0.85, 1.10)))).quantize(Decimal("0.01"))
            db.add(
                WorkOrderService(
                    work_order_id=wo.id,
                    service_id=srv.id,
                    mechanic_id=mech.id,
                    description_en=srv.name_en,
                    description_km=srv.name_km,
                    estimated_hours=srv.estimated_hours,
                    actual_hours=act_hrs,
                    unit_price_usd=srv_price,
                    line_total_usd=srv_price,
                    task_status="COMPLETED",
                    elapsed_seconds=int(float(act_hrs) * 3600),
                    created_at=job_start,
                    created_by=advisor.id,
                )
            )
            db.add(
                WorkOrderPart(
                    work_order_id=wo.id,
                    spare_part_id=part.id,
                    description_en=part.name_en,
                    requested_qty=pqty,
                    issued_qty=pqty,
                    unit_cost_usd=part.wac_cost_usd,
                    unit_price_usd=part.selling_price_usd,
                    line_total_usd=part_line,
                    created_at=job_start,
                    created_by=advisor.id,
                )
            )

            # Log ledger movement if sufficient tracked balance remains (so physical InventoryStock matches)
            if wh_main and stock_bal.get(str(part.id), Decimal("0")) - pqty >= Decimal("8.000"):
                new_b = stock_bal[str(part.id)] - pqty
                stock_bal[str(part.id)] = new_b
                db.add(
                    InventoryLedger(
                        warehouse_id=wh_main.id,
                        spare_part_id=part.id,
                        txn_type="WO_ISSUE",
                        reference_no=wo_no,
                        reference_id=wo.id,
                        qty_delta=-pqty,
                        balance_after=new_b,
                        unit_cost_usd=part.wac_cost_usd,
                        notes=f"Issued to {veh.license_plate}",
                        created_at=job_start + timedelta(minutes=30),
                        created_by=inv_mgr.id,
                    )
                )

            # Invoice & Payment
            if days_ago <= 10 and rng.random() < 0.25:
                inv_status = "UNPAID"
                paid_amt = Decimal("0.0000")
            elif days_ago <= 28 and rng.random() < 0.14:
                inv_status = "PARTIAL"
                paid_amt = (grand * Decimal("0.50")).quantize(Decimal("0.01"))
            else:
                inv_status = "PAID"
                paid_amt = grand

            bal = grand - paid_amt
            inv = Invoice(
                invoice_number=seq.next_no(db, "INV"),
                work_order_id=wo.id,
                customer_id=cust.id,
                branch_id=main_branch.id if main_branch else None,
                exchange_rate_khr=rate,
                subtotal_usd=sub_val,
                discount_usd=disc_val,
                tax_rate_pct=Decimal("10.00"),
                tax_amount_usd=tax_val,
                grand_total_usd=grand,
                grand_total_khr=to_khr(grand, rate),
                paid_amount_usd=paid_amt,
                balance_due_usd=bal,
                payment_terms_days=cust.payment_terms_days,
                due_date=(job_done + timedelta(days=max(7, cust.payment_terms_days))).date(),
                status=inv_status,
                created_at=job_done + timedelta(minutes=30),
                created_by=cashier.id,
            )
            db.add(inv)
            await db.flush()

            db.add(InvoiceItem(invoice_id=inv.id, item_type="SERVICE", description_en=srv.name_en, description_km=srv.name_km, quantity=Decimal("1.000"), unit_price_usd=srv_price, line_total_usd=srv_price))
            db.add(InvoiceItem(invoice_id=inv.id, item_type="PART", spare_part_id=part.id, description_en=part.name_en, description_km=part.name_km, quantity=pqty, unit_cost_usd=part.wac_cost_usd, unit_price_usd=part.selling_price_usd, line_total_usd=part_line))

            if paid_amt > 0:
                pm = rng.choice(pay_methods)
                cur = "KHR" if pm == "CASH_KHR" else "USD"
                native = to_khr(paid_amt, rate) if cur == "KHR" else paid_amt.quantize(Decimal("0.01"))
                pay_ts = job_done + timedelta(minutes=35)
                db.add(
                    Payment(
                        payment_no=seq.next_no(db, "PAY"),
                        invoice_id=inv.id,
                        customer_id=cust.id,
                        cashier_id=cashier.id,
                        method=pm,
                        currency=cur,
                        amount_native=native,
                        exchange_rate_khr=rate,
                        amount_usd_equiv=paid_amt,
                        paid_at=pay_ts,
                        created_at=pay_ts,
                        created_by=cashier.id,
                    )
                )
                if pm == "CASH_USD":
                    daily_cash_usd += native
                elif pm == "CASH_KHR":
                    daily_cash_khr += native

        # 5c. Periodic Cash Closing (on days with cash collected or every 4th working day)
        if daily_cash_usd > 0 or daily_cash_khr > 0 or active_days_count % 5 == 0:
            is_recent_variance = days_ago in (2, 4)
            var_usd = Decimal("4.5000") if days_ago == 2 else (Decimal("-3.0000") if days_ago == 4 else Decimal("0.0000"))
            counted_usd = daily_cash_usd + var_usd
            clo_status = "PENDING_SUPERVISOR_APPROVAL" if is_recent_variance else "POSTED"
            db.add(
                CashClosing(
                    closing_no=seq.next_no(db, "CLO"),
                    shift_date=shift_date,
                    cashier_id=cashier.id,
                    exchange_rate_khr=rate,
                    expected_usd=daily_cash_usd,
                    expected_khr=daily_cash_khr,
                    counted_usd=max(Decimal("0.0000"), counted_usd),
                    counted_khr=daily_cash_khr,
                    variance_usd=var_usd,
                    status=clo_status,
                    notes="Pending supervisor review" if is_recent_variance else "Daily register reconciled",
                    created_at=day_dt.replace(hour=10, minute=45, second=0, microsecond=0),
                    created_by=cashier.id,
                )
            )

    # Sync final WH-MAIN stock levels to match ledger balances
    if wh_main:
        for st in stocks:
            if st.warehouse_id == wh_main.id:
                key = str(st.spare_part_id)
                if key in stock_bal:
                    st.stock_on_hand = stock_bal[key]

    # 6. Full 12-Month Operational Expenses (Rent, Utilities, Supplies, Marketing, Tooling, Subcontractors)
    for m_idx in range(12):
        m_days = max(2, 358 - m_idx * 30)
        exp_items = [
            (m_days, "RENT", "Phnom Penh Property Holdings", f"Monthly workshop facility & 12-bay lease (#{12 - m_idx})", Decimal("1800.00"), "BANK"),
            (max(2, m_days - 5), "UTILITIES", "EDC & Phnom Penh Water Supply", "Monthly electricity, air compressor & water bill", Decimal(str(rng.randint(290, 395))), "KHQR"),
            (max(2, m_days - 12), "CONSUMABLES", "Indochina Workshop Supplies", "Shop rags, brake cleaner, degreasers, nitrile gloves", Decimal(str(rng.randint(75, 145))), "CASH_USD"),
            (max(2, m_days - 18), "MARKETING", "Facebook & Khmer24 Auto Promos", "Monthly digital service packages boost", Decimal("150.00"), "CARD"),
        ]
        if m_idx % 3 == 0:
            exp_items.append((max(2, m_days - 8), "TOOLING", "Bosch Diagnostic Equipment KH", "Calibration & scan-tool quarterly maintenance", Decimal("220.00"), "BANK"))
        if m_idx % 2 == 1:
            exp_items.append((max(2, m_days - 15), "SUBCONTRACTOR", "Phnom Penh Precision Lathe", "Brake disc resurfacing & cylinder head machining", Decimal(str(rng.randint(85, 180))), "CASH_USD"))

        for d_off, cat, payee, desc, amt, pm in exp_items:
            exp_dt = (now - timedelta(days=d_off)).date()
            db.add(
                Expense(
                    expense_no=seq.next_no(db, "EXP"),
                    expense_date=exp_dt,
                    category=cat,
                    payee_vendor=payee,
                    description=desc,
                    amount_usd=amt,
                    exchange_rate_khr=rate,
                    amount_khr=to_khr(amt, rate),
                    payment_method=pm,
                    created_at=now - timedelta(days=d_off),
                    created_by=accountant.id,
                )
            )

    # 7. Historical Audit Trail entries across the year
    audit_actions = [
        ("WORK_ORDER_QC_PASSED", "WorkOrder", supervisor),
        ("INVOICE_PAYMENT_POSTED", "Invoice", cashier),
        ("GRN_STOCK_RECEIVED", "GoodsReceivedNote", inv_mgr),
        ("QUOTATION_APPROVED", "Quotation", advisor),
        ("CASH_CLOSING_VERIFIED", "CashClosing", accountant),
    ]
    for idx in range(48):
        d_off = 360 - idx * 7
        act, ent, actor = audit_actions[idx % len(audit_actions)]
        db.add(
            AuditLog(
                user_id=actor.id,
                role_code="MANAGER",
                client_ip="127.0.0.1",
                endpoint=f"/api/v1/{ent.lower()}",
                action=act,
                entity_type=ent,
                entity_id=str(all_vehicles[idx % len(all_vehicles)].id),
                reason="Routine verified workshop operation",
                created_at=now - timedelta(days=max(1, d_off)),
            )
        )

    await db.commit()
    from app.services.seed_srs_v1 import seed_srs_v1_records

    await seed_srs_v1_records(db)
    return {
        "status": 1,
        "active_days_seeded": active_days_count,
        "new_customers": len(new_custs),
        "new_vehicles": len(new_vehs),
    }


async def _run():
    async with AsyncSessionLocal() as db:
        res = await seed_year_demo_data(db)
        print("SEED_YEAR_RESULT:", res)


if __name__ == "__main__":
    asyncio.run(_run())
