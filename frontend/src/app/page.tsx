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
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, formatKHR, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Section, StatCard, Tooltip } from "@/components/ui";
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

  const load = useCallback(() => {
    apiFetch<DashboardSummary>(`/dashboard/summary?period=${period}`)
      .then(setData)
      .catch(() => setData(null));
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

  return (
    <>
      <Card className="relative mb-6 overflow-hidden border-primary/15 bg-gradient-to-br from-primary/[0.07] via-card to-gold/[0.06] p-6">
        <div aria-hidden className="pointer-events-none absolute -top-16 -right-16 size-56 rounded-full bg-primary/10 blur-3xl" />
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-sm text-muted-foreground khmer-safe">{tr(greetingKey())},</p>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground khmer-safe">
              {lang === "km" && user?.full_name_km ? user.full_name_km : user?.full_name_en}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <Badge tone="indigo">{lang === "km" && user?.role_name_km ? user.role_name_km : user?.role_name_en}</Badge>
              <span className="khmer-safe">
                · {tr("Phnom Penh HQ")} · FX <b className="font-medium text-foreground tabular-nums">$1 = ៛{Math.round(exchangeRate).toLocaleString()}</b>
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-border bg-card/80 p-0.5">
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
                    onClick={() => setPeriod(p)}
                    className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      period === p ? "bg-primary text-primary-foreground shadow-sm border border-primary" : "border border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    }`}
                  >
                    {p.toUpperCase()}
                  </button>
                </Tooltip>
              ))}
            </div>
            <Link href="/work-orders?create=1">
              <Button variant="outline" className="bg-card/80 khmer-safe">
                <FilePlus2 className="size-4" /> {tr("New work order")}
              </Button>
            </Link>
            <Link href="/workshop">
              <Button variant="outline" className="bg-card/80 khmer-safe">
                <Gauge className="size-4" /> {tr("Bay board")}
              </Button>
            </Link>
            <Link href="/appointments?create=1">
              <Button variant="outline" className="bg-card/80 khmer-safe">
                <Calendar className="size-4" /> {tr("Book slot")}
              </Button>
            </Link>
            <Button variant="ghost" onClick={load} aria-label="Refresh" tooltip={tr("Refresh dashboard metrics")} tooltipSide="bottom">
              <RefreshCw className="size-4" />
            </Button>
          </div>
        </div>
      </Card>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={tr("Active customers & fleet")}
          value={kpis.total_active_customers}
          subvalue={`${kpis.total_registered_vehicles} ${tr("Vehicles")}`}
          accent="emerald"
          icon={<Users className="size-4" />}
          footer={`${kpis.todays_appointments} ${lang === "km" ? "ការណាត់ជួបថ្ងៃនេះ" : "appointments today"}`}
        />
        <StatCard
          label={tr("Vehicles under repair")}
          value={kpis.vehicles_under_repair}
          subvalue={`${kpis.pending_work_orders} ${lang === "km" ? "រង់ចាំអនុម័ត" : "pending approval"}`}
          accent="gold"
          icon={<Wrench className="size-4" />}
          footer={`${kpis.completed_work_orders_mtd} ${lang === "km" ? "បានបញ្ចប់ប្រចាំខែ" : "completed MTD"}`}
        />
        {!data.role_scoped_restricted ? (
          <StatCard
            label={tr("MTD gross revenue")}
            value={formatUSD(kpis.mtd_revenue_usd)}
            subvalue={formatKHR(kpis.mtd_revenue_usd, exchangeRate)}
            accent="info"
            icon={<DollarSign className="size-4" />}
            footer={`${lang === "km" ? "បំណុលត្រូវទទួល" : "Outstanding AR"}: ${formatUSD(kpis.outstanding_receivables_usd)}`}
          />
        ) : (
          <StatCard
            label={tr("Completed jobs (MTD)")}
            value={kpis.completed_work_orders_mtd}
            subvalue={lang === "km" ? "លទ្ធផលរោងជាង" : "Shop-floor output"}
            accent="info"
            icon={<Wrench className="size-4" />}
          />
        )}
        <Link href="/spare-parts?low_stock=1" className="block">
          <StatCard
            label={tr("Low-stock alerts")}
            value={kpis.low_stock_alert_count}
            subvalue={tr("At or below min stock level")}
            accent={kpis.low_stock_alert_count > 0 ? "danger" : "success"}
            icon={<AlertTriangle className="size-4" />}
            footer={tr("Open reorder queue →")}
          />
        </Link>
      </section>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        {!data.role_scoped_restricted && (
          <Section
            title={tr("Revenue vs. operating expenses")}
            description={tr("12-month workshop trajectory · USD")}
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
        )}

        {!data.role_scoped_restricted && (
          <Section title={tr("Service vs. parts mix")} description={tr("Revenue share across invoiced lines")}>
            <Donut data={translatedMix} centre={formatUSD(totalMix)} sub={tr("billed")} />
          </Section>
        )}
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Section
          title={tr("Low-stock reorder queue")}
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
              {data.low_stock_alerts.map((item) => (
                <li key={item.spare_part_id} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-muted/40">
                  <Badge tone="rose">{item.sku}</Badge>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground khmer-safe">
                      {lang === "km" && item.name_km ? item.name_km : item.name_en}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">{item.category}</span>
                  </span>
                  <span className="text-right tabular-nums">
                    <span className="block font-semibold text-danger">
                      {item.stock_on_hand} {item.uom}
                    </span>
                    <span className="block text-[11px] text-muted-foreground">Min: {item.min_stock_level}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        {!data.role_scoped_restricted && (
          <Section
            title={tr("Recent transactions")}
            description={tr("Latest USD, KHR & KHQR payment receipts")}
            flush
            actions={
              <Link href="/payments" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline khmer-safe">
                {tr("All payments")} <ArrowRight className="size-3.5" />
              </Link>
            }
          >
            <ul className="divide-y divide-border">
              {data.recent_transactions.slice(0, 6).map((tx) => (
                <li key={tx.id} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-muted/40">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-primary">
                    <HandCoins className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-foreground font-mono text-xs">{tx.ref_no}</span>
                    <span className="block text-xs text-muted-foreground khmer-safe">
                      {ts(tx.method)} · {new Date(tx.paid_at).toLocaleDateString()}
                    </span>
                  </span>
                  <Badge tone="blue">{tx.currency}</Badge>
                  <span className="w-24 text-right font-semibold tabular-nums text-foreground">
                    {formatUSD(tx.amount_usd)}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Section
          title={tr("Top serviced vehicles")}
          description={tr("Most frequent workshop visits across the past year")}
          flush
          actions={
            <Link href="/vehicles" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline khmer-safe">
              {tr("Vehicles")} <ArrowRight className="size-3.5" />
            </Link>
          }
        >
          <ul className="divide-y divide-border">
            {(data.top_vehicles ?? []).map((v) => (
              <li key={v.vehicle_id} className="flex items-center justify-between px-5 py-2.5 text-sm hover:bg-muted/40">
                <div>
                  <span className="font-mono font-bold text-primary">{v.license_plate}</span>
                  <span className="ml-2 text-foreground">{v.vehicle_label}</span>
                  <div className="text-xs text-muted-foreground">{v.customer_name}</div>
                </div>
                <Badge tone="slate">{v.visits} visits</Badge>
              </li>
            ))}
          </ul>
        </Section>

        <Section
          title={tr("Expiring warranties & period summary")}
          description={
            !data.role_scoped_restricted && data.kpis.net_profit_usd !== undefined && data.kpis.net_profit_usd !== null
              ? `OpEx: ${formatUSD(data.kpis.period_expenses_usd ?? 0)} · Net Profit: ${formatUSD(data.kpis.net_profit_usd)}`
              : tr("Active warranties expiring within 30 days")
          }
          flush
          actions={
            <Link href="/warranty" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline khmer-safe">
              {tr("Warranty & Claims")} <ArrowRight className="size-3.5" />
            </Link>
          }
        >
          {(data.expiring_warranties ?? []).length === 0 ? (
            <div className="px-5 py-8 text-sm text-muted-foreground">{tr("No warranties expiring in the next 30 days.")}</div>
          ) : (
            <ul className="divide-y divide-border">
              {(data.expiring_warranties ?? []).map((w) => (
                <li key={w.id} className="flex items-center justify-between px-5 py-2.5 text-sm hover:bg-muted/40">
                  <div>
                    <span className="font-mono text-xs font-bold">{w.warranty_no}</span>
                    <span className="ml-2 font-mono text-primary font-semibold">{w.license_plate}</span>
                  </div>
                  <Badge tone="amber">{w.end_date}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
}
