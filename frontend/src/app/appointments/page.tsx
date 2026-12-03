"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, Calendar as CalIcon, List, CheckCircle, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, statusTone, usePagination } from "@/components/ui";

interface AppointmentRow {
  id: string;
  appointment_no: string;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  vehicle_id: string;
  license_plate: string;
  vehicle_label: string;
  bay_number?: string;
  scheduled_start: string;
  scheduled_end: string;
  notes?: string;
  status: string;
}

interface VehicleOpt {
  id: string;
  customer_id: string;
  license_plate: string;
  make: string;
  model: string;
  owner_name_en: string;
}

export default function AppointmentsPage() {
  const { t, tr, can } = useAuth();
  const router = useRouter();
  const [rows, setRows] = useState<AppointmentRow[]>([]);
  const pager = usePagination(rows);
  const [vehicles, setVehicles] = useState<VehicleOpt[]>([]);
  const [viewMode, setViewMode] = useState<"list" | "calendar">("list");
  const [statusFilter, setStatusFilter] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [err, setErr] = useState("");

  const nowIso = new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 16);
  const endIso = new Date(Date.now() + 7200 * 1000).toISOString().slice(0, 16);
  const [form, setForm] = useState({
    vehicle_id: "",
    bay_number: "BAY-01",
    scheduled_start: nowIso,
    scheduled_end: endIso,
    notes: "",
  });

  const load = useCallback(async () => {
    const [apts, vehs] = await Promise.all([
      apiFetch<AppointmentRow[]>(`/appointments${statusFilter ? `?status=${statusFilter}` : ""}`),
      apiFetch<VehicleOpt[]>("/vehicles"),
    ]);
    setRows(apts);
    setVehicles(vehs);
  }, [statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    const veh = vehicles.find((v) => v.id === form.vehicle_id);
    if (!veh) return;
    try {
      await apiFetch("/appointments", {
        method: "POST",
        body: JSON.stringify({
          customer_id: veh.customer_id,
          vehicle_id: veh.id,
          bay_number: form.bay_number,
          scheduled_start: new Date(form.scheduled_start).toISOString(),
          scheduled_end: new Date(form.scheduled_end).toISOString(),
          notes: form.notes,
        }),
      });
      setCreateOpen(false);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Booking failed");
    }
  };

  const handleCheckIn = async (id: string, target: "INSPECTION" | "WORK_ORDER") => {
    await apiFetch(`/appointments/${id}/check-in`, {
      method: "POST",
      body: JSON.stringify({ target_type: target }),
    });
    router.push(target === "INSPECTION" ? "/inspections" : "/work-orders");
  };

  const handleCancel = async (id: string) => {
    const reason = window.prompt("Enter cancellation reason (min 5 chars):");
    if (!reason || reason.trim().length < 5) return;
    await apiFetch(`/appointments/${id}/cancel`, {
      method: "POST",
      body: JSON.stringify({ cancellation_reason: reason }),
    });
    await load();
  };

  const handleNoShow = async (id: string) => {
    await apiFetch(`/appointments/${id}/noshow`, { method: "POST" });
    await load();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.appointments}
        subtitle="Service advisor bay calendar, conflict prevention & 1-click check-in"
        action={
          <div className="flex items-center gap-2">
            <Button size="sm" variant={viewMode === "list" ? "primary" : "outline"} onClick={() => setViewMode("list")}>
              <List className="h-3.5 w-3.5" /> {tr("List")}
            </Button>
            <Button size="sm" variant={viewMode === "calendar" ? "primary" : "outline"} onClick={() => setViewMode("calendar")}>
              <CalIcon className="h-3.5 w-3.5" /> {tr("Bay Board")}
            </Button>
            {can("appointments", "create") && (
              <Button variant="secondary" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" /> {tr("Book Appointment")}
              </Button>
            )}
          </div>
        }
      />

      <Card className="p-4">
        <div className="mb-4 flex items-center gap-3">
          <Select className="w-52" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">{tr("All Statuses")}</option>
            {["SCHEDULED", "CONFIRMED", "CHECKED_IN", "COMPLETED", "CANCELLED"].map((s) => (
              <option key={s} value={s}>{tr(s)}</option>
            ))}
          </Select>
        </div>

        {viewMode === "calendar" ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {rows.map((a) => (
              <Card key={a.id} className="p-4 border-l-4 border-l-blue-600">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold">{a.appointment_no}</span>
                  <Badge tone={statusTone(a.status)}>{a.status}</Badge>
                </div>
                <div className="mt-2 font-semibold text-foreground">{a.license_plate} — {a.vehicle_label}</div>
                <div className="text-xs text-muted-foreground">{a.customer_name} ({a.bay_number || "Any Bay"})</div>
                <div className="mt-2 text-xs font-medium text-blue-700">
                  {new Date(a.scheduled_start).toLocaleString()}
                </div>
              </Card>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                  <th className="py-3 px-2">{tr("Apt #")}</th>
                  <th className="py-3 px-2">{tr("Scheduled Time")}</th>
                  <th className="py-3 px-2">{tr("Vehicle")}</th>
                  <th className="py-3 px-2">{tr("Customer")}</th>
                  <th className="py-3 px-2">{tr("Bay")}</th>
                  <th className="py-3 px-2">{tr("Status")}</th>
                  <th className="py-3 px-2 text-right">{tr("Actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pager.pagedItems.map((a) => (
                  <tr key={a.id} className="hover:bg-muted/40">
                    <td className="py-3 px-2 font-mono text-xs font-semibold">{a.appointment_no}</td>
                    <td className="py-3 px-2 text-xs">{new Date(a.scheduled_start).toLocaleString()}</td>
                    <td className="py-3 px-2">
                      <span className="font-mono font-bold text-blue-700">{a.license_plate}</span>
                      <div className="text-xs text-muted-foreground">{a.vehicle_label}</div>
                    </td>
                    <td className="py-3 px-2">{a.customer_name}</td>
                    <td className="py-3 px-2 font-mono text-xs">{a.bay_number || "-"}</td>
                    <td className="py-3 px-2"><Badge tone={statusTone(a.status)}>{a.status}</Badge></td>
                    <td className="py-3 px-2 text-right space-x-1">
                      {["SCHEDULED", "CONFIRMED"].includes(a.status) && can("appointments", "update") && (
                        <>
                          <Button size="sm" variant="outline" onClick={() => handleCheckIn(a.id, "INSPECTION")}>
                            <CheckCircle className="h-3.5 w-3.5" /> {tr("Check-In MPVI")}
                          </Button>
                          <Button size="sm" variant="secondary" onClick={() => handleCheckIn(a.id, "WORK_ORDER")}>
                            {tr("Create WO")}
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => handleNoShow(a.id)}>
                            {tr("No Show")}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => handleCancel(a.id)}>
                            <XCircle className="h-3.5 w-3.5 text-rose-600" />
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {viewMode === "list" && (
          <PaginationBar
            page={pager.page}
            totalPages={pager.totalPages}
            totalItems={pager.totalItems}
            pageSize={pager.pageSize}
            onPageChange={pager.setPage}
            onPageSizeChange={pager.setPageSize}
          />
        )}
      </Card>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Book Service Appointment">
        <form onSubmit={handleCreate} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">Vehicle*</label>
            <Select value={form.vehicle_id} onChange={(e) => setForm({ ...form, vehicle_id: e.target.value })} required>
              <option value="">Select Registered Vehicle...</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.license_plate} — {v.make} {v.model} ({v.owner_name_en})
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Service Bay</label>
              <Select value={form.bay_number} onChange={(e) => setForm({ ...form, bay_number: e.target.value })}>
                {["BAY-01", "BAY-02", "BAY-03", "BAY-04", "BAY-05", "BAY-06"].map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Start Time*</label>
              <Input type="datetime-local" value={form.scheduled_start} onChange={(e) => setForm({ ...form, scheduled_start: e.target.value })} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">End Time*</label>
              <Input type="datetime-local" value={form.scheduled_end} onChange={(e) => setForm({ ...form, scheduled_end: e.target.value })} required />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">Requested Services / Notes</label>
            <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="10,000km maintenance & AC check" />
          </div>
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Confirm Booking</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
