"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, CheckCircle2, XCircle, Banknote, FileDown, Paperclip } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, downloadFile, formatKHRDirect, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, statusTone, Th, Tooltip, usePagination } from "@/components/ui";

interface ExpenseRow {
  id: string;
  expense_no: string;
  expense_date: string;
  category: string;
  payee_vendor: string;
  description: string;
  amount_usd: number;
  amount_khr: number;
  payment_method: string;
  receipt_url?: string | null;
  status?: string;
  rejection_reason?: string | null;
}

export default function ExpensesPage() {
  const { t, tr, can } = useAuth();
  const [rows, setRows] = useState<ExpenseRow[]>([]);
  const pager = usePagination(rows);
  const [catFilter, setCatFilter] = useState("");
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const [form, setForm] = useState({
    category: "UTILITIES",
    payee_vendor: "",
    description: "",
    amount_usd: "",
    payment_method: "CASH_USD",
    receipt_url: "",
  });

  const load = useCallback(async () => {
    const qs = catFilter ? `?category=${encodeURIComponent(catFilter)}` : "";
    setRows(await apiFetch<ExpenseRow[]>(`/expenses${qs}`));
  }, [catFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/expenses", {
        method: "POST",
        body: JSON.stringify({ ...form, receipt_url: form.receipt_url || undefined, amount_usd: Number(form.amount_usd), status: "SUBMITTED" }),
      });
      setOpen(false);
      await load();
    } catch (ex) {
      setErr((ex as Error).message);
    }
  };

  const handleAction = async (id: string, action: "submit" | "approve" | "reject" | "pay") => {
    setErr("");
    try {
      if (action === "reject") {
        const reason = window.prompt(tr("Rejection reason:"), "Budget exceeded");
        if (!reason) return;
        await apiFetch(`/expenses/${id}/reject`, { method: "POST", body: JSON.stringify({ reason }) });
      } else {
        await apiFetch(`/expenses/${id}/${action}`, { method: "POST", body: "{}" });
      }
      await load();
    } catch (ex) {
      setErr((ex as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.expenses}
        subtitle="Operational expenditure vouchers with locked USD/KHR conversion"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => downloadFile(`/expenses/export${catFilter ? `?category=${encodeURIComponent(catFilter)}` : ""}`, "expenses.csv")}
            >
              <FileDown className="h-3.5 w-3.5" /> {tr("Export CSV")}
            </Button>
            {can("expenses", "create") && (
              <Button variant="secondary" onClick={() => setOpen(true)}>
                <Plus className="h-4 w-4" /> {tr("Record Expense")}
              </Button>
            )}
          </div>
        }
      />

      {err && <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{err}</div>}

      <Card className="p-4 overflow-x-auto space-y-3">
        <div className="flex items-center gap-3">
          <Select className="w-52" value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
            <option value="">{tr("All Categories")}</option>
            {["RENT", "UTILITIES", "CONSUMABLES", "TOOLING", "SUBCONTRACTOR", "MARKETING", "OTHER"].map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </Select>
        </div>
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
              <Th sortKey="expense_no" pager={pager}>{tr("Expense #")}</Th>
              <Th sortKey="expense_date" pager={pager}>{tr("Date")}</Th>
              <Th sortKey="category" pager={pager}>{tr("Category")}</Th>
              <Th sortKey="payee_vendor" pager={pager}>{tr("Payee")}</Th>
              <Th sortKey="description" pager={pager}>{tr("Description")}</Th>
              <Th sortKey="amount_usd" pager={pager}>{tr("Amount (USD)")}</Th>
              <Th sortKey="amount_khr" pager={pager}>{tr("Amount (KHR)")}</Th>
              <Th sortKey="payment_method" pager={pager}>{tr("Method")}</Th>
              <Th sortKey="status" pager={pager}>{tr("Status")}</Th>
              <Th align="right">{tr("Actions")}</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {pager.pagedItems.map((e) => {
              const st = e.status || "PAID";
              return (
                <tr key={e.id}>
                  <td className="py-3 px-2 font-mono text-xs font-bold">{e.expense_no}</td>
                  <td className="py-3 px-2 text-xs">{e.expense_date}</td>
                  <td className="py-3 px-2"><Badge tone="amber">{e.category}</Badge></td>
                  <td className="py-3 px-2 font-medium">{e.payee_vendor}</td>
                  <td className="py-3 px-2 text-muted-foreground">
                    <div className="flex items-center gap-1.5">
                      <span>{e.description}</span>
                      {e.receipt_url && (
                        <Tooltip content={tr("View Receipt")} side="top">
                          <a href={e.receipt_url} target="_blank" rel="noreferrer" aria-label={tr("View Receipt")} className="text-primary hover:underline">
                            <Paperclip className="h-3.5 w-3.5" />
                          </a>
                        </Tooltip>
                      )}
                    </div>
                    {e.rejection_reason && <div className="text-[11px] text-rose-600">{e.rejection_reason}</div>}
                  </td>
                  <td className="py-3 px-2 font-semibold">{formatUSD(e.amount_usd)}</td>
                  <td className="py-3 px-2 text-muted-foreground">{formatKHRDirect(e.amount_khr)}</td>
                  <td className="py-3 px-2"><Badge tone="slate">{e.payment_method}</Badge></td>
                  <td className="py-3 px-2"><Badge tone={statusTone(st)}>{tr(st)}</Badge></td>
                  <td className="py-3 px-2 text-right">
                    <div className="flex justify-end gap-1.5">
                      {st === "DRAFT" && can("expenses", "create") && (
                        <Button size="sm" variant="outline" onClick={() => handleAction(e.id, "submit")}>{tr("Submit")}</Button>
                      )}
                      {st === "SUBMITTED" && can("expenses", "approve") && (
                        <>
                          <Button size="sm" variant="secondary" onClick={() => handleAction(e.id, "approve")} title={tr("Approve")}>
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => handleAction(e.id, "reject")} title={tr("Reject")}>
                            <XCircle className="h-3.5 w-3.5 text-rose-600" />
                          </Button>
                        </>
                      )}
                      {st === "APPROVED" && can("expenses", "approve") && (
                        <Button size="sm" variant="primary" onClick={() => handleAction(e.id, "pay")}>
                          <Banknote className="h-3.5 w-3.5" /> {tr("Mark Paid")}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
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

      <Modal open={open} onClose={() => setOpen(false)} title="Record Operational Expense">
        <form onSubmit={handleCreate} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {["RENT", "UTILITIES", "CONSUMABLES", "TOOLING", "SUBCONTRACTOR", "MARKETING", "OTHER"].map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </Select>
            <Select value={form.payment_method} onChange={(e) => setForm({ ...form, payment_method: e.target.value })}>
              <option value="CASH_USD">Cash USD</option>
              <option value="CASH_KHR">Cash KHR</option>
              <option value="BANK">Bank Transfer</option>
              <option value="KHQR">KHQR</option>
            </Select>
          </div>
          <Input placeholder="Payee / Vendor*" value={form.payee_vendor} onChange={(e) => setForm({ ...form, payee_vendor: e.target.value })} required />
          <Input placeholder="Description*" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} required />
          <Input type="number" step="0.01" placeholder="Amount (USD)*" value={form.amount_usd} onChange={(e) => setForm({ ...form, amount_usd: e.target.value })} required />
          <div className="flex gap-2">
            <Input placeholder={tr("Receipt URL (optional)")} value={form.receipt_url} onChange={(e) => setForm({ ...form, receipt_url: e.target.value })} />
            <label className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-lg border border-input bg-secondary px-3 text-xs font-medium text-secondary-foreground shadow-sm hover:bg-accent">
              {tr("Upload Receipt")}
              <input
                type="file"
                accept="image/*,.pdf"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const fd = new FormData();
                  fd.append("file", f);
                  fd.append("entity_type", "EXPENSE");
                  fd.append("entity_id", "DRAFT");
                  const up = await apiFetch<{ url: string }>("/attachments", { method: "POST", body: fd });
                  setForm((prev) => ({ ...prev, receipt_url: up.url }));
                }}
              />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Save Expense</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
