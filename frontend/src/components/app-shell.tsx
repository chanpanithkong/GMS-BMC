"use client";

import React, { useEffect, useMemo, useState, useSyncExternalStore } from "react";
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
  ShieldCheck,
  BellRing,
  PanelLeft,
  ChevronDown,
  ChevronRight,
  Search,
  Plus,
  Bell,
  LogOut,
  Sun,
  Moon,
  Maximize2,
  Minimize2,
  ArrowRight,
  Coins,
  Clock,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api";
import { cn, Modal, Tooltip } from "@/components/ui";

const CONTROL = "h-10 rounded-full border border-border bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.04)]";

const ACCENTS: Record<string, string> = {
  emerald: "oklch(0.47 0.095 168)",
  blue: "oklch(0.5 0.16 255)",
  violet: "oklch(0.5 0.18 295)",
  amber: "oklch(0.55 0.13 60)",
  rose: "oklch(0.52 0.17 12)",
  slate: "oklch(0.42 0.04 255)",
};

const TEXT_SIZES = [
  { id: "sm", label: "Small" },
  { id: "md", label: "Default" },
  { id: "lg", label: "Large" },
  { id: "xl", label: "Extra large" },
] as const;

const textListeners = new Set<() => void>();
const subscribeText = (fn: () => void) => {
  textListeners.add(fn);
  return () => {
    textListeners.delete(fn);
  };
};
const readText = () => (typeof document !== "undefined" ? document.documentElement.getAttribute("data-text") ?? "md" : "md");
const subscribeFullscreen = (fn: () => void) => {
  document.addEventListener("fullscreenchange", fn);
  return () => document.removeEventListener("fullscreenchange", fn);
};
const noopSubscribe = () => () => {};

function savePref(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    // ignore
  }
}
function loadPref(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}

function setAppearance(k: "theme" | "accent" | "text", v: string) {
  const el = document.documentElement;
  if ((k === "accent" && v === "emerald") || (k === "text" && v === "md")) {
    el.removeAttribute(`data-${k}`);
  } else {
    el.setAttribute(`data-${k}`, v);
  }
  savePref(`gms.${k}`, v);
  textListeners.forEach((fn) => fn());
}

function DisplaySettings({ tr }: { tr: (s: string) => string }) {
  const size = useSyncExternalStore(subscribeText, readText, () => "md");
  const full = useSyncExternalStore(subscribeFullscreen, () => !!document.fullscreenElement, () => false);
  const fsSupported = useSyncExternalStore(noopSubscribe, () => !!document.fullscreenEnabled, () => false);
  const [theme, setTheme] = useState(() => loadPref("gms.theme") ?? "light");
  const [accent, setAccent] = useState(() => loadPref("gms.accent") ?? "emerald");

  const seg = "flex rounded-lg border border-border bg-muted/40 p-0.5";
  const opt = (on: boolean) =>
    cn(
      "flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors",
      on ? "bg-card text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground"
    );

  return (
    <div className="space-y-2 px-3.5 py-2.5">
      <p className="text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">{tr("Display")}</p>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] text-muted-foreground">{tr("Theme")}</span>
        <div className={seg}>
          {([
            ["light", "Light", Sun],
            ["dark", "Dark", Moon],
          ] as const).map(([v, l, I]) => (
            <Tooltip key={v} content={tr(`Use ${l} theme`)} side="top">
              <button
                type="button"
                aria-pressed={theme === v}
                className={opt(theme === v)}
                onClick={() => {
                  setAppearance("theme", v);
                  setTheme(v);
                }}
              >
                <I className="size-3.5" />
                {tr(l)}
              </button>
            </Tooltip>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] text-muted-foreground">{tr("Accent")}</span>
        <div className="flex gap-1.5">
          {Object.entries(ACCENTS).map(([v, c]) => (
            <Tooltip key={v} content={tr(`${v.charAt(0).toUpperCase() + v.slice(1)} accent`)} side="top">
              <button
                type="button"
                aria-label={`${v} accent`}
                onClick={() => {
                  setAppearance("accent", v);
                  setAccent(v);
                }}
                className={cn(
                  "size-4 cursor-pointer rounded-full ring-offset-2 ring-offset-popover transition-shadow",
                  accent === v && "ring-2 ring-foreground/60"
                )}
                style={{ background: c }}
              />
            </Tooltip>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] text-muted-foreground">{tr("Text size")}</span>
        <div className={seg}>
          {TEXT_SIZES.map((t2) => (
            <Tooltip key={t2.id} content={tr(t2.label)} side="top">
              <button
                type="button"
                aria-pressed={size === t2.id}
                aria-label={tr(t2.label)}
                className={opt(size === t2.id)}
                onClick={() => setAppearance("text", t2.id)}
              >
                <span style={{ fontSize: { sm: 11, md: 12.5, lg: 14, xl: 15.5 }[t2.id] }}>A</span>
              </button>
            </Tooltip>
          ))}
        </div>
      </div>
      {fsSupported && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-[13px] text-muted-foreground">{tr("Full screen")}</span>
          <Tooltip content={full ? tr("Exit fullscreen") : tr("Enter fullscreen")} side="top">
            <button
              type="button"
              className={cn(opt(full), "border border-border")}
              onClick={() =>
                void (full ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined)
              }
            >
              {full ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
              {full ? tr("Exit") : tr("Enter")}
            </button>
          </Tooltip>
        </div>
      )}
    </div>
  );
}

interface AlertItem {
  id: string;
  severity: "CRITICAL" | "WARNING" | "INFO";
  title: string;
  subtitle: string;
  href: string;
}

function NotificationsDropdown({
  tr,
  can,
}: {
  tr: (s: string) => string;
  can: (module: string, action?: string) => boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [readIds, setReadIds] = useState<Record<string, boolean>>({});

  const loadAlerts = React.useCallback(async () => {
    const collected: AlertItem[] = [];
    try {
      if (can("spare_parts", "view")) {
        const lowParts = await apiFetch<{ id: string; sku: string; name_en: string; total_stock: number; min_stock_level: number; uom: string }[]>(
          "/spare-parts?low_stock=true"
        );
        for (const p of lowParts.slice(0, 4)) {
          collected.push({
            id: `low-${p.id}`,
            severity: "CRITICAL",
            title: tr("Low stock alert"),
            subtitle: `${p.sku} · ${p.name_en} (${p.total_stock}/${p.min_stock_level} ${p.uom})`,
            href: "/spare-parts?low_stock=1",
          });
        }
      }
      if (can("work_orders", "view")) {
        const qcWos = await apiFetch<{ id: string; wo_number: string; license_plate: string }[]>(
          "/work-orders?status=QUALITY_INSPECTION"
        );
        for (const w of qcWos.slice(0, 3)) {
          collected.push({
            id: `qc-${w.id}`,
            severity: "WARNING",
            title: tr("Awaiting QC sign-off"),
            subtitle: `${w.wo_number} · ${w.license_plate}`,
            href: "/workshop",
          });
        }
      }
      if (can("invoices", "view")) {
        const unpaid = await apiFetch<{ id: string; invoice_number: string; customer_name: string; balance_due_usd: number }[]>(
          "/invoices?status=UNPAID"
        );
        for (const inv of unpaid.slice(0, 3)) {
          collected.push({
            id: `inv-${inv.id}`,
            severity: "INFO",
            title: tr("Unpaid invoice"),
            subtitle: `${inv.invoice_number} · ${inv.customer_name} ($${inv.balance_due_usd.toFixed(2)})`,
            href: "/invoices",
          });
        }
      }
      if (can("payments", "view")) {
        const closings = await apiFetch<{ id: string; closing_no: string; status: string; variance_usd: number }[]>(
          "/cash-closings"
        );
        for (const c of closings.filter((x) => x.status === "PENDING_SUPERVISOR_APPROVAL").slice(0, 2)) {
          collected.push({
            id: `clo-${c.id}`,
            severity: "WARNING",
            title: tr("Cash variance pending"),
            subtitle: `${c.closing_no} · $${c.variance_usd.toFixed(2)}`,
            href: "/payments",
          });
        }
      }
      if (can("warranty", "view")) {
        const wars = await apiFetch<{ id: string; warranty_no: string; license_plate: string; end_date: string; status: string }[]>(
          "/warranties?status=ACTIVE"
        );
        const soon = new Date(Date.now() + 30 * 86400 * 1000).toISOString().slice(0, 10);
        for (const w of wars.filter((x) => x.end_date <= soon).slice(0, 2)) {
          collected.push({
            id: `war-${w.id}`,
            severity: "WARNING",
            title: tr("Expiring warranty"),
            subtitle: `${w.warranty_no} · ${w.license_plate} (${w.end_date})`,
            href: "/warranty",
          });
        }
      }
      const persisted = await apiFetch<{ items: { id: string; severity: "CRITICAL" | "WARNING" | "INFO"; title: string; message: string; href: string; is_read: boolean }[] }>(
        "/notifications?unread_only=true"
      );
      for (const n of (persisted.items || []).slice(0, 4)) {
        collected.push({
          id: `ntf-${n.id}`,
          severity: n.severity,
          title: n.title,
          subtitle: n.message,
          href: n.href || "/notifications",
        });
      }
    } catch {
      // ignore non-critical alert fetch failures
    }
    setAlerts(collected);
  }, [can, tr]);

  useEffect(() => {
    loadAlerts();
  }, [loadAlerts, pathname]);

  const unreadCount = alerts.filter((a) => !readIds[a.id]).length;
  const markAllRead = () => {
    const next: Record<string, boolean> = {};
    for (const a of alerts) next[a.id] = true;
    setReadIds(next);
  };

  const dotTone: Record<AlertItem["severity"], string> = {
    CRITICAL: "bg-danger",
    WARNING: "bg-warning",
    INFO: "bg-primary",
  };

  return (
    <div className="relative">
      <Tooltip
        content={unreadCount > 0 ? `${unreadCount} ${tr("unread notifications")}` : tr("Notifications")}
        side="bottom"
      >
        <button
          type="button"
          onClick={() => {
            const next = !open;
            setOpen(next);
            if (next) loadAlerts();
          }}
          aria-label={tr("Notifications")}
          className={cn(
            CONTROL,
            "relative grid size-10 shrink-0 cursor-pointer place-items-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
            open && "bg-accent text-foreground"
          )}
        >
          <Bell className="size-[18px]" />
          {unreadCount > 0 && (
            <span className="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-[10px] leading-none font-bold text-white ring-2 ring-background">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </button>
      </Tooltip>

      {open && (
        <div
          onMouseLeave={() => setOpen(false)}
          className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl"
        >
          <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
            <p className="text-sm font-semibold khmer-safe">
              {tr("Notifications")}
              {unreadCount > 0 && (
                <span className="ml-1.5 rounded-full bg-danger-soft px-1.5 py-px text-[11px] font-semibold text-danger">
                  {unreadCount}
                </span>
              )}
            </p>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllRead}
                className="cursor-pointer text-xs font-medium text-primary hover:underline khmer-safe"
              >
                {tr("Mark all read")}
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-border">
            {alerts.length === 0 ? (
              <p className="px-3.5 py-8 text-center text-sm text-muted-foreground khmer-safe">
                {tr("You are all caught up.")}
              </p>
            ) : (
              alerts.map((a) => {
                const isRead = !!readIds[a.id];
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => {
                      setReadIds((prev) => ({ ...prev, [a.id]: true }));
                      setOpen(false);
                      router.push(a.href);
                    }}
                    className="flex w-full cursor-pointer items-start gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/50"
                  >
                    <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", isRead ? "bg-border" : dotTone[a.severity])} />
                    <span className="min-w-0 flex-1">
                      <span className={cn("block truncate text-sm khmer-safe", !isRead && "font-semibold")}>{a.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">{a.subtitle}</span>
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <Link
            href="/notifications"
            onClick={() => setOpen(false)}
            className="block border-t border-border bg-muted/40 px-3.5 py-2 text-center text-xs font-medium text-primary hover:bg-muted khmer-safe"
          >
            {tr("View all alerts")}
          </Link>
        </div>
      )}
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, lang, setLang, exchangeRate, branches, activeBranchId, setActiveBranchId, t, tr, can, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [closedSections, setClosedSections] = useState<Record<string, boolean>>({});
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [quickOpen, setQuickOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const navGroups = useMemo(
    () => [
      {
        key: "operations",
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
        key: "workshop",
        label: t.groups.workshop,
        items: [
          { href: "/work-orders", label: t.nav.workOrders, icon: Wrench, module: "work_orders" },
          { href: "/workshop", label: t.nav.workshop, icon: Gauge, module: "workshop" },
          { href: "/my-jobs", label: t.nav.myJobs, icon: Clock, module: "workshop" },
          { href: "/services", label: t.nav.services, icon: ListChecks, module: "services" },
          { href: "/warranty", label: t.nav.warranty, icon: ShieldCheck, module: "warranty" },
          { href: "/warranty/maintenance", label: t.nav.maintenance, icon: BellRing, module: "warranty" },
        ],
      },
      {
        key: "inventory",
        label: t.groups.inventory,
        items: [
          { href: "/spare-parts", label: t.nav.spareParts, icon: Cog, module: "spare_parts" },
          { href: "/inventory", label: t.nav.inventory, icon: Boxes, module: "inventory" },
          { href: "/suppliers", label: t.nav.suppliers, icon: Truck, module: "purchasing" },
          { href: "/purchasing", label: t.nav.purchasing, icon: ShoppingCart, module: "purchasing" },
        ],
      },
      {
        key: "finance",
        label: t.groups.finance,
        items: [
          { href: "/quotations", label: t.nav.quotations, icon: FileText, module: "quotations" },
          { href: "/invoices", label: t.nav.invoices, icon: Receipt, module: "invoices" },
          { href: "/payments", label: t.nav.payments, icon: CreditCard, module: "payments" },
          { href: "/expenses", label: t.nav.expenses, icon: Wallet, module: "expenses" },
        ],
      },
      {
        key: "admin",
        label: t.groups.admin,
        items: [
          { href: "/employees", label: t.nav.employees, icon: UserCheck, module: "employees" },
          { href: "/reports", label: t.nav.reports, icon: BarChart3, module: "reports" },
          { href: "/notifications", label: t.nav.notifications, icon: Bell, module: "notifications" },
          { href: "/settings", label: t.nav.settings, icon: Settings, module: "settings" },
        ],
      },
    ],
    [t]
  );

  useEffect(() => {
    setCollapsed(loadPref("gms.sidebar") === "collapsed");
    try {
      setClosedSections(JSON.parse(loadPref("gms.sections") || "{}"));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  if (pathname === "/login" || pathname === "/reset-password" || pathname.startsWith("/p/")) {
    return <>{children}</>;
  }

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-sidebar text-muted-foreground">
        <div className="flex items-center gap-2.5 text-sm font-medium">
          <div className="size-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          <span>{t.common.loading}</span>
        </div>
      </div>
    );
  }

  const toggleSidebar = () =>
    setCollapsed((c) => {
      savePref("gms.sidebar", c ? "open" : "collapsed");
      return !c;
    });

  const toggleSection = (key: string) =>
    setClosedSections((s) => {
      const n = { ...s, [key]: !s[key] };
      savePref("gms.sections", JSON.stringify(n));
      return n;
    });

  const visibleGroups = navGroups
    .map((g) => ({
      ...g,
      items: g.items.filter((it) => can(it.module, "view") || it.module === "dashboard"),
    }))
    .filter((g) => g.items.length > 0);

  const allAllowedItems = visibleGroups.flatMap((g) => g.items.map((it) => ({ ...it, section: g.label })));
  const current = [...allAllowedItems]
    .sort((a, b) => b.href.length - a.href.length)
    .find((i) => (i.href === "/" ? pathname === "/" : pathname === i.href || pathname.startsWith(i.href + "/")));
  const filteredCmdItems = allAllowedItems.filter((i) => i.label.toLowerCase().includes(cmdQuery.toLowerCase()));
  const initials = user.full_name_en
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const handleSearchJump = (e: React.FormEvent) => {
    e.preventDefault();
    const q = cmdQuery.trim();
    if (!q) return;
    setCmdOpen(false);
    if (q.toUpperCase().startsWith("WO-")) router.push(`/work-orders?q=${encodeURIComponent(q)}`);
    else if (q.toUpperCase().startsWith("INV-")) router.push(`/invoices?q=${encodeURIComponent(q)}`);
    else if (/^\d/.test(q)) router.push(`/customers?q=${encodeURIComponent(q)}`);
    else if (filteredCmdItems.length > 0 && !q.includes(" ")) router.push(filteredCmdItems[0].href);
    else router.push(`/vehicles?q=${encodeURIComponent(q)}`);
  };

  return (
    <div className="flex min-h-screen bg-sidebar">
      {/* Left Sidebar (PSMS-BMS Style) */}
      <aside
        data-slot="sidebar"
        className={cn(
          "no-print sticky top-0 flex h-screen shrink-0 flex-col text-sidebar-foreground transition-[width] duration-200",
          collapsed ? "w-[4rem]" : "w-[17rem]"
        )}
      >
        <div className={cn("flex h-16 shrink-0 items-center border-b border-sidebar-border px-3", collapsed && "justify-center px-0")}>
          <Link href="/" className="flex min-w-0 items-center gap-3 rounded-lg">
            <span className="relative grid size-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-primary to-primary/75 text-primary-foreground shadow-sm ring-1 ring-primary/20">
              <Wrench className="size-4" />
              <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-sidebar bg-gold" aria-hidden />
            </span>
            {!collapsed && (
              <span className="min-w-0 leading-tight">
                <span className="block text-[15px] font-semibold tracking-tight text-foreground khmer-safe">GMS-BMC</span>
                <span className="block truncate text-[11px] text-muted-foreground khmer-safe">{t.appSubtitle}</span>
              </span>
            )}
          </Link>
        </div>

        <nav className="scrollbar-thin flex-1 overflow-y-auto px-2 pt-3 pb-3">
          {visibleGroups.map((s) => {
            const open = collapsed || !closedSections[s.key] || s.items.some((i) => i.href === current?.href);
            return (
              <div key={s.key} className="mt-3 first:mt-1">
                {collapsed ? (
                  <div className="mx-2 mb-1 h-px bg-sidebar-border first:hidden" />
                ) : (
                  <button
                    type="button"
                    onClick={() => toggleSection(s.key)}
                    className="flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase hover:text-foreground khmer-safe"
                  >
                    {s.label}
                    <ChevronRight className={cn("size-3 transition-transform", open && "rotate-90")} />
                  </button>
                )}
                {open && (
                  <ul className="mt-1 space-y-1">
                    {s.items.map((item) => {
                      const active = current?.href === item.href;
                      const Icon = item.icon;
                      return (
                        <li key={item.href}>
                          <Tooltip content={collapsed ? item.label : undefined} side="right">
                            <Link
                              href={item.href}
                              aria-label={item.label}
                              className={cn(
                                "group relative flex h-10 items-center gap-3 rounded-lg px-3 text-[0.9rem] transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground khmer-safe",
                                active && "bg-card font-medium text-foreground shadow-[0_1px_2px_0_rgb(0_0_0/0.06)] ring-1 ring-sidebar-border hover:bg-card",
                                collapsed && "justify-center px-0"
                              )}
                            >
                              <Icon className={cn("size-[18px] shrink-0 text-muted-foreground group-hover:text-sidebar-accent-foreground", active && "text-primary")} />
                              {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
                            </Link>
                          </Tooltip>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </nav>

        {/* Bottom Identity Card */}
        {!collapsed && (
          <div className="p-2 pt-1">
            <div className="rounded-xl border border-sidebar-border bg-background/70 px-3 py-2.5 shadow-[0_1px_2px_0_rgb(0_0_0/0.04)]">
              <div className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 truncate text-sm font-semibold text-foreground khmer-safe">
                  {lang === "km" && user.full_name_km ? user.full_name_km : user.full_name_en}
                </span>
                <span className="ml-auto shrink-0 rounded-md bg-sidebar-accent px-1.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap text-sidebar-accent-foreground khmer-safe">
                  {lang === "km" && user.role_name_km ? user.role_name_km : user.role_name_en}
                </span>
              </div>
              <div className="mt-2.5 flex items-baseline gap-2 border-t border-sidebar-border pt-2 text-xs">
                <span className="min-w-0 flex-1 truncate text-sidebar-foreground khmer-safe">{tr("Phnom Penh HQ")}</span>
                <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">PP-HQ</span>
              </div>
            </div>
          </div>
        )}
      </aside>

      {/* Floating Main App Canvas */}
      <div className="flex min-w-0 flex-1 flex-col py-2 pr-2">
        <div className="flex min-h-[calc(100vh-1rem)] flex-1 flex-col overflow-hidden rounded-xl border border-border bg-background shadow-[0_1px_3px_0_rgb(0_0_0/0.05)]">
          {/* Header with Pill Controls */}
          <header className="no-print sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background/90 px-3 backdrop-blur lg:px-4">
            <Tooltip content={collapsed ? tr("Expand sidebar") : tr("Collapse sidebar")} side="bottom">
              <button
                type="button"
                onClick={toggleSidebar}
                className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
                aria-label="Toggle sidebar"
              >
                <PanelLeft className="size-4" />
              </button>
            </Tooltip>
            <div className="mx-1 h-4 w-px bg-border" />

            <nav className="hidden max-w-60 min-w-0 shrink items-center gap-1.5 text-sm xl:flex">
              <span className="hidden whitespace-nowrap text-muted-foreground 2xl:inline">
                {current?.section ?? "GMS-BMC"}
              </span>
              <ChevronRight className="hidden size-3.5 shrink-0 text-muted-foreground 2xl:block" />
              <span className="truncate font-medium text-foreground khmer-safe">{current?.label ?? t.nav.dashboard}</span>
            </nav>

            <div className="hidden min-w-0 flex-1 justify-center px-2 lg:flex">
              <Tooltip content={tr("Global Search & Navigation (Ctrl+K)")} side="bottom">
                <button
                  type="button"
                  onClick={() => setCmdOpen(true)}
                  className={cn(CONTROL, "flex w-full max-w-md cursor-pointer items-center gap-2.5 px-3.5 text-sm text-muted-foreground transition-colors hover:bg-accent/40")}
                >
                  <Search className="size-4 shrink-0" />
                  <span className="flex-1 truncate text-left text-xs">{t.searchPlaceholder}</span>
                  <kbd className="hidden rounded-md border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground xl:block">
                    Ctrl K
                  </kbd>
                </button>
              </Tooltip>
            </div>
            <div className="flex-1 lg:hidden" />

            <div className="flex shrink-0 items-center gap-2">
              {/* Quick Create Pill */}
              <div className="relative">
                <Tooltip content={tr("Quick Create Work Order, Appointment, or Customer")} side="bottom">
                  <button
                    type="button"
                    onClick={() => setQuickOpen(!quickOpen)}
                    className={cn(CONTROL, "flex cursor-pointer items-center gap-1.5 border-primary bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90")}
                  >
                    <Plus className="size-3.5" />
                    <span className="hidden sm:inline khmer-safe">{t.quickCreate}</span>
                  </button>
                </Tooltip>
                {quickOpen && (
                  <div
                    onMouseLeave={() => setQuickOpen(false)}
                    className="absolute right-0 z-40 mt-2 w-56 rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl"
                  >
                    <Link href="/work-orders?create=1" onClick={() => setQuickOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-accent">
                      <Wrench className="size-4 text-primary" /> {t.newWorkOrder}
                    </Link>
                    <Link href="/appointments?create=1" onClick={() => setQuickOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-accent">
                      <Calendar className="size-4 text-primary" /> {t.newAppointment}
                    </Link>
                    <Link href="/customers?create=1" onClick={() => setQuickOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-accent">
                      <Users className="size-4 text-primary" /> {t.newCustomer}
                    </Link>
                  </div>
                )}
              </div>

              {/* Branch Switcher Pill (FR-136) */}
              {branches.length > 0 && (
                <Tooltip content={tr("Switch Active Branch Filter")} side="bottom">
                  <div className="relative hidden lg:inline-flex">
                    <select
                      aria-label="Active Branch"
                      value={activeBranchId}
                      onChange={(e) => setActiveBranchId(e.target.value)}
                      className={cn(CONTROL, "max-w-44 cursor-pointer appearance-none pl-3.5 pr-8 text-xs font-medium text-foreground")}
                    >
                      <option value="">{tr("All Branches")}</option>
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.code} · {lang === "km" && b.name_km ? b.name_km : b.name_en}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  </div>
                </Tooltip>
              )}

              {/* Active FX Rate Pill */}
              <Tooltip content={tr("Active USD to KHR Exchange Rate")} side="bottom">
                <span className={cn(CONTROL, "hidden items-center gap-2 pr-3.5 pl-3 whitespace-nowrap xl:flex border-success/25 bg-success-soft text-success")}>
                  <Coins className="size-3.5" />
                  <span className="text-xs font-semibold tabular-nums">$1 = ៛{Math.round(exchangeRate).toLocaleString("en-US")}</span>
                </span>
              </Tooltip>

              {/* Language Switch Pill */}
              <div role="group" aria-label="Interface language" className={cn(CONTROL, "hidden items-center gap-0.5 p-1 sm:flex")}>
                {(["en", "km"] as const).map((l) => (
                  <Tooltip key={l} content={l === "en" ? "Switch to English" : "ប្ដូរទៅភាសាខ្មែរ"} side="bottom">
                    <button
                      type="button"
                      aria-pressed={lang === l}
                      onClick={() => setLang(l)}
                      className={cn(
                        "h-8 cursor-pointer rounded-full px-3 text-xs font-semibold transition-colors",
                        lang === l
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "text-muted-foreground hover:bg-accent hover:text-foreground"
                      )}
                    >
                      {l === "en" ? "EN" : <span lang="km" className="text-[13px] leading-none">ខ្មែរ</span>}
                    </button>
                  </Tooltip>
                ))}
              </div>

              {/* Notifications Dropdown */}
              <NotificationsDropdown tr={tr} can={can} />

              {/* User Menu + Display Preferences */}
              <div className="relative">
                <Tooltip content={tr("Account, Theme & Display Preferences")} side="bottom">
                  <button
                    type="button"
                    onClick={() => setUserMenuOpen(!userMenuOpen)}
                    className={cn(CONTROL, "flex shrink-0 cursor-pointer items-center gap-2.5 pl-1 pr-1 transition-colors xl:pr-3 hover:bg-accent/60")}
                  >
                  <span className="relative grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-primary to-primary/70 text-xs font-semibold text-primary-foreground">
                    {initials}
                    <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-success ring-2 ring-card" />
                  </span>
                  <span className="hidden max-w-44 min-w-0 text-left leading-tight xl:block">
                    <span className="block truncate text-sm font-semibold text-foreground khmer-safe">
                      {lang === "km" && user.full_name_km ? user.full_name_km : user.full_name_en}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">{user.role_name_en}</span>
                  </span>
                  <ChevronDown className="hidden size-4 text-muted-foreground xl:block" />
                </button>
                </Tooltip>

                {userMenuOpen && (
                  <div
                    onMouseLeave={() => setUserMenuOpen(false)}
                    className="absolute right-0 z-50 mt-2 w-72 overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl"
                  >
                    <div className="flex items-center gap-3 bg-gradient-to-br from-primary/10 via-primary/5 to-transparent px-3.5 py-3">
                      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-primary to-primary/70 text-sm font-semibold text-primary-foreground">
                        {initials}
                      </span>
                      <div className="min-w-0 leading-tight">
                        <p className="truncate text-sm font-semibold text-foreground">{user.full_name_en}</p>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">@{user.username} · {user.role_name_en}</p>
                      </div>
                    </div>
                    <div className="h-px bg-border" />
                    <DisplaySettings tr={tr} />
                    <div className="h-px bg-border" />
                    <div className="p-1.5 space-y-0.5">
                      <Link
                        href="/account"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-foreground hover:bg-accent"
                      >
                        <UserCheck className="size-4 text-primary" />
                        <span>{tr("My Account")}</span>
                      </Link>
                      <button
                        type="button"
                        onClick={logout}
                        className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-danger hover:bg-danger-soft"
                      >
                        <LogOut className="size-4" />
                        <span>{t.logout}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </header>

          <main className="scrollbar-thin flex-1 overflow-x-hidden px-4 py-6 lg:px-8">
            <div className="mx-auto w-full max-w-[1500px]">{children}</div>
          </main>
        </div>
      </div>

      {/* Ctrl+K Command Palette */}
      <Modal open={cmdOpen} onClose={() => setCmdOpen(false)} title={tr("Global Search & Quick Navigation")} maxWidth="max-w-lg">
        <form onSubmit={handleSearchJump} className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              autoFocus
              value={cmdQuery}
              onChange={(e) => setCmdQuery(e.target.value)}
              placeholder={tr("Search plate (PP 2AB-1234), WO#, phone, or module...")}
              className="h-10 w-full rounded-lg border border-input bg-background pl-10 pr-4 text-sm text-foreground focus:border-ring focus:outline-none"
            />
          </div>
          <div className="max-h-64 overflow-y-auto divide-y divide-border">
            {filteredCmdItems.slice(0, 8).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.href}
                  type="button"
                  onClick={() => {
                    setCmdOpen(false);
                    router.push(item.href);
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm hover:bg-accent"
                >
                  <span className="flex items-center gap-2.5 font-medium">
                    <Icon className="size-4 text-primary" />
                    {item.label}
                  </span>
                  <ArrowRight className="size-3.5 text-muted-foreground" />
                </button>
              );
            })}
          </div>
        </form>
      </Modal>
    </div>
  );
}
