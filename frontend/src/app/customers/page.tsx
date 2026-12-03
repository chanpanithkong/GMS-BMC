"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, Search, Eye, FileDown, Pencil, Trash2 } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, downloadFile, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, Th, usePagination } from "@/components/ui";

interface CustomerRow {
  id: string;
  customer_code: string;
  customer_type: "INDIVIDUAL" | "CORPORATE";
  name_en: string;
  name_km?: string;
  phone_primary: string;
  telegram_chat_id?: string;
  email?: string;
  vat_tin?: string;
  address?: string;
  credit_limit_usd: number;
  payment_terms_days: number;
  vehicles_count: number;
  total_spend_usd: number;
  balance_due_usd: number;
}

interface CustomerDetail extends CustomerRow {
  vehicles: { id: string; license_plate: string; make: string; model: string; current_odometer_km: number }[];
  work_orders: { id: string; wo_number: string; status: string; created_at: string }[];
  invoices: { id: string; invoice_number: string; status: string; grand_total_usd: number; balance_due_usd: number }[];
}

export default function CustomersPage() {
  const { t, tr, can } = useAuth();
  const [rows, setRows] = useState<CustomerRow[]>([]);
  const pager = usePagination(rows);
  const [q, setQ] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [hasBalance, setHasBalance] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [err, setErr] = useState("");

  const [form, setForm] = useState({
    customer_type: "INDIVIDUAL",
    name_en: "",
    name_km: "",
    phone_primary: "",
    telegram_chat_id: "",
    email: "",
    vat_tin: "",
    address: "",
    credit_limit_usd: "0",
    payment_terms_days: "0",
    notes: "",
  });

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (typeFilter) params.set("type", typeFilter);
    if (hasBalance) params.set("has_balance", "true");
    const data = await apiFetch<CustomerRow[]>(`/customers?${params.toString()}`);
    setRows(data);
  }, [q, typeFilter, hasBalance]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreateOrSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      const payload = {
        ...form,
        credit_limit_usd: Number(form.credit_limit_usd || 0),
        payment_terms_days: Number(form.payment_terms_days || 0),
      };
      if (editingId) {
        await apiFetch(`/customers/${editingId}`, { method: "PATCH", body: JSON.stringify(payload) });
      } else {
        await apiFetch("/customers", { method: "POST", body: JSON.stringify(payload) });
      }
      setCreateOpen(false);
      setEditingId(null);
      setForm({
        customer_type: "INDIVIDUAL",
        name_en: "",
        name_km: "",
        phone_primary: "",
        telegram_chat_id: "",
        email: "",
        vat_tin: "",
        address: "",
        credit_limit_usd: "0",
        payment_terms_days: "0",
        notes: "",
      });
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to save customer");
    }
  };

  const openEdit = (c: CustomerRow) => {
    setEditingId(c.id);
    setForm({
      customer_type: c.customer_type,
      name_en: c.name_en,
      name_km: c.name_km || "",
      phone_primary: c.phone_primary,
      telegram_chat_id: c.telegram_chat_id || "",
      email: c.email || "",
      vat_tin: c.vat_tin || "",
      address: c.address || "",
      credit_limit_usd: String(c.credit_limit_usd),
      payment_terms_days: String(c.payment_terms_days),
      notes: "",
    });
    setErr("");
    setCreateOpen(true);
  };

  const openDetail = async (id: string) => {
    const d = await apiFetch<CustomerDetail>(`/customers/${id}`);
    setDetail(d);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.customers}
        subtitle="Individual vehicle owners & corporate fleet accounts with VAT TIN & credit terms"
        action={
          can("customers", "create") && (
            <Button
              variant="secondary"
              onClick={() => {
                setEditingId(null);
                setForm({
                  customer_type: "INDIVIDUAL",
                  name_en: "",
                  name_km: "",
                  phone_primary: "",
                  telegram_chat_id: "",
                  email: "",
                  vat_tin: "",
                  address: "",
                  credit_limit_usd: "0",
                  payment_terms_days: "0",
                  notes: "",
                });
                setCreateOpen(true);
              }}
            >
              <Plus className="h-4 w-4" /> {tr("Register Customer")}
            </Button>
          )
        }
      />

      <Card className="p-4">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder={tr("Search code, name (EN/KM), phone, plate, or VAT TIN...")}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <Select className="w-44" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">{tr("All Types")}</option>
            <option value="INDIVIDUAL">{tr("Individual")}</option>
            <option value="CORPORATE">{tr("Corporate / Fleet")}</option>
          </Select>
          <label className="flex items-center gap-2 text-sm text-foreground khmer-safe">
            <input type="checkbox" checked={hasBalance} onChange={(e) => setHasBalance(e.target.checked)} />
            {tr("Has Receivable Balance")}
          </label>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <Th sortKey="customer_code" pager={pager}>{tr("Code")}</Th>
                <Th sortKey="name_en" pager={pager}>{tr("Name (EN / KM)")}</Th>
                <Th sortKey="customer_type" pager={pager}>{tr("Type")}</Th>
                <Th sortKey="phone_primary" pager={pager}>{tr("Phone")}</Th>
                <Th sortKey="vehicles_count" pager={pager}>{tr("Vehicles")}</Th>
                <Th sortKey="total_spend_usd" pager={pager}>{tr("Total Spend")}</Th>
                <Th sortKey="balance_due_usd" pager={pager}>{tr("Balance Due")}</Th>
                <Th align="right">{tr("Actions")}</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pager.pagedItems.map((c) => (
                <tr key={c.id} className="hover:bg-muted/40">
                  <td className="py-3 px-2 font-mono text-xs font-semibold">{c.customer_code}</td>
                  <td className="py-3 px-2">
                    <div className="font-medium text-foreground">{c.name_en}</div>
                    {c.name_km && <div className="text-xs text-muted-foreground khmer-safe">{c.name_km}</div>}
                  </td>
                  <td className="py-3 px-2">
                    <Badge tone={c.customer_type === "CORPORATE" ? "indigo" : "slate"}>{c.customer_type}</Badge>
                  </td>
                  <td className="py-3 px-2 font-mono text-xs">{c.phone_primary}</td>
                  <td className="py-3 px-2">{c.vehicles_count}</td>
                  <td className="py-3 px-2 font-medium">{formatUSD(c.total_spend_usd)}</td>
                  <td className="py-3 px-2 font-semibold text-rose-600">{formatUSD(c.balance_due_usd)}</td>
                  <td className="py-3 px-2 text-right space-x-1">
                    {can("customers", "update") && (
                      <Button size="sm" variant="outline" tooltip={tr("Edit Customer")} onClick={() => openEdit(c)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    <Button size="sm" variant="outline" tooltip={tr("View Profile, Vehicles & History")} onClick={() => openDetail(c.id)}>
                      <Eye className="h-3.5 w-3.5" /> {tr("Dossier")}
                    </Button>
                    {can("customers", "delete") && (
                      <Button
                        size="sm"
                        variant="ghost"
                        tooltip={tr("Deactivate / Delete")}
                        onClick={async () => {
                          if (!window.confirm(tr("Deactivate or delete this customer?"))) return;
                          await apiFetch(`/customers/${c.id}`, { method: "DELETE" });
                          await load();
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-sm text-muted-foreground">
                    {t.common.empty}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={pager.page}
          totalPages={pager.totalPages}
          totalItems={pager.totalItems}
          pageSize={pager.pageSize}
          onPageChange={pager.setPage}
          onPageSizeChange={pager.setPageSize}
        />
      </Card>

      <Modal open={createOpen} onClose={() => { setCreateOpen(false); setEditingId(null); }} title={editingId ? tr("Edit Customer") : "Register New Customer"}>
        <form onSubmit={handleCreateOrSave} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Customer Type</label>
              <Select value={form.customer_type} onChange={(e) => setForm({ ...form, customer_type: e.target.value })}>
                <option value="INDIVIDUAL">Individual</option>
                <option value="CORPORATE">Corporate / Fleet</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Primary Phone (Cambodia)*</label>
              <Input
                value={form.phone_primary}
                onChange={(e) => setForm({ ...form, phone_primary: e.target.value })}
                placeholder="012345678 or +85512345678"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Full Name / Company (EN)*</label>
              <Input value={form.name_en} onChange={(e) => setForm({ ...form, name_en: e.target.value })} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Name (Khmer Unicode)</label>
              <Input value={form.name_km} onChange={(e) => setForm({ ...form, name_km: e.target.value })} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Telegram Handle</label>
              <Input value={form.telegram_chat_id} onChange={(e) => setForm({ ...form, telegram_chat_id: e.target.value })} placeholder="@username" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">VAT TIN (Corporate)</label>
              <Input value={form.vat_tin} onChange={(e) => setForm({ ...form, vat_tin: e.target.value })} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Credit Limit (USD)</label>
              <Input type="number" step="0.01" value={form.credit_limit_usd} onChange={(e) => setForm({ ...form, credit_limit_usd: e.target.value })} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Payment Terms (Days)</label>
              <Select value={form.payment_terms_days} onChange={(e) => setForm({ ...form, payment_terms_days: e.target.value })}>
                <option value="0">Cash on Delivery (0)</option>
                <option value="15">Net 15</option>
                <option value="30">Net 30</option>
              </Select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">Address (Province / Khan / Sangkat)</label>
            <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </div>
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="secondary">
              Save Customer
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(detail)} onClose={() => setDetail(null)} title={detail ? `${detail.customer_code} — ${detail.name_en}` : ""} maxWidth="max-w-3xl">
        {detail && (
          <div className="space-y-4 text-sm">
            <div className="flex justify-end">
              <Button size="sm" variant="outline" onClick={() => downloadFile(`/customers/${detail.id}/statement`, `${detail.customer_code}-statement.pdf`)}>
                <FileDown className="h-3.5 w-3.5" /> {tr("Statement PDF")}
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-3 rounded-lg bg-muted/40 p-3 text-xs">
              <div><strong>Phone:</strong> {detail.phone_primary}</div>
              <div><strong>VAT TIN:</strong> {detail.vat_tin || "-"}</div>
              <div><strong>Credit Limit:</strong> {formatUSD(detail.credit_limit_usd)}</div>
              <div><strong>Balance Due:</strong> <span className="font-semibold text-rose-600">{formatUSD(detail.balance_due_usd)}</span></div>
            </div>
            <div>
              <h4 className="mb-2 font-semibold text-foreground">Registered Vehicles ({detail.vehicles.length})</h4>
              <div className="space-y-1.5">
                {detail.vehicles.map((v) => (
                  <div key={v.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                    <span className="font-mono font-bold text-blue-700">{v.license_plate}</span>
                    <span>{v.make} {v.model}</span>
                    <span className="text-xs text-muted-foreground">{v.current_odometer_km.toLocaleString()} km</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <h4 className="mb-2 font-semibold text-foreground">Recent Work Orders ({detail.work_orders.length})</h4>
              <div className="space-y-1">
                {detail.work_orders.map((w) => (
                  <div key={w.id} className="flex justify-between text-xs border-b py-1.5">
                    <span className="font-mono font-medium">{w.wo_number}</span>
                    <Badge tone="blue">{w.status}</Badge>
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
