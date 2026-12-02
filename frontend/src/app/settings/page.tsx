"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Save } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api";
import { Badge, Button, Card, Input, PageHeader, PaginationBar, Select, usePagination } from "@/components/ui";

interface SettingsData {
  garage_name_en: string;
  garage_name_km: string;
  address: string;
  phone: string;
  email: string;
  vat_tin: string;
  default_lang: string;
  exchange_rate_khr: number;
  vat_rate_pct: number;
  khr_rounding_step: number;
  express_lube_mode: boolean;
  print_template_default: string;
}
interface RoleRow {
  id: string;
  code: string;
  name_en: string;
  name_km?: string;
  permissions: { module: string; can_view: boolean; can_create: boolean; can_update: boolean; can_approve: boolean; can_manage: boolean }[];
}
interface AuditRow {
  id: string;
  role_code: string;
  action: string;
  entity_type: string;
  entity_id: string;
  reason?: string;
  created_at: string;
}

export default function SettingsPage() {
  const { t, tr, can, setExchangeRate } = useAuth();
  const [tab, setTab] = useState<"profile" | "rbac" | "audit">("profile");
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [audits, setAudits] = useState<AuditRow[]>([]);
  const rolesPager = usePagination(roles);
  const auditsPager = usePagination(audits);
  const [savedMsg, setSavedMsg] = useState("");

  const load = useCallback(async () => {
    const [s, r, a] = await Promise.all([
      apiFetch<SettingsData>("/settings"),
      can("users", "view") ? apiFetch<RoleRow[]>("/roles") : Promise.resolve([]),
      can("settings", "view") ? apiFetch<AuditRow[]>("/audit-logs?limit=50") : Promise.resolve([]),
    ]);
    setSettings(s);
    setRoles(r);
    setAudits(a);
  }, [can]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    await apiFetch("/settings", {
      method: "PATCH",
      body: JSON.stringify(settings),
    });
    setExchangeRate(settings.exchange_rate_khr);
    setSavedMsg("Settings saved and active exchange rate updated.");
    setTimeout(() => setSavedMsg(""), 3000);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.settings}
        subtitle="Garage branding, USD/KHR exchange rate, VAT rules, 10-role RBAC matrix & 7-year audit logs"
      />

      <div className="flex gap-2">
        <Button size="sm" variant={tab === "profile" ? "primary" : "outline"} onClick={() => setTab("profile")}>
          {tr("Garage Profile & Currency")}
        </Button>
        <Button size="sm" variant={tab === "rbac" ? "primary" : "outline"} onClick={() => setTab("rbac")}>
          {tr("Roles & RBAC Matrix")}
        </Button>
        <Button size="sm" variant={tab === "audit" ? "primary" : "outline"} onClick={() => setTab("audit")}>
          {tr("Immutable Audit Trail")}
        </Button>
      </div>

      {tab === "profile" && settings && (
        <Card className="p-6 max-w-3xl">
          <form onSubmit={handleSaveSettings} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">Garage Name (EN)</label>
                <Input value={settings.garage_name_en} onChange={(e) => setSettings({ ...settings, garage_name_en: e.target.value })} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">Garage Name (Khmer)</label>
                <Input value={settings.garage_name_km} onChange={(e) => setSettings({ ...settings, garage_name_km: e.target.value })} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">Active USD → KHR Exchange Rate</label>
                <Input
                  type="number"
                  value={settings.exchange_rate_khr}
                  onChange={(e) => setSettings({ ...settings, exchange_rate_khr: Number(e.target.value) })}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">Standard VAT (%)</label>
                <Input
                  type="number"
                  step="0.5"
                  value={settings.vat_rate_pct}
                  onChange={(e) => setSettings({ ...settings, vat_rate_pct: Number(e.target.value) })}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">VAT TIN</label>
                <Input value={settings.vat_tin} onChange={(e) => setSettings({ ...settings, vat_tin: e.target.value })} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">Default Print Template</label>
                <Select value={settings.print_template_default} onChange={(e) => setSettings({ ...settings, print_template_default: e.target.value })}>
                  <option value="A4">A4 Tax Invoice</option>
                  <option value="80MM">80mm Thermal Receipt</option>
                </Select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Address</label>
              <Input value={settings.address} onChange={(e) => setSettings({ ...settings, address: e.target.value })} />
            </div>
            {savedMsg && <div className="rounded-lg bg-emerald-50 p-2.5 text-xs font-medium text-emerald-700">{savedMsg}</div>}
            {can("settings", "update") && (
              <Button type="submit" variant="secondary">
                <Save className="h-4 w-4" /> {tr("Save System Settings")}
              </Button>
            )}
          </form>
        </Card>
      )}

      {tab === "rbac" && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border uppercase text-muted-foreground">
                <th className="py-2.5 px-2">Role Code</th>
                <th className="py-2.5 px-2">Title (EN / KM)</th>
                <th className="py-2.5 px-2">Authorized Modules</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rolesPager.pagedItems.map((r) => (
                <tr key={r.id}>
                  <td className="py-3 px-2 font-mono font-bold">{r.code}</td>
                  <td className="py-3 px-2">
                    <div className="font-medium">{r.name_en}</div>
                    <div className="text-muted-foreground khmer-safe">{r.name_km}</div>
                  </td>
                  <td className="py-3 px-2">
                    <div className="flex flex-wrap gap-1">
                      {r.permissions
                        .filter((p) => p.can_view || p.can_manage)
                        .map((p) => (
                          <Badge key={p.module} tone={p.can_manage ? "indigo" : "slate"}>
                            {p.module}
                          </Badge>
                        ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <PaginationBar
            page={rolesPager.page}
            totalPages={rolesPager.totalPages}
            totalItems={rolesPager.totalItems}
            pageSize={rolesPager.pageSize}
            onPageChange={rolesPager.setPage}
            onPageSizeChange={rolesPager.setPageSize}
          />
        </Card>
      )}

      {tab === "audit" && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border uppercase text-muted-foreground">
                <th className="py-2.5 px-2">Timestamp</th>
                <th className="py-2.5 px-2">Role</th>
                <th className="py-2.5 px-2">Action</th>
                <th className="py-2.5 px-2">Entity</th>
                <th className="py-2.5 px-2">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {auditsPager.pagedItems.map((a) => (
                <tr key={a.id}>
                  <td className="py-2.5 px-2 text-muted-foreground">{new Date(a.created_at).toLocaleString()}</td>
                  <td className="py-2.5 px-2 font-mono">{a.role_code}</td>
                  <td className="py-2.5 px-2"><Badge tone="blue">{a.action}</Badge></td>
                  <td className="py-2.5 px-2">{a.entity_type} ({a.entity_id?.slice(0, 8)})</td>
                  <td className="py-2.5 px-2 text-muted-foreground">{a.reason || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <PaginationBar
            page={auditsPager.page}
            totalPages={auditsPager.totalPages}
            totalItems={auditsPager.totalItems}
            pageSize={auditsPager.pageSize}
            onPageChange={auditsPager.setPage}
            onPageSizeChange={auditsPager.setPageSize}
          />
        </Card>
      )}
    </div>
  );
}
