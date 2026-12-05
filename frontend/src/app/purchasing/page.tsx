"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, PackagePlus, FileDown, RotateCcw, Banknote, CheckCircle, XCircle, Receipt } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, downloadFile, formatUSD } from "@/lib/api";
import { useBarcodeScanner } from "@/lib/use-barcode-scanner";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, statusTone, Th, usePagination } from "@/components/ui";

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
  barcode?: string;
  name_en: string;
  wac_cost_usd: number;
}

interface SupplierInvRow {
  id: string;
  invoice_no: string;
  supplier_inv_no: string;
  supplier_name: string;
  invoice_date: string;
  due_date: string;
  amount_usd: number;
  status: string;
  tolerance_ok: boolean;
}

interface PurchaseReturnRow {
  id: string;
  return_number: string;
  po_number: string;
  sku: string;
  part_name: string;
  quantity: number;
  total_usd: number;
  reason: string;
  created_at: string;
}

interface PurchaseRequisitionRow {
  id: string;
  pr_number: string;
  spare_part_id: string;
  spare_part_sku: string;
  spare_part_name: string;
  uom: string;
  wac_cost_usd: number;
  requested_qty: number;
  status: string;
  notes?: string | null;
  created_at?: string;
}

interface SupplierPaymentRow {
  id: string;
  payment_ref: string;
  supplier_name: string;
  po_number: string;
  amount_usd: number;
  payment_method: string;
  payment_date: string;
  notes?: string;
}

export default function PurchasingPage() {
  const { t, tr, can } = useAuth();
  const [tab, setTab] = useState<"po" | "pr" | "grn" | "si" | "returns" | "payments">("po");
  const [pos, setPos] = useState<PORow[]>([]);
  const [prs, setPrs] = useState<PurchaseRequisitionRow[]>([]);
  const [grns, setGrns] = useState<GRNRow[]>([]);
  const [supInvs, setSupInvs] = useState<SupplierInvRow[]>([]);
  const [returns, setReturns] = useState<PurchaseReturnRow[]>([]);
  const [supPays, setSupPays] = useState<SupplierPaymentRow[]>([]);
  const poPager = usePagination(pos);
  const prPager = usePagination(prs);
  const grnPager = usePagination(grns);
  const siPager = usePagination(supInvs);
  const retPager = usePagination(returns);
  const spayPager = usePagination(supPays);
  const [suppliers, setSuppliers] = useState<SupplierOpt[]>([]);
  const [parts, setParts] = useState<PartOpt[]>([]);
  const [poOpen, setPoOpen] = useState(false);
  const [prOpen, setPrOpen] = useState(false);
  const [prForm, setPrForm] = useState({ spare_part_id: "", requested_qty: "5", notes: "" });
  const [prConvertTarget, setPrConvertTarget] = useState<PurchaseRequisitionRow | null>(null);
  const [prConvertForm, setPrConvertForm] = useState({ supplier_id: "", unit_cost_usd: "" });
  const [grnTarget, setGrnTarget] = useState<PORow | null>(null);
  const [payTarget, setPayTarget] = useState<PORow | null>(null);
  const [retTarget, setRetTarget] = useState<PORow | null>(null);
  const [payForm, setPayForm] = useState({ amount_usd: "", payment_method: "BANK_TRANSFER", notes: "" });
  const [retForm, setRetForm] = useState({ part_id: "", quantity: "1", reason: "Damaged / Defective on arrival" });
  const [err, setErr] = useState("");
  const [supInvNo, setSupInvNo] = useState("");
  const [grnPhotoUrl, setGrnPhotoUrl] = useState("");
  const [siOpen, setSiOpen] = useState(false);
  const [siForm, setSiForm] = useState({ supplier_id: "", purchase_order_id: "", supplier_inv_no: "", due_date: "", amount_usd: "" });
  const [poForm, setPoForm] = useState({ supplier_id: "", part_id: "", qty: "10", unit_cost_usd: "10.00" });

  const load = useCallback(async () => {
    const [p, reqs, g, si, pr, sp, s, pt] = await Promise.all([
      apiFetch<PORow[]>("/purchase-orders"),
      apiFetch<PurchaseRequisitionRow[]>("/purchase-requisitions").catch(() => []),
      apiFetch<GRNRow[]>("/grn"),
      apiFetch<SupplierInvRow[]>("/supplier-invoices"),
      apiFetch<PurchaseReturnRow[]>("/purchase-returns"),
      apiFetch<SupplierPaymentRow[]>("/supplier-payments"),
      apiFetch<SupplierOpt[]>("/suppliers"),
      apiFetch<PartOpt[]>("/spare-parts"),
    ]);
    setPos(p);
    setPrs(reqs);
    setGrns(g);
    setSupInvs(si);
    setReturns(pr);
    setSupPays(sp);
    setSuppliers(s);
    setParts(pt);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useBarcodeScanner((code) => {
    const clean = code.trim().toLowerCase();
    const pt = parts.find((p) => (p.barcode && p.barcode.toLowerCase() === clean) || p.sku.toLowerCase() === clean);
    if (!pt) return;
    if (poOpen) setPoForm((prev) => ({ ...prev, part_id: pt.id, unit_cost_usd: String(pt.wac_cost_usd) }));
    if (prOpen) setPrForm((prev) => ({ ...prev, spare_part_id: pt.id }));
  }, poOpen || prOpen);

  const handleCreatePR = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/purchase-requisitions", {
        method: "POST",
        body: JSON.stringify({
          spare_part_id: prForm.spare_part_id,
          requested_qty: Number(prForm.requested_qty),
          notes: prForm.notes || undefined,
        }),
      });
      setPrOpen(false);
      setPrForm({ spare_part_id: "", requested_qty: "5", notes: "" });
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to create requisition");
    }
  };

  const handleConvertPR = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prConvertTarget) return;
    setErr("");
    try {
      await apiFetch(`/purchase-requisitions/${prConvertTarget.id}/convert-to-po`, {
        method: "POST",
        body: JSON.stringify({
          supplier_id: prConvertForm.supplier_id,
          unit_cost_usd: prConvertForm.unit_cost_usd ? Number(prConvertForm.unit_cost_usd) : undefined,
        }),
      });
      setPrConvertTarget(null);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to convert requisition");
    }
  };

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

  const handleCreateSI = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/supplier-invoices", {
        method: "POST",
        body: JSON.stringify({
          supplier_id: siForm.supplier_id,
          purchase_order_id: siForm.purchase_order_id || undefined,
          supplier_inv_no: siForm.supplier_inv_no,
          due_date: siForm.due_date || undefined,
          amount_usd: Number(siForm.amount_usd),
        }),
      });
      setSiOpen(false);
      setTab("si");
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to record supplier invoice");
    }
  };

  const handleReceiveGRN = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grnTarget) return;
    await apiFetch("/grn", {
      method: "POST",
      body: JSON.stringify({
        po_id: grnTarget.id,
        supplier_inv_no: supInvNo || "SUP-DELIVERY",
        notes: grnPhotoUrl ? `Delivery photo: ${grnPhotoUrl}` : undefined,
        items: grnTarget.items.map((it) => ({
          part_id: it.spare_part_id,
          received_qty: Math.max(0.1, it.ordered_qty - it.received_qty),
          unit_cost_usd: it.unit_cost_usd,
        })),
      }),
    });
    setGrnTarget(null);
    setGrnPhotoUrl("");
    await load();
  };

  const handleSupplierPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setErr("");
    try {
      await apiFetch("/supplier-payments", {
        method: "POST",
        body: JSON.stringify({
          po_id: payTarget.id,
          amount_usd: Number(payForm.amount_usd),
          payment_method: payForm.payment_method,
          notes: payForm.notes,
        }),
      });
      setPayTarget(null);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Payment failed");
    }
  };

  const handleReturnToSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!retTarget || !retForm.part_id) return;
    setErr("");
    try {
      await apiFetch("/purchase-returns", {
        method: "POST",
        body: JSON.stringify({
          po_id: retTarget.id,
          part_id: retForm.part_id,
          quantity: Number(retForm.quantity),
          reason: retForm.reason,
        }),
      });
      setRetTarget(null);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Purchase return failed");
    }
  };

  const partLabel = (pid: string) => {
    const p = parts.find((x) => x.id === pid);
    return p ? `${p.sku} — ${p.name_en}` : pid;
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.purchasing}
        subtitle="Purchase Orders (PO) & Goods Received Notes (GRN) with automated Weighted Average Cost (WAC)"
        action={
          can("purchasing", "create") && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                onClick={async () => {
                  const res = await apiFetch<{ created: boolean; po_number?: string; message?: string }>("/purchase-orders/generate-low-stock", { method: "POST" });
                  alert(res.created ? `Generated draft PO ${res.po_number}` : (res.message || "No low-stock items"));
                  await load();
                }}
              >
                {tr("Generate PO (Low Stock)")}
              </Button>
              <Button variant="outline" onClick={() => { setErr(""); setPrOpen(true); }}>
                <Plus className="h-4 w-4" /> {tr("New Requisition (PR)")}
              </Button>
              <Button variant="outline" onClick={() => { setErr(""); setSiOpen(true); }}>
                <Receipt className="h-4 w-4" /> {tr("Record Supplier Invoice")}
              </Button>
              <Button variant="secondary" onClick={() => setPoOpen(true)}>
                <Plus className="h-4 w-4" /> {tr("New Purchase Order")}
              </Button>
            </div>
          )
        }
      />

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={tab === "po" ? "primary" : "outline"} onClick={() => setTab("po")}>
          Purchase Orders ({pos.length})
        </Button>
        <Button size="sm" variant={tab === "pr" ? "primary" : "outline"} onClick={() => setTab("pr")}>
          {tr("Purchase Requisitions")} ({prs.length})
        </Button>
        <Button size="sm" variant={tab === "grn" ? "primary" : "outline"} onClick={() => setTab("grn")}>
          Goods Received Notes ({grns.length})
        </Button>
        <Button size="sm" variant={tab === "si" ? "primary" : "outline"} onClick={() => setTab("si")}>
          {tr("Supplier Invoices")} ({supInvs.length})
        </Button>
        <Button size="sm" variant={tab === "returns" ? "primary" : "outline"} onClick={() => setTab("returns")}>
          {tr("Purchase Returns")} ({returns.length})
        </Button>
        <Button size="sm" variant={tab === "payments" ? "primary" : "outline"} onClick={() => setTab("payments")}>
          {tr("Supplier Payments")} ({supPays.length})
        </Button>
      </div>

      <Card className="p-4 overflow-x-auto">
        {tab === "po" ? (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <Th sortKey="po_number" pager={poPager}>{tr("PO #")}</Th>
                <Th sortKey="supplier_name" pager={poPager}>{tr("Supplier")}</Th>
                <Th sortKey="order_date" pager={poPager}>{tr("Order Date")}</Th>
                <Th sortKey="total_amount_usd" pager={poPager}>{tr("Total ($)")}</Th>
                <Th sortKey="paid_amount_usd" pager={poPager}>{tr("Paid")}</Th>
                <Th sortKey="status" pager={poPager}>{tr("Status")}</Th>
                <Th align="right">{tr("Actions")}</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {poPager.pagedItems.map((p) => (
                <tr key={p.id} className="hover:bg-muted/40">
                  <td className="py-3 px-2 font-mono text-xs font-bold">{p.po_number}</td>
                  <td className="py-3 px-2">{p.supplier_name}</td>
                  <td className="py-3 px-2 text-xs">{p.order_date}</td>
                  <td className="py-3 px-2 font-semibold">{formatUSD(p.total_amount_usd)}</td>
                  <td className="py-3 px-2 text-xs text-muted-foreground">{formatUSD(p.paid_amount_usd)}</td>
                  <td className="py-3 px-2"><Badge tone={statusTone(p.status)}>{p.status}</Badge></td>
                  <td className="py-3 px-2 text-right space-x-1">
                    <Button size="sm" variant="outline" tooltip={tr("Download Purchase Order PDF")} onClick={() => downloadFile(`/purchase-orders/${p.id}/pdf`, `${p.po_number}.pdf`)}>
                      <FileDown className="h-3.5 w-3.5" /> PDF
                    </Button>
                    {p.status === "DRAFT" && can("purchasing", "approve") && (
                      <Button size="sm" variant="outline" tooltip={tr("Approve Purchase Order")} onClick={async () => { await apiFetch(`/purchase-orders/${p.id}/approve`, { method: "POST" }); await load(); }}>
                        <CheckCircle className="h-3.5 w-3.5 text-emerald-600" /> {tr("Approve")}
                      </Button>
                    )}
                    {["APPROVED", "PARTIAL_RECEIVED"].includes(p.status) && can("purchasing", "create") && (
                      <Button size="sm" variant="secondary" tooltip={tr("Record Goods Received Note (Stock In)")} onClick={() => setGrnTarget(p)}>
                        <PackagePlus className="h-3.5 w-3.5" /> {tr("Receive GRN")}
                      </Button>
                    )}
                    {["DRAFT", "APPROVED"].includes(p.status) && can("purchasing", "cancel") && (
                      <Button
                        size="sm"
                        variant="ghost"
                        tooltip={tr("Cancel Purchase Order")}
                        onClick={async () => {
                          const reason = window.prompt("Cancel PO reason (min 5 chars):", "Cancelled by buyer");
                          if (!reason || reason.trim().length < 5) return;
                          await apiFetch(`/purchase-orders/${p.id}/cancel`, { method: "POST", body: JSON.stringify({ reason }) });
                          await load();
                        }}
                      >
                        <XCircle className="h-3.5 w-3.5 text-rose-600" />
                      </Button>
                    )}
                    {p.paid_amount_usd < p.total_amount_usd && can("purchasing", "approve") && (
                      <Button size="sm" variant="outline" tooltip={tr("Record Supplier Payment")} onClick={() => { setErr(""); setPayTarget(p); setPayForm({ amount_usd: String(Math.max(0.01, p.total_amount_usd - p.paid_amount_usd)), payment_method: "BANK_TRANSFER", notes: "" }); }}>
                        <Banknote className="h-3.5 w-3.5" /> {tr("Pay")}
                      </Button>
                    )}
                    {["PARTIAL_RECEIVED", "RECEIVED"].includes(p.status) && can("purchasing", "create") && (
                      <Button size="sm" variant="ghost" tooltip={tr("Return Parts to Supplier")} onClick={() => { setErr(""); setRetTarget(p); setRetForm({ part_id: p.items[0]?.spare_part_id || "", quantity: "1", reason: "Damaged / Defective on arrival" }); }}>
                        <RotateCcw className="h-3.5 w-3.5 text-rose-600" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : tab === "pr" ? (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <Th sortKey="pr_number" pager={prPager}>{tr("PR #")}</Th>
                <Th sortKey="spare_part_sku" pager={prPager}>{tr("Spare Part")}</Th>
                <Th sortKey="requested_qty" pager={prPager}>{tr("Qty Requested")}</Th>
                <Th sortKey="wac_cost_usd" pager={prPager}>{tr("Est. Cost ($)")}</Th>
                <Th sortKey="notes" pager={prPager}>{tr("Notes")}</Th>
                <Th sortKey="status" pager={prPager}>{tr("Status")}</Th>
                <Th align="right">{tr("Actions")}</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {prPager.pagedItems.map((pr) => (
                <tr key={pr.id}>
                  <td className="py-3 px-2 font-mono text-xs font-bold">{pr.pr_number}</td>
                  <td className="py-3 px-2">
                    <div className="font-medium">{pr.spare_part_name}</div>
                    <div className="font-mono text-xs text-muted-foreground">{pr.spare_part_sku}</div>
                  </td>
                  <td className="py-3 px-2 font-mono text-xs">{pr.requested_qty} {pr.uom}</td>
                  <td className="py-3 px-2 font-semibold">{formatUSD(pr.requested_qty * pr.wac_cost_usd)}</td>
                  <td className="py-3 px-2 text-xs text-muted-foreground">{pr.notes || "—"}</td>
                  <td className="py-3 px-2"><Badge tone={statusTone(pr.status)}>{pr.status}</Badge></td>
                  <td className="py-3 px-2 text-right">
                    {pr.status !== "CONVERTED" && can("purchasing", "create") && (
                      <Button
                        size="sm"
                        variant="secondary"
                        tooltip={tr("Convert Requisition into Draft PO")}
                        onClick={() => {
                          setErr("");
                          setPrConvertTarget(pr);
                          setPrConvertForm({ supplier_id: suppliers[0]?.id || "", unit_cost_usd: String(pr.wac_cost_usd || "10.00") });
                        }}
                      >
                        <PackagePlus className="h-3.5 w-3.5" /> {tr("Convert to PO")}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
              {prPager.pagedItems.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-xs text-muted-foreground">
                    {tr("No purchase requisitions recorded yet.")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        ) : tab === "grn" ? (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <Th sortKey="grn_number" pager={grnPager}>{tr("GRN #")}</Th>
                <Th sortKey="supplier_inv_no" pager={grnPager}>{tr("Supplier Invoice #")}</Th>
                <Th sortKey="received_date" pager={grnPager}>{tr("Received Date")}</Th>
                <Th sortKey="total_received_usd" pager={grnPager}>{tr("Total Value ($)")}</Th>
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
        ) : tab === "si" ? (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <Th sortKey="invoice_no" pager={siPager}>SI #</Th>
                <Th sortKey="supplier_inv_no" pager={siPager}>Vendor Inv #</Th>
                <Th sortKey="supplier_name" pager={siPager}>Supplier</Th>
                <Th sortKey="due_date" pager={siPager}>Due Date</Th>
                <Th sortKey="amount_usd" pager={siPager}>Amount ($)</Th>
                <Th sortKey="status" pager={siPager}>Status</Th>
                <Th align="right">{tr("Actions")}</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {siPager.pagedItems.map((si) => (
                <tr key={si.id}>
                  <td className="py-3 px-2 font-mono text-xs font-bold">{si.invoice_no}</td>
                  <td className="py-3 px-2 font-mono text-xs">{si.supplier_inv_no}</td>
                  <td className="py-3 px-2">{si.supplier_name}</td>
                  <td className="py-3 px-2 text-xs">{si.due_date}</td>
                  <td className="py-3 px-2 font-semibold">{formatUSD(si.amount_usd)}</td>
                  <td className="py-3 px-2"><Badge tone={statusTone(si.status)}>{si.status}</Badge></td>
                  <td className="py-3 px-2 text-right">
                    {si.status === "ON_HOLD" && can("purchasing", "approve") && (
                      <Button size="sm" variant="secondary" onClick={async () => { await apiFetch(`/supplier-invoices/${si.id}/post`, { method: "POST" }); await load(); }}>
                        {tr("Post")}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : tab === "returns" ? (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <Th sortKey="return_number" pager={retPager}>{tr("Return #")}</Th>
                <Th sortKey="po_number" pager={retPager}>{tr("PO #")}</Th>
                <Th sortKey="sku" pager={retPager}>{tr("Spare Part")}</Th>
                <Th sortKey="quantity" pager={retPager}>{tr("Qty")}</Th>
                <Th sortKey="total_usd" pager={retPager}>{tr("Total ($)")}</Th>
                <Th sortKey="reason" pager={retPager}>{tr("Reason")}</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {retPager.pagedItems.map((r) => (
                <tr key={r.id}>
                  <td className="py-3 px-2 font-mono text-xs font-bold">{r.return_number}</td>
                  <td className="py-3 px-2 font-mono text-xs">{r.po_number}</td>
                  <td className="py-3 px-2">{r.sku} — {r.part_name}</td>
                  <td className="py-3 px-2 font-semibold">{r.quantity}</td>
                  <td className="py-3 px-2">{formatUSD(r.total_usd)}</td>
                  <td className="py-3 px-2 text-xs text-muted-foreground">{r.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <Th sortKey="payment_ref" pager={spayPager}>{tr("Ref #")}</Th>
                <Th sortKey="supplier_name" pager={spayPager}>{tr("Supplier")}</Th>
                <Th sortKey="po_number" pager={spayPager}>{tr("PO #")}</Th>
                <Th sortKey="payment_date" pager={spayPager}>{tr("Date")}</Th>
                <Th sortKey="payment_method" pager={spayPager}>{tr("Method")}</Th>
                <Th sortKey="amount_usd" pager={spayPager}>{tr("Amount ($)")}</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {spayPager.pagedItems.map((sp) => (
                <tr key={sp.id}>
                  <td className="py-3 px-2 font-mono text-xs font-bold">{sp.payment_ref}</td>
                  <td className="py-3 px-2 font-medium">{sp.supplier_name}</td>
                  <td className="py-3 px-2 font-mono text-xs">{sp.po_number}</td>
                  <td className="py-3 px-2 text-xs">{sp.payment_date}</td>
                  <td className="py-3 px-2"><Badge tone="blue">{sp.payment_method}</Badge></td>
                  <td className="py-3 px-2 font-semibold text-emerald-700">{formatUSD(sp.amount_usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === "po" ? (
          <PaginationBar page={poPager.page} totalPages={poPager.totalPages} totalItems={poPager.totalItems} pageSize={poPager.pageSize} onPageChange={poPager.setPage} onPageSizeChange={poPager.setPageSize} />
        ) : tab === "pr" ? (
          <PaginationBar page={prPager.page} totalPages={prPager.totalPages} totalItems={prPager.totalItems} pageSize={prPager.pageSize} onPageChange={prPager.setPage} onPageSizeChange={prPager.setPageSize} />
        ) : tab === "grn" ? (
          <PaginationBar page={grnPager.page} totalPages={grnPager.totalPages} totalItems={grnPager.totalItems} pageSize={grnPager.pageSize} onPageChange={grnPager.setPage} onPageSizeChange={grnPager.setPageSize} />
        ) : tab === "si" ? (
          <PaginationBar page={siPager.page} totalPages={siPager.totalPages} totalItems={siPager.totalItems} pageSize={siPager.pageSize} onPageChange={siPager.setPage} onPageSizeChange={siPager.setPageSize} />
        ) : tab === "returns" ? (
          <PaginationBar page={retPager.page} totalPages={retPager.totalPages} totalItems={retPager.totalItems} pageSize={retPager.pageSize} onPageChange={retPager.setPage} onPageSizeChange={retPager.setPageSize} />
        ) : (
          <PaginationBar page={spayPager.page} totalPages={spayPager.totalPages} totalItems={spayPager.totalItems} pageSize={spayPager.pageSize} onPageChange={spayPager.setPage} onPageSizeChange={spayPager.setPageSize} />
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
          <div className="flex items-center gap-2">
            <Input placeholder="Delivery Note Photo URL" value={grnPhotoUrl} onChange={(e) => setGrnPhotoUrl(e.target.value)} />
            <label className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-lg border border-input bg-secondary px-3 text-xs font-medium text-secondary-foreground shadow-sm hover:bg-accent">
              {tr("Upload Delivery Photo")}
              <input
                type="file"
                accept="image/*,.pdf"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f || !grnTarget) return;
                  const fd = new FormData();
                  fd.append("file", f);
                  fd.append("entity_type", "GRN");
                  fd.append("entity_id", grnTarget.id);
                  const up = await apiFetch<{ url: string }>("/attachments", { method: "POST", body: fd });
                  setGrnPhotoUrl(up.url);
                }}
              />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setGrnTarget(null)}>Cancel</Button>
            <Button type="submit" variant="secondary">Confirm Stock Intake</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(payTarget)} onClose={() => setPayTarget(null)} title={`${tr("Supplier Payments")} — ${payTarget?.po_number}`}>
        <form onSubmit={handleSupplierPay} className="space-y-3">
          <Input type="number" step="0.01" placeholder="Amount ($)*" value={payForm.amount_usd} onChange={(e) => setPayForm({ ...payForm, amount_usd: e.target.value })} required />
          <Select value={payForm.payment_method} onChange={(e) => setPayForm({ ...payForm, payment_method: e.target.value })}>
            <option value="BANK_TRANSFER">Bank Transfer</option>
            <option value="CASH_USD">Cash USD</option>
            <option value="KHQR">KHQR</option>
          </Select>
          <Input placeholder={tr("Notes")} value={payForm.notes} onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })} />
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setPayTarget(null)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="secondary">{tr("Record Payment")}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(retTarget)} onClose={() => setRetTarget(null)} title={`${tr("Return to Supplier")} — ${retTarget?.po_number}`}>
        <form onSubmit={handleReturnToSupplier} className="space-y-3">
          <Select value={retForm.part_id} onChange={(e) => setRetForm({ ...retForm, part_id: e.target.value })} required>
            {(retTarget?.items || []).map((it) => (
              <option key={it.spare_part_id} value={it.spare_part_id}>{partLabel(it.spare_part_id)}</option>
            ))}
          </Select>
          <Input type="number" min="0.1" step="0.1" placeholder={tr("Qty")} value={retForm.quantity} onChange={(e) => setRetForm({ ...retForm, quantity: e.target.value })} required />
          <Input placeholder={tr("Reason")} value={retForm.reason} onChange={(e) => setRetForm({ ...retForm, reason: e.target.value })} required />
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setRetTarget(null)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="secondary">{tr("Submit Return")}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={siOpen} onClose={() => setSiOpen(false)} title={tr("Record Supplier Invoice")}>
        <form onSubmit={handleCreateSI} className="space-y-3">
          <Select value={siForm.supplier_id} onChange={(e) => setSiForm({ ...siForm, supplier_id: e.target.value })} required>
            <option value="">Select Supplier...</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.company_name}</option>)}
          </Select>
          <Select
            value={siForm.purchase_order_id}
            onChange={(e) => {
              const matched = pos.find((p) => p.id === e.target.value);
              setSiForm({
                ...siForm,
                purchase_order_id: e.target.value,
                amount_usd: matched ? String(matched.total_amount_usd) : siForm.amount_usd,
              });
            }}
          >
            <option value="">Optional Linked PO...</option>
            {pos.map((p) => <option key={p.id} value={p.id}>{p.po_number} ({formatUSD(p.total_amount_usd)})</option>)}
          </Select>
          <div className="grid grid-cols-2 gap-3">
            <Input placeholder="Supplier Inv #*" value={siForm.supplier_inv_no} onChange={(e) => setSiForm({ ...siForm, supplier_inv_no: e.target.value })} required />
            <Input type="number" step="0.01" placeholder="Amount ($)*" value={siForm.amount_usd} onChange={(e) => setSiForm({ ...siForm, amount_usd: e.target.value })} required />
          </div>
          <Input type="date" placeholder="Due Date" value={siForm.due_date} onChange={(e) => setSiForm({ ...siForm, due_date: e.target.value })} />
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setSiOpen(false)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="secondary">{tr("Record Supplier Invoice")}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={prOpen} onClose={() => setPrOpen(false)} title={tr("Create Purchase Requisition (PR)")}>
        <form onSubmit={handleCreatePR} className="space-y-3">
          <Select value={prForm.spare_part_id} onChange={(e) => setPrForm({ ...prForm, spare_part_id: e.target.value })} required>
            <option value="">{tr("Select Spare Part...")}</option>
            {parts.map((p) => (
              <option key={p.id} value={p.id}>{p.sku} — {p.name_en}</option>
            ))}
          </Select>
          <Input type="number" min="0.1" step="0.1" placeholder={tr("Requested Qty*")} value={prForm.requested_qty} onChange={(e) => setPrForm({ ...prForm, requested_qty: e.target.value })} required />
          <Input placeholder={tr("Justification / Workshop WO# Notes")} value={prForm.notes} onChange={(e) => setPrForm({ ...prForm, notes: e.target.value })} />
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setPrOpen(false)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="secondary">{tr("Submit Requisition")}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(prConvertTarget)} onClose={() => setPrConvertTarget(null)} title={`${tr("Convert PR to Purchase Order")} — ${prConvertTarget?.pr_number}`}>
        <form onSubmit={handleConvertPR} className="space-y-3">
          <div className="rounded-lg bg-muted/40 p-3 text-xs">
            <div className="font-semibold">{prConvertTarget?.spare_part_name} ({prConvertTarget?.spare_part_sku})</div>
            <div className="text-muted-foreground">{tr("Requested Qty")}: {prConvertTarget?.requested_qty} {prConvertTarget?.uom}</div>
          </div>
          <Select value={prConvertForm.supplier_id} onChange={(e) => setPrConvertForm({ ...prConvertForm, supplier_id: e.target.value })} required>
            <option value="">{tr("Select Supplier...")}</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>{s.company_name}</option>
            ))}
          </Select>
          <Input type="number" step="0.01" placeholder={tr("Unit Cost ($)")} value={prConvertForm.unit_cost_usd} onChange={(e) => setPrConvertForm({ ...prConvertForm, unit_cost_usd: e.target.value })} required />
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setPrConvertTarget(null)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="primary">{tr("Create Draft PO")}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
