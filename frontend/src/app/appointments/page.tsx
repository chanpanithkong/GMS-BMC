"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, Calendar as CalIcon, List, CheckCircle, XCircle, BellRing, Check, Grid3X3 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, statusTone, Th, usePagination } from "@/components/ui";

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

interface SlotSuggestion {
  start: string;
  end: string;
}

export default function AppointmentsPage() {
  const { t, tr, can } = useAuth();
  const router = useRouter();
  const [rows, setRows] = useState<AppointmentRow[]>([]);
  const pager = usePagination(rows);
  const [vehicles, setVehicles] = useState<VehicleOpt[]>([]);
  const [viewMode, setViewMode] = useState<"list" | "calendar" | "timegrid">("list");
  const [gridDate, setGridDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [statusFilter, setStatusFilter] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<SlotSuggestion[]>([]);
  const [infoMsg, setInfoMsg] = useState("");
  const [err, setErr] = useState("");
  const [draggedId, setDraggedId] = useState<string | null>(null);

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
    setSuggestions([]);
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
      try {
        const s = await apiFetch<SlotSuggestion[]>(
          `/appointments/suggestions?scheduled_start=${encodeURIComponent(new Date(form.scheduled_start).toISOString())}&vehicle_id=${veh.id}&bay_number=${encodeURIComponent(form.bay_number)}`
        );
        setSuggestions(s);
      } catch {
        // ignore
      }
    }
  };

  const handleConfirm = async (id: string) => {
    await apiFetch(`/appointments/${id}/confirm`, { method: "POST" });
    setInfoMsg(tr("Appointment confirmed & customer notification queued."));
    setTimeout(() => setInfoMsg(""), 3000);
    await load();
  };

  const handleReminder = async (id: string) => {
    await apiFetch(`/appointments/${id}/reminder`, { method: "POST" });
    setInfoMsg(tr("Reminder queued to customer."));
    setTimeout(() => setInfoMsg(""), 3000);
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
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant={viewMode === "list" ? "primary" : "outline"} tooltip={tr("Tabular appointment list")} onClick={() => setViewMode("list")}>
              <List className="h-3.5 w-3.5" /> {tr("List")}
            </Button>
            <Button size="sm" variant={viewMode === "calendar" ? "primary" : "outline"} tooltip={tr("Drag-and-drop by service bay")} onClick={() => setViewMode("calendar")}>
              <CalIcon className="h-3.5 w-3.5" /> {tr("Bay Board")}
            </Button>
            <Button size="sm" variant={viewMode === "timegrid" ? "primary" : "outline"} tooltip={tr("Hourly bay schedule (08:00–18:00)")} onClick={() => setViewMode("timegrid")}>
              <Grid3X3 className="h-3.5 w-3.5" /> {tr("Time Grid")}
            </Button>
            {can("appointments", "create") && (
              <Button variant="secondary" onClick={() => { setErr(""); setSuggestions([]); setCreateOpen(true); }}>
                <Plus className="h-4 w-4" /> {tr("Book Appointment")}
              </Button>
            )}
          </div>
        }
      />

      {infoMsg && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-700">{infoMsg}</div>}
      {err && !createOpen && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">{err}</div>}

      <Card className="p-4">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Select className="w-52" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">{tr("All Statuses")}</option>
            {["SCHEDULED", "CONFIRMED", "CHECKED_IN", "COMPLETED", "CANCELLED"].map((s) => (
              <option key={s} value={s}>{tr(s)}</option>
            ))}
          </Select>
          {viewMode === "timegrid" && (
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground">{tr("Workshop Date")}:</span>
              <Input type="date" className="w-40" value={gridDate} onChange={(e) => setGridDate(e.target.value)} />
            </div>
          )}
        </div>

        {viewMode === "timegrid" ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                  <th className="w-20 p-2 text-left font-semibold">{tr("Hour")}</th>
                  {["BAY-01", "BAY-02", "BAY-03", "BAY-04", "BAY-05", "BAY-06"].map((bay) => (
                    <th key={bay} className="p-2 text-center font-mono font-bold text-primary">{bay}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {[8, 9, 10, 11, 12, 13, 14, 15, 16, 17].map((hr) => {
                  const slotLabel = `${String(hr).padStart(2, "0")}:00`;
                  return (
                    <tr key={hr} className="hover:bg-muted/20">
                      <td className="p-2 font-mono font-semibold text-muted-foreground">{slotLabel}</td>
                      {["BAY-01", "BAY-02", "BAY-03", "BAY-04", "BAY-05", "BAY-06"].map((bay) => {
                        const cellRows = rows.filter((a) => {
                          if ((a.bay_number || "BAY-01") !== bay) return false;
                          const st = new Date(a.scheduled_start);
                          const stDate = `${st.getFullYear()}-${String(st.getMonth() + 1).padStart(2, "0")}-${String(st.getDate()).padStart(2, "0")}`;
                          return stDate === gridDate && st.getHours() === hr;
                        });
                        return (
                          <td
                            key={bay}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={async () => {
                              if (!draggedId || !can("appointments", "update")) return;
                              const apt = rows.find((x) => x.id === draggedId);
                              setDraggedId(null);
                              if (!apt) return;
                              setErr("");
                              const oldStart = new Date(apt.scheduled_start).getTime();
                              const oldEnd = new Date(apt.scheduled_end).getTime();
                              const durMs = oldEnd > oldStart ? oldEnd - oldStart : 3600 * 1000;
                              const [yy, mm, dd] = gridDate.split("-").map(Number);
                              const nextStart = new Date(yy, (mm || 1) - 1, dd || 1, hr, 0, 0, 0);
                              const nextEnd = new Date(nextStart.getTime() + durMs);
                              try {
                                await apiFetch(`/appointments/${apt.id}`, {
                                  method: "PATCH",
                                  body: JSON.stringify({
                                    bay_number: bay,
                                    scheduled_start: nextStart.toISOString(),
                                    scheduled_end: nextEnd.toISOString(),
                                  }),
                                });
                                setInfoMsg(`Rescheduled ${apt.appointment_no} → ${bay} @ ${gridDate} ${slotLabel}`);
                                setTimeout(() => setInfoMsg(""), 3000);
                                await load();
                              } catch (ex: unknown) {
                                setErr(ex instanceof Error ? ex.message : "Slot conflict on reschedule");
                              }
                            }}
                            className="align-top border-l border-border/60 p-1.5 min-h-[54px] bg-card/40 hover:bg-accent/30 transition-colors"
                          >
                            {cellRows.map((a) => (
                              <div
                                key={a.id}
                                draggable={can("appointments", "update")}
                                onDragStart={() => setDraggedId(a.id)}
                                className="mb-1 rounded-md border border-blue-200 bg-blue-50/90 p-1.5 text-[11px] text-slate-900 cursor-grab active:cursor-grabbing dark:border-blue-800 dark:bg-blue-950/60 dark:text-slate-100"
                              >
                                <div className="flex items-center justify-between gap-1 font-mono font-bold">
                                  <span>{a.license_plate}</span>
                                  <span className="text-[9px] opacity-75">{a.appointment_no}</span>
                                </div>
                                <div className="truncate text-[10px] opacity-80">{a.customer_name}</div>
                              </div>
                            ))}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : viewMode === "calendar" ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {["BAY-01", "BAY-02", "BAY-03", "BAY-04", "BAY-05", "BAY-06"].map((bay) => {
              const bayRows = rows.filter((a) => (a.bay_number || "BAY-01") === bay);
              return (
                <div
                  key={bay}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={async () => {
                    if (!draggedId || !can("appointments", "update")) return;
                    const id = draggedId;
                    setDraggedId(null);
                    await apiFetch(`/appointments/${id}`, { method: "PATCH", body: JSON.stringify({ bay_number: bay }) });
                    setInfoMsg(`Moved appointment to ${bay}`);
                    setTimeout(() => setInfoMsg(""), 2500);
                    await load();
                  }}
                  className="rounded-xl border border-border bg-muted/30 p-3 space-y-2.5 min-h-[160px]"
                >
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="font-mono text-primary">{bay}</span>
                    <Badge tone="slate">{bayRows.length}</Badge>
                  </div>
                  {bayRows.map((a) => (
                    <div
                      key={a.id}
                      draggable={can("appointments", "update")}
                      onDragStart={() => setDraggedId(a.id)}
                      className="cursor-grab active:cursor-grabbing"
                    >
                      <Card className="p-3 border-l-4 border-l-blue-600 space-y-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono text-[11px] font-bold">{a.appointment_no}</span>
                          <Badge tone={statusTone(a.status)}>{a.status}</Badge>
                        </div>
                        <div className="text-xs font-semibold text-foreground">{a.license_plate}</div>
                        <div className="text-[11px] text-muted-foreground truncate">{a.customer_name}</div>
                        <div className="text-[11px] font-medium text-blue-700">
                          {new Date(a.scheduled_start).toLocaleString()}
                        </div>
                      </Card>
                    </div>
                  ))}
                  {bayRows.length === 0 && <div className="py-4 text-center text-[11px] text-muted-foreground">{tr("Open")}</div>}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                  <Th sortKey="appointment_no" pager={pager}>{tr("Apt #")}</Th>
                  <Th sortKey="scheduled_start" pager={pager}>{tr("Scheduled Time")}</Th>
                  <Th sortKey="license_plate" pager={pager}>{tr("Vehicle")}</Th>
                  <Th sortKey="customer_name" pager={pager}>{tr("Customer")}</Th>
                  <Th sortKey="bay_number" pager={pager}>{tr("Bay")}</Th>
                  <Th sortKey="status" pager={pager}>{tr("Status")}</Th>
                  <Th align="right">{tr("Actions")}</Th>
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
                          {a.status === "SCHEDULED" && (
                            <Button size="sm" variant="outline" onClick={() => handleConfirm(a.id)}>
                              <Check className="h-3.5 w-3.5 text-emerald-600" /> {tr("Confirm")}
                            </Button>
                          )}
                          <Button size="sm" variant="outline" tooltip={tr("Send Reminder")} onClick={() => handleReminder(a.id)}>
                            <BellRing className="h-3.5 w-3.5" />
                          </Button>
                          <Button size="sm" variant="outline" tooltip={tr("Check in & open MPVI sheet")} onClick={() => handleCheckIn(a.id, "INSPECTION")}>
                            <CheckCircle className="h-3.5 w-3.5" /> {tr("Check-In MPVI")}
                          </Button>
                          <Button size="sm" variant="secondary" tooltip={tr("Check in directly to Work Order")} onClick={() => handleCheckIn(a.id, "WORK_ORDER")}>
                            {tr("Create WO")}
                          </Button>
                          <Button size="sm" variant="outline" tooltip={tr("Mark customer as no-show")} onClick={() => handleNoShow(a.id)}>
                            {tr("No Show")}
                          </Button>
                          <Button size="sm" variant="ghost" tooltip={tr("Cancel Appointment")} onClick={() => handleCancel(a.id)}>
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
            <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Vehicle*")}</label>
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
          {suggestions.length > 0 && (
            <div className="rounded-lg border border-border bg-muted/30 p-2.5 text-xs space-y-1.5">
              <div className="font-semibold text-foreground">{tr("Available Slot Suggestions:")}</div>
              <div className="flex flex-wrap gap-1.5">
                {suggestions.map((s, idx) => (
                  <Button
                    key={idx}
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setForm({
                        ...form,
                        scheduled_start: s.start.slice(0, 16),
                        scheduled_end: s.end.slice(0, 16),
                      });
                      setErr("");
                      setSuggestions([]);
                    }}
                  >
                    {new Date(s.start).toLocaleString()}
                  </Button>
                ))}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Confirm Booking</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
