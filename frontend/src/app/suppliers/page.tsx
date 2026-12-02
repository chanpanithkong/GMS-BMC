"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, formatUSD } from "@/lib/api";
import { Button, Card, Input, Modal, PageHeader, PaginationBar, usePagination } from "@/components/ui";

interface SupplierRow {
  id: string;
  supplier_code: string;
  company_name: string;
  contact_person?: string;
  phone: string;
  email?: string;
  payment_terms_days: number;
  open_pos: number;
  payable_balance_usd: number;
}

export default function SuppliersPage() {
  const { t, tr, can } = useAuth();
  const [rows, setRows] = useState<SupplierRow[]>([]);
  const pager = usePagination(rows);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const [form, setForm] = useState({
    company_name: "",
    contact_person: "",
    phone: "",
    email: "",
    tax_id: "",
    payment_terms_days: "30",
  });

  const load = useCallback(async () => {
    setRows(await apiFetch<SupplierRow[]>("/suppliers"));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/suppliers", {
        method: "POST",
        body: JSON.stringify({ ...form, payment_terms_days: Number(form.payment_terms_days) }),
      });
      setOpen(false);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to save supplier");
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.suppliers}
        subtitle="Spare parts vendors, credit payment terms & Accounts Payable balances"
        action={
          can("purchasing", "create") && (
            <Button variant="secondary" onClick={() => setOpen(true)}>
              <Plus className="h-4 w-4" /> {tr("Register Supplier")}
            </Button>
          )
        }
      />

      <Card className="p-4 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
              <th className="py-3 px-2">{tr("Code")}</th>
              <th className="py-3 px-2">{tr("Company Name")}</th>
              <th className="py-3 px-2">{tr("Contact Person")}</th>
              <th className="py-3 px-2">{tr("Phone")}</th>
              <th className="py-3 px-2">{tr("Terms")}</th>
              <th className="py-3 px-2">{tr("Open POs")}</th>
              <th className="py-3 px-2">{tr("Payable Balance")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {pager.pagedItems.map((s) => (
              <tr key={s.id} className="hover:bg-muted/40">
                <td className="py-3 px-2 font-mono text-xs font-semibold">{s.supplier_code}</td>
                <td className="py-3 px-2 font-medium">{s.company_name}</td>
                <td className="py-3 px-2">{s.contact_person || "-"}</td>
                <td className="py-3 px-2 font-mono text-xs">{s.phone}</td>
                <td className="py-3 px-2">Net {s.payment_terms_days}</td>
                <td className="py-3 px-2">{s.open_pos}</td>
                <td className="py-3 px-2 font-semibold text-amber-700">{formatUSD(s.payable_balance_usd)}</td>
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

      <Modal open={open} onClose={() => setOpen(false)} title="Register Supplier">
        <form onSubmit={handleCreate} className="space-y-3">
          <Input placeholder="Company Name*" value={form.company_name} onChange={(e) => setForm({ ...form, company_name: e.target.value })} required />
          <div className="grid grid-cols-2 gap-3">
            <Input placeholder="Contact Person" value={form.contact_person} onChange={(e) => setForm({ ...form, contact_person: e.target.value })} />
            <Input placeholder="Phone (012345678)*" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} required />
            <Input placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <Input type="number" placeholder="Payment Terms (days)" value={form.payment_terms_days} onChange={(e) => setForm({ ...form, payment_terms_days: e.target.value })} />
          </div>
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Save Supplier</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
