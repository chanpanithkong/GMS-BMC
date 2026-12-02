"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  Car,
  Calendar,
  ClipboardCheck,
  Wrench,
  Gauge,
  ListChecks,
  Cog,
  Boxes,
  Truck,
  ShoppingCart,
  FileText,
  Receipt,
  CreditCard,
  Wallet,
  UserCheck,
  BarChart3,
  Settings,
  ChevronLeft,
  ChevronRight,
  Search,
  Plus,
  Bell,
  LogOut,
  Globe,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { cn } from "@/components/ui";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, lang, setLang, exchangeRate, t, can, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [quickSearch, setQuickSearch] = useState("");
  const [quickOpen, setQuickOpen] = useState(false);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const el = document.getElementById("gms-global-search");
        el?.focus();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  if (pathname === "/login") {
    return <>{children}</>;
  }

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="text-sm font-medium text-slate-500">{t.common.loading}</div>
      </div>
    );
  }

  const navGroups = [
    {
      label: t.groups.operations,
      items: [
        { href: "/", label: t.nav.dashboard, icon: LayoutDashboard, module: "dashboard" },
        { href: "/customers", label: t.nav.customers, icon: Users, module: "customers" },
        { href: "/vehicles", label: t.nav.vehicles, icon: Car, module: "vehicles" },
        { href: "/appointments", label: t.nav.appointments, icon: Calendar, module: "appointments" },
        { href: "/inspections", label: t.nav.inspections, icon: ClipboardCheck, module: "inspections" },
      ],
    },
    {
      label: t.groups.workshop,
      items: [
        { href: "/work-orders", label: t.nav.workOrders, icon: Wrench, module: "work_orders" },
        { href: "/workshop", label: t.nav.workshop, icon: Gauge, module: "workshop" },
        { href: "/services", label: t.nav.services, icon: ListChecks, module: "services" },
      ],
    },
    {
      label: t.groups.inventory,
      items: [
        { href: "/spare-parts", label: t.nav.spareParts, icon: Cog, module: "spare_parts" },
        { href: "/inventory", label: t.nav.inventory, icon: Boxes, module: "inventory" },
        { href: "/suppliers", label: t.nav.suppliers, icon: Truck, module: "purchasing" },
        { href: "/purchasing", label: t.nav.purchasing, icon: ShoppingCart, module: "purchasing" },
      ],
    },
    {
      label: t.groups.finance,
      items: [
        { href: "/quotations", label: t.nav.quotations, icon: FileText, module: "quotations" },
        { href: "/invoices", label: t.nav.invoices, icon: Receipt, module: "invoices" },
        { href: "/payments", label: t.nav.payments, icon: CreditCard, module: "payments" },
        { href: "/expenses", label: t.nav.expenses, icon: Wallet, module: "expenses" },
      ],
    },
    {
      label: t.groups.admin,
      items: [
        { href: "/employees", label: t.nav.employees, icon: UserCheck, module: "employees" },
        { href: "/reports", label: t.nav.reports, icon: BarChart3, module: "reports" },
        { href: "/settings", label: t.nav.settings, icon: Settings, module: "settings" },
      ],
    },
  ];

  const handleGlobalSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = quickSearch.trim();
    if (!q) return;
    if (q.toUpperCase().startsWith("WO-")) {
      router.push(`/work-orders?q=${encodeURIComponent(q)}`);
    } else if (q.toUpperCase().startsWith("INV-")) {
      router.push(`/invoices?q=${encodeURIComponent(q)}`);
    } else if (/^\d/.test(q)) {
      router.push(`/customers?q=${encodeURIComponent(q)}`);
    } else {
      router.push(`/vehicles?q=${encodeURIComponent(q)}`);
    }
  };

  return (
    <div className="flex min-h-screen bg-slate-50">
      {/* Persistent Collapsible Left Sidebar (Section 14.1: 260px / 68px) */}
      <aside
        className={cn(
          "sticky top-0 flex h-screen flex-col border-r border-slate-200 bg-slate-900 text-slate-200 transition-all duration-200 shrink-0",
          collapsed ? "w-[68px]" : "w-[260px]"
        )}
      >
        <div className="flex h-14 items-center justify-between border-b border-slate-800 px-3">
          {!collapsed && (
            <Link href="/" className="flex items-center gap-2.5 overflow-hidden">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 font-bold text-white shrink-0">
                G
              </div>
              <div className="truncate">
                <div className="text-sm font-semibold text-white truncate khmer-safe">{t.appTitle}</div>
                <div className="text-[11px] text-slate-400 truncate">{t.appSubtitle}</div>
              </div>
            </Link>
          )}
          <button
            onClick={() => setCollapsed(!collapsed)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white mx-auto"
            title="Toggle Sidebar"
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-4">
          {navGroups.map((group) => {
            const visibleItems = group.items.filter((it) => can(it.module, "view") || it.module === "dashboard");
            if (visibleItems.length === 0) return null;
            return (
              <div key={group.label}>
                {!collapsed && (
                  <div className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 khmer-safe">
                    {group.label}
                  </div>
                )}
                <div className="space-y-0.5">
                  {visibleItems.map((item) => {
                    const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        title={item.label}
                        className={cn(
                          "flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors khmer-safe",
                          active
                            ? "bg-blue-600 text-white shadow-xs"
                            : "text-slate-300 hover:bg-slate-800 hover:text-white"
                        )}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        {!collapsed && <span className="truncate">{item.label}</span>}
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-2.5">
          <button
            onClick={logout}
            className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            {!collapsed && <span>{t.logout}</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Sticky Top Utility Bar (56px height) */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 lg:px-6">
          <form onSubmit={handleGlobalSearch} className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="gms-global-search"
              value={quickSearch}
              onChange={(e) => setQuickSearch(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
            />
          </form>

          <div className="flex items-center gap-2.5">
            {/* + Quick Create dropdown */}
            <div className="relative">
              <button
                onClick={() => setQuickOpen(!quickOpen)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700"
              >
                <Plus className="h-3.5 w-3.5" />
                <span className="hidden sm:inline khmer-safe">{t.quickCreate}</span>
              </button>
              {quickOpen && (
                <div
                  onMouseLeave={() => setQuickOpen(false)}
                  className="absolute right-0 mt-1.5 w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg z-40"
                >
                  <Link
                    href="/work-orders?create=1"
                    onClick={() => setQuickOpen(false)}
                    className="block rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
                  >
                    {t.newWorkOrder}
                  </Link>
                  <Link
                    href="/appointments?create=1"
                    onClick={() => setQuickOpen(false)}
                    className="block rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
                  >
                    {t.newAppointment}
                  </Link>
                  <Link
                    href="/customers?create=1"
                    onClick={() => setQuickOpen(false)}
                    className="block rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
                  >
                    {t.newCustomer}
                  </Link>
                </div>
              )}
            </div>

            {/* Exchange Rate Pill */}
            <div
              className="hidden md:flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800"
              title="Active USD to KHR Exchange Rate"
            >
              $1 = ៛{Math.round(exchangeRate).toLocaleString("en-US")}
            </div>

            {/* EN / KM Bilingual Toggle (NFR-019) */}
            <button
              onClick={() => setLang(lang === "en" ? "km" : "en")}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              title="Switch English / ភាសាខ្មែរ"
            >
              <Globe className="h-3.5 w-3.5 text-blue-600" />
              <span>{lang === "en" ? "EN / ខ្មែរ" : "ខ្មែរ / EN"}</span>
            </button>

            <Link
              href="/spare-parts?low_stock=1"
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              title="Low Stock Alerts"
            >
              <Bell className="h-4 w-4" />
            </Link>

            <div className="hidden sm:flex items-center gap-2 border-l border-slate-200 pl-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white">
                {user.full_name_en.charAt(0)}
              </div>
              <div className="leading-tight">
                <div className="text-xs font-semibold text-slate-900">{lang === "km" && user.full_name_km ? user.full_name_km : user.full_name_en}</div>
                <div className="text-[11px] text-slate-500">{user.role_name_en}</div>
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6">{children}</main>
      </div>
    </div>
  );
}
