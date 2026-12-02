"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, FileDown, CheckCircle2 } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, downloadFile } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, usePagination } from "@/components/ui";

interface InspectionRow {
  id: string;
  inspection_no: string;
  license_plate: string;
  vehicle_label: string;
  customer_name: string;
  odometer_km: number;
  fuel_level: string;
  counts: { pass: number; attention: number; fail: number };
  damage_notes?: string;
  customer_approved: boolean;
  created_at: string;
}

interface VehicleOpt {
  id: string;
  license_plate: string;
  make: string;
  model: string;
  current_odometer_km: number;
}

const CHECKPOINTS = [
  "exterior_body",
  "glass_lights",
  "tires_brakes",
  "engine_fluids",
  "battery",
  "interior_ac",
  "dashboard_warnings",
];

export default function InspectionsPage() {
  const { t, tr, can } = useAuth();
  const [rows, setRows] = useState<InspectionRow[]>([]);
  const pager = usePagination(rows);
  const [vehicles, setVehicles] = useState<VehicleOpt[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [err, setErr] = useState("");
  const [form, setForm] = useState({
    vehicle_id: "",
    odometer_km: "",
    fuel_level: "HALF",
    damage_notes: "",
    customer_approved: true,
  });
  const [checklist, setChecklist] = useState<Record<string, string>>(
    Object.fromEntries(CHECKPOINTS.map((c) => [c, "PASS"]))
  );

  const load = useCallback(async () => {
    const [ins, vehs] = await Promise.all([
      apiFetch<InspectionRow[]>("/inspections"),
      apiFetch<VehicleOpt[]>("/vehicles"),
    ]);
    setRows(ins);
    setVehicles(vehs);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/inspections", {
        method: "POST",
        body: JSON.stringify({
          vehicle_id: form.vehicle_id,
          odometer_km: Number(form.odometer_km),
          fuel_level: form.fuel_level,
          checklist_results: checklist,
          damage_notes: form.damage_notes,
          customer_approved: form.customer_approved,
        }),
      });
      setCreateOpen(false);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to submit MPVI");
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.inspections}
        subtitle="Tablet-ready Multi-Point Vehicle Inspection (MPVI) with odometer monotonicity validation (BR-015)"
        action={
          can("inspections", "create") && (
            <Button variant="secondary" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> {tr("New Check-In MPVI")}
            </Button>
          )
        }
      />

      <Card className="p-4 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
              <th className="py-3 px-2">{tr("Inspection #")}</th>
              <th className="py-3 px-2">{tr("Vehicle")}</th>
              <th className="py-3 px-2">{tr("Customer")}</th>
              <th className="py-3 px-2">{tr("Odometer / Fuel")}</th>
              <th className="py-3 px-2">{tr("MPVI Summary")}</th>
              <th className="py-3 px-2">{tr("Sign-Off")}</th>
              <th className="py-3 px-2 text-right">{tr("PDF")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {pager.pagedItems.map((ins) => (
              <tr key={ins.id} className="hover:bg-muted/40">
                <td className="py-3 px-2 font-mono text-xs font-semibold">{ins.inspection_no}</td>
                <td className="py-3 px-2">
                  <span className="font-mono font-bold text-blue-700">{ins.license_plate}</span>
                  <div className="text-xs text-muted-foreground">{ins.vehicle_label}</div>
                </td>
                <td className="py-3 px-2">{ins.customer_name}</td>
                <td className="py-3 px-2 text-xs">
                  {ins.odometer_km.toLocaleString()} km · {ins.fuel_level}
                </td>
                <td className="py-3 px-2 space-x-1">
                  <Badge tone="emerald">{ins.counts.pass} Pass</Badge>
                  <Badge tone="amber">{ins.counts.attention} Attn</Badge>
                  <Badge tone="rose">{ins.counts.fail} Fail</Badge>
                </td>
                <td className="py-3 px-2">
                  {ins.customer_approved ? (
                    <Badge tone="emerald"><CheckCircle2 className="h-3 w-3 mr-1" /> Signed</Badge>
                  ) : (
                    <Badge tone="amber">Pending</Badge>
                  )}
                </td>
                <td className="py-3 px-2 text-right">
                  <Button size="sm" variant="outline" onClick={() => downloadFile(`/inspections/${ins.id}/pdf`, `${ins.inspection_no}.pdf`)}>
                    <FileDown className="h-3.5 w-3.5" /> A4 PDF
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <PaginationBar
          page={pager.page}
          totalPages={pager.totalPages}
          totalItems={pager.totalItems}
          pageSize={pager.pageSize}
          onPageChange={pager.setPage}
          onPageSizeChange={pager.setPageSize}
        />
      </Card>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Multi-Point Vehicle Check-In Inspection" maxWidth="max-w-3xl">
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Vehicle*</label>
              <Select
                value={form.vehicle_id}
                onChange={(e) => {
                  const v = vehicles.find((x) => x.id === e.target.value);
                  setForm({
                    ...form,
                    vehicle_id: e.target.value,
                    odometer_km: v ? String(v.current_odometer_km) : "",
                  });
                }}
                required
              >
                <option value="">Select Vehicle...</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.license_plate} — {v.make} {v.model} (Prev: {v.current_odometer_km.toLocaleString()} km)
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Current Odometer (km)*</label>
              <Input type="number" value={form.odometer_km} onChange={(e) => setForm({ ...form, odometer_km: e.target.value })} required />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {CHECKPOINTS.map((cp) => (
              <div key={cp} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                <span className="text-xs font-semibold capitalize text-foreground">{cp.replaceAll("_", " ")}</span>
                <div className="flex gap-1">
                  {["PASS", "ATTENTION", "FAIL"].map((grade) => (
                    <button
                      key={grade}
                      type="button"
                      onClick={() => setChecklist({ ...checklist, [cp]: grade })}
                      className={`rounded px-2 py-1 text-[11px] font-bold ${
                        checklist[cp] === grade
                          ? grade === "PASS"
                            ? "bg-emerald-600 text-white"
                            : grade === "ATTENTION"
                            ? "bg-amber-500 text-white"
                            : "bg-rose-600 text-white"
                          : "bg-slate-100 text-muted-foreground"
                      }`}
                    >
                      {grade}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Fuel Level</label>
              <Select value={form.fuel_level} onChange={(e) => setForm({ ...form, fuel_level: e.target.value })}>
                <option value="EMPTY">Empty (E)</option>
                <option value="QUARTER">1/4</option>
                <option value="HALF">1/2</option>
                <option value="THREE_QUARTER">3/4</option>
                <option value="FULL">Full (F)</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Scratches / Damage Notes</label>
              <Input value={form.damage_notes} onChange={(e) => setForm({ ...form, damage_notes: e.target.value })} placeholder="Minor scratch on rear bumper" />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.customer_approved} onChange={(e) => setForm({ ...form, customer_approved: e.target.checked })} />
            Customer reviewed walk-around findings and signed check-in sheet
          </label>
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Submit Inspection</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
