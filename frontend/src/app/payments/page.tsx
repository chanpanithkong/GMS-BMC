"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Calculator, CheckCircle, Ban, FileDown } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, downloadFile, formatKHRDirect, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, statusTone, Th, usePagination } from "@/components/ui";

interface PaymentRow {
  id: string;
  payment_no: string;
  method: string;
  currency: string;
  amount_native: number;
  amount_usd_equiv: number;
  is_voided?: boolean;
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

interface RefundRow {
  id: string;
  refund_no: string;
  invoice_number: string;
  customer_name: string;
  amount_usd: number;
  method: string;
  reason: string;
  status: string;
}

export default function PaymentsPage() {
  const { t, tr, can } = useAuth();
  const [tab, setTab] = useState<"receipts" | "closings" | "refunds" | "deposits">("receipts");
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [closings, setClosings] = useState<ClosingRow[]>([]);
  const [refunds, setRefunds] = useState<RefundRow[]>([]);
  const [deposits, setDeposits] = useState<{
    id: string;
    deposit_no: string;
    customer_id: string;
    customer_name: string;
    amount_usd: number;
    applied_amount_usd: number;
    remaining_usd: number;
    method: string;
    status: string;
    notes?: string;
    created_at: string;
  }[]>([]);
  const [customers, setCustomers] = useState<{ id: string; customer_code: string; name_en: string }[]>([]);
  const [invoices, setInvoices] = useState<{ id: string; invoice_number: string; customer_name: string; paid_amount_usd: number }[]>([]);
  const [openInvoices, setOpenInvoices] = useState<{ id: string; invoice_number: string; customer_name: string; balance_due_usd: number }[]>([]);
  const paymentsPager = usePagination(payments);
  const closingsPager = usePagination(closings);
  const refundsPager = usePagination(refunds);
  const depositsPager = usePagination(deposits);
  const [closeOpen, setCloseOpen] = useState(false);
  const [rfdOpen, setRfdOpen] = useState(false);
  const [depOpen, setDepOpen] = useState(false);
  const [applyTarget, setApplyTarget] = useState<{ id: string; deposit_no: string; remaining_usd: number } | null>(null);
  const [rfdForm, setRfdForm] = useState({ invoice_id: "", amount_usd: "10.00", method: "BANK", reason: "" });
  const [depForm, setDepForm] = useState({ customer_id: "", amount_usd: "50.00", method: "CASH_USD", notes: "" });
  const [applyForm, setApplyForm] = useState({ invoice_id: "", amount_usd: "" });
  const [closeForm, setCloseForm] = useState({
    shift_date: new Date().toISOString().slice(0, 10),
    counted_usd: "0",
    counted_khr: "0",
    notes: "",
  });

  const load = useCallback(async () => {
    const [p, c, r, inv, dep, cust] = await Promise.all([
      apiFetch<PaymentRow[]>("/payments"),
      apiFetch<ClosingRow[]>("/cash-closings"),
      apiFetch<RefundRow[]>("/payments/refunds"),
      apiFetch<{ id: string; invoice_number: string; customer_name: string; paid_amount_usd: number; balance_due_usd: number; status: string }[]>("/invoices"),
      apiFetch<typeof deposits>("/deposits"),
      apiFetch<{ id: string; customer_code: string; name_en: string }[]>("/customers"),
    ]);
    setPayments(p);
    setClosings(c);
    setRefunds(r);
    setDeposits(dep);
    setCustomers(cust);
    setInvoices(inv.filter((x) => x.paid_amount_usd > 0));
    setOpenInvoices(inv.filter((x) => x.balance_due_usd > 0 && x.status !== "CANCELLED"));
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

  const submitRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch("/payments/refunds", {
      method: "POST",
      body: JSON.stringify({ ...rfdForm, amount_usd: Number(rfdForm.amount_usd) }),
    });
    setRfdOpen(false);
    setTab("refunds");
    await load();
  };

  const approveRefund = async (id: string) => {
    try {
      await apiFetch(`/payments/refunds/${id}/approve`, { method: "POST" });
      await load();
    } catch (ex: unknown) {
      alert(ex instanceof Error ? ex.message : "Approval failed");
    }
  };

  const postRefund = async (id: string) => {
    await apiFetch(`/payments/refunds/${id}/post`, { method: "POST" });
    await load();
  };

  const submitDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch("/deposits", {
      method: "POST",
      body: JSON.stringify({ ...depForm, amount_usd: Number(depForm.amount_usd), currency: "USD" }),
    });
    setDepOpen(false);
    setTab("deposits");
    await load();
  };

  const submitApplyDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!applyTarget) return;
    await apiFetch(`/deposits/${applyTarget.id}/apply`, {
      method: "POST",
      body: JSON.stringify({
        invoice_id: applyForm.invoice_id,
        amount_usd: applyForm.amount_usd ? Number(applyForm.amount_usd) : undefined,
      }),
    });
    setApplyTarget(null);
    await load();
  };

  const voidPayment = async (p: PaymentRow) => {
    const reason = window.prompt(tr("Enter reason to void payment (min 5 chars):"), "Entered wrong amount");
    if (!reason || reason.trim().length < 5) return;
    try {
      await apiFetch(`/payments/${p.id}/void`, { method: "POST", body: JSON.stringify({ reason }) });
      await load();
    } catch (ex: unknown) {
      alert(ex instanceof Error ? ex.message : "Void payment failed");
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.payments}
        subtitle="Sequential payment receipts (PAY-YYYY-NNNNN) & Daily Cashier Shift Cash Closing (BR-018)"
        action={
          can("payments", "create") && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setDepOpen(true)}>
                + {tr("Record Deposit")}
              </Button>
              <Button variant="secondary" onClick={() => setCloseOpen(true)}>
                <Calculator className="h-4 w-4" /> {tr("Daily Cash Closing")}
              </Button>
            </div>
          )
        }
      />

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={tab === "receipts" ? "primary" : "outline"} onClick={() => setTab("receipts")}>
          Payment Receipts ({payments.length})
        </Button>
        <Button size="sm" variant={tab === "closings" ? "primary" : "outline"} onClick={() => setTab("closings")}>
          Daily Cash Closings ({closings.length})
        </Button>
        <Button size="sm" variant={tab === "refunds" ? "primary" : "outline"} onClick={() => setTab("refunds")}>
          {tr("Refunds")} ({refunds.length})
        </Button>
        <Button size="sm" variant={tab === "deposits" ? "primary" : "outline"} onClick={() => setTab("deposits")}>
          {tr("Advance Deposits")} ({deposits.length})
        </Button>
        {can("payments", "create") && (
          <Button size="sm" variant="outline" onClick={() => setRfdOpen(true)}>
            + {tr("Refunds")}
          </Button>
        )}
      </div>

      <Card className="p-4 overflow-x-auto">
        {tab === "receipts" ? (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <Th sortKey="payment_no" pager={paymentsPager}>{tr("Receipt #")}</Th>
                <Th sortKey="method" pager={paymentsPager}>{tr("Method")}</Th>
                <Th sortKey="amount_native" pager={paymentsPager}>{tr("Native Tender")}</Th>
                <Th sortKey="amount_usd_equiv" pager={paymentsPager}>{tr("USD Equiv")}</Th>
                <Th sortKey="paid_at" pager={paymentsPager}>{tr("Paid At")}</Th>
                <Th sortKey="is_voided" pager={paymentsPager}>{tr("Status")}</Th>
                <Th align="right">{tr("Actions")}</Th>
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
                  <td className="py-3 px-2">
                    <Badge tone={p.is_voided ? "rose" : "emerald"}>{p.is_voided ? tr("VOIDED") : tr("POSTED")}</Badge>
                  </td>
                  <td className="py-3 px-2 text-right">
                    {!p.is_voided && can("payments", "approve") && (
                      <Button size="sm" variant="ghost" onClick={() => voidPayment(p)} title={tr("Void Payment")}>
                        <Ban className="h-3.5 w-3.5 text-rose-600" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : tab === "closings" ? (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <Th sortKey="closing_no" pager={closingsPager}>{tr("Closing #")}</Th>
                <Th sortKey="shift_date" pager={closingsPager}>{tr("Shift Date")}</Th>
                <Th sortKey="expected_usd" pager={closingsPager}>{tr("Expected (USD / KHR)")}</Th>
                <Th sortKey="counted_usd" pager={closingsPager}>{tr("Counted (USD / KHR)")}</Th>
                <Th sortKey="variance_usd" pager={closingsPager}>{tr("Variance ($)")}</Th>
                <Th sortKey="status" pager={closingsPager}>{tr("Status")}</Th>
                <Th align="right">{tr("Actions")}</Th>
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
                  <td className="py-3 px-2 text-right space-x-1">
                    <Button
                      size="sm"
                      variant="outline"
                      tooltip={tr("Download Cash Closing Report PDF")}
                      onClick={() => downloadFile(`/cash-closings/${c.id}/pdf`, `${c.closing_no}.pdf`)}
                    >
                      <FileDown className="h-3.5 w-3.5" /> PDF
                    </Button>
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
        ) : tab === "refunds" ? (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <Th sortKey="refund_no" pager={refundsPager}>Refund #</Th>
                <Th sortKey="invoice_number" pager={refundsPager}>Invoice #</Th>
                <Th sortKey="customer_name" pager={refundsPager}>Customer</Th>
                <Th sortKey="amount_usd" pager={refundsPager}>Amount ($)</Th>
                <Th sortKey="reason" pager={refundsPager}>Reason</Th>
                <Th sortKey="status" pager={refundsPager}>Status</Th>
                <Th align="right">Actions</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {refundsPager.pagedItems.map((r) => (
                <tr key={r.id}>
                  <td className="py-3 px-2 font-mono text-xs font-bold">{r.refund_no}</td>
                  <td className="py-3 px-2 font-mono text-xs">{r.invoice_number}</td>
                  <td className="py-3 px-2">{r.customer_name}</td>
                  <td className="py-3 px-2 font-semibold">{formatUSD(r.amount_usd)}</td>
                  <td className="py-3 px-2 text-xs text-muted-foreground">{r.reason}</td>
                  <td className="py-3 px-2"><Badge tone={statusTone(r.status)}>{r.status}</Badge></td>
                  <td className="py-3 px-2 text-right space-x-1">
                    {r.status === "DRAFT" && can("payments", "approve") && (
                      <Button size="sm" variant="outline" onClick={() => approveRefund(r.id)}>Approve</Button>
                    )}
                    {r.status === "APPROVED" && can("payments", "approve") && (
                      <Button size="sm" variant="secondary" onClick={() => postRefund(r.id)}>Post</Button>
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
                <Th sortKey="deposit_no" pager={depositsPager}>Deposit #</Th>
                <Th sortKey="customer_name" pager={depositsPager}>{tr("Customer")}</Th>
                <Th sortKey="method" pager={depositsPager}>{tr("Method")}</Th>
                <Th sortKey="amount_usd" pager={depositsPager}>Deposited</Th>
                <Th sortKey="remaining_usd" pager={depositsPager}>Remaining</Th>
                <Th sortKey="status" pager={depositsPager}>{tr("Status")}</Th>
                <Th align="right">{tr("Actions")}</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {depositsPager.pagedItems.map((d) => (
                <tr key={d.id}>
                  <td className="py-3 px-2 font-mono text-xs font-bold">{d.deposit_no}</td>
                  <td className="py-3 px-2">{d.customer_name}</td>
                  <td className="py-3 px-2"><Badge tone="blue">{d.method}</Badge></td>
                  <td className="py-3 px-2 font-semibold">{formatUSD(d.amount_usd)}</td>
                  <td className="py-3 px-2 font-semibold text-emerald-700">{formatUSD(d.remaining_usd)}</td>
                  <td className="py-3 px-2"><Badge tone={statusTone(d.status)}>{d.status}</Badge></td>
                  <td className="py-3 px-2 text-right">
                    {d.remaining_usd > 0.01 && can("payments", "create") && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setApplyTarget({ id: d.id, deposit_no: d.deposit_no, remaining_usd: d.remaining_usd });
                          setApplyForm({ invoice_id: openInvoices[0]?.id || "", amount_usd: String(d.remaining_usd) });
                        }}
                      >
                        {tr("Apply to Invoice")}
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
        ) : tab === "closings" ? (
          <PaginationBar
            page={closingsPager.page}
            totalPages={closingsPager.totalPages}
            totalItems={closingsPager.totalItems}
            pageSize={closingsPager.pageSize}
            onPageChange={closingsPager.setPage}
            onPageSizeChange={closingsPager.setPageSize}
          />
        ) : tab === "refunds" ? (
          <PaginationBar
            page={refundsPager.page}
            totalPages={refundsPager.totalPages}
            totalItems={refundsPager.totalItems}
            pageSize={refundsPager.pageSize}
            onPageChange={refundsPager.setPage}
            onPageSizeChange={refundsPager.setPageSize}
          />
        ) : (
          <PaginationBar
            page={depositsPager.page}
            totalPages={depositsPager.totalPages}
            totalItems={depositsPager.totalItems}
            pageSize={depositsPager.pageSize}
            onPageChange={depositsPager.setPage}
            onPageSizeChange={depositsPager.setPageSize}
          />
        )}
      </Card>

      <Modal open={depOpen} onClose={() => setDepOpen(false)} title={tr("Record Deposit")}>
        <form onSubmit={submitDeposit} className="space-y-3">
          <Select value={depForm.customer_id} onChange={(e) => setDepForm({ ...depForm, customer_id: e.target.value })} required>
            <option value="">Select Customer...</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>{c.customer_code} — {c.name_en}</option>
            ))}
          </Select>
          <div className="grid grid-cols-2 gap-3">
            <Input type="number" step="0.01" value={depForm.amount_usd} onChange={(e) => setDepForm({ ...depForm, amount_usd: e.target.value })} placeholder="Deposit USD" required />
            <Select value={depForm.method} onChange={(e) => setDepForm({ ...depForm, method: e.target.value })}>
              <option value="CASH_USD">Cash USD</option>
              <option value="KHQR">KHQR</option>
              <option value="BANK">Bank Transfer</option>
              <option value="CARD">Card</option>
            </Select>
          </div>
          <Input value={depForm.notes} onChange={(e) => setDepForm({ ...depForm, notes: e.target.value })} placeholder="Notes (e.g. Pre-order parts deposit)" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setDepOpen(false)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="secondary">{tr("Record Deposit")}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(applyTarget)} onClose={() => setApplyTarget(null)} title={`${tr("Apply to Invoice")} — ${applyTarget?.deposit_no}`}>
        <form onSubmit={submitApplyDeposit} className="space-y-3">
          <div className="rounded-lg bg-muted/40 p-3 text-xs">
            Available Deposit Balance: <b>{formatUSD(applyTarget?.remaining_usd || 0)}</b>
          </div>
          <Select value={applyForm.invoice_id} onChange={(e) => setApplyForm({ ...applyForm, invoice_id: e.target.value })} required>
            <option value="">Select Open Invoice...</option>
            {openInvoices.map((i) => (
              <option key={i.id} value={i.id}>{i.invoice_number} — {i.customer_name} (Due {formatUSD(i.balance_due_usd)})</option>
            ))}
          </Select>
          <Input type="number" step="0.01" value={applyForm.amount_usd} onChange={(e) => setApplyForm({ ...applyForm, amount_usd: e.target.value })} placeholder="Amount to apply (optional)" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setApplyTarget(null)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="secondary">{tr("Apply to Invoice")}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={rfdOpen} onClose={() => setRfdOpen(false)} title="Create Customer Refund">
        <form onSubmit={submitRefund} className="space-y-3">
          <Select value={rfdForm.invoice_id} onChange={(e) => setRfdForm({ ...rfdForm, invoice_id: e.target.value })} required>
            <option value="">Select Paid Invoice...</option>
            {invoices.map((i) => <option key={i.id} value={i.id}>{i.invoice_number} — {i.customer_name} (Paid {formatUSD(i.paid_amount_usd)})</option>)}
          </Select>
          <div className="grid grid-cols-2 gap-3">
            <Input type="number" step="0.01" value={rfdForm.amount_usd} onChange={(e) => setRfdForm({ ...rfdForm, amount_usd: e.target.value })} placeholder="Amount ($)" required />
            <Select value={rfdForm.method} onChange={(e) => setRfdForm({ ...rfdForm, method: e.target.value })}>
              <option value="BANK">Bank Transfer</option>
              <option value="CASH_USD">Cash USD</option>
              <option value="KHQR">KHQR</option>
            </Select>
          </div>
          <Input value={rfdForm.reason} onChange={(e) => setRfdForm({ ...rfdForm, reason: e.target.value })} placeholder="Refund reason (min 5 chars)..." required />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setRfdOpen(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Create Draft Refund</Button>
          </div>
        </form>
      </Modal>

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
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Physical Cash Counted (USD)")}</label>
              <Input type="number" step="0.01" value={closeForm.counted_usd} onChange={(e) => setCloseForm({ ...closeForm, counted_usd: e.target.value })} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Physical Cash Counted (KHR)")}</label>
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
