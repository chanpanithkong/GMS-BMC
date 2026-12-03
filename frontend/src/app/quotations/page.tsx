"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, FileDown, CheckCircle2, Wrench, RefreshCw, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, downloadFile, formatKHRDirect, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, statusTone, Th, usePagination } from "@/components/ui";

interface QuotationItemRow {
  item_type: string;
  service_id?: string | null;
  spare_part_id?: string | null;
  description_en: string;
  quantity: number;
  unit_price_usd: number;
  discount_usd: number;
}

interface QuotationRow {
  id: string;
  quotation_no: string;
  revision_no: number;
  customer_name: string;
  license_plate: string;
  vehicle_label: string;
  grand_total_usd: number;
  grand_total_khr: number;
  status: string;
  items?: QuotationItemRow[];
  created_at: string;
}
interface VehicleOpt {
  id: string;
  customer_id: string;
  license_plate: string;
  make: string;
  model: string;
}
interface ServiceOpt {
  id: string;
  name_en: string;
  standard_price_usd: number;
}

export default function QuotationsPage() {
  const { t, tr, can } = useAuth();
  const router = useRouter();
  const [rows, setRows] = useState<QuotationRow[]>([]);
  const pager = usePagination(rows);
  const [vehicles, setVehicles] = useState<VehicleOpt[]>([]);
  const [services, setServices] = useState<ServiceOpt[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ vehicle_id: "", service_id: "", discount_usd: "0", notes: "" });

  const load = useCallback(async () => {
    const [qts, vehs, srvs] = await Promise.all([
      apiFetch<QuotationRow[]>("/quotations"),
      apiFetch<VehicleOpt[]>("/vehicles"),
      apiFetch<ServiceOpt[]>("/services"),
    ]);
    setRows(qts);
    setVehicles(vehs);
    setServices(srvs);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const veh = vehicles.find((v) => v.id === form.vehicle_id);
    const srv = services.find((s) => s.id === form.service_id);
    if (!veh || !srv) return;
    await apiFetch("/quotations", {
      method: "POST",
      body: JSON.stringify({
        customer_id: veh.customer_id,
        vehicle_id: veh.id,
        discount_usd: Number(form.discount_usd || 0),
        notes: form.notes,
        items: [
          {
            item_type: "SERVICE",
            service_id: srv.id,
            description_en: srv.name_en,
            quantity: 1,
            unit_price_usd: srv.standard_price_usd,
          },
        ],
      }),
    });
    setOpen(false);
    await load();
  };

  const approveQuote = async (id: string) => {
    const name = window.prompt("Approving customer name:", "Customer Approved");
    if (!name) return;
    await apiFetch(`/quotations/${id}/approve`, {
      method: "POST",
      body: JSON.stringify({ approved_by_name: name }),
    });
    await load();
  };

  const convertToWO = async (id: string) => {
    await apiFetch(`/quotations/${id}/convert-to-wo`, { method: "POST" });
    router.push("/work-orders");
  };

  const reviseQuote = async (q: QuotationRow) => {
    const newPriceStr = window.prompt(tr("Updated primary item unit price (USD):"), String(q.items?.[0]?.unit_price_usd ?? q.grand_total_usd));
    if (!newPriceStr) return;
    const baseItems = q.items && q.items.length > 0
      ? q.items.map((it, i) => ({
          item_type: it.item_type || "SERVICE",
          service_id: it.service_id || null,
          spare_part_id: it.spare_part_id || null,
          description_en: it.description_en,
          quantity: it.quantity || 1,
          unit_price_usd: i === 0 ? Number(newPriceStr) : it.unit_price_usd,
          discount_usd: it.discount_usd || 0,
        }))
      : [{ item_type: "SERVICE", description_en: "Revised Estimate", quantity: 1, unit_price_usd: Number(newPriceStr) }];
    await apiFetch(`/quotations/${q.id}/revise`, {
      method: "POST",
      body: JSON.stringify({ items: baseItems, discount_usd: 0, notes: "Customer requested revision" }),
    });
    await load();
  };

  const rejectQuote = async (id: string) => {
    const reason = window.prompt(tr("Rejection reason:"), "Customer declined estimate");
    if (!reason) return;
    await apiFetch(`/quotations/${id}/reject`, {
      method: "POST",
      body: JSON.stringify({ approved_by_name: "Customer", notes: reason }),
    });
    await load();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.quotations}
        subtitle="Dual-currency USD/KHR repair estimates with revision history & 1-click Work Order conversion"
        action={
          can("quotations", "create") && (
            <Button variant="secondary" onClick={() => setOpen(true)}>
              <Plus className="h-4 w-4" /> {tr("New Quotation")}
            </Button>
          )
        }
      />

      <Card className="p-4 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
              <Th sortKey="quotation_no" pager={pager}>{tr("Quote #")}</Th>
              <Th sortKey="customer_name" pager={pager}>{tr("Customer / Vehicle")}</Th>
              <Th sortKey="grand_total_usd" pager={pager}>{tr("Total (USD)")}</Th>
              <Th sortKey="grand_total_khr" pager={pager}>{tr("Total (KHR)")}</Th>
              <Th sortKey="status" pager={pager}>{tr("Status")}</Th>
              <Th align="right">{tr("Actions")}</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {pager.pagedItems.map((q) => (
              <tr key={q.id} className="hover:bg-muted/40">
                <td className="py-3 px-2">
                  <span className="font-mono text-xs font-bold">{q.quotation_no}</span>
                  <Badge tone="slate" className="ml-1.5">Rev {q.revision_no}</Badge>
                </td>
                <td className="py-3 px-2">
                  <div className="font-medium">{q.customer_name}</div>
                  <div className="text-xs text-muted-foreground">{q.license_plate} · {q.vehicle_label}</div>
                </td>
                <td className="py-3 px-2 font-semibold">{formatUSD(q.grand_total_usd)}</td>
                <td className="py-3 px-2 font-medium text-emerald-700">{formatKHRDirect(q.grand_total_khr)}</td>
                <td className="py-3 px-2"><Badge tone={statusTone(q.status)}>{q.status}</Badge></td>
                <td className="py-3 px-2 text-right space-x-1.5">
                  <Button size="sm" variant="outline" tooltip={tr("Download Quotation PDF")} onClick={() => downloadFile(`/quotations/${q.id}/pdf`, `${q.quotation_no}.pdf`)}>
                    <FileDown className="h-3.5 w-3.5" /> PDF
                  </Button>
                  {q.status === "SENT" && can("quotations", "update") && (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => approveQuote(q.id)}>
                        <CheckCircle2 className="h-3.5 w-3.5" /> {tr("Approve")}
                      </Button>
                      <Button size="sm" variant="outline" tooltip={tr("Create Revised Revision")} onClick={() => reviseQuote(q)}>
                        <RefreshCw className="h-3.5 w-3.5" /> {tr("Revise")}
                      </Button>
                      <Button size="sm" variant="ghost" tooltip={tr("Reject Quotation")} onClick={() => rejectQuote(q.id)}>
                        <XCircle className="h-3.5 w-3.5 text-rose-600" />
                      </Button>
                    </>
                  )}
                  {q.status === "APPROVED" && can("work_orders", "create") && (
                    <Button size="sm" variant="primary" onClick={() => convertToWO(q.id)}>
                      <Wrench className="h-3.5 w-3.5" /> {tr("Convert to WO")}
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

      <Modal open={open} onClose={() => setOpen(false)} title="Create Repair Quotation">
        <form onSubmit={handleCreate} className="space-y-3">
          <Select value={form.vehicle_id} onChange={(e) => setForm({ ...form, vehicle_id: e.target.value })} required>
            <option value="">Select Vehicle...</option>
            {vehicles.map((v) => <option key={v.id} value={v.id}>{v.license_plate} — {v.make} {v.model}</option>)}
          </Select>
          <Select value={form.service_id} onChange={(e) => setForm({ ...form, service_id: e.target.value })} required>
            <option value="">Select Primary Service...</option>
            {services.map((s) => <option key={s.id} value={s.id}>{s.name_en} ({formatUSD(s.standard_price_usd)})</option>)}
          </Select>
          <Input type="number" step="0.01" placeholder="Discount (USD)" value={form.discount_usd} onChange={(e) => setForm({ ...form, discount_usd: e.target.value })} />
          <Input placeholder="Estimate Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Generate Quotation</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
