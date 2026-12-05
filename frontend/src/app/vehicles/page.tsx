"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, Search, ArrowRightLeft, History, Pencil } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, Th, usePagination } from "@/components/ui";

interface VehicleRow {
  id: string;
  customer_id: string;
  owner_name_en: string;
  owner_phone: string;
  license_plate: string;
  vin?: string;
  make: string;
  model: string;
  manufacture_year?: number;
  vehicle_type: string;
  fuel_type: string;
  transmission: string;
  color?: string;
  current_odometer_km: number;
  photo_urls?: string[];
}

interface CustomerOption {
  id: string;
  customer_code: string;
  name_en: string;
}

interface VehicleHistoryData {
  vehicle: VehicleRow;
  work_orders: {
    id: string;
    wo_number: string;
    status: string;
    odometer_in_km: number;
    customer_complaints: string;
    created_at: string;
    services: string[];
    parts: { name: string; qty: number }[];
  }[];
  inspections?: {
    id: string;
    inspection_no: string;
    odometer_km: number;
    fuel_level: string;
    customer_approved: boolean;
    damage_notes?: string;
    created_at: string;
  }[];
  mileage_history?: {
    source: string;
    ref: string;
    km: number;
    date: string;
  }[];
}

interface MakeCatalogOpt {
  id: string;
  name: string;
  models: { id: string; name: string; vehicle_type: string }[];
}

export default function VehiclesPage() {
  const { t, tr, can } = useAuth();
  const [rows, setRows] = useState<VehicleRow[]>([]);
  const pager = usePagination(rows);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [makesCatalog, setMakesCatalog] = useState<MakeCatalogOpt[]>([]);
  const [q, setQ] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [transferTarget, setTransferTarget] = useState<VehicleRow | null>(null);
  const [newCustomerId, setNewCustomerId] = useState("");
  const [transferNotes, setTransferNotes] = useState("");
  const [history, setHistory] = useState<VehicleHistoryData | null>(null);
  const [err, setErr] = useState("");

  const [form, setForm] = useState({
    customer_id: "",
    license_plate: "",
    vin: "",
    make: "",
    model: "",
    manufacture_year: "2022",
    vehicle_type: "SEDAN",
    fuel_type: "PETROL",
    transmission: "AUTOMATIC",
    color: "",
    current_odometer_km: "0",
  });

  const load = useCallback(async () => {
    const [vehs, custs, mks] = await Promise.all([
      apiFetch<VehicleRow[]>(`/vehicles${q ? `?q=${encodeURIComponent(q)}` : ""}`),
      apiFetch<CustomerOption[]>("/customers"),
      apiFetch<MakeCatalogOpt[]>("/vehicles/makes/catalog"),
    ]);
    setRows(vehs);
    setCustomers(custs);
    setMakesCatalog(mks);
  }, [q]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreateOrSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      const payload = {
        ...form,
        vin: form.vin || undefined,
        manufacture_year: form.manufacture_year ? Number(form.manufacture_year) : undefined,
        current_odometer_km: Number(form.current_odometer_km || 0),
      };
      if (editingId) {
        await apiFetch(`/vehicles/${editingId}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch("/vehicles", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      }
      setCreateOpen(false);
      setEditingId(null);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to save vehicle");
    }
  };

  const openEdit = (v: VehicleRow) => {
    setEditingId(v.id);
    setForm({
      customer_id: v.customer_id,
      license_plate: v.license_plate,
      vin: v.vin || "",
      make: v.make,
      model: v.model,
      manufacture_year: v.manufacture_year ? String(v.manufacture_year) : "2022",
      vehicle_type: v.vehicle_type,
      fuel_type: v.fuel_type,
      transmission: v.transmission,
      color: v.color || "",
      current_odometer_km: String(v.current_odometer_km),
    });
    setErr("");
    setCreateOpen(true);
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTarget || !newCustomerId) return;
    await apiFetch(`/vehicles/${transferTarget.id}/transfer`, {
      method: "POST",
      body: JSON.stringify({ new_customer_id: newCustomerId, transfer_notes: transferNotes }),
    });
    setTransferTarget(null);
    await load();
  };

  const openHistory = async (id: string) => {
    const h = await apiFetch<VehicleHistoryData>(`/vehicles/${id}/history`);
    setHistory(h);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.vehicles}
        subtitle="Cambodian license plate registry, VIN validation, odometer logs & lifetime service dossier"
        action={
          can("vehicles", "create") && (
            <Button
              variant="secondary"
              onClick={() => {
                setEditingId(null);
                setForm({
                  customer_id: "",
                  license_plate: "",
                  vin: "",
                  make: "",
                  model: "",
                  manufacture_year: "2022",
                  vehicle_type: "SEDAN",
                  fuel_type: "PETROL",
                  transmission: "AUTOMATIC",
                  color: "",
                  current_odometer_km: "0",
                });
                setCreateOpen(true);
              }}
            >
              <Plus className="h-4 w-4" /> {tr("Register Vehicle")}
            </Button>
          )
        }
      />

      <Card className="p-4">
        <div className="mb-4 relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder={tr("Search plate (e.g. PP 2AB-1234), VIN, owner...")} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <Th sortKey="license_plate" pager={pager}>{tr("License Plate")}</Th>
                <Th sortKey="make" pager={pager}>{tr("Make / Model / Year")}</Th>
                <Th sortKey="vin" pager={pager}>{tr("VIN")}</Th>
                <Th sortKey="owner_name_en" pager={pager}>{tr("Owner")}</Th>
                <Th sortKey="fuel_type" pager={pager}>{tr("Fuel / Trans")}</Th>
                <Th sortKey="current_odometer_km" pager={pager}>{tr("Odometer")}</Th>
                <Th align="right">{tr("Actions")}</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pager.pagedItems.map((v) => (
                <tr key={v.id} className="hover:bg-muted/40">
                  <td className="py-3 px-2">
                    <span className="inline-flex items-center overflow-hidden rounded-lg border-2 border-blue-800 bg-card shadow-sm">
                      <span className="bg-blue-800 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-white">KH</span>
                      <span className="px-2 py-0.5 font-mono text-xs font-bold tracking-wide text-blue-950">{v.license_plate}</span>
                    </span>
                  </td>
                  <td className="py-3 px-2 font-medium">
                    {v.make} {v.model} {v.manufacture_year || ""}
                  </td>
                  <td className="py-3 px-2 font-mono text-xs text-muted-foreground">{v.vin || "-"}</td>
                  <td className="py-3 px-2">
                    <div>{v.owner_name_en}</div>
                    <div className="text-xs text-muted-foreground">{v.owner_phone}</div>
                  </td>
                  <td className="py-3 px-2">
                    <Badge tone="slate">{v.fuel_type}</Badge>
                  </td>
                  <td className="py-3 px-2 font-mono text-xs">{v.current_odometer_km.toLocaleString()} km</td>
                  <td className="py-3 px-2 text-right space-x-1.5">
                    {can("vehicles", "update") && (
                      <Button size="sm" variant="outline" tooltip={tr("Edit Vehicle")} onClick={() => openEdit(v)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    <Button size="sm" variant="outline" tooltip={tr("Service Dossier & Mileage Chart")} onClick={() => openHistory(v.id)}>
                      <History className="h-3.5 w-3.5" /> {tr("History")}
                    </Button>
                    {can("vehicles", "update") && (
                      <Button size="sm" variant="ghost" tooltip={tr("Transfer Vehicle Ownership")} onClick={() => setTransferTarget(v)}>
                        <ArrowRightLeft className="h-3.5 w-3.5" />
                      </Button>
                    )}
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

      <Modal open={createOpen} onClose={() => { setCreateOpen(false); setEditingId(null); }} title={editingId ? tr("Edit Vehicle") : "Register Vehicle"}>
        <form onSubmit={handleCreateOrSave} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {!editingId && (
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-muted-foreground">Owner (Mandatory BR-001)*</label>
                <Select value={form.customer_id} onChange={(e) => setForm({ ...form, customer_id: e.target.value })} required>
                  <option value="">Select Customer...</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.customer_code} — {c.name_en}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">License Plate*</label>
              <Input value={form.license_plate} onChange={(e) => setForm({ ...form, license_plate: e.target.value })} placeholder="PP 2AB-1234" required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">VIN (17-char ISO 3779)</label>
              <Input value={form.vin} onChange={(e) => setForm({ ...form, vin: e.target.value })} maxLength={17} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Make*</label>
              <Input list="makes-catalog-list" value={form.make} onChange={(e) => setForm({ ...form, make: e.target.value })} placeholder="Toyota" required />
              <datalist id="makes-catalog-list">
                {makesCatalog.map((m) => <option key={m.id} value={m.name} />)}
              </datalist>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Model*</label>
              <Input list="models-catalog-list" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="Camry" required />
              <datalist id="models-catalog-list">
                {(makesCatalog.find((m) => m.name.toLowerCase() === form.make.toLowerCase())?.models || []).map((md) => (
                  <option key={md.id} value={md.name} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Year</label>
              <Input type="number" value={form.manufacture_year} onChange={(e) => setForm({ ...form, manufacture_year: e.target.value })} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Odometer (km)</label>
              <Input type="number" value={form.current_odometer_km} onChange={(e) => setForm({ ...form, current_odometer_km: e.target.value })} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Fuel Type</label>
              <Select value={form.fuel_type} onChange={(e) => setForm({ ...form, fuel_type: e.target.value })}>
                <option value="PETROL">Petrol</option>
                <option value="DIESEL">Diesel</option>
                <option value="HYBRID">Hybrid</option>
                <option value="ELECTRIC">Electric</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Vehicle Type</label>
              <Select value={form.vehicle_type} onChange={(e) => setForm({ ...form, vehicle_type: e.target.value })}>
                <option value="SEDAN">Sedan</option>
                <option value="SUV">SUV</option>
                <option value="PICKUP">Pickup</option>
                <option value="VAN">Van</option>
                <option value="TRUCK">Truck</option>
              </Select>
            </div>
          </div>
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Register Vehicle</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(transferTarget)} onClose={() => setTransferTarget(null)} title={`Transfer Ownership — ${transferTarget?.license_plate}`}>
        <form onSubmit={handleTransfer} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("New Customer Owner*")}</label>
            <Select value={newCustomerId} onChange={(e) => setNewCustomerId(e.target.value)} required>
              <option value="">Select New Owner...</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.customer_code} — {c.name_en}</option>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Transfer Notes")}</label>
            <Input value={transferNotes} onChange={(e) => setTransferNotes(e.target.value)} placeholder="Vehicle sold, history retained" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setTransferTarget(null)}>Cancel</Button>
            <Button type="submit" variant="secondary">Confirm Transfer</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(history)} onClose={() => setHistory(null)} title={`Lifetime Service Dossier — ${history?.vehicle.license_plate}`} maxWidth="max-w-3xl">
        {history && (
          <div className="space-y-4 text-sm">
            <div className="rounded-xl border border-border bg-muted/30 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">{tr("Vehicle Photos")} ({(history.vehicle.photo_urls || []).length})</span>
                {can("vehicles", "update") && (
                  <label className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-input bg-secondary px-2.5 text-xs font-medium text-secondary-foreground shadow-sm hover:bg-accent">
                    {tr("Upload Photo")}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const fd = new FormData();
                        fd.append("file", f);
                        fd.append("entity_type", "VEHICLE");
                        fd.append("entity_id", history.vehicle.id);
                        const up = await apiFetch<{ url: string }>("/attachments", { method: "POST", body: fd });
                        const nextUrls = [...(history.vehicle.photo_urls || []), up.url];
                        await apiFetch(`/vehicles/${history.vehicle.id}`, {
                          method: "PATCH",
                          body: JSON.stringify({ photo_urls: nextUrls }),
                        });
                        await openHistory(history.vehicle.id);
                      }}
                    />
                  </label>
                )}
              </div>
              {(history.vehicle.photo_urls || []).length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {(history.vehicle.photo_urls || []).map((u, idx) => (
                    <a key={idx} href={u} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-border bg-card p-1">
                      <img src={u} alt={`Vehicle photo ${idx + 1}`} className="h-16 w-24 object-cover rounded" />
                    </a>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-muted-foreground">{tr("No vehicle photos attached yet.")}</div>
              )}
            </div>

            {(history.mileage_history || []).length > 0 && (() => {
              const pts = [...(history.mileage_history || [])].sort((a, b) => a.km - b.km);
              const maxKm = Math.max(...pts.map((p) => p.km), 1);
              const minKm = Math.min(...pts.map((p) => p.km));
              const span = Math.max(maxKm - minKm, 1);
              const coords = pts.map((p, i) => {
                const x = pts.length === 1 ? 160 : 18 + (i / (pts.length - 1)) * 284;
                const y = pts.length === 1 ? 36 : 64 - ((p.km - minKm) / span) * 48;
                return { x, y, ...p };
              });
              const poly = coords.map((c) => `${c.x},${c.y}`).join(" ");
              return (
                <div className="rounded-xl border border-border bg-muted/20 p-3 space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-foreground">
                    <span>{tr("Mileage Chart")}</span>
                    <span className="font-mono text-muted-foreground">{minKm.toLocaleString()} → {maxKm.toLocaleString()} km</span>
                  </div>
                  <svg viewBox="0 0 320 80" className="w-full h-20 rounded-lg bg-card border border-border/60">
                    {coords.length > 1 && <polyline fill="none" stroke="currentColor" strokeWidth="2.2" className="text-primary" points={poly} />}
                    {coords.map((c, idx) => (
                      <g key={idx}>
                        <circle cx={c.x} cy={c.y} r="4" className="fill-primary" />
                        <text x={c.x} y={Math.max(12, c.y - 7)} textAnchor="middle" className="fill-muted-foreground text-[8px] font-mono">
                          {c.km.toLocaleString()}
                        </text>
                      </g>
                    ))}
                  </svg>
                  <div className="flex flex-wrap gap-2">
                    {pts.map((m, i) => (
                      <Badge key={i} tone="blue">
                        {m.ref}: {m.km.toLocaleString()} km
                      </Badge>
                    ))}
                  </div>
                </div>
              );
            })()}

            {history.work_orders.length === 0 ? (
              <div className="text-muted-foreground">No historical work orders recorded yet.</div>
            ) : (
              history.work_orders.map((w) => (
                <Card key={w.id} className="p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-bold">{w.wo_number}</span>
                    <Badge tone="blue">{w.status}</Badge>
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {new Date(w.created_at).toLocaleDateString()} · Odometer: {w.odometer_in_km.toLocaleString()} km
                  </div>
                  <p className="mt-2 text-xs text-foreground">{w.customer_complaints}</p>
                  {w.services.length > 0 && (
                    <div className="mt-2 text-xs text-muted-foreground">
                      <strong>Services:</strong> {w.services.join(", ")}
                    </div>
                  )}
                </Card>
              ))
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
