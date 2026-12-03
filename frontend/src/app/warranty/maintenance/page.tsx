"use client";

import React, { useCallback, useEffect, useState } from "react";
import { BellRing, CalendarPlus, ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api";
import { Badge, Button, Card, PageHeader, PaginationBar, statusTone, usePagination } from "@/components/ui";

interface MaintenanceRow {
  id: string;
  license_plate: string;
  vehicle_label: string;
  current_odometer_km: number;
  customer_name: string;
  customer_phone: string;
  service_name: string;
  due_date: string;
  due_mileage_km: number;
  status: string;
  last_notified_at?: string | null;
}

export default function MaintenanceRemindersPage() {
  const { tr } = useAuth();
  const router = useRouter();
  const [rows, setRows] = useState<MaintenanceRow[]>([]);
  const [dueOnly, setDueOnly] = useState(false);
  const pager = usePagination(rows);

  const load = useCallback(async () => {
    setRows(await apiFetch<MaintenanceRow[]>(`/maintenance-schedules?due_only=${dueOnly}`));
  }, [dueOnly]);

  useEffect(() => {
    load();
  }, [load]);

  const sendReminder = async (id: string) => {
    await apiFetch(`/maintenance-schedules/${id}/notify`, { method: "POST" });
    await load();
  };

  const bookAppointment = async (id: string) => {
    const start = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    await apiFetch(`/maintenance-schedules/${id}/book`, {
      method: "POST",
      body: JSON.stringify({ scheduled_start: start, bay_number: "BAY-02" }),
    });
    router.push("/appointments");
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={tr("Maintenance Reminders")}
        subtitle="Automated interval tracking, customer reminders & 1-click appointment re-booking (BR-WAR-03)"
        action={
          <div className="flex items-center gap-2">
            <Link href="/warranty">
              <Button variant="outline"><ArrowLeft className="h-4 w-4" /> {tr("Warranty & Claims")}</Button>
            </Link>
            <Button size="sm" variant={dueOnly ? "primary" : "outline"} onClick={() => setDueOnly((v) => !v)}>
              {dueOnly ? tr("Showing Due Only") : tr("Show Due Only")}
            </Button>
          </div>
        }
      />

      <Card className="p-4">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <th className="py-3 px-2">{tr("Vehicle")}</th>
                <th className="py-3 px-2">{tr("Customer")}</th>
                <th className="py-3 px-2">{tr("Service Due")}</th>
                <th className="py-3 px-2">{tr("Due Date / Mileage")}</th>
                <th className="py-3 px-2">{tr("Status")}</th>
                <th className="py-3 px-2 text-right">{tr("Actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pager.pagedItems.map((m) => (
                <tr key={m.id} className="hover:bg-muted/40">
                  <td className="py-3 px-2">
                    <div className="font-mono font-bold text-primary">{m.license_plate}</div>
                    <div className="text-xs text-muted-foreground">{m.vehicle_label} ({m.current_odometer_km.toLocaleString()} km)</div>
                  </td>
                  <td className="py-3 px-2">
                    <div>{m.customer_name}</div>
                    <div className="text-xs font-mono text-muted-foreground">{m.customer_phone}</div>
                  </td>
                  <td className="py-3 px-2 font-medium">{m.service_name}</td>
                  <td className="py-3 px-2 text-xs font-mono">{m.due_date} · {m.due_mileage_km.toLocaleString()} km</td>
                  <td className="py-3 px-2"><Badge tone={statusTone(m.status)}>{m.status}</Badge></td>
                  <td className="py-3 px-2 text-right space-x-1.5">
                    {["UPCOMING", "DUE"].includes(m.status) && (
                      <Button size="sm" variant="outline" onClick={() => sendReminder(m.id)}>
                        <BellRing className="h-3.5 w-3.5" /> {tr("Remind")}
                      </Button>
                    )}
                    {["UPCOMING", "DUE", "NOTIFIED"].includes(m.status) && (
                      <Button size="sm" variant="secondary" onClick={() => bookAppointment(m.id)}>
                        <CalendarPlus className="h-3.5 w-3.5" /> {tr("Book")}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PaginationBar page={pager.page} totalPages={pager.totalPages} totalItems={pager.totalItems} pageSize={pager.pageSize} onPageChange={pager.setPage} onPageSizeChange={pager.setPageSize} />
      </Card>
    </div>
  );
}
