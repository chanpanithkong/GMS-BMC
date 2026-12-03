"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Save, Plus, Power, Send, Shield, Database, FileDown } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, downloadFile } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Select, usePagination } from "@/components/ui";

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
interface RolePerm {
  module: string;
  can_view: boolean;
  can_create: boolean;
  can_update: boolean;
  can_delete?: boolean;
  can_approve: boolean;
  can_cancel?: boolean;
  can_export?: boolean;
  can_manage: boolean;
}
interface RoleRow {
  id: string;
  code: string;
  name_en: string;
  name_km?: string;
  permissions: RolePerm[];
}
interface SystemHealthData {
  database: string;
  counts: Record<string, number>;
  number_prefixes: Record<string, string>;
  sequences: { id: string; doc_type: string; year: number; last_number: number }[];
  integrations?: { key: string; name: string; status: string; endpoint: string }[];
  jobs?: { id: string; job_name: string; status: string; summary?: string; ran_at: string }[];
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
interface UserRow {
  id: string;
  username: string;
  email: string;
  full_name_en: string;
  phone: string;
  role_id: string;
  role_code: string;
  role_name_en: string;
  is_active: boolean;
}
interface BranchRow {
  id: string;
  code: string;
  name_en: string;
  name_km?: string;
  bay_count: number;
  phone?: string;
}
interface TaxCodeRow {
  id: string;
  code: string;
  name_en: string;
  name_km?: string;
  rate_pct: number;
  is_inclusive: boolean;
  is_active: boolean;
}
interface TemplateRow {
  id: string;
  event_key: string;
  channel: string;
  template_en: string;
  template_km?: string;
  is_active: boolean;
}
interface MakeRow {
  id: string;
  name: string;
  country?: string;
  models: { id: string; name: string; vehicle_type: string }[];
}
interface InsTemplateRow {
  id: string;
  code: string;
  name_en: string;
  name_km?: string;
  sections: string[];
  is_default: boolean;
}

export default function SettingsPage() {
  const { t, tr, can, setExchangeRate } = useAuth();
  const [tab, setTab] = useState<"profile" | "users" | "branches" | "templates" | "catalogs" | "rbac" | "system" | "audit">("profile");
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [audits, setAudits] = useState<AuditRow[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [branches, setBranches] = useState<BranchRow[]>([]);
  const [taxCodes, setTaxCodes] = useState<TaxCodeRow[]>([]);
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [makes, setMakes] = useState<MakeRow[]>([]);
  const [insTemplates, setInsTemplates] = useState<InsTemplateRow[]>([]);
  const [sysHealth, setSysHealth] = useState<SystemHealthData | null>(null);
  const rolesPager = usePagination(roles);
  const auditsPager = usePagination(audits);
  const usersPager = usePagination(users);
  const branchesPager = usePagination(branches);
  const taxCodesPager = usePagination(taxCodes);
  const templatesPager = usePagination(templates);
  const makesPager = usePagination(makes);
  const insTplPager = usePagination(insTemplates);
  const seqsPager = usePagination(sysHealth?.sequences || []);
  const jobsPager = usePagination(sysHealth?.jobs || []);
  const [seqEdits, setSeqEdits] = useState<Record<string, string>>({});
  const [editRole, setEditRole] = useState<RoleRow | null>(null);
  const [rolePermsDraft, setRolePermsDraft] = useState<RolePerm[]>([]);
  const [savedMsg, setSavedMsg] = useState("");
  const [err, setErr] = useState("");

  const [userOpen, setUserOpen] = useState(false);
  const [userForm, setUserForm] = useState({ username: "", email: "", password: "Password123!", full_name_en: "", phone: "012345678", role_id: "" });
  const [branchOpen, setBranchOpen] = useState(false);
  const [branchForm, setBranchForm] = useState({ code: "", name_en: "", bay_count: "6", phone: "" });
  const [taxOpen, setTaxOpen] = useState(false);
  const [taxForm, setTaxForm] = useState({ code: "", name_en: "", rate_pct: "10", is_inclusive: false });
  const [makeOpen, setMakeOpen] = useState(false);
  const [makeForm, setMakeForm] = useState({ make_name: "", country: "Japan", model_name: "", vehicle_type: "SEDAN" });
  const [insTplOpen, setInsTplOpen] = useState(false);
  const [insTplForm, setInsTplForm] = useState({ code: "", name_en: "", sections_csv: "Exterior, Brakes, Tires, Engine, Electrical" });
  const [prefixesDraft, setPrefixesDraft] = useState<Record<string, string>>({});
  const [csvType, setCsvType] = useState<"CUSTOMERS" | "SPARE_PARTS">("CUSTOMERS");
  const [csvText, setCsvText] = useState("name_en,phone_primary,customer_type\nSokha Chan,012445566,INDIVIDUAL");
  const [importResult, setImportResult] = useState("");

  const load = useCallback(async () => {
    const [s, r, a, u, br, tx, tp, mk, it, sh] = await Promise.all([
      apiFetch<SettingsData>("/settings"),
      can("users", "view") ? apiFetch<RoleRow[]>("/roles") : Promise.resolve([]),
      can("settings", "view") ? apiFetch<AuditRow[]>("/audit-logs?limit=50") : Promise.resolve([]),
      can("users", "view") ? apiFetch<UserRow[]>("/users") : Promise.resolve([]),
      apiFetch<BranchRow[]>("/branches"),
      can("settings", "view") ? apiFetch<TaxCodeRow[]>("/tax-codes") : Promise.resolve([]),
      can("settings", "view") ? apiFetch<TemplateRow[]>("/notifications/templates") : Promise.resolve([]),
      can("vehicles", "view") ? apiFetch<MakeRow[]>("/vehicles/makes/catalog") : Promise.resolve([]),
      can("inspections", "view") ? apiFetch<InsTemplateRow[]>("/inspections/templates/list") : Promise.resolve([]),
      can("settings", "view") ? apiFetch<SystemHealthData>("/system/health") : Promise.resolve(null),
    ]);
    setSettings(s);
    setRoles(r);
    setAudits(a);
    setUsers(u);
    setBranches(br);
    setTaxCodes(tx);
    setTemplates(tp);
    setMakes(mk);
    setInsTemplates(it);
    setSysHealth(sh);
    if (sh?.number_prefixes) setPrefixesDraft(sh.number_prefixes);
    if (r.length > 0 && !userForm.role_id) {
      setUserForm((f) => ({ ...f, role_id: r[0].id }));
    }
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

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/users", { method: "POST", body: JSON.stringify(userForm) });
      setUserOpen(false);
      setUserForm({ username: "", email: "", password: "Password123!", full_name_en: "", phone: "012345678", role_id: roles[0]?.id || "" });
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to create user");
    }
  };

  const toggleUserActive = async (u: UserRow) => {
    await apiFetch(`/users/${u.id}`, { method: "PATCH", body: JSON.stringify({ is_active: !u.is_active }) });
    await load();
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/branches", { method: "POST", body: JSON.stringify({ ...branchForm, bay_count: Number(branchForm.bay_count) }) });
      setBranchOpen(false);
      setBranchForm({ code: "", name_en: "", bay_count: "6", phone: "" });
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to create branch");
    }
  };

  const handleCreateTax = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/tax-codes", { method: "POST", body: JSON.stringify({ ...taxForm, rate_pct: Number(taxForm.rate_pct) }) });
      setTaxOpen(false);
      setTaxForm({ code: "", name_en: "", rate_pct: "10", is_inclusive: false });
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to create tax code");
    }
  };

  const sendTestTemplate = async (tp: TemplateRow) => {
    await apiFetch("/notifications/send", {
      method: "POST",
      body: JSON.stringify({ event_key: tp.event_key, channel: tp.channel, recipient: "@garage_demo", message_body: tp.template_en }),
    });
    setSavedMsg(`Queued test notification (${tp.event_key}).`);
    setTimeout(() => setSavedMsg(""), 3000);
  };

  const handleCreateMake = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/vehicles/makes/catalog", { method: "POST", body: JSON.stringify(makeForm) });
      setMakeOpen(false);
      setMakeForm({ make_name: "", country: "Japan", model_name: "", vehicle_type: "SEDAN" });
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to save vehicle model");
    }
  };

  const handleCreateInsTpl = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      const sections = insTplForm.sections_csv.split(",").map((s) => s.trim()).filter(Boolean);
      await apiFetch("/inspections/templates", {
        method: "POST",
        body: JSON.stringify({ code: insTplForm.code, name_en: insTplForm.name_en, sections }),
      });
      setInsTplOpen(false);
      setInsTplForm({ code: "", name_en: "", sections_csv: "Exterior, Brakes, Tires, Engine, Electrical" });
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to save inspection template");
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.settings}
        subtitle="Garage branding, USD/KHR exchange rate, VAT rules, 10-role RBAC matrix & 7-year audit logs"
      />

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={tab === "profile" ? "primary" : "outline"} onClick={() => setTab("profile")}>
          {tr("Garage Profile & Currency")}
        </Button>
        {can("users", "view") && (
          <Button size="sm" variant={tab === "users" ? "primary" : "outline"} onClick={() => setTab("users")}>
            {tr("Users & Accounts")}
          </Button>
        )}
        <Button size="sm" variant={tab === "branches" ? "primary" : "outline"} onClick={() => setTab("branches")}>
          {tr("Branches & Tax Codes")}
        </Button>
        <Button size="sm" variant={tab === "templates" ? "primary" : "outline"} onClick={() => setTab("templates")}>
          {tr("Message Templates")}
        </Button>
        <Button size="sm" variant={tab === "catalogs" ? "primary" : "outline"} onClick={() => setTab("catalogs")}>
          {tr("Catalogs & Templates")}
        </Button>
        <Button size="sm" variant={tab === "rbac" ? "primary" : "outline"} onClick={() => setTab("rbac")}>
          {tr("Roles & RBAC Matrix")}
        </Button>
        <Button size="sm" variant={tab === "system" ? "primary" : "outline"} onClick={() => setTab("system")}>
          {tr("System & Backup")}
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
                  <option value="A5">A5 Half-Page Invoice</option>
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

      {tab === "users" && (
        <Card className="p-4 space-y-3 overflow-x-auto">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">{tr("Users & Accounts")}</h3>
            {can("users", "create") && (
              <Button size="sm" variant="secondary" onClick={() => { setErr(""); setUserOpen(true); }}>
                <Plus className="h-3.5 w-3.5" /> {tr("Create User")}
              </Button>
            )}
          </div>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border uppercase text-muted-foreground">
                <th className="py-2.5 px-2">{tr("Username")}</th>
                <th className="py-2.5 px-2">{tr("Name")}</th>
                <th className="py-2.5 px-2">{tr("Role")}</th>
                <th className="py-2.5 px-2">{tr("Phone")}</th>
                <th className="py-2.5 px-2">{tr("Status")}</th>
                <th className="py-2.5 px-2 text-right">{tr("Actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {usersPager.pagedItems.map((u) => (
                <tr key={u.id}>
                  <td className="py-2.5 px-2 font-mono font-bold">{u.username}</td>
                  <td className="py-2.5 px-2">
                    <div className="font-medium">{u.full_name_en}</div>
                    <div className="text-muted-foreground">{u.email}</div>
                  </td>
                  <td className="py-2.5 px-2"><Badge tone="indigo">{u.role_code}</Badge></td>
                  <td className="py-2.5 px-2">{u.phone}</td>
                  <td className="py-2.5 px-2"><Badge tone={u.is_active ? "emerald" : "rose"}>{u.is_active ? tr("Active") : tr("Disabled")}</Badge></td>
                  <td className="py-2.5 px-2 text-right">
                    {can("users", "update") && (
                      <Button size="sm" variant="outline" onClick={() => toggleUserActive(u)}>
                        <Power className="h-3.5 w-3.5" /> {u.is_active ? tr("Disable") : tr("Enable")}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <PaginationBar
            page={usersPager.page}
            totalPages={usersPager.totalPages}
            totalItems={usersPager.totalItems}
            pageSize={usersPager.pageSize}
            onPageChange={usersPager.setPage}
            onPageSizeChange={usersPager.setPageSize}
          />
        </Card>
      )}

      {tab === "branches" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card className="p-4 space-y-3 overflow-x-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{tr("Branches")}</h3>
              {can("settings", "update") && (
                <Button size="sm" variant="secondary" onClick={() => { setErr(""); setBranchOpen(true); }}>
                  <Plus className="h-3.5 w-3.5" /> {tr("Add Branch")}
                </Button>
              )}
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border uppercase text-muted-foreground">
                  <th className="py-2 px-2">Code</th>
                  <th className="py-2 px-2">{tr("Name")}</th>
                  <th className="py-2 px-2">Bays</th>
                  <th className="py-2 px-2">{tr("Phone")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {branchesPager.pagedItems.map((b) => (
                  <tr key={b.id}>
                    <td className="py-2.5 px-2 font-mono font-bold">{b.code}</td>
                    <td className="py-2.5 px-2 font-medium">{b.name_en}</td>
                    <td className="py-2.5 px-2">{b.bay_count}</td>
                    <td className="py-2.5 px-2 text-muted-foreground">{b.phone || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <PaginationBar
              page={branchesPager.page}
              totalPages={branchesPager.totalPages}
              totalItems={branchesPager.totalItems}
              pageSize={branchesPager.pageSize}
              onPageChange={branchesPager.setPage}
              onPageSizeChange={branchesPager.setPageSize}
            />
          </Card>

          <Card className="p-4 space-y-3 overflow-x-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{tr("Tax Codes")}</h3>
              {can("settings", "update") && (
                <Button size="sm" variant="secondary" onClick={() => { setErr(""); setTaxOpen(true); }}>
                  <Plus className="h-3.5 w-3.5" /> {tr("Add Tax Code")}
                </Button>
              )}
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border uppercase text-muted-foreground">
                  <th className="py-2 px-2">Code</th>
                  <th className="py-2 px-2">{tr("Name")}</th>
                  <th className="py-2 px-2">Rate %</th>
                  <th className="py-2 px-2">Mode</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {taxCodesPager.pagedItems.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-2.5 px-2 font-mono font-bold">{tx.code}</td>
                    <td className="py-2.5 px-2 font-medium">{tx.name_en}</td>
                    <td className="py-2.5 px-2 font-semibold">{tx.rate_pct}%</td>
                    <td className="py-2.5 px-2"><Badge tone={tx.is_inclusive ? "amber" : "blue"}>{tx.is_inclusive ? "Inclusive" : "Exclusive"}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <PaginationBar
              page={taxCodesPager.page}
              totalPages={taxCodesPager.totalPages}
              totalItems={taxCodesPager.totalItems}
              pageSize={taxCodesPager.pageSize}
              onPageChange={taxCodesPager.setPage}
              onPageSizeChange={taxCodesPager.setPageSize}
            />
          </Card>
        </div>
      )}

      {tab === "templates" && (
        <Card className="p-4 space-y-3 overflow-x-auto">
          {savedMsg && <div className="rounded-lg bg-emerald-50 p-2.5 text-xs font-medium text-emerald-700">{savedMsg}</div>}
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border uppercase text-muted-foreground">
                <th className="py-2.5 px-2">Event Key</th>
                <th className="py-2.5 px-2">Channel</th>
                <th className="py-2.5 px-2">Template (EN / KM)</th>
                <th className="py-2.5 px-2 text-right">{tr("Actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {templatesPager.pagedItems.map((tp) => (
                <tr key={tp.id}>
                  <td className="py-2.5 px-2 font-mono font-bold">{tp.event_key}</td>
                  <td className="py-2.5 px-2"><Badge tone="blue">{tp.channel}</Badge></td>
                  <td className="py-2.5 px-2">
                    <div className="font-medium">{tp.template_en}</div>
                    {tp.template_km && <div className="text-muted-foreground khmer-safe">{tp.template_km}</div>}
                  </td>
                  <td className="py-2.5 px-2 text-right">
                    {can("settings", "update") && (
                      <Button size="sm" variant="outline" onClick={() => sendTestTemplate(tp)}>
                        <Send className="h-3.5 w-3.5" /> {tr("Queue Test")}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <PaginationBar
            page={templatesPager.page}
            totalPages={templatesPager.totalPages}
            totalItems={templatesPager.totalItems}
            pageSize={templatesPager.pageSize}
            onPageChange={templatesPager.setPage}
            onPageSizeChange={templatesPager.setPageSize}
          />
        </Card>
      )}

      {tab === "catalogs" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card className="p-4 space-y-3 overflow-x-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{tr("Vehicle Makes & Models")}</h3>
              {can("vehicles", "update") && (
                <Button size="sm" variant="secondary" onClick={() => { setErr(""); setMakeOpen(true); }}>
                  <Plus className="h-3.5 w-3.5" /> {tr("Add Make / Model")}
                </Button>
              )}
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border uppercase text-muted-foreground">
                  <th className="py-2 px-2">Make</th>
                  <th className="py-2 px-2">Country</th>
                  <th className="py-2 px-2">Models</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {makesPager.pagedItems.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 px-2 font-semibold">{m.name}</td>
                    <td className="py-2.5 px-2 text-muted-foreground">{m.country || "-"}</td>
                    <td className="py-2.5 px-2">
                      <div className="flex flex-wrap gap-1">
                        {m.models.map((md) => (
                          <Badge key={md.id} tone="slate">{md.name}</Badge>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <PaginationBar page={makesPager.page} totalPages={makesPager.totalPages} totalItems={makesPager.totalItems} pageSize={makesPager.pageSize} onPageChange={makesPager.setPage} onPageSizeChange={makesPager.setPageSize} />
          </Card>

          <Card className="p-4 space-y-3 overflow-x-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{tr("Inspection Templates")}</h3>
              {can("inspections", "create") && (
                <Button size="sm" variant="secondary" onClick={() => { setErr(""); setInsTplOpen(true); }}>
                  <Plus className="h-3.5 w-3.5" /> {tr("Add Inspection Template")}
                </Button>
              )}
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border uppercase text-muted-foreground">
                  <th className="py-2 px-2">Code</th>
                  <th className="py-2 px-2">{tr("Name")}</th>
                  <th className="py-2 px-2">Sections</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {insTplPager.pagedItems.map((it) => (
                  <tr key={it.id}>
                    <td className="py-2.5 px-2 font-mono font-bold">{it.code}</td>
                    <td className="py-2.5 px-2 font-medium">{it.name_en}</td>
                    <td className="py-2.5 px-2">
                      <div className="flex flex-wrap gap-1">
                        {it.sections.map((sec, idx) => (
                          <Badge key={idx} tone="blue">{sec}</Badge>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <PaginationBar page={insTplPager.page} totalPages={insTplPager.totalPages} totalItems={insTplPager.totalItems} pageSize={insTplPager.pageSize} onPageChange={insTplPager.setPage} onPageSizeChange={insTplPager.setPageSize} />
          </Card>
        </div>
      )}

      {tab === "rbac" && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border uppercase text-muted-foreground">
                <th className="py-2.5 px-2">Role Code</th>
                <th className="py-2.5 px-2">Title (EN / KM)</th>
                <th className="py-2.5 px-2">Authorized Modules</th>
                <th className="py-2.5 px-2 text-right">{tr("Actions")}</th>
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
                  <td className="py-3 px-2 text-right">
                    {can("roles", "manage") && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEditRole(r);
                          setRolePermsDraft(r.permissions.map((p) => ({ ...p })));
                        }}
                      >
                        <Shield className="h-3.5 w-3.5" /> {tr("Edit Matrix")}
                      </Button>
                    )}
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

      {tab === "system" && sysHealth && (
        <div className="space-y-5">
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-primary" />
                <span className="text-sm font-semibold">{tr("System Health & Database Metrics")}</span>
                <Badge tone="emerald">{sysHealth.database.toUpperCase()}</Badge>
              </div>
              {can("settings", "manage") && (
                <Button size="sm" variant="secondary" onClick={() => downloadFile("/system/backup/export", "gms-backup-snapshot.json")}>
                  <FileDown className="h-3.5 w-3.5" /> {tr("Backup Snapshot (.json)")}
                </Button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {Object.entries(sysHealth.counts).map(([k, v]) => (
                <div key={k} className="rounded-xl border border-border bg-muted/30 p-3">
                  <div className="text-[11px] uppercase text-muted-foreground">{k.replaceAll("_", " ")}</div>
                  <div className="mt-1 text-lg font-bold tabular-nums">{v.toLocaleString()}</div>
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-4 space-y-3">
            <h3 className="text-sm font-semibold">{tr("Integrations & Gateways")}</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {(sysHealth.integrations || []).map((integ) => (
                <div key={integ.key} className="rounded-xl border border-border bg-muted/30 p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">{integ.name}</span>
                    <Badge tone={integ.status === "CONFIGURED" ? "emerald" : integ.status === "STANDBY" ? "amber" : "blue"}>{integ.status}</Badge>
                  </div>
                  <div className="truncate font-mono text-[11px] text-muted-foreground">{integ.endpoint}</div>
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-4 overflow-x-auto space-y-3">
            <h3 className="text-sm font-semibold">{tr("Document Numbering Sequences")}</h3>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border uppercase text-muted-foreground">
                  <th className="py-2 px-2">Document Type</th>
                  <th className="py-2 px-2">Year</th>
                  <th className="py-2 px-2">Last Sequence #</th>
                  {can("settings", "manage") && <th className="py-2 px-2">Update</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {seqsPager.pagedItems.map((sq) => (
                  <tr key={sq.id}>
                    <td className="py-2.5 px-2 font-mono font-bold">{sq.doc_type}</td>
                    <td className="py-2.5 px-2">{sq.year}</td>
                    <td className="py-2.5 px-2 font-mono">{sq.last_number}</td>
                    {can("settings", "manage") && (
                      <td className="py-2.5 px-2">
                        <div className="flex items-center gap-1.5">
                          <Input
                            type="number"
                            min={0}
                            className="h-8 w-24 font-mono text-xs"
                            value={seqEdits[sq.id] ?? String(sq.last_number)}
                            onChange={(e) => setSeqEdits((prev) => ({ ...prev, [sq.id]: e.target.value }))}
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              const nextNum = Number(seqEdits[sq.id] ?? sq.last_number);
                              await apiFetch(`/system/sequences/${sq.id}`, {
                                method: "PATCH",
                                body: JSON.stringify({ last_number: nextNum }),
                              });
                              await load();
                            }}
                          >
                            {tr("Set Counter")}
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            <PaginationBar page={seqsPager.page} totalPages={seqsPager.totalPages} totalItems={seqsPager.totalItems} pageSize={seqsPager.pageSize} onPageChange={seqsPager.setPage} onPageSizeChange={seqsPager.setPageSize} />
          </Card>

          <Card className="p-4 overflow-x-auto space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{tr("Background Jobs")}</h3>
              {can("settings", "manage") && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    await apiFetch("/system/jobs/run", { method: "POST" });
                    await load();
                  }}
                >
                  {tr("Run Housekeeping")}
                </Button>
              )}
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border uppercase text-muted-foreground">
                  <th className="py-2 px-2">Job</th>
                  <th className="py-2 px-2">Status</th>
                  <th className="py-2 px-2">Summary</th>
                  <th className="py-2 px-2">Ran At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {jobsPager.pagedItems.map((jb) => (
                  <tr key={jb.id}>
                    <td className="py-2 px-2 font-mono font-semibold">{jb.job_name}</td>
                    <td className="py-2 px-2"><Badge tone="emerald">{jb.status}</Badge></td>
                    <td className="py-2 px-2 text-muted-foreground">{jb.summary || "-"}</td>
                    <td className="py-2 px-2 text-muted-foreground">{new Date(jb.ran_at).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <PaginationBar page={jobsPager.page} totalPages={jobsPager.totalPages} totalItems={jobsPager.totalItems} pageSize={jobsPager.pageSize} onPageChange={jobsPager.setPage} onPageSizeChange={jobsPager.setPageSize} />
          </Card>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Card className="p-4 space-y-3">
              <h3 className="text-sm font-semibold">{tr("Document Number Prefixes")}</h3>
              <div className="grid grid-cols-3 gap-2 text-xs">
                {Object.entries(prefixesDraft).map(([k, val]) => (
                  <div key={k}>
                    <label className="mb-1 block font-mono text-[11px] text-muted-foreground">{k}</label>
                    <Input
                      value={val}
                      onChange={(e) => setPrefixesDraft({ ...prefixesDraft, [k]: e.target.value.toUpperCase() })}
                    />
                  </div>
                ))}
              </div>
              {can("settings", "update") && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    await apiFetch("/settings", { method: "PATCH", body: JSON.stringify({ number_prefixes: prefixesDraft }) });
                    setSavedMsg(tr("Number prefixes updated."));
                    setTimeout(() => setSavedMsg(""), 3000);
                    await load();
                  }}
                >
                  <Save className="h-3.5 w-3.5" /> {tr("Save Prefixes")}
                </Button>
              )}
              {savedMsg && <div className="text-xs font-medium text-emerald-700">{savedMsg}</div>}
            </Card>

            {can("settings", "manage") && (
              <Card className="p-4 space-y-3">
                <h3 className="text-sm font-semibold">{tr("Bulk CSV Data Import")}</h3>
                <Select
                  value={csvType}
                  onChange={(e) => {
                    const next = e.target.value as "CUSTOMERS" | "SPARE_PARTS";
                    setCsvType(next);
                    setCsvText(
                      next === "CUSTOMERS"
                        ? "name_en,phone_primary,customer_type\nSokha Chan,012445566,INDIVIDUAL"
                        : "sku,name_en,category,uom,wac_cost_usd,selling_price_usd\nFIL-NEW-01,Air Filter,Filters,PCS,5.00,12.00"
                    );
                  }}
                >
                  <option value="CUSTOMERS">Customers CSV</option>
                  <option value="SPARE_PARTS">Spare Parts CSV</option>
                </Select>
                <textarea
                  rows={5}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  className="w-full rounded-lg border border-input bg-background p-2.5 font-mono text-xs text-foreground"
                />
                {importResult && <div className="rounded-lg bg-emerald-50 p-2 text-xs text-emerald-800">{importResult}</div>}
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    const res = await apiFetch<{ created: number; skipped: number }>("/system/import/csv", {
                      method: "POST",
                      body: JSON.stringify({ entity_type: csvType, csv_text: csvText }),
                    });
                    setImportResult(`Imported ${res.created} records (skipped ${res.skipped} duplicates/invalid).`);
                    await load();
                  }}
                >
                  {tr("Run CSV Import")}
                </Button>
              </Card>
            )}
          </div>
        </div>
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

      <Modal open={userOpen} onClose={() => setUserOpen(false)} title={tr("Create User")}>
        <form onSubmit={handleCreateUser} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Input placeholder="Username*" value={userForm.username} onChange={(e) => setUserForm({ ...userForm, username: e.target.value })} required />
            <Input type="email" placeholder="Email*" value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} required />
          </div>
          <Input placeholder="Full Name (EN)*" value={userForm.full_name_en} onChange={(e) => setUserForm({ ...userForm, full_name_en: e.target.value })} required />
          <div className="grid grid-cols-2 gap-3">
            <Input placeholder="Phone (012345678)*" value={userForm.phone} onChange={(e) => setUserForm({ ...userForm, phone: e.target.value })} required />
            <Select value={userForm.role_id} onChange={(e) => setUserForm({ ...userForm, role_id: e.target.value })} required>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>{r.code} — {r.name_en}</option>
              ))}
            </Select>
          </div>
          <Input type="password" placeholder="Password (min 8 chars)*" value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} required />
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setUserOpen(false)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="secondary">{tr("Create User")}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={branchOpen} onClose={() => setBranchOpen(false)} title={tr("Add Branch")}>
        <form onSubmit={handleCreateBranch} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Input placeholder="Code (e.g. BR-02)*" value={branchForm.code} onChange={(e) => setBranchForm({ ...branchForm, code: e.target.value })} required />
            <Input type="number" min="1" placeholder="Bays" value={branchForm.bay_count} onChange={(e) => setBranchForm({ ...branchForm, bay_count: e.target.value })} required />
          </div>
          <Input placeholder="Branch Name (EN)*" value={branchForm.name_en} onChange={(e) => setBranchForm({ ...branchForm, name_en: e.target.value })} required />
          <Input placeholder="Phone" value={branchForm.phone} onChange={(e) => setBranchForm({ ...branchForm, phone: e.target.value })} />
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setBranchOpen(false)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="secondary">{tr("Save")}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={taxOpen} onClose={() => setTaxOpen(false)} title={tr("Add Tax Code")}>
        <form onSubmit={handleCreateTax} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Input placeholder="Code (e.g. VAT10)*" value={taxForm.code} onChange={(e) => setTaxForm({ ...taxForm, code: e.target.value })} required />
            <Input type="number" step="0.5" min="0" max="100" placeholder="Rate %*" value={taxForm.rate_pct} onChange={(e) => setTaxForm({ ...taxForm, rate_pct: e.target.value })} required />
          </div>
          <Input placeholder="Tax Name (EN)*" value={taxForm.name_en} onChange={(e) => setTaxForm({ ...taxForm, name_en: e.target.value })} required />
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={taxForm.is_inclusive} onChange={(e) => setTaxForm({ ...taxForm, is_inclusive: e.target.checked })} />
            Tax Inclusive Pricing
          </label>
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setTaxOpen(false)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="secondary">{tr("Save")}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={makeOpen} onClose={() => setMakeOpen(false)} title={tr("Add Make / Model")}>
        <form onSubmit={handleCreateMake} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Input placeholder="Make (e.g. Toyota)*" value={makeForm.make_name} onChange={(e) => setMakeForm({ ...makeForm, make_name: e.target.value })} required />
            <Input placeholder="Country (e.g. Japan)" value={makeForm.country} onChange={(e) => setMakeForm({ ...makeForm, country: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input placeholder="Model (e.g. Alphard)*" value={makeForm.model_name} onChange={(e) => setMakeForm({ ...makeForm, model_name: e.target.value })} required />
            <Select value={makeForm.vehicle_type} onChange={(e) => setMakeForm({ ...makeForm, vehicle_type: e.target.value })}>
              {["SEDAN", "SUV", "PICKUP", "VAN", "TRUCK", "EV", "HYBRID"].map((vt) => (
                <option key={vt} value={vt}>{vt}</option>
              ))}
            </Select>
          </div>
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setMakeOpen(false)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="secondary">{tr("Save")}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={insTplOpen} onClose={() => setInsTplOpen(false)} title={tr("Add Inspection Template")}>
        <form onSubmit={handleCreateInsTpl} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Input placeholder="Code (e.g. EV-CHECK)*" value={insTplForm.code} onChange={(e) => setInsTplForm({ ...insTplForm, code: e.target.value })} required />
            <Input placeholder="Template Name*" value={insTplForm.name_en} onChange={(e) => setInsTplForm({ ...insTplForm, name_en: e.target.value })} required />
          </div>
          <Input placeholder="Sections comma-separated" value={insTplForm.sections_csv} onChange={(e) => setInsTplForm({ ...insTplForm, sections_csv: e.target.value })} required />
          {err && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{err}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setInsTplOpen(false)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="secondary">{tr("Save")}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(editRole)} onClose={() => setEditRole(null)} title={`${tr("Edit Matrix")} — ${editRole?.code}`} maxWidth="max-w-3xl">
        {editRole && (
          <div className="space-y-4">
            <div className="max-h-96 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border uppercase text-muted-foreground">
                    <th className="py-2 px-2">Module</th>
                    <th className="py-2 px-1 text-center">View</th>
                    <th className="py-2 px-1 text-center">Create</th>
                    <th className="py-2 px-1 text-center">Update</th>
                    <th className="py-2 px-1 text-center">Approve</th>
                    <th className="py-2 px-1 text-center">Cancel</th>
                    <th className="py-2 px-1 text-center">Export</th>
                    <th className="py-2 px-1 text-center">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rolePermsDraft.map((p, idx) => (
                    <tr key={p.module}>
                      <td className="py-2 px-2 font-mono font-semibold">{p.module}</td>
                      {(["can_view", "can_create", "can_update", "can_approve", "can_cancel", "can_export", "can_manage"] as const).map((field) => (
                        <td key={field} className="py-2 px-1 text-center">
                          <input
                            type="checkbox"
                            checked={Boolean(p[field])}
                            onChange={(e) => {
                              const next = [...rolePermsDraft];
                              next[idx] = { ...next[idx], [field]: e.target.checked };
                              setRolePermsDraft(next);
                            }}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setEditRole(null)}>{tr("Cancel")}</Button>
              <Button
                type="button"
                variant="secondary"
                onClick={async () => {
                  await apiFetch(`/roles/${editRole.id}/permissions`, {
                    method: "PATCH",
                    body: JSON.stringify({ permissions: rolePermsDraft }),
                  });
                  setEditRole(null);
                  await load();
                }}
              >
                {tr("Save Permissions")}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
