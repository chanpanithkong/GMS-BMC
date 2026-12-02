"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, formatKHRDirect, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, usePagination } from "@/components/ui";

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
}

export default function ExpensesPage() {
  const { t, tr, can } = useAuth();
  const [rows, setRows] = useState<ExpenseRow[]>([]);
  const pager = usePagination(rows);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    category: "UTILITIES",
    payee_vendor: "",
    description: "",
    amount_usd: "",
    payment_method: "CASH_USD",
  });

  const load = useCallback(async () => {
    setRows(await apiFetch<ExpenseRow[]>("/expenses"));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch("/expenses", {
      method: "POST",
      body: JSON.stringify({ ...form, amount_usd: Number(form.amount_usd) }),
    });
    setOpen(false);
    await load();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.expenses}
        subtitle="Operational expenditure vouchers with locked USD/KHR conversion"
        action={
          can("expenses", "create") && (
            <Button variant="secondary" onClick={() => setOpen(true)}>
              <Plus className="h-4 w-4" /> {tr("Record Expense")}
            </Button>
          )
        }
      />

      <Card className="p-4 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
              <th className="py-3 px-2">{tr("Expense #")}</th>
              <th className="py-3 px-2">{tr("Date")}</th>
              <th className="py-3 px-2">{tr("Category")}</th>
              <th className="py-3 px-2">{tr("Payee")}</th>
              <th className="py-3 px-2">{tr("Description")}</th>
              <th className="py-3 px-2">{tr("Amount (USD)")}</th>
              <th className="py-3 px-2">{tr("Amount (KHR)")}</th>
              <th className="py-3 px-2">{tr("Method")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {pager.pagedItems.map((e) => (
              <tr key={e.id}>
                <td className="py-3 px-2 font-mono text-xs font-bold">{e.expense_no}</td>
                <td className="py-3 px-2 text-xs">{e.expense_date}</td>
                <td className="py-3 px-2"><Badge tone="amber">{e.category}</Badge></td>
                <td className="py-3 px-2 font-medium">{e.payee_vendor}</td>
                <td className="py-3 px-2 text-muted-foreground">{e.description}</td>
                <td className="py-3 px-2 font-semibold">{formatUSD(e.amount_usd)}</td>
                <td className="py-3 px-2 text-muted-foreground">{formatKHRDirect(e.amount_khr)}</td>
                <td className="py-3 px-2"><Badge tone="slate">{e.payment_method}</Badge></td>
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
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Save Expense</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
