"use client";

import React, { useCallback, useEffect, useState } from "react";
import { FileDown, CreditCard, Ban, Plus, ShoppingBag, Trash2, Send, Search, FileMinus } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, downloadFile, formatKHRDirect, formatUSD } from "@/lib/api";
import { useBarcodeScanner } from "@/lib/use-barcode-scanner";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, statusTone, Th, usePagination } from "@/components/ui";

interface InvoiceRow {
  id: string;
  invoice_number: string;
  customer_name: string;
  exchange_rate_khr: number;
  grand_total_usd: number;
  grand_total_khr: number;
  paid_amount_usd: number;
  balance_due_usd: number;
  status: string;
  created_at: string;
}

interface CustomerOpt {
  id: string;
  customer_code: string;
  name_en: string;
}

interface PartOpt {
  id: string;
  sku: string;
  barcode?: string;
  name_en: string;
  selling_price_usd: number;
}

interface CounterItem {
  spare_part_id: string;
  description_en: string;
  quantity: number;
  unit_price_usd: number;
}

export default function InvoicesPage() {
  const { t, tr, can } = useAuth();
  const [rows, setRows] = useState<InvoiceRow[]>([]);
  const [customers, setCustomers] = useState<CustomerOpt[]>([]);
  const [parts, setParts] = useState<PartOpt[]>([]);
  const pager = usePagination(rows);
  const [statusFilter, setStatusFilter] = useState("");
  const [q, setQ] = useState("");
  const [infoMsg, setInfoMsg] = useState("");
  const [payTarget, setPayTarget] = useState<InvoiceRow | null>(null);
  const [creditTarget, setCreditTarget] = useState<InvoiceRow | null>(null);
  const [creditForm, setCreditForm] = useState({ amount_usd: "", reason: "Billing adjustment" });
  const [payForm, setPayForm] = useState({ method: "CASH_USD", currency: "USD", amount_native: "", tendered_amount: "" });
  const [counterOpen, setCounterOpen] = useState(false);
  const [counterCust, setCounterCust] = useState("");
  const [counterPartId, setCounterPartId] = useState("");
  const [counterQty, setCounterQty] = useState("1");
  const [counterNotes, setCounterNotes] = useState("Counter Spare Parts Sale");
  const [counterItems, setCounterItems] = useState<CounterItem[]>([]);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (statusFilter) params.set("status", statusFilter);
    if (q) params.set("q", q);
    const [invs, custs, pts] = await Promise.all([
      apiFetch<InvoiceRow[]>(`/invoices?${params.toString()}`),
      apiFetch<CustomerOpt[]>("/customers"),
      apiFetch<PartOpt[]>("/spare-parts"),
    ]);
    setRows(invs);
    setCustomers(custs);
    setParts(pts);
  }, [statusFilter, q]);

  useEffect(() => {
    load();
  }, [load]);

  const openPayModal = (inv: InvoiceRow) => {
    setPayTarget(inv);
    setPayForm({
      method: "CASH_USD",
      currency: "USD",
      amount_native: String(inv.balance_due_usd),
      tendered_amount: String(inv.balance_due_usd),
    });
    setErr("");
  };

  const handlePay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setErr("");
    try {
      const tendered = payForm.tendered_amount.trim() ? Number(payForm.tendered_amount) : undefined;
      await apiFetch(`/invoices/${payTarget.id}/payments`, {
        method: "POST",
        body: JSON.stringify({
          method: payForm.method,
          currency: payForm.currency,
          amount_native: Number(payForm.amount_native),
          tendered_amount: tendered,
        }),
      });
      setPayTarget(null);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Payment failed");
    }
  };

  const handleCreditNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!creditTarget) return;
    setErr("");
    try {
      await apiFetch(`/invoices/${creditTarget.id}/credit-notes`, {
        method: "POST",
        body: JSON.stringify({ amount_usd: Number(creditForm.amount_usd), reason: creditForm.reason }),
      });
      setCreditTarget(null);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Credit note failed");
    }
  };

  const handleSendInvoice = async (inv: InvoiceRow) => {
    const res = await apiFetch<{ channel: string }>(`/invoices/${inv.id}/send`, { method: "POST" });
    setInfoMsg(`${inv.invoice_number} queued via ${res.channel}`);
    setTimeout(() => setInfoMsg(""), 3000);
  };

  const addCounterItem = () => {
    const pt = parts.find((p) => p.id === counterPartId);
    const qty = Math.max(1, Number(counterQty) || 1);
    if (!pt) return;
    setCounterItems((prev) => [
      ...prev,
      {
        spare_part_id: pt.id,
        description_en: `${pt.sku} — ${pt.name_en}`,
        quantity: qty,
        unit_price_usd: pt.selling_price_usd,
      },
    ]);
    setCounterPartId("");
    setCounterQty("1");
  };

  useBarcodeScanner((code) => {
    const clean = code.trim().toLowerCase();
    const pt = parts.find(
      (p) => (p.barcode && p.barcode.toLowerCase() === clean) || p.sku.toLowerCase() === clean
    );
    if (!pt) {
      setErr(`${tr("Barcode / SKU not found")}: ${code}`);
      return;
    }
    setErr("");
    setCounterItems((prev) => {
      const idx = prev.findIndex((x) => x.spare_part_id === pt.id);
      if (idx >= 0) {
        return prev.map((x, i) => (i === idx ? { ...x, quantity: x.quantity + 1 } : x));
      }
      return [
        ...prev,
        {
          spare_part_id: pt.id,
          description_en: `${pt.sku} — ${pt.name_en}`,
          quantity: 1,
          unit_price_usd: pt.selling_price_usd,
        },
      ];
    });
  }, counterOpen);

  const handleCounterCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!counterCust || counterItems.length === 0) return;
    setErr("");
    try {
      await apiFetch("/invoices", {
        method: "POST",
        body: JSON.stringify({
          customer_id: counterCust,
          items: counterItems.map((it) => ({
            item_type: "PART",
            spare_part_id: it.spare_part_id,
            description_en: it.description_en,
            quantity: it.quantity,
            unit_price_usd: it.unit_price_usd,
            is_taxable: true,
          })),
          notes: counterNotes,
        }),
      });
      setCounterOpen(false);
      setCounterItems([]);
      setCounterCust("");
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to create counter invoice");
    }
  };

  const handleCancel = async (inv: InvoiceRow) => {
    const reason = window.prompt("Enter cancellation reason (min 10 chars):");
    if (!reason || reason.trim().length < 10) return;
    await apiFetch(`/invoices/${inv.id}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
    await load();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.invoices}
        subtitle="Dual-currency USD & KHR tax invoices, partial/split payments, A4 & 80mm thermal receipts"
        action={
          can("invoices", "create") && (
            <Button variant="secondary" onClick={() => { setErr(""); setCounterOpen(true); }}>
              <ShoppingBag className="h-4 w-4" /> {tr("Counter Sale")}
            </Button>
          )
        }
      />

      {infoMsg && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-700">{infoMsg}</div>}

      <Card className="p-4 overflow-x-auto space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" placeholder={tr("Search invoice # or customer...")} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Select className="w-48" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">{tr("All Statuses")}</option>
            {["UNPAID", "PARTIAL", "OVERDUE", "PAID", "CANCELLED"].map((st) => (
              <option key={st} value={st}>{tr(st)}</option>
            ))}
          </Select>
        </div>
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
              <Th sortKey="invoice_number" pager={pager}>{tr("Invoice #")}</Th>
              <Th sortKey="customer_name" pager={pager}>{tr("Customer")}</Th>
              <Th sortKey="grand_total_usd" pager={pager}>{tr("Total (USD)")}</Th>
              <Th sortKey="grand_total_khr" pager={pager}>{tr("Total (KHR)")}</Th>
              <Th sortKey="paid_amount_usd" pager={pager}>{tr("Paid")}</Th>
              <Th sortKey="balance_due_usd" pager={pager}>{tr("Balance Due")}</Th>
              <Th sortKey="status" pager={pager}>{tr("Status")}</Th>
              <Th align="right">{tr("Actions")}</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {pager.pagedItems.map((inv) => (
              <tr key={inv.id} className="hover:bg-muted/40">
                <td className="py-3 px-2 font-mono text-xs font-bold">{inv.invoice_number}</td>
                <td className="py-3 px-2 font-medium">{inv.customer_name}</td>
                <td className="py-3 px-2 font-semibold">{formatUSD(inv.grand_total_usd)}</td>
                <td className="py-3 px-2 text-emerald-700 font-medium">{formatKHRDirect(inv.grand_total_khr)}</td>
                <td className="py-3 px-2 text-muted-foreground">{formatUSD(inv.paid_amount_usd)}</td>
                <td className="py-3 px-2 font-bold text-rose-600">{formatUSD(inv.balance_due_usd)}</td>
                <td className="py-3 px-2"><Badge tone={statusTone(inv.status)}>{inv.status}</Badge></td>
                <td className="py-3 px-2 text-right space-x-1">
                  <Button size="sm" variant="outline" tooltip={tr("Download A4 Tax Invoice PDF")} onClick={() => downloadFile(`/invoices/${inv.id}/pdf?paper_size=A4`, `${inv.invoice_number}-A4.pdf`)}>
                    <FileDown className="h-3.5 w-3.5" /> A4
                  </Button>
                  <Button size="sm" variant="outline" tooltip={tr("Download 80mm Thermal Receipt")} onClick={() => downloadFile(`/invoices/${inv.id}/pdf?paper_size=80MM`, `${inv.invoice_number}-80mm.pdf`)}>
                    80mm
                  </Button>
                  <Button size="sm" variant="outline" tooltip={tr("Send Invoice")} onClick={() => handleSendInvoice(inv)}>
                    <Send className="h-3.5 w-3.5" />
                  </Button>
                  {["UNPAID", "PARTIAL", "OVERDUE"].includes(inv.status) && can("payments", "create") && (
                    <Button size="sm" variant="secondary" tooltip={tr("Collect Payment")} onClick={() => openPayModal(inv)}>
                      <CreditCard className="h-3.5 w-3.5" /> {tr("Pay")}
                    </Button>
                  )}
                  {["UNPAID", "PARTIAL", "OVERDUE"].includes(inv.status) && can("invoices", "approve") && (
                    <Button
                      size="sm"
                      variant="outline"
                      tooltip={tr("Issue Credit Note")}
                      onClick={() => {
                        setCreditTarget(inv);
                        setCreditForm({ amount_usd: String(inv.balance_due_usd), reason: "Price / goodwill adjustment" });
                        setErr("");
                      }}
                    >
                      <FileMinus className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  {inv.status !== "CANCELLED" && can("invoices", "cancel") && (
                    <Button size="sm" variant="ghost" tooltip={tr("Cancel Invoice")} onClick={() => handleCancel(inv)}>
                      <Ban className="h-3.5 w-3.5 text-rose-600" />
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

      <Modal open={Boolean(creditTarget)} onClose={() => setCreditTarget(null)} title={`${tr("Credit Note")} — ${creditTarget?.invoice_number}`}>
        <form onSubmit={handleCreditNote} className="space-y-3">
          <Input type="number" step="0.01" placeholder="Credit Amount (USD)*" value={creditForm.amount_usd} onChange={(e) => setCreditForm({ ...creditForm, amount_usd: e.target.value })} required />
          <Input placeholder="Reason (min 5 chars)*" value={creditForm.reason} onChange={(e) => setCreditForm({ ...creditForm, reason: e.target.value })} required />
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCreditTarget(null)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="secondary">{tr("Issue Credit Note")}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(payTarget)} onClose={() => setPayTarget(null)} title={`Collect Payment — ${payTarget?.invoice_number}`}>
        {payTarget && (
          <form onSubmit={handlePay} className="space-y-3">
            <div className="rounded-lg bg-muted/40 p-3 text-xs space-y-1">
              <div><strong>Balance Due:</strong> {formatUSD(payTarget.balance_due_usd)}</div>
              <div><strong>KHR Equiv (Locked @ {payTarget.exchange_rate_khr}):</strong> {formatKHRDirect(payTarget.balance_due_usd * payTarget.exchange_rate_khr)}</div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Payment Method")}</label>
                <Select
                  value={payForm.method}
                  onChange={(e) => {
                    const m = e.target.value;
                    const cur = m === "CASH_KHR" ? "KHR" : "USD";
                    const amt = cur === "KHR" ? String(Math.round(payTarget.balance_due_usd * payTarget.exchange_rate_khr)) : String(payTarget.balance_due_usd);
                    setPayForm({ method: m, currency: cur, amount_native: amt, tendered_amount: amt });
                  }}
                >
                  <option value="CASH_USD">Cash (USD)</option>
                  <option value="CASH_KHR">Cash (KHR ៛)</option>
                  <option value="KHQR">ABA PayWay / KHQR</option>
                  <option value="BANK">Bank Transfer</option>
                  <option value="CARD">Credit / Debit Card</option>
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Currency")}</label>
                <Select value={payForm.currency} onChange={(e) => setPayForm({ ...payForm, currency: e.target.value })}>
                  <option value="USD">USD ($)</option>
                  <option value="KHR">KHR (៛)</option>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">Amount ({payForm.currency})*</label>
                <Input type="number" step="0.01" value={payForm.amount_native} onChange={(e) => setPayForm({ ...payForm, amount_native: e.target.value })} required />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Tendered")} ({payForm.currency})</label>
                <Input type="number" step="0.01" value={payForm.tendered_amount} onChange={(e) => setPayForm({ ...payForm, tendered_amount: e.target.value })} placeholder={payForm.amount_native} />
              </div>
            </div>
            {payForm.tendered_amount && Number(payForm.tendered_amount) > Number(payForm.amount_native || 0) && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                {tr("Change Due")}: {payForm.currency === "KHR"
                  ? formatKHRDirect(Number(payForm.tendered_amount) - Number(payForm.amount_native || 0))
                  : formatUSD(Number(payForm.tendered_amount) - Number(payForm.amount_native || 0))}
              </div>
            )}
            {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setPayTarget(null)}>Cancel</Button>
              <Button type="submit" variant="secondary">Record Payment</Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={counterOpen} onClose={() => setCounterOpen(false)} title={tr("Counter Sale")} maxWidth="max-w-2xl">
        <form onSubmit={handleCounterCreate} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Customer")}*</label>
            <Select value={counterCust} onChange={(e) => setCounterCust(e.target.value)} required>
              <option value="">{tr("Select customer...")}</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.customer_code} — {c.name_en}</option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-12 gap-2 items-end">
            <div className="col-span-7">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Spare Part")}</label>
              <Select value={counterPartId} onChange={(e) => setCounterPartId(e.target.value)}>
                <option value="">{tr("Choose part...")}</option>
                {parts.map((p) => (
                  <option key={p.id} value={p.id}>{p.sku} — {p.name_en} ({formatUSD(p.selling_price_usd)})</option>
                ))}
              </Select>
            </div>
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Qty")}</label>
              <Input type="number" min="1" step="1" value={counterQty} onChange={(e) => setCounterQty(e.target.value)} />
            </div>
            <div className="col-span-3">
              <Button type="button" variant="outline" className="w-full" onClick={addCounterItem} disabled={!counterPartId}>
                <Plus className="h-3.5 w-3.5" /> {tr("Add")}
              </Button>
            </div>
          </div>
          {counterItems.length > 0 && (
            <div className="rounded-lg border border-border divide-y divide-border text-xs">
              {counterItems.map((it, idx) => (
                <div key={idx} className="flex items-center justify-between px-3 py-2">
                  <div>
                    <span className="font-medium">{it.description_en}</span>
                    <span className="ml-2 text-muted-foreground">x{it.quantity}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-semibold">{formatUSD(it.quantity * it.unit_price_usd)}</span>
                    <Button type="button" size="sm" variant="ghost" tooltip={tr("Remove Item")} onClick={() => setCounterItems((prev) => prev.filter((_, i) => i !== idx))}>
                      <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                    </Button>
                  </div>
                </div>
              ))}
              <div className="flex justify-between bg-muted/30 px-3 py-2 font-bold">
                <span>{tr("Subtotal")}</span>
                <span>{formatUSD(counterItems.reduce((acc, x) => acc + x.quantity * x.unit_price_usd, 0))}</span>
              </div>
            </div>
          )}
          <Input placeholder={tr("Notes")} value={counterNotes} onChange={(e) => setCounterNotes(e.target.value)} />
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCounterOpen(false)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="secondary" disabled={!counterCust || counterItems.length === 0}>{tr("Create Invoice")}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
