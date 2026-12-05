"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, Search, Pencil, Power } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, Th, usePagination } from "@/components/ui";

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
  const { t, tr, can } = useAuth();
  const [rows, setRows] = useState<ServiceRow[]>([]);
  const pager = usePagination(rows);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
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

  const handleCreateOrSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editingId) {
      await apiFetch(`/services/${editingId}`, {
        method: "PATCH",
        body: JSON.stringify({
          category: form.category,
          name_en: form.name_en,
          name_km: form.name_km || undefined,
          estimated_hours: Number(form.estimated_hours),
          standard_price_usd: Number(form.standard_price_usd),
        }),
      });
    } else {
      await apiFetch("/services", {
        method: "POST",
        body: JSON.stringify({
          ...form,
          estimated_hours: Number(form.estimated_hours),
          standard_price_usd: Number(form.standard_price_usd),
        }),
      });
    }
    setOpen(false);
    setEditingId(null);
    await load();
  };

  const toggleActive = async (s: ServiceRow) => {
    await apiFetch(`/services/${s.id}`, {
      method: "PATCH",
      body: JSON.stringify({ is_active: !s.is_active }),
    });
    await load();
  };

  const openEdit = (s: ServiceRow) => {
    setEditingId(s.id);
    setForm({
      service_code: s.service_code,
      category: s.category,
      name_en: s.name_en,
      name_km: s.name_km || "",
      estimated_hours: String(s.estimated_hours),
      standard_price_usd: String(s.standard_price_usd),
    });
    setOpen(true);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.services}
        subtitle="Standardized labor operations, flat-rate hours & default spare part kits (BOM)"
        action={
          can("services", "create") && (
            <Button
              variant="secondary"
              onClick={() => {
                setEditingId(null);
                setForm({
                  service_code: "",
                  category: "General Maintenance",
                  name_en: "",
                  name_km: "",
                  estimated_hours: "1.0",
                  standard_price_usd: "25.00",
                });
                setOpen(true);
              }}
            >
              <Plus className="h-4 w-4" /> {tr("Add Service Operation")}
            </Button>
          )
        }
      />

      <Card className="p-4">
        <div className="mb-4 flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" placeholder={tr("Search service code or name...")} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Select className="w-56" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">{tr("All Categories")}</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        </div>

        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
              <Th sortKey="service_code" pager={pager}>{tr("Code")}</Th>
              <Th sortKey="name_en" pager={pager}>{tr("Service Name (EN / KM)")}</Th>
              <Th sortKey="category" pager={pager}>{tr("Category")}</Th>
              <Th sortKey="estimated_hours" pager={pager}>{tr("Est. Hours")}</Th>
              <Th sortKey="standard_price_usd" pager={pager}>{tr("Flat Rate ($)")}</Th>
              <Th sortKey="default_parts_bom.length" pager={pager}>{tr("BOM Parts")}</Th>
              <Th sortKey="is_active" pager={pager}>{tr("Status")}</Th>
              <Th align="right">{tr("Actions")}</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {pager.pagedItems.map((s) => (
              <tr key={s.id} className="hover:bg-muted/40">
                <td className="py-3 px-2 font-mono text-xs font-semibold">{s.service_code}</td>
                <td className="py-3 px-2">
                  <div className="font-medium">{s.name_en}</div>
                  {s.name_km && <div className="text-xs text-muted-foreground khmer-safe">{s.name_km}</div>}
                </td>
                <td className="py-3 px-2"><Badge tone="slate">{s.category}</Badge></td>
                <td className="py-3 px-2">{s.estimated_hours} hrs</td>
                <td className="py-3 px-2 font-semibold">{formatUSD(s.standard_price_usd)}</td>
                <td className="py-3 px-2">{s.default_parts_bom.length} items</td>
                <td className="py-3 px-2"><Badge tone={s.is_active ? "emerald" : "rose"}>{s.is_active ? tr("Active") : tr("Disabled")}</Badge></td>
                <td className="py-3 px-2 text-right space-x-1">
                  {can("services", "update") && (
                    <>
                      <Button size="sm" variant="outline" tooltip={tr("Edit Service")} onClick={() => openEdit(s)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => toggleActive(s)} tooltip={s.is_active ? tr("Disable Service") : tr("Enable Service")}>
                        <Power className="h-3.5 w-3.5" />
                      </Button>
                    </>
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

      <Modal open={open} onClose={() => setOpen(false)} title={editingId ? tr("Edit Service Operation") : "Create Service Catalog Item"}>
        <form onSubmit={handleCreateOrSave} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Service Code*")}</label>
              <Input value={form.service_code} onChange={(e) => setForm({ ...form, service_code: e.target.value })} placeholder="SRV-ENG-01" disabled={Boolean(editingId)} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Category</label>
              <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </div>
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Service Title (EN)*")}</label>
              <Input value={form.name_en} onChange={(e) => setForm({ ...form, name_en: e.target.value })} required />
            </div>
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Service Title (Khmer)")}</label>
              <Input value={form.name_km} onChange={(e) => setForm({ ...form, name_km: e.target.value })} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Estimated Labor Hours*")}</label>
              <Input type="number" step="0.25" value={form.estimated_hours} onChange={(e) => setForm({ ...form, estimated_hours: e.target.value })} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Standard Price (USD)*")}</label>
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
