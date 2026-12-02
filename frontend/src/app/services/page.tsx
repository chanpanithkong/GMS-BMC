"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, Search } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, Select } from "@/components/ui";

interface ServiceRow {
  id: string;
  service_code: string;
  category: string;
  name_en: string;
  name_km?: string;
  estimated_hours: number;
  standard_price_usd: number;
  default_parts_bom: unknown[];
  is_active: boolean;
}

const CATEGORIES = [
  "General Maintenance",
  "Engine Repair",
  "Oil Changes",
  "Brake Services",
  "Tire Replacement",
  "Electrical Repairs",
  "Air Conditioning Services",
  "Bodywork & Painting",
  "Diagnostic Services",
];

export default function ServicesPage() {
  const { t, can } = useAuth();
  const [rows, setRows] = useState<ServiceRow[]>([]);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    service_code: "",
    category: "General Maintenance",
    name_en: "",
    name_km: "",
    estimated_hours: "1.0",
    standard_price_usd: "25.00",
  });

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (category) params.set("category", category);
    setRows(await apiFetch<ServiceRow[]>(`/services?${params.toString()}`));
  }, [q, category]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch("/services", {
      method: "POST",
      body: JSON.stringify({
        ...form,
        estimated_hours: Number(form.estimated_hours),
        standard_price_usd: Number(form.standard_price_usd),
      }),
    });
    setOpen(false);
    await load();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.services}
        subtitle="Standardized labor operations, flat-rate hours & default spare part kits (BOM)"
        action={
          can("services", "create") && (
            <Button variant="secondary" onClick={() => setOpen(true)}>
              <Plus className="h-4 w-4" /> Add Service Operation
            </Button>
          )
        }
      />

      <Card className="p-4">
        <div className="mb-4 flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Search service code or name..." value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Select className="w-56" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All Categories</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        </div>

        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs font-semibold uppercase text-slate-500">
              <th className="py-3 px-2">Code</th>
              <th className="py-3 px-2">Service Name (EN / KM)</th>
              <th className="py-3 px-2">Category</th>
              <th className="py-3 px-2">Est. Hours</th>
              <th className="py-3 px-2">Flat Rate ($)</th>
              <th className="py-3 px-2">BOM Parts</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((s) => (
              <tr key={s.id} className="hover:bg-slate-50">
                <td className="py-3 px-2 font-mono text-xs font-semibold">{s.service_code}</td>
                <td className="py-3 px-2">
                  <div className="font-medium">{s.name_en}</div>
                  {s.name_km && <div className="text-xs text-slate-500 khmer-safe">{s.name_km}</div>}
                </td>
                <td className="py-3 px-2"><Badge tone="slate">{s.category}</Badge></td>
                <td className="py-3 px-2">{s.estimated_hours} hrs</td>
                <td className="py-3 px-2 font-semibold">{formatUSD(s.standard_price_usd)}</td>
                <td className="py-3 px-2">{s.default_parts_bom.length} items</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Create Service Catalog Item">
        <form onSubmit={handleCreate} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Service Code*</label>
              <Input value={form.service_code} onChange={(e) => setForm({ ...form, service_code: e.target.value })} placeholder="SRV-ENG-01" required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Category</label>
              <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </div>
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-600">Service Title (EN)*</label>
              <Input value={form.name_en} onChange={(e) => setForm({ ...form, name_en: e.target.value })} required />
            </div>
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-600">Service Title (Khmer)</label>
              <Input value={form.name_km} onChange={(e) => setForm({ ...form, name_km: e.target.value })} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Estimated Labor Hours*</label>
              <Input type="number" step="0.25" value={form.estimated_hours} onChange={(e) => setForm({ ...form, estimated_hours: e.target.value })} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Standard Price (USD)*</label>
              <Input type="number" step="0.01" value={form.standard_price_usd} onChange={(e) => setForm({ ...form, standard_price_usd: e.target.value })} required />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Save Service</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
