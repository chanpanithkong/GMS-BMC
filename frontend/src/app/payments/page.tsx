"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Calculator, CheckCircle } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, formatKHRDirect, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, statusTone, usePagination } from "@/components/ui";

interface PaymentRow {
  id: string;
  payment_no: string;
  method: string;
  currency: string;
  amount_native: number;
  amount_usd_equiv: number;
  paid_at: string;
}
interface ClosingRow {
  id: string;
  closing_no: string;
  shift_date: string;
  expected_usd: number;
  expected_khr: number;
  counted_usd: number;
  counted_khr: number;
  variance_usd: number;
  status: string;
}

export default function PaymentsPage() {
  const { t, tr, can } = useAuth();
  const [tab, setTab] = useState<"receipts" | "closings">("receipts");
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [closings, setClosings] = useState<ClosingRow[]>([]);
  const paymentsPager = usePagination(payments);
  const closingsPager = usePagination(closings);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeForm, setCloseForm] = useState({
    shift_date: new Date().toISOString().slice(0, 10),
    counted_usd: "0",
    counted_khr: "0",
    notes: "",
  });

  const load = useCallback(async () => {
    const [p, c] = await Promise.all([
      apiFetch<PaymentRow[]>("/payments"),
      apiFetch<ClosingRow[]>("/cash-closings"),
    ]);
    setPayments(p);
    setClosings(c);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const submitClosing = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch("/cash-closings", {
      method: "POST",
      body: JSON.stringify({
        shift_date: closeForm.shift_date,
        counted_usd: Number(closeForm.counted_usd || 0),
        counted_khr: Number(closeForm.counted_khr || 0),
        notes: closeForm.notes,
      }),
    });
    setCloseOpen(false);
    setTab("closings");
    await load();
  };

  const approveClosing = async (id: string) => {
    await apiFetch(`/cash-closings/${id}/approve`, { method: "POST" });
    await load();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.payments}
        subtitle="Sequential payment receipts (PAY-YYYY-NNNNN) & Daily Cashier Shift Cash Closing (BR-018)"
        action={
          can("payments", "create") && (
            <Button variant="secondary" onClick={() => setCloseOpen(true)}>
              <Calculator className="h-4 w-4" /> {tr("Daily Cash Closing")}
            </Button>
          )
        }
      />

      <div className="flex gap-2">
        <Button size="sm" variant={tab === "receipts" ? "primary" : "outline"} onClick={() => setTab("receipts")}>
          Payment Receipts ({payments.length})
        </Button>
        <Button size="sm" variant={tab === "closings" ? "primary" : "outline"} onClick={() => setTab("closings")}>
          Daily Cash Closings ({closings.length})
        </Button>
      </div>

      <Card className="p-4 overflow-x-auto">
        {tab === "receipts" ? (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <th className="py-3 px-2">{tr("Receipt #")}</th>
                <th className="py-3 px-2">{tr("Method")}</th>
                <th className="py-3 px-2">{tr("Native Tender")}</th>
                <th className="py-3 px-2">{tr("USD Equiv")}</th>
                <th className="py-3 px-2">{tr("Paid At")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {paymentsPager.pagedItems.map((p) => (
                <tr key={p.id}>
                  <td className="py-3 px-2 font-mono text-xs font-bold">{p.payment_no}</td>
                  <td className="py-3 px-2"><Badge tone="blue">{p.method}</Badge></td>
                  <td className="py-3 px-2 font-medium">
                    {p.currency === "KHR" ? formatKHRDirect(p.amount_native) : formatUSD(p.amount_native)}
                  </td>
                  <td className="py-3 px-2 font-semibold">{formatUSD(p.amount_usd_equiv)}</td>
                  <td className="py-3 px-2 text-xs text-muted-foreground">{new Date(p.paid_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <th className="py-3 px-2">{tr("Closing #")}</th>
                <th className="py-3 px-2">{tr("Shift Date")}</th>
                <th className="py-3 px-2">{tr("Expected (USD / KHR)")}</th>
                <th className="py-3 px-2">{tr("Counted (USD / KHR)")}</th>
                <th className="py-3 px-2">{tr("Variance ($)")}</th>
                <th className="py-3 px-2">{tr("Status")}</th>
                <th className="py-3 px-2 text-right">{tr("Actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {closingsPager.pagedItems.map((c) => (
                <tr key={c.id}>
                  <td className="py-3 px-2 font-mono text-xs font-bold">{c.closing_no}</td>
                  <td className="py-3 px-2">{c.shift_date}</td>
                  <td className="py-3 px-2 text-xs">{formatUSD(c.expected_usd)} / {formatKHRDirect(c.expected_khr)}</td>
                  <td className="py-3 px-2 text-xs">{formatUSD(c.counted_usd)} / {formatKHRDirect(c.counted_khr)}</td>
                  <td className="py-3 px-2 font-bold">{formatUSD(c.variance_usd)}</td>
                  <td className="py-3 px-2"><Badge tone={statusTone(c.status)}>{c.status.replaceAll("_", " ")}</Badge></td>
                  <td className="py-3 px-2 text-right">
                    {c.status === "PENDING_SUPERVISOR_APPROVAL" && can("payments", "approve") && (
                      <Button size="sm" variant="secondary" onClick={() => approveClosing(c.id)}>
                        <CheckCircle className="h-3.5 w-3.5" /> {tr("Approve Variance")}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === "receipts" ? (
          <PaginationBar
            page={paymentsPager.page}
            totalPages={paymentsPager.totalPages}
            totalItems={paymentsPager.totalItems}
            pageSize={paymentsPager.pageSize}
            onPageChange={paymentsPager.setPage}
            onPageSizeChange={paymentsPager.setPageSize}
          />
        ) : (
          <PaginationBar
            page={closingsPager.page}
            totalPages={closingsPager.totalPages}
            totalItems={closingsPager.totalItems}
            pageSize={closingsPager.pageSize}
            onPageChange={closingsPager.setPage}
            onPageSizeChange={closingsPager.setPageSize}
          />
        )}
      </Card>

      <Modal open={closeOpen} onClose={() => setCloseOpen(false)} title="Daily Cashier Cash Closing Wizard">
        <form onSubmit={submitClosing} className="space-y-3">
          <div className="rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">
            Variances exceeding +/- $2.00 USD (or 8,000 KHR) automatically flag for Accountant/Manager sign-off (BR-018).
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">Shift Date</label>
            <Input type="date" value={closeForm.shift_date} onChange={(e) => setCloseForm({ ...closeForm, shift_date: e.target.value })} required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Physical Cash Counted (USD)</label>
              <Input type="number" step="0.01" value={closeForm.counted_usd} onChange={(e) => setCloseForm({ ...closeForm, counted_usd: e.target.value })} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Physical Cash Counted (KHR)</label>
              <Input type="number" step="100" value={closeForm.counted_khr} onChange={(e) => setCloseForm({ ...closeForm, counted_khr: e.target.value })} required />
            </div>
          </div>
          <Input placeholder="Shift notes" value={closeForm.notes} onChange={(e) => setCloseForm({ ...closeForm, notes: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCloseOpen(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Submit Cash Closing</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
