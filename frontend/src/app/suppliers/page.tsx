"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, Eye, Pencil, Trash2 } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, statusTone, Th, usePagination } from "@/components/ui";

interface SupplierRow {
  id: string;
  supplier_code: string;
  company_name: string;
  contact_person?: string;
  phone: string;
  email?: string;
  address?: string;
  tax_id?: string;
  payment_terms_days: number;
  is_active?: boolean;
  open_pos: number;
  payable_balance_usd: number;
}

interface SupplierPaymentRow {
  id: string;
  payment_ref: string;
  supplier_name: string;
  po_number: string;
  amount_usd: number;
  payment_method: string;
  payment_date: string;
}

interface SupplierDetail extends SupplierRow {
  aging: { current: number; d1_30: number; d31_60: number; d61_90: number; over_90: number };
  purchase_orders: { id: string; po_number: string; order_date: string; status: string; total_amount_usd: number; paid_amount_usd: number }[];
  supplier_invoices: { id: string; invoice_no: string; supplier_inv_no: string; due_date: string; amount_usd: number; status: string }[];
}

export default function SuppliersPage() {
  const { t, tr, can } = useAuth();
  const [tab, setTab] = useState<"suppliers" | "payments">("suppliers");
  const [rows, setRows] = useState<SupplierRow[]>([]);
  const [supPays, setSupPays] = useState<SupplierPaymentRow[]>([]);
  const pager = usePagination(rows);
  const payPager = usePagination(supPays);
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SupplierDetail | null>(null);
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
    const [s, p] = await Promise.all([
      apiFetch<SupplierRow[]>("/suppliers"),
      apiFetch<SupplierPaymentRow[]>("/supplier-payments"),
    ]);
    setRows(s);
    setSupPays(p);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreateOrSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      const payload = { ...form, payment_terms_days: Number(form.payment_terms_days) };
      if (editingId) {
        await apiFetch(`/suppliers/${editingId}`, { method: "PATCH", body: JSON.stringify(payload) });
      } else {
        await apiFetch("/suppliers", { method: "POST", body: JSON.stringify(payload) });
      }
      setOpen(false);
      setEditingId(null);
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
            <Button
              variant="secondary"
              onClick={() => {
                setEditingId(null);
                setForm({ company_name: "", contact_person: "", phone: "", email: "", tax_id: "", payment_terms_days: "30" });
                setOpen(true);
              }}
            >
              <Plus className="h-4 w-4" /> {tr("Register Supplier")}
            </Button>
          )
        }
      />

      <div className="flex gap-2">
        <Button size="sm" variant={tab === "suppliers" ? "primary" : "outline"} onClick={() => setTab("suppliers")}>
          {tr("Suppliers Directory")} ({rows.length})
        </Button>
        <Button size="sm" variant={tab === "payments" ? "primary" : "outline"} onClick={() => setTab("payments")}>
          {tr("Supplier Payments")} ({supPays.length})
        </Button>
      </div>

      <Card className="p-4 overflow-x-auto">
        {tab === "suppliers" ? (
          <>
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                  <Th sortKey="supplier_code" pager={pager}>{tr("Code")}</Th>
                  <Th sortKey="company_name" pager={pager}>{tr("Company Name")}</Th>
                  <Th sortKey="contact_person" pager={pager}>{tr("Contact Person")}</Th>
                  <Th sortKey="phone" pager={pager}>{tr("Phone")}</Th>
                  <Th sortKey="payment_terms_days" pager={pager}>{tr("Terms")}</Th>
                  <Th sortKey="open_pos" pager={pager}>{tr("Open POs")}</Th>
                  <Th sortKey="payable_balance_usd" pager={pager}>{tr("Payable Balance")}</Th>
                  <Th align="right">{tr("Actions")}</Th>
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
                    <td className="py-3 px-2 text-right space-x-1">
                      <Button size="sm" variant="outline" tooltip={tr("View Supplier Aging & Balance")} onClick={async () => setDetail(await apiFetch<SupplierDetail>(`/suppliers/${s.id}`))}>
                        <Eye className="h-3.5 w-3.5" /> {tr("Aging")}
                      </Button>
                      {can("purchasing", "update") && (
                        <Button
                          size="sm"
                          variant="outline"
                          tooltip={tr("Edit Supplier")}
                          onClick={() => {
                            setEditingId(s.id);
                            setForm({
                              company_name: s.company_name,
                              contact_person: s.contact_person || "",
                              phone: s.phone,
                              email: s.email || "",
                              tax_id: s.tax_id || "",
                              payment_terms_days: String(s.payment_terms_days),
                            });
                            setOpen(true);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {can("purchasing", "delete") && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            if (!window.confirm(tr("Deactivate or delete this supplier?"))) return;
                            await apiFetch(`/suppliers/${s.id}`, { method: "DELETE" });
                            await load();
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <PaginationBar page={pager.page} totalPages={pager.totalPages} totalItems={pager.totalItems} pageSize={pager.pageSize} onPageChange={pager.setPage} onPageSizeChange={pager.setPageSize} />
          </>
        ) : (
          <>
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                  <Th sortKey="payment_ref" pager={payPager}>{tr("Ref #")}</Th>
                  <Th sortKey="supplier_name" pager={payPager}>{tr("Supplier")}</Th>
                  <Th sortKey="po_number" pager={payPager}>{tr("PO #")}</Th>
                  <Th sortKey="payment_date" pager={payPager}>{tr("Date")}</Th>
                  <Th sortKey="payment_method" pager={payPager}>{tr("Method")}</Th>
                  <Th sortKey="amount_usd" pager={payPager}>{tr("Amount ($)")}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {payPager.pagedItems.map((sp) => (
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
            <PaginationBar page={payPager.page} totalPages={payPager.totalPages} totalItems={payPager.totalItems} pageSize={payPager.pageSize} onPageChange={payPager.setPage} onPageSizeChange={payPager.setPageSize} />
          </>
        )}
      </Card>

      <Modal open={open} onClose={() => { setOpen(false); setEditingId(null); }} title={editingId ? tr("Edit Supplier") : "Register Supplier"}>
        <form onSubmit={handleCreateOrSave} className="space-y-3">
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

      <Modal open={Boolean(detail)} onClose={() => setDetail(null)} title={detail ? `${detail.supplier_code} — ${detail.company_name}` : ""} maxWidth="max-w-3xl">
        {detail && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-5 gap-2">
              {[
                ["Current", detail.aging.current],
                ["1-30 Days", detail.aging.d1_30],
                ["31-60 Days", detail.aging.d31_60],
                ["61-90 Days", detail.aging.d61_90],
                ["> 90 Days", detail.aging.over_90],
              ].map(([lbl, val]) => (
                <div key={String(lbl)} className="rounded-lg border border-border bg-muted/30 p-2.5">
                  <div className="text-[10px] uppercase text-muted-foreground">{lbl}</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-foreground">{formatUSD(Number(val))}</div>
                </div>
              ))}
            </div>
            <div>
              <h4 className="mb-1.5 font-semibold text-foreground">Purchase Orders ({detail.purchase_orders.length})</h4>
              <div className="space-y-1 max-h-40 overflow-y-auto">
                {detail.purchase_orders.map((po) => (
                  <div key={po.id} className="flex items-center justify-between rounded border border-border px-2.5 py-1.5">
                    <span className="font-mono font-bold">{po.po_number}</span>
                    <span>{po.order_date}</span>
                    <Badge tone={statusTone(po.status)}>{po.status}</Badge>
                    <span className="font-semibold">{formatUSD(po.total_amount_usd)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
