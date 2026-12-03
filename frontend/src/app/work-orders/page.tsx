"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, Search, Wrench, CheckCircle2, XCircle, Receipt, PackageCheck, FileDown, ExternalLink, ShieldAlert, MessageSquare } from "lucide-react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, downloadFile, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, statusTone, usePagination } from "@/components/ui";

interface WOEvent {
  id: string;
  actor_name: string;
  event_type: string;
  message: string;
  is_customer_visible: boolean;
  created_at: string;
}

interface WODetail {
  id: string;
  wo_number: string;
  customer_name: string;
  license_plate: string;
  vehicle_label: string;
  bay_number?: string;
  priority: string;
  odometer_in_km: number;
  customer_complaints: string;
  status: string;
  is_financially_locked: boolean;
  credit_authorized?: boolean;
  progress_token?: string | null;
  qc_passed_by?: string | null;
  total_usd: number;
  services: {
    id: string;
    description_en: string;
    estimated_hours: number;
    unit_price_usd: number;
    task_status: string;
    is_supplemental: boolean;
    supplemental_approved: boolean;
  }[];
  parts: {
    id: string;
    spare_part_id: string;
    description_en: string;
    requested_qty: number;
    issued_qty: number;
    unit_price_usd: number;
    is_supplemental: boolean;
    supplemental_approved: boolean;
  }[];
}

interface VehicleOpt {
  id: string;
  customer_id: string;
  license_plate: string;
  make: string;
  model: string;
}
interface ServiceOpt {
  id: string;
  service_code: string;
  name_en: string;
  standard_price_usd: number;
  estimated_hours: number;
}
interface PartOpt {
  id: string;
  sku: string;
  name_en: string;
  selling_price_usd: number;
}

const WO_STATUSES = [
  "ALL",
  "DRAFT",
  "PENDING_APPROVAL",
  "APPROVED",
  "WAITING_FOR_PARTS",
  "IN_PROGRESS",
  "ON_HOLD",
  "COMPLETED",
  "QUALITY_INSPECTION",
  "READY_FOR_PICKUP",
  "DELIVERED",
  "CANCELLED",
];

export default function WorkOrdersPage() {
  const { t, tr, can } = useAuth();
  const router = useRouter();
  const [rows, setRows] = useState<WODetail[]>([]);
  const pager = usePagination(rows);
  const [vehicles, setVehicles] = useState<VehicleOpt[]>([]);
  const [services, setServices] = useState<ServiceOpt[]>([]);
  const [parts, setParts] = useState<PartOpt[]>([]);
  const [statusTab, setStatusTab] = useState("ALL");
  const [q, setQ] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [selected, setSelected] = useState<WODetail | null>(null);
  const [events, setEvents] = useState<WOEvent[]>([]);
  const [eventType, setEventType] = useState("NOTE");
  const [eventMsg, setEventMsg] = useState("");
  const [eventVisible, setEventVisible] = useState(true);
  const [addSrvId, setAddSrvId] = useState("");
  const [addPtId, setAddPtId] = useState("");
  const [addPtQty, setAddPtQty] = useState("1");
  const [err, setErr] = useState("");

  const [form, setForm] = useState({
    vehicle_id: "",
    bay_number: "BAY-01",
    priority: "NORMAL",
    customer_complaints: "",
    service_id: "",
    part_id: "",
    part_qty: "1",
  });

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (statusTab !== "ALL") params.set("status", statusTab);
    if (q) params.set("q", q);
    const [wos, vehs, srvs, pts] = await Promise.all([
      apiFetch<WODetail[]>(`/work-orders?${params.toString()}`),
      apiFetch<VehicleOpt[]>("/vehicles"),
      apiFetch<ServiceOpt[]>("/services"),
      apiFetch<PartOpt[]>("/spare-parts"),
    ]);
    setRows(wos);
    setVehicles(vehs);
    setServices(srvs);
    setParts(pts);
    if (selected) {
      const updated = wos.find((x) => x.id === selected.id);
      if (updated) setSelected(updated);
    }
  }, [statusTab, q, selected?.id]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    const veh = vehicles.find((v) => v.id === form.vehicle_id);
    if (!veh) return;
    const srv = services.find((s) => s.id === form.service_id);
    const pt = parts.find((p) => p.id === form.part_id);
    try {
      await apiFetch("/work-orders", {
        method: "POST",
        body: JSON.stringify({
          customer_id: veh.customer_id,
          vehicle_id: veh.id,
          bay_number: form.bay_number,
          priority: form.priority,
          customer_complaints: form.customer_complaints,
          services: srv
            ? [
                {
                  service_id: srv.id,
                  description_en: srv.name_en,
                  estimated_hours: srv.estimated_hours,
                  unit_price_usd: srv.standard_price_usd,
                },
              ]
            : [],
          parts: pt
            ? [{ spare_part_id: pt.id, requested_qty: Number(form.part_qty || 1) }]
            : [],
        }),
      });
      setCreateOpen(false);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to create Work Order");
    }
  };

  const transitionStatus = async (woId: string, newStatus: string) => {
    setErr("");
    try {
      let reason: string | undefined;
      if (newStatus === "CANCELLED") {
        const r = window.prompt("Cancellation reason (min 10 characters):");
        if (!r || r.length < 10) return;
        reason = r;
      }
      await apiFetch(`/work-orders/${woId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ new_status: newStatus, reason }),
      });
      await load();
    } catch (ex: unknown) {
      alert(ex instanceof Error ? ex.message : "Status transition blocked");
    }
  };

  const issuePart = async (woId: string, partId: string, qty: number) => {
    try {
      await apiFetch(`/work-orders/${woId}/parts/issue`, {
        method: "POST",
        body: JSON.stringify({ items: [{ part_id: partId, qty }] }),
      });
      await load();
    } catch (ex: unknown) {
      alert(ex instanceof Error ? ex.message : "Stock issue failed");
    }
  };

  const loadEvents = useCallback(async (woId: string) => {
    setEvents(await apiFetch<WOEvent[]>(`/work-orders/${woId}/events`));
  }, []);

  useEffect(() => {
    if (selected?.id) loadEvents(selected.id);
    else setEvents([]);
  }, [selected?.id, loadEvents]);

  const qcSignOff = async (woId: string, passed: boolean = true) => {
    let notes: string | undefined;
    if (!passed) {
      const r = window.prompt(tr("QC failure reason:"), "Requires rework");
      if (!r) return;
      notes = r;
    }
    await apiFetch(`/work-orders/${woId}/qc-signoff`, {
      method: "POST",
      body: JSON.stringify({ qc_checklist: { road_test: passed ? "PASS" : "FAIL", safety: passed ? "PASS" : "FAIL" }, notes, passed }),
    });
    await load();
  };

  const authorizeCredit = async (woId: string) => {
    const reason = window.prompt(tr("Credit delivery authorization reason:"), "Approved fleet / trusted customer");
    if (!reason) return;
    await apiFetch(`/work-orders/${woId}/authorize-credit`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
    await load();
    await loadEvents(woId);
  };

  const postEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !eventMsg.trim()) return;
    await apiFetch(`/work-orders/${selected.id}/events`, {
      method: "POST",
      body: JSON.stringify({ event_type: eventType, message: eventMsg.trim(), is_customer_visible: eventVisible }),
    });
    setEventMsg("");
    await loadEvents(selected.id);
  };

  const addWoService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !addSrvId) return;
    const srv = services.find((s) => s.id === addSrvId);
    if (!srv) return;
    await apiFetch(`/work-orders/${selected.id}/services`, {
      method: "POST",
      body: JSON.stringify({
        service_id: srv.id,
        description_en: srv.name_en,
        estimated_hours: srv.estimated_hours,
        unit_price_usd: srv.standard_price_usd,
      }),
    });
    setAddSrvId("");
    await load();
  };

  const addWoPart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !addPtId) return;
    const pt = parts.find((p) => p.id === addPtId);
    if (!pt) return;
    await apiFetch(`/work-orders/${selected.id}/parts`, {
      method: "POST",
      body: JSON.stringify({
        spare_part_id: pt.id,
        description_en: pt.name_en,
        requested_qty: Number(addPtQty || 1),
        unit_price_usd: pt.selling_price_usd,
      }),
    });
    setAddPtId("");
    setAddPtQty("1");
    await load();
  };

  const approveSupplemental = async (woId: string) => {
    const name = window.prompt(tr("Approving customer name:"), selected?.customer_name || "Customer");
    if (!name) return;
    await apiFetch(`/work-orders/${woId}/supplemental/approve`, {
      method: "POST",
      body: JSON.stringify({ approved_by_name: name }),
    });
    await load();
  };

  const generateInvoice = async (woId: string) => {
    try {
      await apiFetch("/invoices", {
        method: "POST",
        body: JSON.stringify({ work_order_id: woId }),
      });
      router.push("/invoices");
    } catch (ex: unknown) {
      alert(ex instanceof Error ? ex.message : "Failed to generate invoice");
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.workOrders}
        subtitle="11-state Job Card lifecycle, atomic spare parts issue, supplemental approvals & mandatory QC gate"
        action={
          can("work_orders", "create") && (
            <Button variant="secondary" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> {tr("Create Work Order")}
            </Button>
          )
        }
      />

      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {WO_STATUSES.map((st) => (
          <button
            key={st}
            onClick={() => setStatusTab(st)}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium border khmer-safe ${
              statusTab === st
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-muted-foreground hover:bg-muted/40"
            }`}
          >
            {tr(st)}
          </button>
        ))}
      </div>

      <Card className="p-4">
        <div className="mb-4 relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder={tr("Search WO #, plate, or customer...")} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <th className="py-3 px-2">{tr("WO #")}</th>
                <th className="py-3 px-2">{tr("Vehicle")}</th>
                <th className="py-3 px-2">{tr("Customer")}</th>
                <th className="py-3 px-2">{tr("Bay")}</th>
                <th className="py-3 px-2">{tr("Status")}</th>
                <th className="py-3 px-2">{tr("Total ($)")}</th>
                <th className="py-3 px-2 text-right">{tr("Actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pager.pagedItems.map((w) => (
                <tr key={w.id} className="hover:bg-muted/40">
                  <td className="py-3 px-2 font-mono text-xs font-bold">{w.wo_number}</td>
                  <td className="py-3 px-2">
                    <span className="font-mono font-bold text-blue-700">{w.license_plate}</span>
                    <div className="text-xs text-muted-foreground">{w.vehicle_label}</div>
                  </td>
                  <td className="py-3 px-2">{w.customer_name}</td>
                  <td className="py-3 px-2 font-mono text-xs">{w.bay_number || "-"}</td>
                  <td className="py-3 px-2">
                    <Badge tone={statusTone(w.status)}>{w.status.replaceAll("_", " ")}</Badge>
                  </td>
                  <td className="py-3 px-2 font-semibold">{formatUSD(w.total_usd)}</td>
                  <td className="py-3 px-2 text-right">
                    <Button size="sm" variant="outline" onClick={() => setSelected(w)}>
                      <Wrench className="h-3.5 w-3.5" /> {tr("Open Job Card")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={pager.page}
          totalPages={pager.totalPages}
          totalItems={pager.totalItems}
          pageSize={pager.pageSize}
          onPageChange={pager.setPage}
          onPageSizeChange={pager.setPageSize}
        />
      </Card>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create New Work Order (Job Card)">
        <form onSubmit={handleCreate} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">Vehicle*</label>
            <Select value={form.vehicle_id} onChange={(e) => setForm({ ...form, vehicle_id: e.target.value })} required>
              <option value="">Select Vehicle...</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.license_plate} — {v.make} {v.model}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Bay</label>
              <Select value={form.bay_number} onChange={(e) => setForm({ ...form, bay_number: e.target.value })}>
                {["BAY-01", "BAY-02", "BAY-03", "BAY-04", "BAY-05"].map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Priority</label>
              <Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                <option value="NORMAL">Normal</option>
                <option value="HIGH">High</option>
                <option value="URGENT">Urgent</option>
              </Select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">Customer Complaints / Symptoms*</label>
            <Input value={form.customer_complaints} onChange={(e) => setForm({ ...form, customer_complaints: e.target.value })} required />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">Initial Labor Service</label>
            <Select value={form.service_id} onChange={(e) => setForm({ ...form, service_id: e.target.value })}>
              <option value="">None (Draft)</option>
              {services.map((s) => (
                <option key={s.id} value={s.id}>{s.service_code} — {s.name_en} ({formatUSD(s.standard_price_usd)})</option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Initial Spare Part</label>
              <Select value={form.part_id} onChange={(e) => setForm({ ...form, part_id: e.target.value })}>
                <option value="">None</option>
                {parts.map((p) => (
                  <option key={p.id} value={p.id}>{p.sku} — {p.name_en}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Qty</label>
              <Input type="number" step="0.1" value={form.part_qty} onChange={(e) => setForm({ ...form, part_qty: e.target.value })} />
            </div>
          </div>
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Create Job Card</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(selected)} onClose={() => setSelected(null)} title={selected ? `${selected.wo_number} — ${selected.license_plate}` : ""} maxWidth="max-w-4xl">
        {selected && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 p-3">
              <div>
                <div className="font-semibold text-foreground">{selected.customer_name} · {selected.vehicle_label}</div>
                <div className="text-xs text-muted-foreground">Complaints: {selected.customer_complaints}</div>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={statusTone(selected.status)}>{selected.status}</Badge>
                {selected.is_financially_locked && <Badge tone="rose">LOCKED</Badge>}
                {selected.credit_authorized && <Badge tone="emerald">{tr("Credit Authorized")}</Badge>}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {selected.status === "DRAFT" && (
                <Button size="sm" variant="secondary" onClick={() => transitionStatus(selected.id, "APPROVED")}>Approve WO</Button>
              )}
              {selected.status === "APPROVED" && (
                <Button size="sm" variant="secondary" onClick={() => transitionStatus(selected.id, "IN_PROGRESS")}>Start Repair</Button>
              )}
              {["COMPLETED", "QUALITY_INSPECTION", "IN_PROGRESS"].includes(selected.status) && !selected.qc_passed_by && can("work_orders", "approve") && (
                <>
                  <Button size="sm" variant="secondary" onClick={() => qcSignOff(selected.id, true)}>
                    <CheckCircle2 className="h-3.5 w-3.5" /> Supervisor QC Sign-Off
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => qcSignOff(selected.id, false)}>
                    <XCircle className="h-3.5 w-3.5 text-rose-600" /> {tr("Fail QC")}
                  </Button>
                </>
              )}
              {!selected.credit_authorized && can("work_orders", "approve") && (
                <Button size="sm" variant="outline" onClick={() => authorizeCredit(selected.id)}>
                  <ShieldAlert className="h-3.5 w-3.5 text-amber-600" /> {tr("Authorize Credit")}
                </Button>
              )}
              {selected.status === "READY_FOR_PICKUP" && !selected.is_financially_locked && can("invoices", "create") && (
                <Button size="sm" variant="primary" onClick={() => generateInvoice(selected.id)}>
                  <Receipt className="h-3.5 w-3.5" /> Generate Invoice
                </Button>
              )}
              {selected.status === "READY_FOR_PICKUP" && (
                <Button size="sm" variant="outline" onClick={() => transitionStatus(selected.id, "DELIVERED")}>
                  Mark Delivered
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => downloadFile(`/work-orders/${selected.id}/pdf?mode=job_card`, `${selected.wo_number}-job-card.pdf`)}>
                <FileDown className="h-3.5 w-3.5" /> {tr("Job Card PDF")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => downloadFile(`/work-orders/${selected.id}/pdf?mode=customer`, `${selected.wo_number}-customer.pdf`)}>
                <FileDown className="h-3.5 w-3.5" /> {tr("Customer Copy PDF")}
              </Button>
              {(selected.services.some((s) => s.is_supplemental && !s.supplemental_approved) ||
                selected.parts.some((p) => p.is_supplemental && !p.supplemental_approved)) &&
                can("work_orders", "update") && (
                  <Button size="sm" variant="secondary" onClick={() => approveSupplemental(selected.id)}>
                    <CheckCircle2 className="h-3.5 w-3.5" /> {tr("Approve Supplemental")}
                  </Button>
                )}
              {selected.progress_token && (
                <a href={`/p/${selected.progress_token}`} target="_blank" rel="noreferrer">
                  <Button size="sm" variant="ghost">
                    <ExternalLink className="h-3.5 w-3.5" /> {tr("Customer Progress Link")}
                  </Button>
                </a>
              )}
            </div>

            <div>
              <h4 className="mb-2 font-semibold text-foreground">Labor Services ({selected.services.length})</h4>
              {!selected.is_financially_locked && can("work_orders", "update") && (
                <form onSubmit={addWoService} className="mb-2 flex gap-2">
                  <Select className="flex-1" value={addSrvId} onChange={(e) => setAddSrvId(e.target.value)}>
                    <option value="">+ {tr("Add Labor Service...")}</option>
                    {services.map((s) => (
                      <option key={s.id} value={s.id}>{s.service_code} — {s.name_en} ({formatUSD(s.standard_price_usd)})</option>
                    ))}
                  </Select>
                  <Button type="submit" size="sm" variant="outline" disabled={!addSrvId}>{tr("Add")}</Button>
                </form>
              )}
              <div className="space-y-1.5">
                {selected.services.map((s) => (
                  <div key={s.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-xs">
                    <div>
                      <span className="font-medium">{s.description_en}</span>
                      {s.is_supplemental && !s.supplemental_approved && <Badge tone="amber" className="ml-2">Needs Supplemental Approval</Badge>}
                    </div>
                    <div className="flex items-center gap-3">
                      <Badge tone={statusTone(s.task_status)}>{s.task_status}</Badge>
                      <span className="font-semibold">{formatUSD(s.unit_price_usd)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h4 className="mb-2 font-semibold text-foreground">Spare Parts ({selected.parts.length})</h4>
              {!selected.is_financially_locked && can("work_orders", "update") && (
                <form onSubmit={addWoPart} className="mb-2 flex gap-2">
                  <Select className="flex-1" value={addPtId} onChange={(e) => setAddPtId(e.target.value)}>
                    <option value="">+ {tr("Add Spare Part...")}</option>
                    {parts.map((p) => (
                      <option key={p.id} value={p.id}>{p.sku} — {p.name_en} ({formatUSD(p.selling_price_usd)})</option>
                    ))}
                  </Select>
                  <Input className="w-20" type="number" min="0.1" step="0.1" value={addPtQty} onChange={(e) => setAddPtQty(e.target.value)} />
                  <Button type="submit" size="sm" variant="outline" disabled={!addPtId}>{tr("Add")}</Button>
                </form>
              )}
              <div className="space-y-1.5">
                {selected.parts.map((p) => (
                  <div key={p.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-xs">
                    <div>
                      <span className="font-medium">{p.description_en}</span>
                      <span className="ml-2 text-muted-foreground">Req: {p.requested_qty} · Issued: {p.issued_qty}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {p.issued_qty < p.requested_qty && can("inventory", "create") && !selected.is_financially_locked && (
                        <Button size="sm" variant="outline" onClick={() => issuePart(selected.id, p.spare_part_id, p.requested_qty - p.issued_qty)}>
                          <PackageCheck className="h-3.5 w-3.5" /> Issue Stock
                        </Button>
                      )}
                      <span className="font-semibold">{formatUSD(p.unit_price_usd * p.requested_qty)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="border-t border-border pt-3">
              <h4 className="mb-2 flex items-center gap-1.5 font-semibold text-foreground">
                <MessageSquare className="h-4 w-4 text-primary" /> {tr("Timeline Updates")} ({events.length})
              </h4>
              <form onSubmit={postEvent} className="mb-3 flex flex-wrap items-center gap-2">
                <Select className="w-36" value={eventType} onChange={(e) => setEventType(e.target.value)}>
                  <option value="NOTE">NOTE</option>
                  <option value="DIAGNOSTIC">DIAGNOSTIC</option>
                  <option value="INSPECTION">INSPECTION</option>
                  <option value="CALL">CUSTOMER CALL</option>
                </Select>
                <Input
                  className="flex-1 min-w-[200px]"
                  placeholder={tr("Post repair progress note or diagnostic update...")}
                  value={eventMsg}
                  onChange={(e) => setEventMsg(e.target.value)}
                />
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                  <input type="checkbox" checked={eventVisible} onChange={(e) => setEventVisible(e.target.checked)} />
                  {tr("Customer Visible")}
                </label>
                <Button type="submit" size="sm" variant="secondary" disabled={!eventMsg.trim()}>{tr("Post")}</Button>
              </form>
              <div className="max-h-44 overflow-y-auto space-y-1.5">
                {events.map((ev) => (
                  <div key={ev.id} className="flex items-start justify-between rounded-lg border border-border bg-muted/20 px-3 py-2 text-xs">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <Badge tone="blue">{ev.event_type}</Badge>
                        <span className="font-semibold text-foreground">{ev.actor_name}</span>
                        {ev.is_customer_visible && <Badge tone="emerald">{tr("Customer Visible")}</Badge>}
                      </div>
                      <p className="mt-1 text-foreground">{ev.message}</p>
                    </div>
                    <span className="shrink-0 text-[10px] text-muted-foreground">{new Date(ev.created_at).toLocaleString()}</span>
                  </div>
                ))}
                {events.length === 0 && <div className="text-xs text-muted-foreground">{tr("No timeline updates yet.")}</div>}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
