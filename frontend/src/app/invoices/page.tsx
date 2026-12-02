"use client";

import React, { useCallback, useEffect, useState } from "react";
import { FileDown, CreditCard, Ban } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, downloadFile, formatKHRDirect, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, statusTone, usePagination } from "@/components/ui";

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

export default function InvoicesPage() {
  const { t, tr, can } = useAuth();
  const [rows, setRows] = useState<InvoiceRow[]>([]);
  const pager = usePagination(rows);
  const [payTarget, setPayTarget] = useState<InvoiceRow | null>(null);
  const [payForm, setPayForm] = useState({ method: "CASH_USD", currency: "USD", amount_native: "" });
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    setRows(await apiFetch<InvoiceRow[]>("/invoices"));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openPayModal = (inv: InvoiceRow) => {
    setPayTarget(inv);
    setPayForm({ method: "CASH_USD", currency: "USD", amount_native: String(inv.balance_due_usd) });
    setErr("");
  };

  const handlePay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setErr("");
    try {
      await apiFetch(`/invoices/${payTarget.id}/payments`, {
        method: "POST",
        body: JSON.stringify({
          method: payForm.method,
          currency: payForm.currency,
          amount_native: Number(payForm.amount_native),
        }),
      });
      setPayTarget(null);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Payment failed");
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
      />

      <Card className="p-4 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
              <th className="py-3 px-2">{tr("Invoice #")}</th>
              <th className="py-3 px-2">{tr("Customer")}</th>
              <th className="py-3 px-2">{tr("Total (USD)")}</th>
              <th className="py-3 px-2">{tr("Total (KHR)")}</th>
              <th className="py-3 px-2">{tr("Paid")}</th>
              <th className="py-3 px-2">{tr("Balance Due")}</th>
              <th className="py-3 px-2">{tr("Status")}</th>
              <th className="py-3 px-2 text-right">{tr("Actions")}</th>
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
                  <Button size="sm" variant="outline" onClick={() => downloadFile(`/invoices/${inv.id}/pdf?paper_size=A4`, `${inv.invoice_number}-A4.pdf`)}>
                    <FileDown className="h-3.5 w-3.5" /> A4
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => downloadFile(`/invoices/${inv.id}/pdf?paper_size=80MM`, `${inv.invoice_number}-80mm.pdf`)}>
                    80mm
                  </Button>
                  {["UNPAID", "PARTIAL", "OVERDUE"].includes(inv.status) && can("payments", "create") && (
                    <Button size="sm" variant="secondary" onClick={() => openPayModal(inv)}>
                      <CreditCard className="h-3.5 w-3.5" /> {tr("Pay")}
                    </Button>
                  )}
                  {inv.status !== "CANCELLED" && can("invoices", "cancel") && (
                    <Button size="sm" variant="ghost" onClick={() => handleCancel(inv)}>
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

      <Modal open={Boolean(payTarget)} onClose={() => setPayTarget(null)} title={`Collect Payment — ${payTarget?.invoice_number}`}>
        {payTarget && (
          <form onSubmit={handlePay} className="space-y-3">
            <div className="rounded-lg bg-muted/40 p-3 text-xs space-y-1">
              <div><strong>Balance Due:</strong> {formatUSD(payTarget.balance_due_usd)}</div>
              <div><strong>KHR Equiv (Locked @ {payTarget.exchange_rate_khr}):</strong> {formatKHRDirect(payTarget.balance_due_usd * payTarget.exchange_rate_khr)}</div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">Payment Method</label>
                <Select
                  value={payForm.method}
                  onChange={(e) => {
                    const m = e.target.value;
                    const cur = m === "CASH_KHR" ? "KHR" : "USD";
                    const amt = cur === "KHR" ? String(Math.round(payTarget.balance_due_usd * payTarget.exchange_rate_khr)) : String(payTarget.balance_due_usd);
                    setPayForm({ method: m, currency: cur, amount_native: amt });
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
                <label className="mb-1 block text-xs font-medium text-muted-foreground">Currency</label>
                <Select value={payForm.currency} onChange={(e) => setPayForm({ ...payForm, currency: e.target.value })}>
                  <option value="USD">USD ($)</option>
                  <option value="KHR">KHR (៛)</option>
                </Select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Amount ({payForm.currency})*</label>
              <Input type="number" step="0.01" value={payForm.amount_native} onChange={(e) => setPayForm({ ...payForm, amount_native: e.target.value })} required />
            </div>
            {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setPayTarget(null)}>Cancel</Button>
              <Button type="submit" variant="secondary">Record Payment</Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
