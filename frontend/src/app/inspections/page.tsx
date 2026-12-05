"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Plus, FileDown, CheckCircle2, RotateCcw } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, downloadFile } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, Th, Tooltip, usePagination } from "@/components/ui";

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

interface InsTemplateOpt {
  id: string;
  code: string;
  name_en: string;
  sections: (string | { key?: string; label_en?: string })[];
  is_default: boolean;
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
  const [templates, setTemplates] = useState<InsTemplateOpt[]>([]);
  const [selectedTplId, setSelectedTplId] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [err, setErr] = useState("");
  const [form, setForm] = useState({
    vehicle_id: "",
    odometer_km: "",
    odometer_override: false,
    odometer_override_note: "",
    fuel_level: "HALF",
    damage_notes: "",
    photo_url: "",
    customer_approved: true,
  });
  const [checklist, setChecklist] = useState<Record<string, string>>(
    Object.fromEntries(CHECKPOINTS.map((c) => [c, "PASS"]))
  );

  const load = useCallback(async () => {
    const [ins, vehs, tpls] = await Promise.all([
      apiFetch<InspectionRow[]>("/inspections"),
      apiFetch<VehicleOpt[]>("/vehicles"),
      apiFetch<InsTemplateOpt[]>("/inspections/templates/list"),
    ]);
    setRows(ins);
    setVehicles(vehs);
    setTemplates(tpls);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const applyTemplate = (tplId: string) => {
    setSelectedTplId(tplId);
    const tpl = templates.find((x) => x.id === tplId);
    const secs =
      tpl && tpl.sections.length > 0
        ? tpl.sections.map((s) => (typeof s === "string" ? s : s.key || s.label_en || "checkpoint").toLowerCase().replace(/\s+/g, "_"))
        : CHECKPOINTS;
    setChecklist(Object.fromEntries(secs.map((s) => [s, "PASS"])));
  };

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const [hasSignature, setHasSignature] = useState(false);

  const clearSignature = () => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, c.width, c.height);
    setHasSignature(false);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      const signatureUrl = hasSignature && canvasRef.current ? canvasRef.current.toDataURL("image/png") : undefined;
      await apiFetch("/inspections", {
        method: "POST",
        body: JSON.stringify({
          vehicle_id: form.vehicle_id,
          odometer_km: Number(form.odometer_km),
          odometer_override: form.odometer_override,
          odometer_override_note: form.odometer_override ? form.odometer_override_note.trim() : undefined,
          fuel_level: form.fuel_level,
          checklist_results: checklist,
          damage_notes: form.damage_notes,
          photos: form.photo_url.trim() ? [{ url: form.photo_url.trim(), label: "Walk-around" }] : [],
          customer_approved: form.customer_approved || hasSignature,
          signature_url: signatureUrl,
        }),
      });
      clearSignature();
      setCreateOpen(false);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to submit MPVI");
    }
  };

  const approveSignOff = async (id: string) => {
    await apiFetch(`/inspections/${id}/approve`, { method: "POST", body: "{}" });
    await load();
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
              <Th sortKey="inspection_no" pager={pager}>{tr("Inspection #")}</Th>
              <Th sortKey="license_plate" pager={pager}>{tr("Vehicle")}</Th>
              <Th sortKey="customer_name" pager={pager}>{tr("Customer")}</Th>
              <Th sortKey="odometer_km" pager={pager}>{tr("Odometer / Fuel")}</Th>
              <Th sortKey="counts.fail" pager={pager}>{tr("MPVI Summary")}</Th>
              <Th sortKey="customer_approved" pager={pager}>{tr("Sign-Off")}</Th>
              <Th align="right">{tr("PDF")}</Th>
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
                    <div className="flex items-center gap-1.5">
                      <Badge tone="amber">Pending</Badge>
                      {can("inspections", "update") && (
                        <Button size="sm" variant="outline" onClick={() => approveSignOff(ins.id)}>
                          {tr("Approve")}
                        </Button>
                      )}
                    </div>
                  )}
                </td>
                <td className="py-3 px-2 text-right space-x-1">
                  <Button size="sm" variant="outline" tooltip={tr("Download A4 Inspection Report (PDF)")} onClick={() => downloadFile(`/inspections/${ins.id}/pdf`, `${ins.inspection_no}.pdf`)}>
                    <FileDown className="h-3.5 w-3.5" /> A4 PDF
                  </Button>
                  {can("work_orders", "create") && (
                    <Button
                      size="sm"
                      variant="secondary"
                      tooltip={tr("Convert findings to Draft Work Order")}
                      onClick={async () => {
                        const res = await apiFetch<{ wo_number: string }>(`/inspections/${ins.id}/convert-to-wo`, { method: "POST" });
                        alert(`Draft Work Order ${res.wo_number} created from ${ins.inspection_no}`);
                      }}
                    >
                      {tr("Create WO")}
                    </Button>
                  )}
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
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Inspection Template")}</label>
              <Select value={selectedTplId} onChange={(e) => applyTemplate(e.target.value)}>
                <option value="">Standard 7-Point MPVI</option>
                {templates.map((tp) => (
                  <option key={tp.id} value={tp.id}>{tp.code} — {tp.name_en}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Vehicle*")}</label>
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
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Current Odometer (km)*")}</label>
              <Input type="number" value={form.odometer_km} onChange={(e) => setForm({ ...form, odometer_km: e.target.value })} required />
            </div>
          </div>

          <div className="rounded-xl border border-border bg-muted/30 p-3 space-y-2">
            <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={form.odometer_override}
                onChange={(e) => setForm({ ...form, odometer_override: e.target.checked })}
              />
              <span>{tr("Odometer Cluster Replaced / Reset Override (BR-015)")}</span>
            </label>
            {form.odometer_override && (
              <Input
                placeholder={tr("Mandatory supervisor override note (e.g. Instrument cluster replaced under warranty)")}
                value={form.odometer_override_note}
                onChange={(e) => setForm({ ...form, odometer_override_note: e.target.value })}
                required
              />
            )}
          </div>
          {err && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{err}</div>}

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {Object.keys(checklist).map((cp) => (
              <div key={cp} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                <span className="text-xs font-semibold capitalize text-foreground">{cp.replaceAll("_", " ")}</span>
                <div className="flex gap-1">
                  {["PASS", "ATTENTION", "FAIL"].map((grade) => (
                    <button
                      key={grade}
                      type="button"
                      onClick={() => setChecklist({ ...checklist, [cp]: grade })}
                      className={`cursor-pointer rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        checklist[cp] === grade
                          ? grade === "PASS"
                            ? "border-emerald-600 bg-emerald-600 text-white shadow-sm"
                            : grade === "ATTENTION"
                            ? "border-amber-500 bg-amber-500 text-white shadow-sm"
                            : "border-rose-600 bg-rose-600 text-white shadow-sm"
                          : "border-input bg-secondary text-secondary-foreground hover:bg-accent"
                      }`}
                    >
                      {grade}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Fuel Level")}</label>
              <Select value={form.fuel_level} onChange={(e) => setForm({ ...form, fuel_level: e.target.value })}>
                <option value="EMPTY">Empty (E)</option>
                <option value="QUARTER">1/4</option>
                <option value="HALF">1/2</option>
                <option value="THREE_QUARTER">3/4</option>
                <option value="FULL">Full (F)</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Scratches / Damage Notes")}</label>
              <Input value={form.damage_notes} onChange={(e) => setForm({ ...form, damage_notes: e.target.value })} placeholder="Minor scratch on rear bumper" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Condition Photo URL")}</label>
              <div className="flex gap-1.5">
                <Input value={form.photo_url} onChange={(e) => setForm({ ...form, photo_url: e.target.value })} placeholder="https://..." />
                <Tooltip content={tr("Upload vehicle condition photo or PDF")} side="top">
                  <label className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-lg border border-input bg-secondary px-3 text-xs font-medium text-secondary-foreground shadow-sm hover:bg-accent">
                    {tr("Upload Photo")}
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const fd = new FormData();
                        fd.append("file", f);
                        fd.append("entity_type", "INSPECTION");
                        fd.append("entity_id", form.vehicle_id || "DRAFT");
                        const uploaded = await apiFetch<{ url: string }>("/attachments", { method: "POST", body: fd });
                        setForm((prev) => ({ ...prev, photo_url: uploaded.url }));
                      }}
                    />
                  </label>
                </Tooltip>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">{tr("Customer Signature (Touch / Mouse)")}</span>
              <Button type="button" size="sm" variant="ghost" tooltip={tr("Reset customer signature canvas")} onClick={clearSignature}>
                <RotateCcw className="h-3 w-3" /> {tr("Clear Signature")}
              </Button>
            </div>
            <canvas
              ref={canvasRef}
              width={520}
              height={110}
              className="w-full h-28 rounded-lg border border-border bg-white touch-none cursor-crosshair"
              onPointerDown={(e) => {
                const c = canvasRef.current;
                if (!c) return;
                const ctx = c.getContext("2d");
                if (!ctx) return;
                const rect = c.getBoundingClientRect();
                const scaleX = c.width / rect.width;
                const scaleY = c.height / rect.height;
                drawingRef.current = true;
                ctx.lineWidth = 2.2;
                ctx.lineCap = "round";
                ctx.strokeStyle = "#0f172a";
                ctx.beginPath();
                ctx.moveTo((e.clientX - rect.left) * scaleX, (e.clientY - rect.top) * scaleY);
              }}
              onPointerMove={(e) => {
                if (!drawingRef.current) return;
                const c = canvasRef.current;
                if (!c) return;
                const ctx = c.getContext("2d");
                if (!ctx) return;
                const rect = c.getBoundingClientRect();
                const scaleX = c.width / rect.width;
                const scaleY = c.height / rect.height;
                ctx.lineTo((e.clientX - rect.left) * scaleX, (e.clientY - rect.top) * scaleY);
                ctx.stroke();
                setHasSignature(true);
              }}
              onPointerUp={() => { drawingRef.current = false; }}
              onPointerLeave={() => { drawingRef.current = false; }}
            />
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
