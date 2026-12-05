"use client";

import React, { useCallback, useEffect, useState } from "react";
import { BellRing, CalendarPlus, ArrowLeft, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, statusTone, Th, usePagination } from "@/components/ui";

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

interface VehicleOpt {
  id: string;
  license_plate: string;
  make: string;
  model: string;
  current_odometer_km: number;
}

export default function MaintenanceRemindersPage() {
  const { tr, can } = useAuth();
  const router = useRouter();
  const [rows, setRows] = useState<MaintenanceRow[]>([]);
  const [vehicles, setVehicles] = useState<VehicleOpt[]>([]);
  const [dueOnly, setDueOnly] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const defaultDue = new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const [addForm, setAddForm] = useState({
    vehicle_id: "",
    service_name: "Engine Oil & Filter Change",
    interval_km: "5000",
    interval_months: "6",
    due_date: defaultDue,
    due_mileage_km: "50000",
  });
  const pager = usePagination(rows);

  const load = useCallback(async () => {
    const [scheds, vehs] = await Promise.all([
      apiFetch<MaintenanceRow[]>(`/maintenance-schedules?due_only=${dueOnly}`),
      apiFetch<VehicleOpt[]>("/vehicles"),
    ]);
    setRows(scheds);
    setVehicles(vehs);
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

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch("/maintenance-schedules", {
      method: "POST",
      body: JSON.stringify({
        vehicle_id: addForm.vehicle_id,
        service_name: addForm.service_name,
        interval_km: Number(addForm.interval_km),
        interval_months: Number(addForm.interval_months),
        due_date: addForm.due_date,
        due_mileage_km: Number(addForm.due_mileage_km),
      }),
    });
    setAddOpen(false);
    await load();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={tr("Maintenance Reminders")}
        subtitle="Automated interval tracking, customer reminders & 1-click appointment re-booking (BR-WAR-03)"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/warranty">
              <Button variant="outline"><ArrowLeft className="h-4 w-4" /> {tr("Warranty & Claims")}</Button>
            </Link>
            <Button size="sm" variant={dueOnly ? "primary" : "outline"} onClick={() => setDueOnly((v) => !v)}>
              {dueOnly ? tr("Showing Due Only") : tr("Show Due Only")}
            </Button>
            {can("warranty", "create") && (
              <Button variant="secondary" onClick={() => setAddOpen(true)}>
                <Plus className="h-4 w-4" /> {tr("Add Schedule")}
              </Button>
            )}
          </div>
        }
      />

      <Card className="p-4">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <Th sortKey="license_plate" pager={pager}>{tr("Vehicle")}</Th>
                <Th sortKey="customer_name" pager={pager}>{tr("Customer")}</Th>
                <Th sortKey="service_name" pager={pager}>{tr("Service Due")}</Th>
                <Th sortKey="due_date" pager={pager}>{tr("Due Date / Mileage")}</Th>
                <Th sortKey="status" pager={pager}>{tr("Status")}</Th>
                <Th align="right">{tr("Actions")}</Th>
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

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title={tr("Add Schedule")}>
        <form onSubmit={handleAdd} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Vehicle")}*</label>
            <Select
              value={addForm.vehicle_id}
              onChange={(e) => {
                const v = vehicles.find((x) => x.id === e.target.value);
                setAddForm({
                  ...addForm,
                  vehicle_id: e.target.value,
                  due_mileage_km: v ? String(v.current_odometer_km + Number(addForm.interval_km || 5000)) : addForm.due_mileage_km,
                });
              }}
              required
            >
              <option value="">Select Vehicle...</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.license_plate} — {v.make} {v.model} ({v.current_odometer_km.toLocaleString()} km)
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Service Due")}*</label>
            <Input value={addForm.service_name} onChange={(e) => setAddForm({ ...addForm, service_name: e.target.value })} required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Due Date*")}</label>
              <Input type="date" value={addForm.due_date} onChange={(e) => setAddForm({ ...addForm, due_date: e.target.value })} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Due Mileage (km)*")}</label>
              <Input type="number" value={addForm.due_mileage_km} onChange={(e) => setAddForm({ ...addForm, due_mileage_km: e.target.value })} required />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="secondary">{tr("Add Schedule")}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
