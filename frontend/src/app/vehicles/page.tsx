"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, Search, ArrowRightLeft, History } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, Select } from "@/components/ui";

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
}

export default function VehiclesPage() {
  const { t, can } = useAuth();
  const [rows, setRows] = useState<VehicleRow[]>([]);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [q, setQ] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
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
    const [vehs, custs] = await Promise.all([
      apiFetch<VehicleRow[]>(`/vehicles${q ? `?q=${encodeURIComponent(q)}` : ""}`),
      apiFetch<CustomerOption[]>("/customers"),
    ]);
    setRows(vehs);
    setCustomers(custs);
  }, [q]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/vehicles", {
        method: "POST",
        body: JSON.stringify({
          ...form,
          vin: form.vin || undefined,
          manufacture_year: form.manufacture_year ? Number(form.manufacture_year) : undefined,
          current_odometer_km: Number(form.current_odometer_km || 0),
        }),
      });
      setCreateOpen(false);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to register vehicle");
    }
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
            <Button variant="secondary" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> Register Vehicle
            </Button>
          )
        }
      />

      <Card className="p-4">
        <div className="mb-4 relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input className="pl-9" placeholder="Search plate (e.g. PP 2AB-1234), VIN, owner..." value={q} onChange={(e) => setQ(e.target.value)} />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold uppercase text-slate-500">
                <th className="py-3 px-2">License Plate</th>
                <th className="py-3 px-2">Make / Model / Year</th>
                <th className="py-3 px-2">VIN</th>
                <th className="py-3 px-2">Owner</th>
                <th className="py-3 px-2">Fuel / Trans</th>
                <th className="py-3 px-2">Odometer</th>
                <th className="py-3 px-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((v) => (
                <tr key={v.id} className="hover:bg-slate-50">
                  <td className="py-3 px-2">
                    <span className="inline-block rounded-md border-2 border-blue-700 bg-white px-2.5 py-0.5 font-mono text-xs font-bold text-blue-900">
                      {v.license_plate}
                    </span>
                  </td>
                  <td className="py-3 px-2 font-medium">
                    {v.make} {v.model} {v.manufacture_year || ""}
                  </td>
                  <td className="py-3 px-2 font-mono text-xs text-slate-500">{v.vin || "-"}</td>
                  <td className="py-3 px-2">
                    <div>{v.owner_name_en}</div>
                    <div className="text-xs text-slate-400">{v.owner_phone}</div>
                  </td>
                  <td className="py-3 px-2">
                    <Badge tone="slate">{v.fuel_type}</Badge>
                  </td>
                  <td className="py-3 px-2 font-mono text-xs">{v.current_odometer_km.toLocaleString()} km</td>
                  <td className="py-3 px-2 text-right space-x-1.5">
                    <Button size="sm" variant="outline" onClick={() => openHistory(v.id)}>
                      <History className="h-3.5 w-3.5" /> History
                    </Button>
                    {can("vehicles", "update") && (
                      <Button size="sm" variant="ghost" onClick={() => setTransferTarget(v)}>
                        <ArrowRightLeft className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Register Vehicle">
        <form onSubmit={handleCreate} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-600">Owner (Mandatory BR-001)*</label>
              <Select value={form.customer_id} onChange={(e) => setForm({ ...form, customer_id: e.target.value })} required>
                <option value="">Select Customer...</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.customer_code} — {c.name_en}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">License Plate*</label>
              <Input value={form.license_plate} onChange={(e) => setForm({ ...form, license_plate: e.target.value })} placeholder="PP 2AB-1234" required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">VIN (17-char ISO 3779)</label>
              <Input value={form.vin} onChange={(e) => setForm({ ...form, vin: e.target.value })} maxLength={17} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Make*</label>
              <Input value={form.make} onChange={(e) => setForm({ ...form, make: e.target.value })} placeholder="Toyota" required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Model*</label>
              <Input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="Camry" required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Year</label>
              <Input type="number" value={form.manufacture_year} onChange={(e) => setForm({ ...form, manufacture_year: e.target.value })} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Odometer (km)</label>
              <Input type="number" value={form.current_odometer_km} onChange={(e) => setForm({ ...form, current_odometer_km: e.target.value })} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Fuel Type</label>
              <Select value={form.fuel_type} onChange={(e) => setForm({ ...form, fuel_type: e.target.value })}>
                <option value="PETROL">Petrol</option>
                <option value="DIESEL">Diesel</option>
                <option value="HYBRID">Hybrid</option>
                <option value="ELECTRIC">Electric</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Vehicle Type</label>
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
            <label className="mb-1 block text-xs font-medium text-slate-600">New Customer Owner*</label>
            <Select value={newCustomerId} onChange={(e) => setNewCustomerId(e.target.value)} required>
              <option value="">Select New Owner...</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.customer_code} — {c.name_en}</option>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Transfer Notes</label>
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
          <div className="space-y-3 text-sm">
            {history.work_orders.length === 0 ? (
              <div className="text-slate-500">No historical work orders recorded yet.</div>
            ) : (
              history.work_orders.map((w) => (
                <Card key={w.id} className="p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-bold">{w.wo_number}</span>
                    <Badge tone="blue">{w.status}</Badge>
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {new Date(w.created_at).toLocaleDateString()} · Odometer: {w.odometer_in_km.toLocaleString()} km
                  </div>
                  <p className="mt-2 text-xs text-slate-700">{w.customer_complaints}</p>
                  {w.services.length > 0 && (
                    <div className="mt-2 text-xs text-slate-600">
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
