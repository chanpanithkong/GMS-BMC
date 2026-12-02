"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Users,
  Car,
  Wrench,
  DollarSign,
  AlertTriangle,
  Calendar,
  ArrowRight,
  CheckCircle2,
} from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
} from "recharts";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, formatKHR, formatUSD } from "@/lib/api";
import { Badge, Button, Card, PageHeader } from "@/components/ui";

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
    low_stock_alert_count: number;
    exchange_rate_khr: number;
  };
  revenue_chart: { month: string; revenue: number; expense: number }[];
  category_mix: { name: string; value: number }[];
  low_stock_alerts: {
    spare_part_id: string;
    sku: string;
    name_en: string;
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

const COLORS = ["#2563eb", "#10b981", "#f59e0b"];

export default function DashboardPage() {
  const { t, exchangeRate } = useAuth();
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [period, setPeriod] = useState("mtd");

  useEffect(() => {
    apiFetch<DashboardSummary>(`/dashboard/summary?period=${period}`)
      .then(setData)
      .catch(() => setData(null));
  }, [period]);

  if (!data) {
    return (
      <div className="space-y-4">
        <PageHeader title={t.nav.dashboard} subtitle="Loading workshop metrics..." />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <Card key={i} className="h-28 animate-pulse bg-slate-100" ><div /></Card>
          ))}
        </div>
      </div>
    );
  }

  const { kpis } = data;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t.nav.dashboard}
        subtitle={`Real-time workshop operations, inventory alerts & USD/KHR financials ($1 = ៛${Math.round(exchangeRate).toLocaleString()})`}
        action={
          <div className="flex items-center gap-2">
            {["today", "7d", "mtd", "ytd"].map((p) => (
              <Button
                key={p}
                size="sm"
                variant={period === p ? "primary" : "outline"}
                onClick={() => setPeriod(p)}
              >
                {p.toUpperCase()}
              </Button>
            ))}
          </div>
        }
      />

      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase text-slate-500">Active Customers / Vehicles</span>
            <Users className="h-5 w-5 text-blue-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900">{kpis.total_active_customers}</span>
            <span className="text-sm text-slate-500">/ {kpis.total_registered_vehicles} vehicles</span>
          </div>
          <div className="mt-2 flex items-center gap-1 text-xs text-slate-500">
            <Calendar className="h-3.5 w-3.5" />
            <span>{kpis.todays_appointments} appointments today</span>
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase text-slate-500">Workshop Status</span>
            <Wrench className="h-5 w-5 text-amber-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900">{kpis.vehicles_under_repair}</span>
            <span className="text-sm text-slate-500">under repair</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
            <span>{kpis.pending_work_orders} pending</span>
            <span className="text-emerald-700 font-medium">{kpis.completed_work_orders_mtd} done MTD</span>
          </div>
        </Card>

        {!data.role_scoped_restricted ? (
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase text-slate-500">MTD Gross Revenue</span>
              <DollarSign className="h-5 w-5 text-emerald-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">{formatUSD(kpis.mtd_revenue_usd)}</div>
            <div className="mt-1 text-xs font-medium text-emerald-700">
              {formatKHR(kpis.mtd_revenue_usd, exchangeRate)} · AR: {formatUSD(kpis.outstanding_receivables_usd)}
            </div>
          </Card>
        ) : (
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase text-slate-500">My Shop Floor</span>
              <Car className="h-5 w-5 text-blue-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">{kpis.completed_work_orders_mtd} Jobs</div>
            <div className="mt-1 text-xs text-slate-500">Completed this month</div>
          </Card>
        )}

        <Link href="/spare-parts?low_stock=1">
          <Card className="p-5 transition hover:border-amber-300">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase text-slate-500">Low-Stock Alerts</span>
              <AlertTriangle className="h-5 w-5 text-rose-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-rose-600">{kpis.low_stock_alert_count}</div>
            <div className="mt-2 flex items-center gap-1 text-xs font-medium text-blue-600">
              <span>Inspect reorder queue</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </div>
          </Card>
        </Link>
      </div>

      {/* Charts */}
      {!data.role_scoped_restricted && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Card className="p-5 lg:col-span-2">
            <h2 className="mb-4 text-sm font-semibold text-slate-900">Revenue vs. Operational Expenses (USD)</h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.revenue_chart}>
                  <XAxis dataKey="month" fontSize={12} />
                  <YAxis fontSize={12} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="revenue" name="Revenue ($)" fill="#2563eb" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="expense" name="Expenses ($)" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card className="p-5">
            <h2 className="mb-4 text-sm font-semibold text-slate-900">Service Labor vs. Spare Parts Mix</h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={data.category_mix} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={80} label>
                    {data.category_mix.map((_, idx) => (
                      <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </div>
      )}

      {/* Action Feeds */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Low-Stock Reorder Queue</h2>
            <Link href="/purchasing" className="text-xs font-medium text-blue-600 hover:underline">
              Open Purchasing →
            </Link>
          </div>
          {data.low_stock_alerts.length === 0 ? (
            <div className="flex items-center gap-2 py-6 text-sm text-emerald-700">
              <CheckCircle2 className="h-4 w-4" /> All spare parts are above minimum reorder thresholds.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2">SKU</th>
                    <th className="py-2">Part Name</th>
                    <th className="py-2">Stock</th>
                    <th className="py-2">Min</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.low_stock_alerts.map((item) => (
                    <tr key={item.spare_part_id}>
                      <td className="py-2 font-mono font-medium">{item.sku}</td>
                      <td className="py-2">{item.name_en}</td>
                      <td className="py-2 font-semibold text-rose-600">
                        {item.stock_on_hand} {item.uom}
                      </td>
                      <td className="py-2 text-slate-500">{item.min_stock_level}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {!data.role_scoped_restricted && (
          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Recent Payment Receipts</h2>
              <Link href="/payments" className="text-xs font-medium text-blue-600 hover:underline">
                View All →
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2">Receipt #</th>
                    <th className="py-2">Method</th>
                    <th className="py-2">USD Equiv</th>
                    <th className="py-2">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.recent_transactions.map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-2 font-mono font-medium">{tx.ref_no}</td>
                      <td className="py-2">
                        <Badge tone="blue">{tx.method}</Badge>
                      </td>
                      <td className="py-2 font-semibold">{formatUSD(tx.amount_usd)}</td>
                      <td className="py-2 text-slate-500">{new Date(tx.paid_at).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
