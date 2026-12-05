"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, Search, Barcode, Pencil } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, formatUSD } from "@/lib/api";
import { useBarcodeScanner } from "@/lib/use-barcode-scanner";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, Th, usePagination } from "@/components/ui";

interface PartRow {
  id: string;
  sku: string;
  barcode?: string;
  name_en: string;
  name_km?: string;
  category: string;
  uom: string;
  wac_cost_usd: number;
  selling_price_usd: number;
  min_stock_level: number;
  bin_location?: string;
  total_stock: number;
  is_low_stock: boolean;
}

export default function SparePartsPage() {
  const { t, tr, can } = useAuth();
  const [rows, setRows] = useState<PartRow[]>([]);
  const pager = usePagination(rows);
  const [q, setQ] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [form, setForm] = useState({
    sku: "",
    barcode: "",
    name_en: "",
    name_km: "",
    category: "Filters",
    uom: "PCS",
    wac_cost_usd: "10.00",
    selling_price_usd: "18.00",
    min_stock_level: "5",
    bin_location: "A-01-01",
    initial_stock_qty: "10",
  });

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (lowOnly) params.set("low_stock", "true");
    setRows(await apiFetch<PartRow[]>(`/spare-parts?${params.toString()}`));
  }, [q, lowOnly]);

  useEffect(() => {
    load();
  }, [load]);

  useBarcodeScanner((code) => {
    setQ(code);
  }, !open);

  const handleCreateOrSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      if (editingId) {
        await apiFetch(`/spare-parts/${editingId}`, {
          method: "PATCH",
          body: JSON.stringify({
            barcode: form.barcode || undefined,
            name_en: form.name_en,
            name_km: form.name_km || undefined,
            category: form.category,
            uom: form.uom,
            selling_price_usd: Number(form.selling_price_usd),
            min_stock_level: Number(form.min_stock_level),
            bin_location: form.bin_location || undefined,
          }),
        });
      } else {
        await apiFetch("/spare-parts", {
          method: "POST",
          body: JSON.stringify({
            ...form,
            wac_cost_usd: Number(form.wac_cost_usd),
            selling_price_usd: Number(form.selling_price_usd),
            min_stock_level: Number(form.min_stock_level),
            initial_stock_qty: Number(form.initial_stock_qty),
          }),
        });
      }
      setOpen(false);
      setEditingId(null);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to save part");
    }
  };

  const openEdit = (p: PartRow) => {
    setEditingId(p.id);
    setForm({
      sku: p.sku,
      barcode: p.barcode || "",
      name_en: p.name_en,
      name_km: p.name_km || "",
      category: p.category,
      uom: p.uom,
      wac_cost_usd: String(p.wac_cost_usd),
      selling_price_usd: String(p.selling_price_usd),
      min_stock_level: String(p.min_stock_level),
      bin_location: p.bin_location || "",
      initial_stock_qty: "0",
    });
    setErr("");
    setOpen(true);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.spareParts}
        subtitle="Master SKU catalog, EAN-13/Code-128 barcode lookup, WAC cost & reorder thresholds"
        action={
          can("spare_parts", "create") && (
            <Button
              variant="secondary"
              onClick={() => {
                setEditingId(null);
                setForm({
                  sku: "",
                  barcode: "",
                  name_en: "",
                  name_km: "",
                  category: "Filters",
                  uom: "PCS",
                  wac_cost_usd: "10.00",
                  selling_price_usd: "18.00",
                  min_stock_level: "5",
                  bin_location: "A-01-01",
                  initial_stock_qty: "10",
                });
                setOpen(true);
              }}
            >
              <Plus className="h-4 w-4" /> {tr("Register Spare Part")}
            </Button>
          )
        }
      />

      <Card className="p-4">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder={tr("Scan barcode or search SKU / part name...")}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-foreground khmer-safe">
            <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
            {tr("Low Stock Only")}
          </label>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <Th sortKey="sku" pager={pager}>{tr("SKU / Barcode")}</Th>
                <Th sortKey="name_en" pager={pager}>{tr("Part Name (EN / KM)")}</Th>
                <Th sortKey="category" pager={pager}>{tr("Category")}</Th>
                <Th sortKey="bin_location" pager={pager}>{tr("Bin")}</Th>
                <Th sortKey="wac_cost_usd" pager={pager}>{tr("WAC Cost")}</Th>
                <Th sortKey="selling_price_usd" pager={pager}>{tr("Sell Price")}</Th>
                <Th sortKey="total_stock" pager={pager}>{tr("Stock")}</Th>
                <Th sortKey="is_low_stock" pager={pager}>{tr("Status")}</Th>
                <Th align="right">{tr("Actions")}</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pager.pagedItems.map((p) => (
                <tr key={p.id} className="hover:bg-muted/40">
                  <td className="py-3 px-2">
                    <div className="font-mono text-xs font-bold">{p.sku}</div>
                    <div className="flex items-center gap-1 text-[11px] text-muted-foreground font-mono">
                      <Barcode className="h-3 w-3" /> {p.barcode || "-"}
                    </div>
                  </td>
                  <td className="py-3 px-2">
                    <div className="font-medium">{p.name_en}</div>
                    {p.name_km && <div className="text-xs text-muted-foreground khmer-safe">{p.name_km}</div>}
                  </td>
                  <td className="py-3 px-2"><Badge tone="slate">{p.category}</Badge></td>
                  <td className="py-3 px-2 font-mono text-xs">{p.bin_location || "-"}</td>
                  <td className="py-3 px-2">{formatUSD(p.wac_cost_usd)}</td>
                  <td className="py-3 px-2 font-semibold">{formatUSD(p.selling_price_usd)}</td>
                  <td className="py-3 px-2 font-semibold">{p.total_stock} {p.uom}</td>
                  <td className="py-3 px-2">
                    {p.is_low_stock ? <Badge tone="rose">LOW STOCK</Badge> : <Badge tone="emerald">OK</Badge>}
                  </td>
                  <td className="py-3 px-2 text-right">
                    {can("spare_parts", "update") && (
                      <Button size="sm" variant="outline" tooltip={tr("Edit Spare Part")} onClick={() => openEdit(p)}>
                        <Pencil className="h-3.5 w-3.5" />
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

      <Modal open={open} onClose={() => { setOpen(false); setEditingId(null); }} title={editingId ? tr("Edit Spare Part") : "Register Spare Part"}>
        <form onSubmit={handleCreateOrSave} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("SKU*")}</label>
              <Input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} placeholder="FLT-TOY-999" disabled={Boolean(editingId)} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Barcode")}</label>
              <Input value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} />
            </div>
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Part Name (EN)*")}</label>
              <Input value={form.name_en} onChange={(e) => setForm({ ...form, name_en: e.target.value })} required />
            </div>
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Part Name (Khmer)")}</label>
              <Input value={form.name_km} onChange={(e) => setForm({ ...form, name_km: e.target.value })} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Category</label>
              <Input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Unit (UOM)")}</label>
              <Select value={form.uom} onChange={(e) => setForm({ ...form, uom: e.target.value })}>
                {["PCS", "LITER", "SET", "BOTTLE", "METER"].map((u) => <option key={u} value={u}>{u}</option>)}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Initial Cost (USD)")}</label>
              <Input type="number" step="0.01" value={form.wac_cost_usd} onChange={(e) => setForm({ ...form, wac_cost_usd: e.target.value })} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Selling Price (USD)*")}</label>
              <Input type="number" step="0.01" value={form.selling_price_usd} onChange={(e) => setForm({ ...form, selling_price_usd: e.target.value })} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Min Stock Alert")}</label>
              <Input type="number" value={form.min_stock_level} onChange={(e) => setForm({ ...form, min_stock_level: e.target.value })} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Opening Qty")}</label>
              <Input type="number" value={form.initial_stock_qty} onChange={(e) => setForm({ ...form, initial_stock_qty: e.target.value })} />
            </div>
          </div>
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Save Spare Part</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
