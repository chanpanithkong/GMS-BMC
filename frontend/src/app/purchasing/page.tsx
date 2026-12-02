"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, PackagePlus } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, statusTone, usePagination } from "@/components/ui";

interface PORow {
  id: string;
  po_number: string;
  supplier_name: string;
  order_date: string;
  status: string;
  total_amount_usd: number;
  paid_amount_usd: number;
  items: { spare_part_id: string; ordered_qty: number; received_qty: number; unit_cost_usd: number }[];
}
interface GRNRow {
  id: string;
  grn_number: string;
  purchase_order_id: string;
  supplier_inv_no?: string;
  received_date: string;
  total_received_usd: number;
}
interface SupplierOpt {
  id: string;
  company_name: string;
}
interface PartOpt {
  id: string;
  sku: string;
  name_en: string;
  wac_cost_usd: number;
}

export default function PurchasingPage() {
  const { t, tr, can } = useAuth();
  const [tab, setTab] = useState<"po" | "grn">("po");
  const [pos, setPos] = useState<PORow[]>([]);
  const [grns, setGrns] = useState<GRNRow[]>([]);
  const poPager = usePagination(pos);
  const grnPager = usePagination(grns);
  const [suppliers, setSuppliers] = useState<SupplierOpt[]>([]);
  const [parts, setParts] = useState<PartOpt[]>([]);
  const [poOpen, setPoOpen] = useState(false);
  const [grnTarget, setGrnTarget] = useState<PORow | null>(null);
  const [supInvNo, setSupInvNo] = useState("");
  const [poForm, setPoForm] = useState({ supplier_id: "", part_id: "", qty: "10", unit_cost_usd: "10.00" });

  const load = useCallback(async () => {
    const [p, g, s, pt] = await Promise.all([
      apiFetch<PORow[]>("/purchase-orders"),
      apiFetch<GRNRow[]>("/grn"),
      apiFetch<SupplierOpt[]>("/suppliers"),
      apiFetch<PartOpt[]>("/spare-parts"),
    ]);
    setPos(p);
    setGrns(g);
    setSuppliers(s);
    setParts(pt);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreatePO = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch("/purchase-orders", {
      method: "POST",
      body: JSON.stringify({
        supplier_id: poForm.supplier_id,
        items: [{ part_id: poForm.part_id, qty: Number(poForm.qty), unit_cost_usd: Number(poForm.unit_cost_usd) }],
      }),
    });
    setPoOpen(false);
    await load();
  };

  const handleReceiveGRN = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grnTarget) return;
    await apiFetch("/grn", {
      method: "POST",
      body: JSON.stringify({
        po_id: grnTarget.id,
        supplier_inv_no: supInvNo || "SUP-DELIVERY",
        items: grnTarget.items.map((it) => ({
          part_id: it.spare_part_id,
          received_qty: Math.max(0.1, it.ordered_qty - it.received_qty),
          unit_cost_usd: it.unit_cost_usd,
        })),
      }),
    });
    setGrnTarget(null);
    await load();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.purchasing}
        subtitle="Purchase Orders (PO) & Goods Received Notes (GRN) with automated Weighted Average Cost (WAC)"
        action={
          can("purchasing", "create") && (
            <Button variant="secondary" onClick={() => setPoOpen(true)}>
              <Plus className="h-4 w-4" /> {tr("New Purchase Order")}
            </Button>
          )
        }
      />

      <div className="flex gap-2">
        <Button size="sm" variant={tab === "po" ? "primary" : "outline"} onClick={() => setTab("po")}>
          Purchase Orders ({pos.length})
        </Button>
        <Button size="sm" variant={tab === "grn" ? "primary" : "outline"} onClick={() => setTab("grn")}>
          Goods Received Notes ({grns.length})
        </Button>
      </div>

      <Card className="p-4 overflow-x-auto">
        {tab === "po" ? (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <th className="py-3 px-2">{tr("PO #")}</th>
                <th className="py-3 px-2">{tr("Supplier")}</th>
                <th className="py-3 px-2">{tr("Order Date")}</th>
                <th className="py-3 px-2">{tr("Total ($)")}</th>
                <th className="py-3 px-2">{tr("Status")}</th>
                <th className="py-3 px-2 text-right">{tr("Actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {poPager.pagedItems.map((p) => (
                <tr key={p.id} className="hover:bg-muted/40">
                  <td className="py-3 px-2 font-mono text-xs font-bold">{p.po_number}</td>
                  <td className="py-3 px-2">{p.supplier_name}</td>
                  <td className="py-3 px-2 text-xs">{p.order_date}</td>
                  <td className="py-3 px-2 font-semibold">{formatUSD(p.total_amount_usd)}</td>
                  <td className="py-3 px-2"><Badge tone={statusTone(p.status)}>{p.status}</Badge></td>
                  <td className="py-3 px-2 text-right">
                    {["APPROVED", "PARTIAL_RECEIVED"].includes(p.status) && can("purchasing", "create") && (
                      <Button size="sm" variant="secondary" onClick={() => setGrnTarget(p)}>
                        <PackagePlus className="h-3.5 w-3.5" /> {tr("Receive GRN")}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <th className="py-3 px-2">{tr("GRN #")}</th>
                <th className="py-3 px-2">{tr("Supplier Invoice #")}</th>
                <th className="py-3 px-2">{tr("Received Date")}</th>
                <th className="py-3 px-2">{tr("Total Value ($)")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {grnPager.pagedItems.map((g) => (
                <tr key={g.id}>
                  <td className="py-3 px-2 font-mono text-xs font-bold">{g.grn_number}</td>
                  <td className="py-3 px-2 font-mono text-xs">{g.supplier_inv_no || "-"}</td>
                  <td className="py-3 px-2 text-xs">{new Date(g.received_date).toLocaleString()}</td>
                  <td className="py-3 px-2 font-semibold">{formatUSD(g.total_received_usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === "po" ? (
          <PaginationBar
            page={poPager.page}
            totalPages={poPager.totalPages}
            totalItems={poPager.totalItems}
            pageSize={poPager.pageSize}
            onPageChange={poPager.setPage}
            onPageSizeChange={poPager.setPageSize}
          />
        ) : (
          <PaginationBar
            page={grnPager.page}
            totalPages={grnPager.totalPages}
            totalItems={grnPager.totalItems}
            pageSize={grnPager.pageSize}
            onPageChange={grnPager.setPage}
            onPageSizeChange={grnPager.setPageSize}
          />
        )}
      </Card>

      <Modal open={poOpen} onClose={() => setPoOpen(false)} title="Create Purchase Order">
        <form onSubmit={handleCreatePO} className="space-y-3">
          <Select value={poForm.supplier_id} onChange={(e) => setPoForm({ ...poForm, supplier_id: e.target.value })} required>
            <option value="">Select Supplier...</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.company_name}</option>)}
          </Select>
          <Select
            value={poForm.part_id}
            onChange={(e) => {
              const p = parts.find((x) => x.id === e.target.value);
              setPoForm({ ...poForm, part_id: e.target.value, unit_cost_usd: p ? String(p.wac_cost_usd) : "10.00" });
            }}
            required
          >
            <option value="">Select Spare Part...</option>
            {parts.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name_en}</option>)}
          </Select>
          <div className="grid grid-cols-2 gap-3">
            <Input type="number" step="0.1" placeholder="Quantity" value={poForm.qty} onChange={(e) => setPoForm({ ...poForm, qty: e.target.value })} required />
            <Input type="number" step="0.01" placeholder="Unit Cost ($)" value={poForm.unit_cost_usd} onChange={(e) => setPoForm({ ...poForm, unit_cost_usd: e.target.value })} required />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setPoOpen(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Issue Purchase Order</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(grnTarget)} onClose={() => setGrnTarget(null)} title={`Post GRN Intake — ${grnTarget?.po_number}`}>
        <form onSubmit={handleReceiveGRN} className="space-y-3">
          <div className="rounded-lg bg-muted/40 p-3 text-xs">
            Receiving all remaining items will atomically increment warehouse stock and recalculate Weighted Average Cost (BR-016).
          </div>
          <Input placeholder="Supplier Delivery Note / Invoice #" value={supInvNo} onChange={(e) => setSupInvNo(e.target.value)} required />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setGrnTarget(null)}>Cancel</Button>
            <Button type="submit" variant="secondary">Confirm Stock Intake</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
