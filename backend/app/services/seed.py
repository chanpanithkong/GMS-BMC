from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rbac import DEFAULT_RBAC_MATRIX, MODULES, ROLE_DEFINITIONS, parse_flags
from app.core.security import hash_password, to_khr
from app.models.auth import Branch, Role, RolePermission, SystemSetting, TaxCode, Tenant, User
from app.models.crm import Appointment, Customer, Vehicle, VehicleMake, VehicleModel
from app.models.finance import Expense, Invoice, InvoiceItem, NotificationTemplate, Payment
from app.models.inventory import InventoryLedger, InventoryStock, SparePart, Supplier, Warehouse
from app.models.workshop import (
    InspectionTemplate,
    Quotation,
    QuotationItem,
    ServiceCatalog,
    WorkOrder,
    WorkOrderPart,
    WorkOrderService,
)
from app.services.common import next_document_number


async def ensure_srs_v1_catalogs_and_permissions(db: AsyncSession) -> None:
    """Idempotently sync new SRS v1.0 module permissions, tax codes, vehicle makes/models & templates."""
    # 1. Sync RolePermission rows for newly added modules (e.g. warranty, notifications)
    roles = (await db.execute(select(Role))).scalars().all()
    for role in roles:
        existing_mods = {
            p.module
            for p in (await db.execute(select(RolePermission).where(RolePermission.role_id == role.id))).scalars().all()
        }
        role_matrix = DEFAULT_RBAC_MATRIX.get(role.code, {})
        for mod in MODULES:
            if mod not in existing_mods:
                flags = parse_flags(role_matrix.get(mod, ""))
                db.add(RolePermission(role_id=role.id, module=mod, **flags))

    # 2. Tax Codes (BR-TAX-01)
    existing_tax = {t.code for t in (await db.execute(select(TaxCode))).scalars().all()}
    if "VAT10" not in existing_tax:
        db.add(TaxCode(code="VAT10", name_en="Cambodia Standard VAT 10% (Exclusive)", name_km="អាករលើតម្លៃបន្ថែម ១០%", rate_pct=Decimal("10.0000"), is_inclusive=False))
    if "NT" not in existing_tax:
        db.add(TaxCode(code="NT", name_en="Zero-Rated / Non-Taxable (0%)", name_km="គ្មានអាករ ០%", rate_pct=Decimal("0.0000"), is_inclusive=False))

    # 3. Vehicle Makes & Models Catalogue (FR-026)
    existing_makes = {m.name for m in (await db.execute(select(VehicleMake))).scalars().all()}
    makes_seed = {
        "Toyota": ("Japan", [("Camry", "SEDAN"), ("Hilux Revo", "PICKUP"), ("Prius", "SEDAN"), ("Land Cruiser Prado", "SUV"), ("RAV4", "SUV"), ("Alphard", "VAN")]),
        "Lexus": ("Japan", [("RX 300", "SUV"), ("RX 350", "SUV"), ("LX 570", "SUV"), ("NX 300h", "SUV")]),
        "Ford": ("USA", [("Ranger", "PICKUP"), ("Everest", "SUV"), ("Transit", "VAN")]),
        "Hyundai": ("South Korea", [("Porter II", "VAN"), ("Staria", "VAN"), ("Tucson", "SUV"), ("Santa Fe", "SUV")]),
        "Kia": ("South Korea", [("Carnival", "VAN"), ("Sorento", "SUV"), ("Morning", "HATCHBACK")]),
        "Honda": ("Japan", [("CR-V", "SUV"), ("Civic", "SEDAN"), ("Accord", "SEDAN")]),
        "Mazda": ("Japan", [("CX-5", "SUV"), ("CX-9", "SUV"), ("BT-50", "PICKUP")]),
        "Nissan": ("Japan", [("Navara", "PICKUP"), ("Terra", "SUV")]),
        "Mitsubishi": ("Japan", [("Triton", "PICKUP"), ("Pajero Sport", "SUV")]),
        "Isuzu": ("Japan", [("D-Max", "PICKUP"), ("NMR 85", "TRUCK")]),
    }
    for make_name, (country, models) in makes_seed.items():
        if make_name not in existing_makes:
            mk = VehicleMake(name=make_name, country=country)
            db.add(mk)
            await db.flush()
            for mdl_name, vtype in models:
                db.add(VehicleModel(make_id=mk.id, name=mdl_name, vehicle_type=vtype))

    # 4. Default Inspection Template (FR-042)
    existing_tpl = (await db.execute(select(InspectionTemplate).where(InspectionTemplate.code == "STD-MPVI"))).scalar_one_or_none()
    if existing_tpl is None:
        db.add(
            InspectionTemplate(
                code="STD-MPVI",
                name_en="Standard 7-Section Multi-Point Inspection",
                name_km="ទម្រង់ត្រួតពិនិត្យរថយន្តស្តង់ដារ ៧ ផ្នែក",
                is_default=True,
                sections=[
                    {"key": "exterior_body", "label_en": "Exterior Body & Paint", "mandatory": True},
                    {"key": "glass_lights", "label_en": "Glass, Mirrors & Lighting", "mandatory": True},
                    {"key": "tires_brakes", "label_en": "Tires, Tread Depth & Brakes", "mandatory": True},
                    {"key": "engine_fluids", "label_en": "Engine Oil, Coolant & Belts", "mandatory": True},
                    {"key": "battery", "label_en": "12V / Hybrid Battery Health", "mandatory": True},
                    {"key": "interior_ac", "label_en": "Interior & A/C Cooling", "mandatory": True},
                    {"key": "dashboard_warnings", "label_en": "Dashboard Warning Lights", "mandatory": True},
                ],
            )
        )

    # 5. Populate default warranty days & maintenance intervals on catalog items
    services = (await db.execute(select(ServiceCatalog))).scalars().all()
    for srv in services:
        if "OIL" in srv.service_code:
            srv.maintenance_interval_km = srv.maintenance_interval_km or 5000
            srv.maintenance_interval_months = srv.maintenance_interval_months or 6
            srv.warranty_days = srv.warranty_days or 90
        elif "MAINT" in srv.service_code:
            srv.maintenance_interval_km = srv.maintenance_interval_km or 10000
            srv.maintenance_interval_months = srv.maintenance_interval_months or 12
            srv.warranty_days = srv.warranty_days or 180
        elif any(k in srv.service_code for k in ("BRK", "ENG", "ELC", "TIRE", "AC")):
            srv.warranty_days = srv.warranty_days or 180

    parts = (await db.execute(select(SparePart))).scalars().all()
    for pt in parts:
        if pt.warranty_days == 0 and pt.category in ("Brakes", "Electrical", "Engine", "Tires"):
            pt.warranty_days = 180

    # 6. Default Platform Tenant (FR-147 / UI-ADM-05)
    if (await db.execute(select(Tenant).limit(1))).scalar_one_or_none() is None:
        s = (await db.execute(select(SystemSetting).limit(1))).scalar_one_or_none()
        db.add(
            Tenant(
                tenant_code="TNT-ICTBMC",
                name=s.garage_name_en if s else "ICT BMC Auto Care Group",
                plan_tier="ENTERPRISE",
                status="ACTIVE",
                max_branches=10,
                max_users=100,
                contact_email=s.email if s else "admin@ictbmc-gms.com",
                domain="gms.ictbmc.com",
                notes="Primary flagship platform tenant",
            )
        )

    await db.commit()


async def seed_initial_data(db: AsyncSession) -> None:
    """Idempotent seed for roles, permissions, branches, settings, demo users, catalog & operational data."""
    res = await db.execute(select(Role).limit(1))
    if res.scalar_one_or_none() is not None:
        await ensure_srs_v1_catalogs_and_permissions(db)
        return

    # 1. System Settings
    settings = SystemSetting()
    db.add(settings)

    # 2. Branches & Warehouses
    main_branch = Branch(
        code="PP-HQ",
        name_en="Phnom Penh HQ Workshop",
        name_km="សាខាធំ ភ្នំពេញ",
        address="No. 123, Russian Federation Blvd, Toul Kork, Phnom Penh",
        phone="+855 23 888 999",
        bay_count=12,
    )
    sr_branch = Branch(
        code="SR-01",
        name_en="Siem Reap Service Center",
        name_km="មជ្ឈមណ្ឌលសេវាកម្ម សៀមរាប",
        address="National Road 6, Svay Dangkum, Siem Reap",
        phone="+855 63 777 888",
        bay_count=6,
    )
    db.add_all([main_branch, sr_branch])
    await db.flush()

    wh_main = Warehouse(code="WH-MAIN", name_en="Main Spare Parts Warehouse", name_km="ឃ្លាំងគ្រឿងបន្លាស់ធំ", branch_id=main_branch.id, is_default=True)
    wh_sr = Warehouse(code="WH-SR", name_en="Siem Reap Parts Store", name_km="ឃ្លាំងគ្រឿងបន្លាស់សៀមរាប", branch_id=sr_branch.id, is_default=False)
    db.add_all([wh_main, wh_sr])
    await db.flush()

    # 3. Roles & Permissions
    role_map: dict[str, Role] = {}
    for code, (name_en, name_km, desc) in ROLE_DEFINITIONS.items():
        role = Role(code=code, name_en=name_en, name_km=name_km, description=desc, is_system=True)
        db.add(role)
        await db.flush()
        role_map[code] = role

        role_matrix = DEFAULT_RBAC_MATRIX.get(code, {})
        for mod in MODULES:
            flags = parse_flags(role_matrix.get(mod, ""))
            db.add(RolePermission(role_id=role.id, module=mod, **flags))

    # 4. Seed 10 Role Users
    demo_users = [
        ("admin", "admin@ictbmc-gms.com", "Admin@2026!", "Sokha Vann", "សុខា វណ្ណ", "+85512800001", "SUPER_ADMIN", "EMP-001", "IT & Systems", "System Administrator", Decimal("0.00"), []),
        ("owner", "owner@ictbmc-gms.com", "Owner@2026!", "Dara Chan", "តារា ចាន់", "+85512800002", "GARAGE_OWNER", "EMP-002", "Executive", "Garage Owner", Decimal("0.00"), []),
        ("manager", "manager@ictbmc-gms.com", "Manager@2026!", "Rithy Keo", "រិទ្ធី កែវ", "+85512800003", "GENERAL_MANAGER", "EMP-003", "Operations", "General Manager", Decimal("18.00"), []),
        ("receptionist", "reception@ictbmc-gms.com", "Recep@2026!", "Bopha Lim", "បុប្ផា លឹម", "+85512800004", "RECEPTIONIST", "EMP-004", "Front Desk", "Receptionist", Decimal("5.50"), []),
        ("advisor", "advisor@ictbmc-gms.com", "Advisor@2026!", "Vanna Meas", "វណ្ណា មាស", "+85512800005", "SERVICE_ADVISOR", "EMP-005", "Service Desk", "Senior Service Advisor", Decimal("8.00"), ["Customer Liaison", "MPVI"]),
        ("supervisor", "supervisor@ictbmc-gms.com", "Super@2026!", "Kosal Pich", "កុសល ពេជ្រ", "+85512800006", "WORKSHOP_SUPERVISOR", "EMP-006", "Workshop", "Workshop Supervisor", Decimal("12.00"), ["QC", "Engine", "Hybrid/EV"]),
        ("mechanic", "mechanic@ictbmc-gms.com", "Mech@2026!", "Sovann Heng", "សុវណ្ណ ហេង", "+85512800007", "MECHANIC", "EMP-007", "Workshop", "Lead Technician", Decimal("9.50"), ["Engine", "Brake", "Hybrid/EV"]),
        ("mechanic2", "mechanic2@ictbmc-gms.com", "Mech@2026!", "Pheaktra Nhem", "ភក្ត្រា ញ៉ែម", "+85512800011", "MECHANIC", "EMP-008", "Workshop", "AC & Electrical Tech", Decimal("8.50"), ["AC", "Auto-Electric"]),
        ("inventory", "inventory@ictbmc-gms.com", "Inv@2026!", "Channa Ros", "ចាន់ណា រស់", "+85512800008", "INVENTORY_MANAGER", "EMP-009", "Warehouse", "Inventory Manager", Decimal("7.50"), []),
        ("accountant", "accountant@ictbmc-gms.com", "Acc@2026!", "Malis Chhim", "ម៉ាលីស ឈឹម", "+85512800009", "ACCOUNTANT", "EMP-010", "Finance", "Chief Accountant", Decimal("11.00"), []),
        ("cashier", "cashier@ictbmc-gms.com", "Cashier@2026!", "Sreypov Tep", "ស្រីពៅ ទេព", "+85512800010", "CASHIER", "EMP-011", "Billing", "Front Office Cashier", Decimal("6.00"), []),
    ]
    user_map: dict[str, User] = {}
    for uname, email, pwd, name_en, name_km, phone, rcode, emp_code, dept, title, hr_cost, specs in demo_users:
        u = User(
            username=uname,
            email=email,
            password_hash=hash_password(pwd),
            full_name_en=name_en,
            full_name_km=name_km,
            phone=phone,
            role_id=role_map[rcode].id,
            branch_id=main_branch.id,
            employee_code=emp_code,
            department=dept,
            job_title=title,
            hourly_cost_usd=hr_cost,
            specializations=specs,
            hire_date=date(2024, 1, 15),
        )
        db.add(u)
        await db.flush()
        user_map[uname] = u

    # 5. Spare Parts & Initial Warehouse Stock
    parts_seed = [
        ("OIL-5W30-4L", "8850123000011", "Toyota Genuine 5W-30 Synthetic Oil (1L)", "ប្រេងម៉ាស៊ីនសំយោគ 5W-30 (១លីត្រ)", "Lubricants", "LITER", Decimal("8.5000"), Decimal("13.5000"), Decimal("20.000"), "A-01-01", Decimal("64.000")),
        ("FLT-TOY-091", "8850123000028", "Oil Filter Toyota Camry/RAV4 OEM", "តម្រងប្រេងម៉ាស៊ីន Toyota", "Filters", "PCS", Decimal("5.0000"), Decimal("9.5000"), Decimal("10.000"), "A-02-04", Decimal("25.000")),
        ("BRK-TOY-F01", "8850123000035", "Front Ceramic Brake Pad Set", "ស្បែកហ្វ្រាំងមុខ", "Brakes", "SET", Decimal("28.0000"), Decimal("48.0000"), Decimal("6.000"), "B-01-02", Decimal("12.000")),
        ("AC-R134A-KG", "8850123000042", "AC Refrigerant R134a Gas", "ហ្គាសម៉ាស៊ីនត្រជាក់ R134a", "Air Conditioning", "LITER", Decimal("9.0000"), Decimal("16.0000"), Decimal("8.000"), "C-03-01", Decimal("4.000")),  # Low stock!
        ("BAT-AGM-75", "8850123000059", "12V 75Ah AGM Automotive Battery", "អាគុយរថយន្ត 12V 75Ah", "Electrical", "PCS", Decimal("85.0000"), Decimal("135.0000"), Decimal("4.000"), "D-01-01", Decimal("3.000")),  # Low stock!
        ("FLT-AIR-220", "8850123000066", "Engine Air Filter Lexus RX350 / Camry", "តម្រងខ្យល់ម៉ាស៊ីន", "Filters", "PCS", Decimal("9.5000"), Decimal("18.0000"), Decimal("8.000"), "A-02-08", Decimal("18.000")),
    ]
    part_map: dict[str, SparePart] = {}
    for sku, barcode, name_en, name_km, cat, uom, cost, price, min_lvl, bin_loc, init_qty in parts_seed:
        sp = SparePart(
            sku=sku,
            barcode=barcode,
            name_en=name_en,
            name_km=name_km,
            category=cat,
            uom=uom,
            wac_cost_usd=cost,
            selling_price_usd=price,
            min_stock_level=min_lvl,
            bin_location=bin_loc,
            compatible_vehicles=["Toyota Camry", "Toyota Hilux", "Lexus RX350", "Ford Ranger"],
        )
        db.add(sp)
        await db.flush()
        part_map[sku] = sp
        db.add(InventoryStock(warehouse_id=wh_main.id, spare_part_id=sp.id, stock_on_hand=init_qty))
        db.add(InventoryStock(warehouse_id=wh_sr.id, spare_part_id=sp.id, stock_on_hand=Decimal("5.000")))
        db.add(
            InventoryLedger(
                warehouse_id=wh_main.id,
                spare_part_id=sp.id,
                txn_type="GRN_IN",
                reference_no="INIT-SEED",
                qty_delta=init_qty,
                balance_after=init_qty,
                unit_cost_usd=cost,
                notes="Initial opening stock",
                created_by=user_map["inventory"].id,
            )
        )

    # 6. Service Catalog
    services_seed = [
        ("SRV-OIL-01", "Oil Changes", "Full Synthetic Oil & Filter Change", "ប្តូរប្រេងម៉ាស៊ីនសំយោគ និងតម្រងប្រេង", Decimal("1.00"), Decimal("20.0000"), [{"spare_part_id": str(part_map["OIL-5W30-4L"].id), "qty": 4}, {"spare_part_id": str(part_map["FLT-TOY-091"].id), "qty": 1}]),
        ("SRV-BRK-01", "Brake Services", "Front Brake Pad Replacement & Rotor Check", "ប្តូរស្បែកហ្វ្រាំងមុខ និងត្រួតពិនិត្យឌីស", Decimal("1.50"), Decimal("30.0000"), [{"spare_part_id": str(part_map["BRK-TOY-F01"].id), "qty": 1}]),
        ("SRV-AC-01", "Air Conditioning Services", "AC System Vacuum, Leak Test & Refrigerant Recharge", "សម្អាត និងបញ្ចូលហ្គាសម៉ាស៊ីនត្រជាក់", Decimal("1.50"), Decimal("35.0000"), [{"spare_part_id": str(part_map["AC-R134A-KG"].id), "qty": 1}]),
        ("SRV-DIAG-01", "Diagnostic Services", "Full OBD-II Computerized Vehicle Diagnostics", "ស្កេនកុំព្យូទ័រត្រួតពិនិត្យប្រព័ន្ធរថយន្ត", Decimal("1.00"), Decimal("25.0000"), []),
        ("SRV-MAINT-10K", "General Maintenance", "10,000 km Comprehensive Preventive Inspection", "សេវាថែទាំតាមកាលកំណត់ ១០,០០០ គ.ម", Decimal("2.00"), Decimal("45.0000"), [{"spare_part_id": str(part_map["FLT-AIR-220"].id), "qty": 1}]),
    ]
    srv_map: dict[str, ServiceCatalog] = {}
    for code, cat, name_en, name_km, hrs, price, bom in services_seed:
        sc = ServiceCatalog(
            service_code=code,
            category=cat,
            name_en=name_en,
            name_km=name_km,
            description=name_en,
            estimated_hours=hrs,
            standard_price_usd=price,
            default_parts_bom=bom,
        )
        db.add(sc)
        await db.flush()
        srv_map[code] = sc

    # 7. Customers & Vehicles
    c1 = Customer(
        customer_code=await next_document_number(db, "CUST", with_year=False),
        customer_type="INDIVIDUAL",
        name_en="Sokha Meas",
        name_km="សុខា មាស",
        phone_primary="012345678",
        telegram_chat_id="@sokhameas",
        email="sokha.meas@example.com",
        address="St. 271, Boeung Salang, Toul Kork, Phnom Penh",
    )
    c2 = Customer(
        customer_code=await next_document_number(db, "CUST", with_year=False),
        customer_type="CORPORATE",
        name_en="Mekong Logistics Co., Ltd",
        name_km="ក្រុមហ៊ុន មេគង្គ ឡូជីស្ទីក",
        phone_primary="023998877",
        vat_tin="K002-109283746",
        address="Monivong Blvd, Chamkarmon, Phnom Penh",
        credit_limit_usd=Decimal("5000.0000"),
        payment_terms_days=30,
    )
    c3 = Customer(
        customer_code=await next_document_number(db, "CUST", with_year=False),
        customer_type="INDIVIDUAL",
        name_en="Vicheka Ngov",
        name_km="វិច្ឆិកា ង៉ូវ",
        phone_primary="092776655",
        address="Chroy Changvar, Phnom Penh",
    )
    db.add_all([c1, c2, c3])
    await db.flush()

    v1 = Vehicle(
        customer_id=c1.id,
        license_plate="PP 2AB-1234",
        vin="4T1BF1FK5HU123456",
        make="Toyota",
        model="Camry",
        trim="XLE Hybrid",
        manufacture_year=2021,
        vehicle_type="SEDAN",
        fuel_type="HYBRID",
        transmission="CVT",
        color="Pearl White",
        current_odometer_km=52400,
    )
    v2 = Vehicle(
        customer_id=c2.id,
        license_plate="PP 2BC-8899",
        vin="MNCLMFF50MW654321",
        make="Ford",
        model="Ranger",
        trim="Wildtrak 4x4",
        manufacture_year=2022,
        vehicle_type="PICKUP",
        fuel_type="DIESEL",
        transmission="AUTOMATIC",
        color="Meteor Grey",
        current_odometer_km=68150,
    )
    v3 = Vehicle(
        customer_id=c3.id,
        license_plate="PP 2CD-4567",
        vin="2T2BZMCA8KC987654",
        make="Lexus",
        model="RX350",
        trim="F-Sport",
        manufacture_year=2020,
        vehicle_type="SUV",
        fuel_type="PETROL",
        transmission="AUTOMATIC",
        color="Obsidian Black",
        current_odometer_km=41200,
    )
    db.add_all([v1, v2, v3])
    await db.flush()

    # 8. Suppliers
    sup1 = Supplier(
        supplier_code="SUP-0001",
        company_name="Phnom Penh Genuine Auto Parts Co., Ltd",
        contact_person="Mr. Bunna Kong",
        phone="011223344",
        email="sales@ppautoparts.kh",
        address="Russian Blvd, Sen Sok, Phnom Penh",
        tax_id="K003-88776655",
        payment_terms_days=30,
    )
    sup2 = Supplier(
        supplier_code="SUP-0002",
        company_name="Cambodia Lubricants & Filters Supply",
        contact_person="Ms. Kunthea Sok",
        phone="017554433",
        payment_terms_days=15,
    )
    db.add_all([sup1, sup2])
    await db.flush()

    # 9. Appointments, Active Work Order, Completed Invoice, Expense
    now = datetime.now(timezone.utc)
    apt1 = Appointment(
        appointment_no=await next_document_number(db, "APT"),
        customer_id=c3.id,
        vehicle_id=v3.id,
        service_advisor_id=user_map["advisor"].id,
        branch_id=main_branch.id,
        bay_number="BAY-04",
        scheduled_start=now + timedelta(hours=2),
        scheduled_end=now + timedelta(hours=4),
        requested_services=[str(srv_map["SRV-MAINT-10K"].id)],
        notes="Customer requested morning check-in",
        status="CONFIRMED",
    )
    db.add(apt1)

    qt1 = Quotation(
        quotation_no=await next_document_number(db, "QT"),
        revision_no=1,
        customer_id=c1.id,
        vehicle_id=v1.id,
        branch_id=main_branch.id,
        exchange_rate_khr=Decimal("4050.0000"),
        subtotal_usd=Decimal("83.5000"),
        discount_usd=Decimal("0.0000"),
        tax_rate_pct=Decimal("10.00"),
        tax_amount_usd=Decimal("8.3500"),
        grand_total_usd=Decimal("91.8500"),
        grand_total_khr=to_khr(Decimal("91.85"), Decimal("4050")),
        valid_until=date.today() + timedelta(days=14),
        status="CONVERTED",
        approved_by_name="Sokha Meas",
        approved_at=now - timedelta(hours=3),
    )
    db.add(qt1)
    await db.flush()
    db.add_all([
        QuotationItem(quotation_id=qt1.id, item_type="SERVICE", service_id=srv_map["SRV-OIL-01"].id, description_en="Full Synthetic Oil & Filter Change", quantity=Decimal("1.000"), unit_price_usd=Decimal("20.0000"), line_total_usd=Decimal("20.0000")),
        QuotationItem(quotation_id=qt1.id, item_type="PART", spare_part_id=part_map["OIL-5W30-4L"].id, description_en="Toyota Genuine 5W-30 Synthetic Oil (1L)", quantity=Decimal("4.000"), unit_price_usd=Decimal("13.5000"), line_total_usd=Decimal("54.0000")),
        QuotationItem(quotation_id=qt1.id, item_type="PART", spare_part_id=part_map["FLT-TOY-091"].id, description_en="Oil Filter Toyota Camry/RAV4 OEM", quantity=Decimal("1.000"), unit_price_usd=Decimal("9.5000"), line_total_usd=Decimal("9.5000")),
    ])

    wo1 = WorkOrder(
        wo_number=await next_document_number(db, "WO"),
        customer_id=c1.id,
        vehicle_id=v1.id,
        quotation_id=qt1.id,
        branch_id=main_branch.id,
        service_advisor_id=user_map["advisor"].id,
        supervisor_id=user_map["supervisor"].id,
        bay_number="BAY-01",
        odometer_in_km=52400,
        customer_complaints="Routine 50,000km oil change and slight squeak on front brakes",
        status="IN_PROGRESS",
        estimated_completion=now + timedelta(hours=3),
        exchange_rate_khr=Decimal("4050.0000"),
    )
    db.add(wo1)
    await db.flush()
    db.add(WorkOrderService(
        work_order_id=wo1.id,
        service_id=srv_map["SRV-OIL-01"].id,
        mechanic_id=user_map["mechanic"].id,
        description_en="Full Synthetic Oil & Filter Change",
        description_km="ប្តូរប្រេងម៉ាស៊ីនសំយោគ និងតម្រងប្រេង",
        estimated_hours=Decimal("1.000"),
        unit_price_usd=Decimal("20.0000"),
        line_total_usd=Decimal("20.0000"),
        task_status="IN_PROGRESS",
        timer_started_at=now - timedelta(minutes=25),
    ))
    db.add(WorkOrderPart(
        work_order_id=wo1.id,
        spare_part_id=part_map["OIL-5W30-4L"].id,
        description_en="Toyota Genuine 5W-30 Synthetic Oil (1L)",
        requested_qty=Decimal("4.000"),
        issued_qty=Decimal("0.000"),
        unit_cost_usd=Decimal("8.5000"),
        unit_price_usd=Decimal("13.5000"),
        line_total_usd=Decimal("54.0000"),
    ))

    # Completed WO + Paid Invoice for Dashboard Metrics
    wo2 = WorkOrder(
        wo_number=await next_document_number(db, "WO"),
        customer_id=c2.id,
        vehicle_id=v2.id,
        branch_id=main_branch.id,
        service_advisor_id=user_map["advisor"].id,
        supervisor_id=user_map["supervisor"].id,
        bay_number="BAY-02",
        odometer_in_km=68150,
        odometer_out_km=68152,
        customer_complaints="Front brake vibration and AC warm air",
        diagnostic_notes="Replaced front pads & recharged AC R134a",
        status="DELIVERED",
        completed_at=now - timedelta(days=1),
        delivered_at=now - timedelta(days=1),
        qc_passed_by=user_map["supervisor"].id,
        qc_passed_at=now - timedelta(days=1),
        qc_checklist={"road_test": "PASS", "fluid_leaks": "PASS", "cleanliness": "PASS"},
        is_financially_locked=True,
        exchange_rate_khr=Decimal("4050.0000"),
    )
    db.add(wo2)
    await db.flush()
    db.add_all([
        WorkOrderService(work_order_id=wo2.id, service_id=srv_map["SRV-BRK-01"].id, mechanic_id=user_map["mechanic"].id, description_en="Front Brake Pad Replacement & Rotor Check", estimated_hours=Decimal("1.500"), actual_hours=Decimal("1.400"), unit_price_usd=Decimal("30.0000"), line_total_usd=Decimal("30.0000"), task_status="COMPLETED", elapsed_seconds=5040),
        WorkOrderService(work_order_id=wo2.id, service_id=srv_map["SRV-AC-01"].id, mechanic_id=user_map["mechanic2"].id, description_en="AC System Vacuum, Leak Test & Refrigerant Recharge", estimated_hours=Decimal("1.500"), actual_hours=Decimal("1.300"), unit_price_usd=Decimal("35.0000"), line_total_usd=Decimal("35.0000"), task_status="COMPLETED", elapsed_seconds=4680),
    ])

    inv1 = Invoice(
        invoice_number=await next_document_number(db, "INV"),
        work_order_id=wo2.id,
        customer_id=c2.id,
        branch_id=main_branch.id,
        exchange_rate_khr=Decimal("4050.0000"),
        subtotal_usd=Decimal("129.0000"),
        discount_usd=Decimal("0.0000"),
        tax_rate_pct=Decimal("10.00"),
        tax_amount_usd=Decimal("12.9000"),
        grand_total_usd=Decimal("141.9000"),
        grand_total_khr=to_khr(Decimal("141.90"), Decimal("4050")),
        paid_amount_usd=Decimal("141.9000"),
        balance_due_usd=Decimal("0.0000"),
        payment_terms_days=30,
        due_date=date.today() + timedelta(days=30),
        status="PAID",
    )
    db.add(inv1)
    await db.flush()
    db.add_all([
        InvoiceItem(invoice_id=inv1.id, item_type="SERVICE", description_en="Front Brake Pad Replacement & Rotor Check", quantity=Decimal("1.000"), unit_price_usd=Decimal("30.0000"), line_total_usd=Decimal("30.0000")),
        InvoiceItem(invoice_id=inv1.id, item_type="SERVICE", description_en="AC System Vacuum, Leak Test & Refrigerant Recharge", quantity=Decimal("1.000"), unit_price_usd=Decimal("35.0000"), line_total_usd=Decimal("35.0000")),
        InvoiceItem(invoice_id=inv1.id, item_type="PART", spare_part_id=part_map["BRK-TOY-F01"].id, description_en="Front Ceramic Brake Pad Set", quantity=Decimal("1.000"), unit_cost_usd=Decimal("28.0000"), unit_price_usd=Decimal("48.0000"), line_total_usd=Decimal("48.0000")),
        InvoiceItem(invoice_id=inv1.id, item_type="PART", spare_part_id=part_map["AC-R134A-KG"].id, description_en="AC Refrigerant R134a Gas", quantity=Decimal("1.000"), unit_cost_usd=Decimal("9.0000"), unit_price_usd=Decimal("16.0000"), line_total_usd=Decimal("16.0000")),
    ])
    db.add(
        Payment(
            payment_no=await next_document_number(db, "PAY"),
            invoice_id=inv1.id,
            customer_id=c2.id,
            cashier_id=user_map["cashier"].id,
            method="KHQR",
            currency="USD",
            amount_native=Decimal("141.90"),
            exchange_rate_khr=Decimal("4050.0000"),
            amount_usd_equiv=Decimal("141.9000"),
            paid_at=now - timedelta(days=1),
        )
    )

    db.add(
        Expense(
            expense_no=await next_document_number(db, "EXP"),
            expense_date=date.today(),
            category="UTILITIES",
            payee_vendor="EDC Phnom Penh",
            description="Workshop electricity & compressor power",
            amount_usd=Decimal("185.0000"),
            exchange_rate_khr=Decimal("4050.0000"),
            amount_khr=to_khr(Decimal("185.00"), Decimal("4050")),
            payment_method="BANK",
            created_by=user_map["accountant"].id,
        )
    )

    # Notification templates (Phase 4 ready)
    db.add_all([
        NotificationTemplate(
            event_key="APPOINTMENT_CONFIRMED",
            channel="TELEGRAM",
            template_en="Dear {customer_name}, your appointment {appointment_no} for {license_plate} is confirmed for {scheduled_start}.",
            template_km="សួស្តី {customer_name} ការណាត់ជួប {appointment_no} សម្រាប់រថយន្ត {license_plate} ត្រូវបានបញ្ជាក់នៅ {scheduled_start}។",
        ),
        NotificationTemplate(
            event_key="VEHICLE_READY_FOR_PICKUP",
            channel="TELEGRAM",
            template_en="Good news {customer_name}! Your vehicle {license_plate} ({wo_number}) has passed QC and is ready for pickup.",
            template_km="ដំណឹងល្អ {customer_name}! រថយន្ត {license_plate} ({wo_number}) បានឆ្លងកាត់ការត្រួតពិនិត្យ QC រួចរាល់ និងអាចមកទទួលបាន។",
        ),
    ])

    await db.commit()
    await ensure_srs_v1_catalogs_and_permissions(db)

    from app.services.seed_rich import seed_rich_demo_data

    await seed_rich_demo_data(db)
