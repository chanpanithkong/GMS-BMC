"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ShieldCheck, FileDown, Search, Plus, Ban, CheckCircle, XCircle, Wrench, BellRing } from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, downloadFile, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, statusTone, Th, usePagination } from "@/components/ui";

interface WarrantyRow {
  id: string;
  warranty_no: string;
  license_plate: string;
  vehicle_label: string;
  customer_name: string;
  coverage_type: string;
  coverage_notes: string;
  warranty_days: number;
  start_date: string;
  end_date: string;
  start_odometer_km: number;
  mileage_limit_km: number;
  max_odometer_km: number;
  status: string;
  claims_count: number;
}

interface ClaimRow {
  id: string;
  claim_no: string;
  warranty_id: string;
  warranty_no: string;
  license_plate: string;
  customer_name: string;
  claim_date: string;
  mileage_at_claim: number;
  issue_description: string;
  status: string;
  claim_work_order_id?: string | null;
  supplier_claim_ref?: string | null;
  cost_usd: number;
}

interface VehicleOpt {
  id: string;
  license_plate: string;
  make: string;
  model: string;
  current_odometer_km: number;
}

export default function WarrantyPage() {
  const { tr, can } = useAuth();
  const [tab, setTab] = useState<"warranties" | "claims" | "check">("warranties");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [warranties, setWarranties] = useState<WarrantyRow[]>([]);
  const [claims, setClaims] = useState<ClaimRow[]>([]);
  const [vehicles, setVehicles] = useState<VehicleOpt[]>([]);
  const [q, setQ] = useState("");
  const [checkQuery, setCheckQuery] = useState("");
  const [checkResults, setCheckResults] = useState<WarrantyRow[] | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [claimTarget, setClaimTarget] = useState<WarrantyRow | null>(null);
  const [infoMsg, setInfoMsg] = useState("");
  const [err, setErr] = useState("");

  const [form, setForm] = useState({
    vehicle_id: "",
    coverage_type: "WORKMANSHIP",
    coverage_notes: "",
    warranty_days: "180",
    mileage_limit_km: "10000",
  });
  const [claimForm, setClaimForm] = useState({
    mileage_at_claim: "",
    issue_description: "",
    supplier_claim_ref: "",
    goodwill_override: false,
  });

  const wPager = usePagination(warranties);
  const cPager = usePagination(claims);

  const load = useCallback(async () => {
    const qs = new URLSearchParams();
    if (q) qs.set("q", q);
    if (statusFilter) qs.set("status", statusFilter);
    const [w, c, v] = await Promise.all([
      apiFetch<WarrantyRow[]>(`/warranties${qs.toString() ? `?${qs.toString()}` : ""}`),
      apiFetch<ClaimRow[]>("/warranties/claims"),
      apiFetch<VehicleOpt[]>("/vehicles"),
    ]);
    setWarranties(w);
    setClaims(c);
    setVehicles(v);
  }, [q, statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/warranties", {
        method: "POST",
        body: JSON.stringify({
          ...form,
          warranty_days: Number(form.warranty_days),
          mileage_limit_km: Number(form.mileage_limit_km),
        }),
      });
      setCreateOpen(false);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to register warranty");
    }
  };

  const handleCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkQuery.trim()) return;
    const res = await apiFetch<WarrantyRow[]>(`/warranties/check?q=${encodeURIComponent(checkQuery)}`);
    setCheckResults(res);
  };

  const handleVoid = async (w: WarrantyRow) => {
    const reason = window.prompt("Void reason (min 5 chars):");
    if (!reason || reason.length < 5) return;
    await apiFetch(`/warranties/${w.id}/void`, { method: "POST", body: JSON.stringify({ reason }) });
    await load();
  };

  const notifyExpiring = async () => {
    const res = await apiFetch<{ notified_count: number }>("/warranties/notify-expiring?days=30", { method: "POST" });
    setInfoMsg(`${tr("Notify Expiring (30d)")}: ${res.notified_count}`);
    setTimeout(() => setInfoMsg(""), 4000);
  };

  const submitClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimTarget) return;
    setErr("");
    try {
      await apiFetch("/warranties/claims", {
        method: "POST",
        body: JSON.stringify({
          warranty_id: claimTarget.id,
          mileage_at_claim: Number(claimForm.mileage_at_claim),
          issue_description: claimForm.issue_description,
          supplier_claim_ref: claimForm.supplier_claim_ref || undefined,
          goodwill_override: claimForm.goodwill_override,
        }),
      });
      setClaimTarget(null);
      setTab("claims");
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Claim rejected");
    }
  };

  const approveClaim = async (id: string) => {
    const res = await apiFetch<{ claim_wo_number: string }>(`/warranties/claims/${id}/approve`, { method: "POST" });
    alert(`Warranty Claim approved. Created zero-price Work Order ${res.claim_wo_number}`);
    await load();
  };

  const rejectClaim = async (id: string) => {
    const reason = window.prompt("Rejection reason:", "Outside warranty terms");
    if (!reason) return;
    await apiFetch(`/warranties/claims/${id}/reject`, { method: "POST", body: JSON.stringify({ reason }) });
    await load();
  };

  const completeClaim = async (id: string) => {
    const raw = window.prompt("Internal warranty cost absorbed (USD):", "0");
    if (raw === null) return;
    await apiFetch(`/warranties/claims/${id}/complete`, {
      method: "POST",
      body: JSON.stringify({ cost_usd: Number(raw) || 0 }),
    });
    await load();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={tr("Warranty & Claims")}
        subtitle="Workmanship & parts warranties, coverage lookup, comeback claims & zero-price warranty work orders (M15)"
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/warranty/maintenance">
              <Button variant="outline">{tr("Maintenance Reminders")}</Button>
            </Link>
            {can("warranty", "create") && (
              <>
                <Button variant="outline" onClick={notifyExpiring}>
                  <BellRing className="h-4 w-4" /> {tr("Notify Expiring (30d)")}
                </Button>
                <Button variant="secondary" onClick={() => setCreateOpen(true)}>
                  <Plus className="h-4 w-4" /> {tr("Register Warranty")}
                </Button>
              </>
            )}
          </div>
        }
      />

      {infoMsg && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-700">{infoMsg}</div>}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={tab === "warranties" ? "primary" : "outline"} onClick={() => setTab("warranties")}>
          {tr("Warranties")} ({warranties.length})
        </Button>
        <Button size="sm" variant={tab === "claims" ? "primary" : "outline"} onClick={() => setTab("claims")}>
          {tr("Warranty Claims")} ({claims.length})
        </Button>
        <Button size="sm" variant={tab === "check" ? "primary" : "outline"} onClick={() => setTab("check")}>
          <Search className="h-3.5 w-3.5" /> {tr("Check Coverage")}
        </Button>
      </div>

      {tab === "warranties" && (
        <Card className="p-4">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[240px] max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9" placeholder={tr("Search warranty #, plate, customer...")} value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {["", "ACTIVE", "EXPIRED", "VOID"].map((st) => (
                <Button key={st || "ALL"} size="sm" variant={statusFilter === st ? "primary" : "outline"} onClick={() => setStatusFilter(st)}>
                  {st ? tr(st) : tr("ALL")}
                </Button>
              ))}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                  <Th sortKey="warranty_no" pager={wPager}>{tr("Warranty #")}</Th>
                  <Th sortKey="license_plate" pager={wPager}>{tr("Vehicle / Customer")}</Th>
                  <Th sortKey="coverage_type" pager={wPager}>{tr("Coverage")}</Th>
                  <Th sortKey="end_date" pager={wPager}>{tr("Valid Dates")}</Th>
                  <Th sortKey="max_odometer_km" pager={wPager}>{tr("Mileage Cap")}</Th>
                  <Th sortKey="status" pager={wPager}>{tr("Status")}</Th>
                  <Th align="right">{tr("Actions")}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {wPager.pagedItems.map((w) => (
                  <tr key={w.id} className="hover:bg-muted/40">
                    <td className="py-3 px-2 font-mono text-xs font-bold">{w.warranty_no}</td>
                    <td className="py-3 px-2">
                      <div className="font-mono font-semibold text-primary">{w.license_plate}</div>
                      <div className="text-xs text-muted-foreground">{w.customer_name}</div>
                    </td>
                    <td className="py-3 px-2">
                      <Badge tone="blue">{w.coverage_type}</Badge>
                      <div className="text-xs text-muted-foreground mt-0.5 max-w-xs truncate">{w.coverage_notes}</div>
                    </td>
                    <td className="py-3 px-2 text-xs font-mono">{w.start_date} → {w.end_date}</td>
                    <td className="py-3 px-2 text-xs font-mono">{w.max_odometer_km.toLocaleString()} km</td>
                    <td className="py-3 px-2"><Badge tone={statusTone(w.status)}>{w.status}</Badge></td>
                    <td className="py-3 px-2 text-right space-x-1">
                      <Button size="sm" variant="outline" tooltip={tr("Download Warranty Certificate PDF")} onClick={() => downloadFile(`/warranties/${w.id}/pdf`, `${w.warranty_no}.pdf`)}>
                        <FileDown className="h-3.5 w-3.5" /> PDF
                      </Button>
                      {w.status === "ACTIVE" && can("warranty", "create") && (
                        <Button
                          size="sm"
                          variant="secondary"
                          tooltip={tr("Submit Warranty Claim")}
                          onClick={() => {
                            setClaimTarget(w);
                            setClaimForm({ mileage_at_claim: String(w.start_odometer_km + 500), issue_description: "", supplier_claim_ref: "", goodwill_override: false });
                            setErr("");
                          }}
                        >
                          <ShieldCheck className="h-3.5 w-3.5" /> {tr("Claim")}
                        </Button>
                      )}
                      {w.status === "ACTIVE" && can("warranty", "cancel") && (
                        <Button size="sm" variant="ghost" tooltip={tr("Void Warranty")} onClick={() => handleVoid(w)}>
                          <Ban className="h-3.5 w-3.5 text-rose-600" />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar page={wPager.page} totalPages={wPager.totalPages} totalItems={wPager.totalItems} pageSize={wPager.pageSize} onPageChange={wPager.setPage} onPageSizeChange={wPager.setPageSize} />
        </Card>
      )}

      {tab === "claims" && (
        <Card className="p-4">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                  <Th sortKey="claim_no" pager={cPager}>{tr("Claim #")}</Th>
                  <Th sortKey="warranty_no" pager={cPager}>{tr("Warranty #")}</Th>
                  <Th sortKey="license_plate" pager={cPager}>{tr("Vehicle / Customer")}</Th>
                  <Th sortKey="mileage_at_claim" pager={cPager}>{tr("Mileage")}</Th>
                  <Th sortKey="issue_description" pager={cPager}>{tr("Issue")}</Th>
                  <Th sortKey="cost_usd" pager={cPager}>{tr("Cost ($)")}</Th>
                  <Th sortKey="status" pager={cPager}>{tr("Status")}</Th>
                  <Th align="right">{tr("Actions")}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {cPager.pagedItems.map((c) => (
                  <tr key={c.id} className="hover:bg-muted/40">
                    <td className="py-3 px-2 font-mono text-xs font-bold">{c.claim_no}</td>
                    <td className="py-3 px-2 font-mono text-xs">{c.warranty_no}</td>
                    <td className="py-3 px-2">
                      <div className="font-mono font-semibold text-primary">{c.license_plate}</div>
                      <div className="text-xs text-muted-foreground">{c.customer_name}</div>
                    </td>
                    <td className="py-3 px-2 font-mono text-xs">{c.mileage_at_claim.toLocaleString()} km</td>
                    <td className="py-3 px-2 text-xs max-w-xs">{c.issue_description}</td>
                    <td className="py-3 px-2 font-medium">{formatUSD(c.cost_usd)}</td>
                    <td className="py-3 px-2"><Badge tone={statusTone(c.status)}>{c.status}</Badge></td>
                    <td className="py-3 px-2 text-right space-x-1">
                      {c.status === "OPEN" && can("warranty", "approve") && (
                        <>
                          <Button size="sm" variant="secondary" tooltip={tr("Approve & Spawn $0 Warranty WO")} onClick={() => approveClaim(c.id)}>
                            <CheckCircle className="h-3.5 w-3.5" /> {tr("Approve")}
                          </Button>
                          <Button size="sm" variant="ghost" tooltip={tr("Reject Claim")} onClick={() => rejectClaim(c.id)}>
                            <XCircle className="h-3.5 w-3.5 text-rose-600" />
                          </Button>
                        </>
                      )}
                      {c.status === "APPROVED" && can("warranty", "update") && (
                        <Button size="sm" variant="secondary" onClick={() => completeClaim(c.id)}>
                          <CheckCircle className="h-3.5 w-3.5" /> {tr("Complete")}
                        </Button>
                      )}
                      {c.claim_work_order_id && (
                        <Link href="/work-orders">
                          <Button size="sm" variant="outline"><Wrench className="h-3.5 w-3.5" /> WO</Button>
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar page={cPager.page} totalPages={cPager.totalPages} totalItems={cPager.totalItems} pageSize={cPager.pageSize} onPageChange={cPager.setPage} onPageSizeChange={cPager.setPageSize} />
        </Card>
      )}

      {tab === "check" && (
        <Card className="p-5 space-y-4">
          <form onSubmit={handleCheck} className="flex flex-wrap gap-3 max-w-xl">
            <Input value={checkQuery} onChange={(e) => setCheckQuery(e.target.value)} placeholder="Enter License Plate, VIN, or Warranty #..." required />
            <Button type="submit" variant="secondary"><Search className="h-4 w-4" /> {tr("Check Coverage")}</Button>
          </form>
          {checkResults && (
            <div className="space-y-2">
              {checkResults.length === 0 ? (
                <p className="text-sm text-muted-foreground">No warranties found matching &ldquo;{checkQuery}&rdquo;.</p>
              ) : (
                checkResults.map((w) => (
                  <div key={w.id} className="flex items-center justify-between rounded-lg border border-border p-3">
                    <div>
                      <div className="font-mono text-sm font-bold">{w.warranty_no} · {w.license_plate}</div>
                      <div className="text-xs text-muted-foreground">{w.coverage_notes} · Expires {w.end_date} / {w.max_odometer_km.toLocaleString()} km</div>
                    </div>
                    <Badge tone={statusTone(w.status)}>{w.status}</Badge>
                  </div>
                ))
              )}
            </div>
          )}
        </Card>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Register Manual Warranty">
        <form onSubmit={handleCreate} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Vehicle*")}</label>
            <Select value={form.vehicle_id} onChange={(e) => setForm({ ...form, vehicle_id: e.target.value })} required>
              <option value="">Select Vehicle...</option>
              {vehicles.map((v) => <option key={v.id} value={v.id}>{v.license_plate} — {v.make} {v.model}</option>)}
            </Select>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Select value={form.coverage_type} onChange={(e) => setForm({ ...form, coverage_type: e.target.value })}>
              <option value="WORKMANSHIP">Workmanship</option>
              <option value="PARTS">Parts Only</option>
              <option value="COMPREHENSIVE">Comprehensive</option>
            </Select>
            <Input type="number" value={form.warranty_days} onChange={(e) => setForm({ ...form, warranty_days: e.target.value })} placeholder="Days (180)" required />
            <Input type="number" value={form.mileage_limit_km} onChange={(e) => setForm({ ...form, mileage_limit_km: e.target.value })} placeholder="Km Cap" required />
          </div>
          <Input value={form.coverage_notes} onChange={(e) => setForm({ ...form, coverage_notes: e.target.value })} placeholder="Coverage description..." required />
          {err && <p className="text-xs text-rose-600">{err}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="secondary">Save Warranty</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(claimTarget)} onClose={() => setClaimTarget(null)} title={`Submit Warranty Claim — ${claimTarget?.warranty_no}`}>
        <form onSubmit={submitClaim} className="space-y-3">
          <div className="rounded-lg bg-muted/40 p-3 text-xs">
            Max Valid Odometer: <b>{claimTarget?.max_odometer_km.toLocaleString()} km</b> · Valid Until: <b>{claimTarget?.end_date}</b>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Odometer at Claim (km)*")}</label>
              <Input type="number" value={claimForm.mileage_at_claim} onChange={(e) => setClaimForm({ ...claimForm, mileage_at_claim: e.target.value })} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Supplier Claim Ref")}</label>
              <Input value={claimForm.supplier_claim_ref} onChange={(e) => setClaimForm({ ...claimForm, supplier_claim_ref: e.target.value })} placeholder="OEM-RMA-001" />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Comeback Issue Description*")}</label>
            <Input value={claimForm.issue_description} onChange={(e) => setClaimForm({ ...claimForm, issue_description: e.target.value })} required />
          </div>
          <label className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="checkbox"
              checked={claimForm.goodwill_override}
              onChange={(e) => setClaimForm({ ...claimForm, goodwill_override: e.target.checked })}
            />
            {tr("Goodwill Override")} (Owner / Manager approval beyond km or expiry cap)
          </label>
          {err && <p className="text-xs text-rose-600">{err}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setClaimTarget(null)}>Cancel</Button>
            <Button type="submit" variant="secondary">Submit Claim</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
