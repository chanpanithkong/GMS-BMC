"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ArrowLeftRight, SlidersHorizontal, RotateCcw, Plus } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, Th, usePagination } from "@/components/ui";

interface StockRow {
  id: string;
  warehouse_id: string;
  warehouse_name: string;
  spare_part_id: string;
  sku: string;
  part_name_en: string;
  uom: string;
  stock_on_hand: number;
  wac_cost_usd: number;
  total_value_usd: number;
}
interface LedgerRow {
  id: string;
  created_at: string;
  reference_no: string;
  txn_type: string;
  sku: string;
  part_name: string;
  warehouse_name: string;
  qty_delta: number;
  balance_after: number;
}
interface WarehouseOpt {
  id: string;
  code: string;
  name_en: string;
  name_km?: string;
  is_default?: boolean;
}

export default function InventoryPage() {
  const { t, tr, can } = useAuth();
  const [tab, setTab] = useState<"stocks" | "ledger" | "warehouses">("stocks");
  const [stocks, setStocks] = useState<StockRow[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseOpt[]>([]);
  const stocksPager = usePagination(stocks);
  const ledgerPager = usePagination(ledger);
  const whPager = usePagination(warehouses);
  const [adjOpen, setAdjOpen] = useState(false);
  const [xferOpen, setXferOpen] = useState(false);
  const [whOpen, setWhOpen] = useState(false);
  const [retOpen, setRetOpen] = useState(false);
  const [err, setErr] = useState("");

  const [adjForm, setAdjForm] = useState({ warehouse_id: "", part_id: "", qty_delta: "1", reason_code: "COUNT_VARIANCE", notes: "" });
  const [xferForm, setXferForm] = useState({ from_warehouse_id: "", to_warehouse_id: "", part_id: "", quantity: "1", notes: "" });
  const [whForm, setWhForm] = useState({ code: "", name_en: "", is_default: false });
  const [retForm, setRetForm] = useState({ warehouse_id: "", part_id: "", quantity: "1", reference_no: "", notes: "" });

  const load = useCallback(async () => {
    const [st, lg, wh] = await Promise.all([
      apiFetch<StockRow[]>("/inventory/stocks"),
      apiFetch<LedgerRow[]>("/inventory/ledger"),
      apiFetch<WarehouseOpt[]>("/warehouses"),
    ]);
    setStocks(st);
    setLedger(lg);
    setWarehouses(wh);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleAdj = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/inventory/adjustments", {
        method: "POST",
        body: JSON.stringify({ ...adjForm, qty_delta: Number(adjForm.qty_delta) }),
      });
      setAdjOpen(false);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Adjustment failed");
    }
  };

  const handleXfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/inventory/transfers", {
        method: "POST",
        body: JSON.stringify({ ...xferForm, quantity: Number(xferForm.quantity) }),
      });
      setXferOpen(false);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Transfer failed");
    }
  };

  const handleCreateWh = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/warehouses", { method: "POST", body: JSON.stringify(whForm) });
      setWhOpen(false);
      setWhForm({ code: "", name_en: "", is_default: false });
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Warehouse save failed");
    }
  };

  const handleCustReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/inventory/customer-returns", {
        method: "POST",
        body: JSON.stringify({ ...retForm, quantity: Number(retForm.quantity) }),
      });
      setRetOpen(false);
      setRetForm({ warehouse_id: "", part_id: "", quantity: "1", reference_no: "", notes: "" });
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Customer return failed");
    }
  };

  const uniqueParts = Array.from(new Map(stocks.map((s) => [s.spare_part_id, s])).values());

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.inventory}
        subtitle="Multi-warehouse stock on-hand, immutable ledger movements, cycle-count adjustments & transfers"
        action={
          <div className="flex flex-wrap gap-2">
            {can("inventory", "create") && (
              <Button variant="outline" onClick={() => { setErr(""); setRetOpen(true); }}>
                <RotateCcw className="h-4 w-4" /> {tr("Customer Return")}
              </Button>
            )}
            {can("inventory", "approve") && (
              <Button variant="outline" onClick={() => setAdjOpen(true)}>
                <SlidersHorizontal className="h-4 w-4" /> {tr("Stock Adjustment")}
              </Button>
            )}
            {can("inventory", "create") && (
              <Button variant="secondary" onClick={() => setXferOpen(true)}>
                <ArrowLeftRight className="h-4 w-4" /> {tr("Warehouse Transfer")}
              </Button>
            )}
          </div>
        }
      />

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={tab === "stocks" ? "primary" : "outline"} onClick={() => setTab("stocks")}>
          Stock On-Hand ({stocks.length})
        </Button>
        <Button size="sm" variant={tab === "ledger" ? "primary" : "outline"} onClick={() => setTab("ledger")}>
          Immutable Stock Ledger ({ledger.length})
        </Button>
        <Button size="sm" variant={tab === "warehouses" ? "primary" : "outline"} onClick={() => setTab("warehouses")}>
          {tr("Warehouses & Locations")} ({warehouses.length})
        </Button>
      </div>

      <Card className="p-4 overflow-x-auto">
        {tab === "stocks" ? (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <Th sortKey="warehouse_name" pager={stocksPager}>{tr("Warehouse")}</Th>
                <Th sortKey="sku" pager={stocksPager}>{tr("SKU")}</Th>
                <Th sortKey="part_name_en" pager={stocksPager}>{tr("Part Name")}</Th>
                <Th sortKey="stock_on_hand" pager={stocksPager}>{tr("On Hand")}</Th>
                <Th sortKey="wac_cost_usd" pager={stocksPager}>{tr("WAC Cost")}</Th>
                <Th sortKey="total_value_usd" pager={stocksPager}>{tr("Asset Value")}</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {stocksPager.pagedItems.map((s) => (
                <tr key={s.id} className="hover:bg-muted/40">
                  <td className="py-3 px-2"><Badge tone="slate">{s.warehouse_name}</Badge></td>
                  <td className="py-3 px-2 font-mono text-xs font-semibold">{s.sku}</td>
                  <td className="py-3 px-2">{s.part_name_en}</td>
                  <td className="py-3 px-2 font-bold">{s.stock_on_hand} {s.uom}</td>
                  <td className="py-3 px-2">{formatUSD(s.wac_cost_usd)}</td>
                  <td className="py-3 px-2 font-semibold">{formatUSD(s.total_value_usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : tab === "ledger" ? (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <Th sortKey="created_at" pager={ledgerPager}>{tr("Timestamp")}</Th>
                <Th sortKey="reference_no" pager={ledgerPager}>{tr("Ref #")}</Th>
                <Th sortKey="txn_type" pager={ledgerPager}>{tr("Txn Type")}</Th>
                <Th sortKey="sku" pager={ledgerPager}>{tr("Part")}</Th>
                <Th sortKey="warehouse_name" pager={ledgerPager}>{tr("Warehouse")}</Th>
                <Th sortKey="qty_delta" pager={ledgerPager}>{tr("Qty (+/-)")}</Th>
                <Th sortKey="balance_after" pager={ledgerPager}>{tr("Balance After")}</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {ledgerPager.pagedItems.map((l) => (
                <tr key={l.id} className="hover:bg-muted/40 text-xs">
                  <td className="py-2.5 px-2 text-muted-foreground">{new Date(l.created_at).toLocaleString()}</td>
                  <td className="py-2.5 px-2 font-mono font-semibold">{l.reference_no}</td>
                  <td className="py-2.5 px-2"><Badge tone={l.qty_delta >= 0 ? "emerald" : "amber"}>{l.txn_type}</Badge></td>
                  <td className="py-2.5 px-2">{l.sku} — {l.part_name}</td>
                  <td className="py-2.5 px-2">{l.warehouse_name}</td>
                  <td className={`py-2.5 px-2 font-bold ${l.qty_delta >= 0 ? "text-emerald-700" : "text-rose-600"}`}>
                    {l.qty_delta > 0 ? `+${l.qty_delta}` : l.qty_delta}
                  </td>
                  <td className="py-2.5 px-2 font-mono font-semibold">{l.balance_after}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="space-y-3">
            <div className="flex justify-end">
              {can("inventory", "create") && (
                <Button size="sm" variant="secondary" onClick={() => { setErr(""); setWhOpen(true); }}>
                  <Plus className="h-3.5 w-3.5" /> {tr("Add Warehouse")}
                </Button>
              )}
            </div>
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                  <Th sortKey="code" pager={whPager}>{tr("Code")}</Th>
                  <Th sortKey="name_en" pager={whPager}>{tr("Name")}</Th>
                  <Th sortKey="is_default" pager={whPager}>{tr("Default")}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {whPager.pagedItems.map((w) => (
                  <tr key={w.id}>
                    <td className="py-3 px-2 font-mono text-xs font-bold">{w.code}</td>
                    <td className="py-3 px-2 font-medium">{w.name_en}</td>
                    <td className="py-3 px-2">{w.is_default ? <Badge tone="emerald">PRIMARY</Badge> : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {tab === "stocks" ? (
          <PaginationBar page={stocksPager.page} totalPages={stocksPager.totalPages} totalItems={stocksPager.totalItems} pageSize={stocksPager.pageSize} onPageChange={stocksPager.setPage} onPageSizeChange={stocksPager.setPageSize} />
        ) : tab === "ledger" ? (
          <PaginationBar page={ledgerPager.page} totalPages={ledgerPager.totalPages} totalItems={ledgerPager.totalItems} pageSize={ledgerPager.pageSize} onPageChange={ledgerPager.setPage} onPageSizeChange={ledgerPager.setPageSize} />
        ) : (
          <PaginationBar page={whPager.page} totalPages={whPager.totalPages} totalItems={whPager.totalItems} pageSize={whPager.pageSize} onPageChange={whPager.setPage} onPageSizeChange={whPager.setPageSize} />
        )}
      </Card>

      <Modal open={adjOpen} onClose={() => setAdjOpen(false)} title="Cycle-Count Stock Adjustment">
        <form onSubmit={handleAdj} className="space-y-3">
          <Select value={adjForm.warehouse_id} onChange={(e) => setAdjForm({ ...adjForm, warehouse_id: e.target.value })} required>
            <option value="">Select Warehouse...</option>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name_en}</option>)}
          </Select>
          <Select value={adjForm.part_id} onChange={(e) => setAdjForm({ ...adjForm, part_id: e.target.value })} required>
            <option value="">Select Spare Part...</option>
            {uniqueParts.map((p) => <option key={p.spare_part_id} value={p.spare_part_id}>{p.sku} — {p.part_name_en}</option>)}
          </Select>
          <div className="grid grid-cols-2 gap-3">
            <Input type="number" step="0.1" value={adjForm.qty_delta} onChange={(e) => setAdjForm({ ...adjForm, qty_delta: e.target.value })} placeholder="Qty Delta (+/-)" required />
            <Select value={adjForm.reason_code} onChange={(e) => setAdjForm({ ...adjForm, reason_code: e.target.value })}>
              <option value="COUNT_VARIANCE">Count Variance</option>
              <option value="DAMAGE">Damage</option>
              <option value="SHRINKAGE">Shrinkage</option>
            </Select>
          </div>
          <Input value={adjForm.notes} onChange={(e) => setAdjForm({ ...adjForm, notes: e.target.value })} placeholder="Audit notes" />
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setAdjOpen(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Post Adjustment</Button>
          </div>
        </form>
      </Modal>

      <Modal open={xferOpen} onClose={() => setXferOpen(false)} title="Inter-Warehouse Stock Transfer">
        <form onSubmit={handleXfer} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Select value={xferForm.from_warehouse_id} onChange={(e) => setXferForm({ ...xferForm, from_warehouse_id: e.target.value })} required>
              <option value="">From Warehouse...</option>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name_en}</option>)}
            </Select>
            <Select value={xferForm.to_warehouse_id} onChange={(e) => setXferForm({ ...xferForm, to_warehouse_id: e.target.value })} required>
              <option value="">To Warehouse...</option>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name_en}</option>)}
            </Select>
          </div>
          <Select value={xferForm.part_id} onChange={(e) => setXferForm({ ...xferForm, part_id: e.target.value })} required>
            <option value="">Select Spare Part...</option>
            {uniqueParts.map((p) => <option key={p.spare_part_id} value={p.spare_part_id}>{p.sku} — {p.part_name_en}</option>)}
          </Select>
          <Input type="number" step="0.1" min="0.1" value={xferForm.quantity} onChange={(e) => setXferForm({ ...xferForm, quantity: e.target.value })} required />
          <Input value={xferForm.notes} onChange={(e) => setXferForm({ ...xferForm, notes: e.target.value })} placeholder="Transfer reason" />
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setXferOpen(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Execute Transfer</Button>
          </div>
        </form>
      </Modal>

      <Modal open={whOpen} onClose={() => setWhOpen(false)} title={tr("Add Warehouse")}>
        <form onSubmit={handleCreateWh} className="space-y-3">
          <Input placeholder="Code (e.g. WH-BAYS)*" value={whForm.code} onChange={(e) => setWhForm({ ...whForm, code: e.target.value })} required />
          <Input placeholder="Warehouse Name (EN)*" value={whForm.name_en} onChange={(e) => setWhForm({ ...whForm, name_en: e.target.value })} required />
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setWhOpen(false)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="secondary">{tr("Save")}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={retOpen} onClose={() => setRetOpen(false)} title={tr("Customer Part Return (Stock In)")}>
        <form onSubmit={handleCustReturn} className="space-y-3">
          <Select value={retForm.warehouse_id} onChange={(e) => setRetForm({ ...retForm, warehouse_id: e.target.value })} required>
            <option value="">Select Warehouse...</option>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name_en}</option>)}
          </Select>
          <Select value={retForm.part_id} onChange={(e) => setRetForm({ ...retForm, part_id: e.target.value })} required>
            <option value="">Select Spare Part...</option>
            {uniqueParts.map((p) => <option key={p.spare_part_id} value={p.spare_part_id}>{p.sku} — {p.part_name_en}</option>)}
          </Select>
          <Input type="number" step="0.1" min="0.1" placeholder={tr("Qty")} value={retForm.quantity} onChange={(e) => setRetForm({ ...retForm, quantity: e.target.value })} required />
          <Input placeholder="Invoice / Ref #" value={retForm.reference_no} onChange={(e) => setRetForm({ ...retForm, reference_no: e.target.value })} />
          <Input placeholder={tr("Reason / Notes")} value={retForm.notes} onChange={(e) => setRetForm({ ...retForm, notes: e.target.value })} />
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setRetOpen(false)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="secondary">{tr("Post Return")}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
