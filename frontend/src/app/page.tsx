"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Users,
  Wrench,
  DollarSign,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FilePlus2,
  Calendar,
  HandCoins,
  Gauge,
  RefreshCw,
  TrendingUp,
  ShieldAlert,
  Car,
  Package,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, formatKHR, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Section, StatCard, Tooltip, cn } from "@/components/ui";
import { Donut, TrendChart } from "@/components/charts";

interface DashboardSummary {
  kpis: {
    total_active_customers: number;
    total_registered_vehicles: number;
    todays_appointments: number;
    vehicles_under_repair: number;
    completed_work_orders_mtd: number;
    pending_work_orders: number;
    mtd_revenue_usd: number | null;
    mtd_revenue_khr: number | null;
    outstanding_receivables_usd: number | null;
    period_expenses_usd?: number | null;
    net_profit_usd?: number | null;
    expiring_warranties_count?: number;
    low_stock_alert_count: number;
    exchange_rate_khr: number;
  };
  revenue_chart: { month: string; revenue: number; expense: number }[];
  category_mix: { name: string; value: number }[];
  top_vehicles?: { vehicle_id: string; license_plate: string; vehicle_label: string; customer_name: string; visits: number }[];
  expiring_warranties?: { id: string; warranty_no: string; license_plate: string; end_date: string }[];
  low_stock_alerts: {
    spare_part_id: string;
    sku: string;
    name_en: string;
    name_km?: string;
    category: string;
    uom: string;
    stock_on_hand: number;
    min_stock_level: number;
  }[];
  recent_transactions: {
    id: string;
    ref_no: string;
    method: string;
    currency: string;
    amount_native: number;
    amount_usd: number;
    paid_at: string;
  }[];
  role_scoped_restricted: boolean;
}

function greetingKey() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export default function DashboardPage() {
  const { user, lang, tr, ts, exchangeRate } = useAuth();
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [period, setPeriod] = useState("mtd");
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(() => {
    setRefreshing(true);
    apiFetch<DashboardSummary>(`/dashboard/summary?period=${period}`)
      .then(setData)
      .catch(() => setData(null))
      .finally(() => setRefreshing(false));
  }, [period]);

  useEffect(() => {
    load();
  }, [load]);

  if (!data) {
    return (
      <div className="space-y-4">
        <div className="h-32 animate-pulse rounded-xl bg-muted" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      </div>
    );
  }

  const { kpis } = data;
  const totalMix = data.category_mix.reduce((sum, item) => sum + item.value, 0);
  const translatedMix = data.category_mix.map((m) => ({ ...m, name: tr(m.name) }));

  const revUsd = Number(kpis.mtd_revenue_usd ?? 0);
  const opexUsd = Number(kpis.period_expenses_usd ?? 0);
  const netProfitUsd = Number(kpis.net_profit_usd ?? revUsd - opexUsd);
  const marginPct = revUsd > 0 ? Math.round((netProfitUsd / revUsd) * 100) : 0;
  const periodLabel = period === "today" ? tr("Today") : period === "7d" ? tr("7-Day") : period === "ytd" ? tr("YTD") : tr("MTD");

  const todayFormatted = new Date().toLocaleDateString(lang === "km" ? "km-KH" : "en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

  const expiringCount = kpis.expiring_warranties_count ?? (data.expiring_warranties?.length ?? 0);
  const hasAttention = kpis.low_stock_alert_count > 0 || kpis.pending_work_orders > 0 || expiringCount > 0;

  return (
    <div className="space-y-5">
      {/* Executive Command Header */}
      <Card className="relative overflow-hidden border-border bg-card p-5 sm:p-6">
        <div aria-hidden className="pointer-events-none absolute -top-20 -right-16 size-64 rounded-full bg-primary/[0.06] blur-3xl" />
        <div className="relative flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{todayFormatted}</span>
              <span>·</span>
              <span className="khmer-safe">{tr(greetingKey())}</span>
              <Badge tone="indigo">{lang === "km" && user?.role_name_km ? user.role_name_km : user?.role_name_en}</Badge>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground khmer-safe">
              {lang === "km" && user?.full_name_km ? user.full_name_km : user?.full_name_en}
            </h1>
            <p className="text-xs text-muted-foreground khmer-safe">
              {tr("Phnom Penh HQ")} · {tr("Exchange Rate")}:{" "}
              <b className="font-mono font-semibold text-foreground tabular-nums">$1 = ៛{Math.round(exchangeRate).toLocaleString()}</b>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 shadow-sm">
              {["today", "7d", "mtd", "ytd"].map((p) => (
                <Tooltip
                  key={p}
                  content={
                    p === "today"
                      ? tr("Today's KPIs")
                      : p === "7d"
                      ? tr("Last 7 days")
                      : p === "mtd"
                      ? tr("Month to date")
                      : tr("Year to date")
                  }
                  side="bottom"
                >
                  <button
                    type="button"
                    onClick={() => setPeriod(p)}
                    className={cn(
                      "cursor-pointer rounded-md px-3 py-1.5 text-xs font-semibold transition-all",
                      period === p
                        ? "bg-primary text-primary-foreground shadow-sm"
                        : "text-muted-foreground hover:bg-card hover:text-foreground"
                    )}
                  >
                    {p.toUpperCase()}
                  </button>
                </Tooltip>
              ))}
            </div>

            <Link href="/work-orders?create=1">
              <Button variant="primary" tooltip={tr("Create a new repair Work Order")}>
                <FilePlus2 className="size-4" /> {tr("New work order")}
              </Button>
            </Link>
            <Link href="/workshop">
              <Button variant="outline" tooltip={tr("Open live Workshop Bay Board")}>
                <Gauge className="size-4" /> {tr("Bay board")}
              </Button>
            </Link>
            <Link href="/appointments?create=1">
              <Button variant="outline" tooltip={tr("Book service bay appointment")}>
                <Calendar className="size-4" /> {tr("Book slot")}
              </Button>
            </Link>
            <Button
              variant="ghost"
              onClick={load}
              aria-label="Refresh"
              tooltip={tr("Refresh dashboard metrics")}
              tooltipSide="bottom"
            >
              <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
            </Button>
          </div>
        </div>
      </Card>

      {/* Compact Action-Required Strip */}
      {hasAttention && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-xs shadow-sm">
          <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
            <AlertTriangle className="size-3.5 text-amber-500" /> {tr("Needs Attention")}:
          </span>
          {kpis.low_stock_alert_count > 0 && (
            <Link href="/spare-parts?low_stock=1">
              <Badge tone="rose" dot className="cursor-pointer hover:opacity-85">
                {kpis.low_stock_alert_count} {tr("Low-stock SKUs")}
              </Badge>
            </Link>
          )}
          {kpis.pending_work_orders > 0 && (
            <Link href="/work-orders">
              <Badge tone="amber" dot className="cursor-pointer hover:opacity-85">
                {kpis.pending_work_orders} {tr("Pending WO approvals")}
              </Badge>
            </Link>
          )}
          {expiringCount > 0 && (
            <Link href="/warranty">
              <Badge tone="gold" dot className="cursor-pointer hover:opacity-85">
                {expiringCount} {tr("Warranties expiring (30d)")}
              </Badge>
            </Link>
          )}
        </div>
      )}

      {/* Primary 4-Card KPI Grid */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {!data.role_scoped_restricted ? (
          <Link href="/invoices" className="block">
            <StatCard
              label={`${periodLabel} ${tr("Gross Revenue")}`}
              value={formatUSD(kpis.mtd_revenue_usd)}
              subvalue={formatKHR(kpis.mtd_revenue_usd, exchangeRate)}
              accent="emerald"
              icon={<DollarSign className="size-4" />}
              footer={
                <span className="flex items-center justify-between">
                  <span>{tr("Outstanding AR")}</span>
                  <b className="font-mono text-foreground">{formatUSD(kpis.outstanding_receivables_usd)}</b>
                </span>
              }
            />
          </Link>
        ) : (
          <Link href="/my-jobs" className="block">
            <StatCard
              label={tr("Completed Jobs")}
              value={kpis.completed_work_orders_mtd}
              subvalue={tr("Shop-floor output")}
              accent="emerald"
              icon={<CheckCircle2 className="size-4" />}
              footer={tr("Open My Jobs →")}
            />
          </Link>
        )}

        {!data.role_scoped_restricted ? (
          <Link href="/reports" className="block">
            <StatCard
              label={`${periodLabel} ${tr("Net Profit")}`}
              value={formatUSD(netProfitUsd)}
              subvalue={`${tr("OpEx")}: ${formatUSD(opexUsd)}`}
              accent={netProfitUsd >= 0 ? "info" : "danger"}
              icon={<TrendingUp className="size-4" />}
              footer={
                <span className="flex items-center justify-between">
                  <span>{tr("Operating Margin")}</span>
                  <b className="font-mono text-foreground">{marginPct}%</b>
                </span>
              }
            />
          </Link>
        ) : (
          <Link href="/appointments" className="block">
            <StatCard
              label={tr("Today's Appointments")}
              value={kpis.todays_appointments}
              subvalue={tr("Scheduled bay slots")}
              accent="info"
              icon={<Calendar className="size-4" />}
              footer={tr("Open Appointments →")}
            />
          </Link>
        )}

        <Link href="/workshop" className="block">
          <StatCard
            label={tr("Vehicles Under Repair")}
            value={kpis.vehicles_under_repair}
            subvalue={`${kpis.pending_work_orders} ${tr("pending approval")}`}
            accent="gold"
            icon={<Wrench className="size-4" />}
            footer={
              <span className="flex items-center justify-between">
                <span>{kpis.completed_work_orders_mtd} {tr("completed")}</span>
                <b className="font-mono text-foreground">{kpis.todays_appointments} {tr("appts today")}</b>
              </span>
            }
          />
        </Link>

        <Link href="/customers" className="block">
          <StatCard
            label={tr("Active Customers & Fleet")}
            value={kpis.total_active_customers}
            subvalue={`${kpis.total_registered_vehicles} ${tr("registered vehicles")}`}
            accent={kpis.low_stock_alert_count > 0 ? "warning" : "success"}
            icon={<Users className="size-4" />}
            footer={
              <span className="flex items-center justify-between">
                <span>{tr("Low-stock alerts")}</span>
                <b className={cn("font-mono", kpis.low_stock_alert_count > 0 ? "text-danger" : "text-success")}>
                  {kpis.low_stock_alert_count} SKUs
                </b>
              </span>
            }
          />
        </Link>
      </section>

      {/* Analytics Charts Row */}
      {!data.role_scoped_restricted && (
        <div className="grid gap-4 xl:grid-cols-3">
          <Section
            title={tr("Revenue vs. Operating Expenses")}
            description={tr("12-month workshop financial trajectory (USD)")}
            className="xl:col-span-2"
            actions={
              <Link href="/reports" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline khmer-safe">
                {tr("Full P&L report")} <ArrowRight className="size-3.5" />
              </Link>
            }
          >
            <TrendChart
              data={data.revenue_chart}
              series={[
                { key: "revenue", label: tr("Revenue") },
                { key: "expense", label: tr("Expenses") },
              ]}
            />
          </Section>

          <Section
            title={tr("Service vs. Parts Mix")}
            description={tr("Revenue breakdown across invoiced lines")}
            actions={
              <Link href="/invoices" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline khmer-safe">
                {tr("Invoices")} <ArrowRight className="size-3.5" />
              </Link>
            }
          >
            <Donut data={translatedMix} centre={formatUSD(totalMix)} sub={tr("billed")} />
          </Section>
        </div>
      )}

      {/* Operations & Finance Bento Row 1 */}
      <div className="grid gap-4 xl:grid-cols-2">
        <Section
          title={tr("Low-Stock Reorder Queue")}
          description={tr("Spare parts at or below minimum warehouse threshold")}
          flush
          actions={
            <Link href="/purchasing" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline khmer-safe">
              {tr("Create PO")} <ArrowRight className="size-3.5" />
            </Link>
          }
        >
          {data.low_stock_alerts.length === 0 ? (
            <div className="flex items-center gap-2 px-5 py-8 text-sm text-success khmer-safe">
              <CheckCircle2 className="size-4" /> {tr("All spare parts are above minimum reorder thresholds.")}
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {data.low_stock_alerts.map((item) => {
                const ratio = item.min_stock_level > 0 ? Math.min(100, Math.round((item.stock_on_hand / item.min_stock_level) * 100)) : 0;
                return (
                  <li key={item.spare_part_id} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-muted/35">
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-danger-soft text-danger">
                      <Package className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <Badge tone="rose">{item.sku}</Badge>
                        <span className="truncate font-medium text-foreground khmer-safe">
                          {lang === "km" && item.name_km ? item.name_km : item.name_en}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 max-w-44 overflow-hidden rounded-full bg-muted">
                          <div className="h-full rounded-full bg-rose-500" style={{ width: `${ratio}%` }} />
                        </div>
                        <span className="text-[11px] text-muted-foreground">{item.category}</span>
                      </div>
                    </div>
                    <span className="text-right tabular-nums">
                      <span className="block font-mono text-xs font-bold text-danger">
                        {item.stock_on_hand} {item.uom}
                      </span>
                      <span className="block text-[11px] text-muted-foreground">
                        {tr("Min")}: {item.min_stock_level}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        {!data.role_scoped_restricted && (
          <Section
            title={tr("Recent Payment Collections")}
            description={tr("Latest USD, KHR & KHQR cashier receipts")}
            flush
            actions={
              <Link href="/payments" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline khmer-safe">
                {tr("All payments")} <ArrowRight className="size-3.5" />
              </Link>
            }
          >
            {data.recent_transactions.length === 0 ? (
              <div className="px-5 py-8 text-sm text-muted-foreground">{tr("No recent payment collections recorded.")}</div>
            ) : (
              <ul className="divide-y divide-border">
                {data.recent_transactions.slice(0, 6).map((tx) => (
                  <li key={tx.id} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-muted/35">
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-primary">
                      <HandCoins className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-mono text-xs font-bold text-foreground">{tx.ref_no}</span>
                      <span className="block text-xs text-muted-foreground khmer-safe">
                        {ts(tx.method)} · {new Date(tx.paid_at).toLocaleDateString()}
                      </span>
                    </span>
                    <Badge tone="blue">{tx.currency}</Badge>
                    <span className="w-24 text-right font-mono text-xs font-bold tabular-nums text-foreground">
                      {formatUSD(tx.amount_usd)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}
      </div>

      {/* Operations & Retention Bento Row 2 */}
      <div className="grid gap-4 xl:grid-cols-2">
        <Section
          title={tr("Top Serviced Vehicles")}
          description={tr("Most frequent fleet & customer visits")}
          flush
          actions={
            <Link href="/vehicles" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline khmer-safe">
              {tr("Vehicles")} <ArrowRight className="size-3.5" />
            </Link>
          }
        >
          {(data.top_vehicles ?? []).length === 0 ? (
            <div className="px-5 py-8 text-sm text-muted-foreground">{tr("No vehicle visit history yet.")}</div>
          ) : (
            <ul className="divide-y divide-border">
              {(data.top_vehicles ?? []).map((v, idx) => (
                <li key={v.vehicle_id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm hover:bg-muted/35">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="grid size-7 shrink-0 place-items-center rounded-full border border-border bg-muted/50 font-mono text-[11px] font-bold text-muted-foreground">
                      #{idx + 1}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-primary/20 bg-primary/10 px-2 py-0.5 font-mono text-xs font-bold text-primary shrink-0">
                      <Car className="size-3" /> {v.license_plate}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate font-medium text-foreground">{v.vehicle_label}</div>
                      <div className="truncate text-xs text-muted-foreground">{v.customer_name}</div>
                    </div>
                  </div>
                  <Badge tone="indigo">{v.visits} {tr("visits")}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section
          title={tr("Expiring Warranties (30 Days)")}
          description={tr("Active workmanship & parts coverages approaching expiration")}
          flush
          actions={
            <Link href="/warranty" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline khmer-safe">
              {tr("Warranty & Claims")} <ArrowRight className="size-3.5" />
            </Link>
          }
        >
          {(data.expiring_warranties ?? []).length === 0 ? (
            <div className="flex items-center gap-2 px-5 py-8 text-sm text-muted-foreground">
              <CheckCircle2 className="size-4 text-success" /> {tr("No warranties expiring in the next 30 days.")}
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {(data.expiring_warranties ?? []).map((w) => (
                <li key={w.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm hover:bg-muted/35">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-warning-soft text-warning">
                      <ShieldAlert className="size-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-bold text-foreground">{w.warranty_no}</div>
                      <div className="font-mono text-xs font-semibold text-primary">{w.license_plate}</div>
                    </div>
                  </div>
                  <Badge tone="amber" dot>{w.end_date}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </div>
  );
}
