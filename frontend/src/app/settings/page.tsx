"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CarFront,
  CheckCircle2,
  ClipboardCheck,
  Database,
  DollarSign,
  FileDown,
  GitBranch,
  Globe,
  History,
  MessageSquare,
  Plus,
  Power,
  RefreshCw,
  Save,
  Search,
  Send,
  Server,
  Settings2,
  ShieldCheck,
  Upload,
  Users,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, downloadFile, formatKHRDirect } from "@/lib/api";
import {
  RbacMatrixPanel,
  type RbacRolePerm,
  type RbacRoleRow,
} from "@/components/settings/rbac-matrix-panel";
import {
  Badge,
  Button,
  Input,
  Modal,
  PageHeader,
  PaginationBar,
  Section,
  Select,
  StatCard,
  Th,
  cn,
  usePagination,
} from "@/components/ui";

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

type RolePerm = RbacRolePerm;
type RoleRow = RbacRoleRow;

interface SystemHealthData {
  database: string;
  worker_active?: boolean;
  worker_interval_seconds?: number;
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
  sections: (string | { key?: string; label_en?: string })[];
  is_default: boolean;
}

interface TenantRow {
  id: string;
  tenant_code: string;
  name: string;
  plan_tier: string;
  status: string;
  max_branches: number;
  max_users: number;
  active_branches: number;
  active_users: number;
  contact_email?: string;
  domain?: string;
  notes?: string;
}

type SettingsTab =
  | "profile"
  | "users"
  | "branches"
  | "templates"
  | "catalogs"
  | "rbac"
  | "tenants"
  | "system"
  | "audit";

function FieldLabel({ children }: { children: React.ReactNode }) {
  const { tr } = useAuth();
  return (
    <label className="mb-1.5 block text-xs font-medium text-muted-foreground khmer-safe">
      {typeof children === "string" ? tr(children) : children}
    </label>
  );
}

function StatusBanner({ tone, message }: { tone: "success" | "danger"; message: string }) {
  if (!message) return null;
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium",
        tone === "success"
          ? "border-success/25 bg-success-soft text-success"
          : "border-danger/25 bg-danger-soft text-danger"
      )}
    >
      {tone === "success" ? <CheckCircle2 className="size-4 shrink-0" /> : <AlertTriangle className="size-4 shrink-0" />}
      <span>{message}</span>
    </div>
  );
}

function TableEmpty({ colSpan, message }: { colSpan: number; message: string }) {
  const { tr } = useAuth();
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-10 text-center text-xs text-muted-foreground khmer-safe">
        {tr(message)}
      </td>
    </tr>
  );
}

function auditActionTone(action: string): "emerald" | "blue" | "rose" | "amber" | "slate" {
  const a = action.toUpperCase();
  if (a.includes("CREATE") || a.includes("APPROVE") || a.includes("ACTIVATE")) return "emerald";
  if (a.includes("DELETE") || a.includes("VOID") || a.includes("DISABLE") || a.includes("SUSPEND")) return "rose";
  if (a.includes("UPDATE") || a.includes("PATCH") || a.includes("SAVE")) return "blue";
  if (a.includes("EXPORT") || a.includes("IMPORT") || a.includes("RUN")) return "amber";
  return "slate";
}

function initialsFrom(name?: string, fallback?: string): string {
  const raw = (name || fallback || "?").trim();
  const parts = raw.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return raw.slice(0, 2).toUpperCase();
}

export default function SettingsPage() {
  const { user, t, tr, can, setExchangeRate } = useAuth();
  const [tab, setTab] = useState<SettingsTab>("profile");
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [audits, setAudits] = useState<AuditRow[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [branches, setBranches] = useState<BranchRow[]>([]);
  const [taxCodes, setTaxCodes] = useState<TaxCodeRow[]>([]);
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [makes, setMakes] = useState<MakeRow[]>([]);
  const [insTemplates, setInsTemplates] = useState<InsTemplateRow[]>([]);
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [sysHealth, setSysHealth] = useState<SystemHealthData | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [userSearch, setUserSearch] = useState("");
  const [userStatusFilter, setUserStatusFilter] = useState<"ALL" | "ACTIVE" | "DISABLED">("ALL");
  const [templateSearch, setTemplateSearch] = useState("");
  const [makeSearch, setMakeSearch] = useState("");
  const [auditSearch, setAuditSearch] = useState("");

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (userStatusFilter === "ACTIVE" && !u.is_active) return false;
      if (userStatusFilter === "DISABLED" && u.is_active) return false;
      if (!q) return true;
      return (
        u.username.toLowerCase().includes(q) ||
        u.full_name_en.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role_code.toLowerCase().includes(q)
      );
    });
  }, [users, userSearch, userStatusFilter]);

  const filteredTemplates = useMemo(() => {
    const q = templateSearch.trim().toLowerCase();
    if (!q) return templates;
    return templates.filter(
      (tp) =>
        tp.event_key.toLowerCase().includes(q) ||
        tp.channel.toLowerCase().includes(q) ||
        tp.template_en.toLowerCase().includes(q) ||
        (tp.template_km || "").toLowerCase().includes(q)
    );
  }, [templates, templateSearch]);

  const filteredMakes = useMemo(() => {
    const q = makeSearch.trim().toLowerCase();
    if (!q) return makes;
    return makes.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        (m.country || "").toLowerCase().includes(q) ||
        m.models.some((md) => md.name.toLowerCase().includes(q))
    );
  }, [makes, makeSearch]);

  const filteredAudits = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return audits;
    return audits.filter(
      (a) =>
        a.role_code.toLowerCase().includes(q) ||
        a.action.toLowerCase().includes(q) ||
        a.entity_type.toLowerCase().includes(q) ||
        (a.reason || "").toLowerCase().includes(q)
    );
  }, [audits, auditSearch]);

  const auditsPager = usePagination(filteredAudits);
  const usersPager = usePagination(filteredUsers);
  const branchesPager = usePagination(branches);
  const taxCodesPager = usePagination(taxCodes);
  const templatesPager = usePagination(filteredTemplates);
  const makesPager = usePagination(filteredMakes);
  const insTplPager = usePagination(insTemplates);
  const tenantsPager = usePagination(tenants);
  const seqsPager = usePagination(sysHealth?.sequences || []);
  const jobsPager = usePagination(sysHealth?.jobs || []);

  const [seqEdits, setSeqEdits] = useState<Record<string, string>>({});
  const [savedMsg, setSavedMsg] = useState("");
  const [pageErr, setPageErr] = useState("");
  const [err, setErr] = useState("");

  const [userOpen, setUserOpen] = useState(false);
  const [userForm, setUserForm] = useState({
    username: "",
    email: "",
    password: "Password123!",
    full_name_en: "",
    phone: "012345678",
    role_id: "",
  });
  const [branchOpen, setBranchOpen] = useState(false);
  const [branchForm, setBranchForm] = useState({ code: "", name_en: "", bay_count: "6", phone: "" });
  const [taxOpen, setTaxOpen] = useState(false);
  const [taxForm, setTaxForm] = useState({ code: "", name_en: "", rate_pct: "10", is_inclusive: false });
  const [makeOpen, setMakeOpen] = useState(false);
  const [makeForm, setMakeForm] = useState({ make_name: "", country: "Japan", model_name: "", vehicle_type: "SEDAN" });
  const [insTplOpen, setInsTplOpen] = useState(false);
  const [insTplForm, setInsTplForm] = useState({
    code: "",
    name_en: "",
    sections_csv: "Exterior, Brakes, Tires, Engine, Electrical",
  });
  const [tenantOpen, setTenantOpen] = useState(false);
  const [tenantForm, setTenantForm] = useState({
    tenant_code: "",
    name: "",
    plan_tier: "PRO",
    max_branches: "5",
    max_users: "50",
    contact_email: "",
    domain: "",
  });
  const [prefixesDraft, setPrefixesDraft] = useState<Record<string, string>>({});
  const [csvType, setCsvType] = useState<"CUSTOMERS" | "SPARE_PARTS">("CUSTOMERS");
  const [csvText, setCsvText] = useState("name_en,phone_primary,customer_type\nSokha Chan,012445566,INDIVIDUAL");
  const [importResult, setImportResult] = useState("");

  const isPlatformAdmin = user?.role_code === "SUPER_ADMIN" || user?.role_code === "GARAGE_OWNER";

  const flashSuccess = useCallback((message: string) => {
    setPageErr("");
    setSavedMsg(message);
    window.setTimeout(() => {
      setSavedMsg((cur) => (cur === message ? "" : cur));
    }, 3500);
  }, []);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const [s, r, a, u, br, tx, tp, mk, it, sh, tnt] = await Promise.all([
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
        isPlatformAdmin ? apiFetch<TenantRow[]>("/tenants").catch(() => []) : Promise.resolve([]),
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
      setTenants(tnt);
      if (sh?.number_prefixes) setPrefixesDraft(sh.number_prefixes);
      if (r.length > 0 && !userForm.role_id) {
        setUserForm((f) => ({ ...f, role_id: r[0].id }));
      }
    } finally {
      setRefreshing(false);
    }
  }, [can, isPlatformAdmin, userForm.role_id]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setPageErr("");
    try {
      await apiFetch("/settings", {
        method: "PATCH",
        body: JSON.stringify(settings),
      });
      setExchangeRate(settings.exchange_rate_khr);
      flashSuccess(tr("Settings saved and active exchange rate updated."));
    } catch (ex: unknown) {
      setPageErr(ex instanceof Error ? ex.message : "Failed to save settings");
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/users", { method: "POST", body: JSON.stringify(userForm) });
      setUserOpen(false);
      setUserForm({
        username: "",
        email: "",
        password: "Password123!",
        full_name_en: "",
        phone: "012345678",
        role_id: roles[0]?.id || "",
      });
      await load();
      flashSuccess(tr("User account created."));
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to create user");
    }
  };

  const toggleUserActive = async (u: UserRow) => {
    await apiFetch(`/users/${u.id}`, { method: "PATCH", body: JSON.stringify({ is_active: !u.is_active }) });
    await load();
    flashSuccess(`${u.username} ${u.is_active ? tr("disabled") : tr("enabled")}.`);
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/branches", {
        method: "POST",
        body: JSON.stringify({ ...branchForm, bay_count: Number(branchForm.bay_count) }),
      });
      setBranchOpen(false);
      setBranchForm({ code: "", name_en: "", bay_count: "6", phone: "" });
      await load();
      flashSuccess(tr("Branch added."));
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to create branch");
    }
  };

  const handleCreateTax = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/tax-codes", {
        method: "POST",
        body: JSON.stringify({ ...taxForm, rate_pct: Number(taxForm.rate_pct) }),
      });
      setTaxOpen(false);
      setTaxForm({ code: "", name_en: "", rate_pct: "10", is_inclusive: false });
      await load();
      flashSuccess(tr("Tax code added."));
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to create tax code");
    }
  };

  const sendTestTemplate = async (tp: TemplateRow) => {
    await apiFetch("/notifications/send", {
      method: "POST",
      body: JSON.stringify({
        event_key: tp.event_key,
        channel: tp.channel,
        recipient: "@garage_demo",
        message_body: tp.template_en,
      }),
    });
    flashSuccess(`Queued test notification (${tp.event_key}).`);
  };

  const handleCreateMake = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      await apiFetch("/vehicles/makes/catalog", { method: "POST", body: JSON.stringify(makeForm) });
      setMakeOpen(false);
      setMakeForm({ make_name: "", country: "Japan", model_name: "", vehicle_type: "SEDAN" });
      await load();
      flashSuccess(tr("Vehicle make / model saved."));
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to save vehicle model");
    }
  };

  const handleCreateInsTpl = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      const sections = insTplForm.sections_csv
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      await apiFetch("/inspections/templates", {
        method: "POST",
        body: JSON.stringify({ code: insTplForm.code, name_en: insTplForm.name_en, sections }),
      });
      setInsTplOpen(false);
      setInsTplForm({ code: "", name_en: "", sections_csv: "Exterior, Brakes, Tires, Engine, Electrical" });
      await load();
      flashSuccess(tr("Inspection template created."));
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to save inspection template");
    }
  };

  const activeUsersCount = users.filter((u) => u.is_active).length;
  const totalBays = branches.reduce((acc, b) => acc + (b.bay_count || 0), 0);
  const pgBackupInteg = (sysHealth?.integrations || []).find((i) => i.key === "PG_BACKUP");

  const tabs: {
    id: SettingsTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
    visible: boolean;
  }[] = [
    { id: "profile", label: tr("Garage Profile"), icon: Building2, visible: true },
    { id: "users", label: tr("Users & Accounts"), icon: Users, count: users.length, visible: can("users", "view") },
    { id: "branches", label: tr("Branches & Tax"), icon: GitBranch, count: branches.length + taxCodes.length, visible: true },
    { id: "templates", label: tr("Notifications"), icon: MessageSquare, count: templates.length, visible: true },
    { id: "catalogs", label: tr("Catalogs & DVI"), icon: CarFront, count: makes.length + insTemplates.length, visible: true },
    { id: "rbac", label: tr("RBAC Matrix"), icon: ShieldCheck, count: roles.length, visible: true },
    { id: "tenants", label: tr("Tenants"), icon: Globe, count: tenants.length, visible: isPlatformAdmin },
    { id: "system", label: tr("System & Backup"), icon: Server, visible: true },
    { id: "audit", label: tr("Audit Trail"), icon: History, count: audits.length, visible: true },
  ];

  const handleSwitchTab = (next: SettingsTab) => {
    setSavedMsg("");
    setPageErr("");
    setTab(next);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Settings2}
        title={t.nav.settings}
        subtitle="Garage branding, USD/KHR exchange rate, tax rules, 10-role RBAC matrix, system health & 7-year audit trail"
        action={
          <div className="flex flex-wrap items-center gap-2">
            {settings && (
              <Badge tone="gold" className="h-8 px-3 text-xs font-semibold tabular-nums">
                $1 = {formatKHRDirect(settings.exchange_rate_khr)}
              </Badge>
            )}
            <Button size="sm" variant="outline" onClick={() => load()} disabled={refreshing}>
              <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
              {tr("Refresh")}
            </Button>
          </div>
        }
      />

      {/* Executive Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={tr("Exchange Rate & Tax")}
          value={settings ? `${settings.exchange_rate_khr.toLocaleString()} ៛` : "4,100 ៛"}
          subvalue={
            settings
              ? `VAT ${settings.vat_rate_pct}% · Print ${settings.print_template_default} · Step ${settings.khr_rounding_step}៛`
              : "USD → KHR conversion rule"
          }
          icon={<DollarSign className="size-4" />}
          accent="gold"
        />
        <StatCard
          label={tr("Users & Access Roles")}
          value={can("users", "view") ? `${activeUsersCount} / ${users.length}` : user?.role_code || "USER"}
          subvalue={can("users", "view") ? `${roles.length} configured RBAC roles` : "Personal profile active"}
          icon={<Users className="size-4" />}
          accent="indigo"
        />
        <StatCard
          label={tr("Branches & Tax Rules")}
          value={`${branches.length} ${tr("Branches")}`}
          subvalue={`${totalBays} service bays · ${taxCodes.length} tax codes`}
          icon={<Building2 className="size-4" />}
          accent="blue"
        />
        <StatCard
          label={tr("Database & Backups")}
          value={sysHealth ? sysHealth.database.toUpperCase() : "READY"}
          subvalue={
            pgBackupInteg
              ? `pg_dump: ${pgBackupInteg.status}`
              : sysHealth?.worker_active
              ? `Worker every ${sysHealth.worker_interval_seconds || 300}s`
              : "PostgreSQL + MinIO S3"
          }
          icon={<Database className="size-4" />}
          accent="emerald"
        />
      </div>

      {/* Categorized Navigation Rail */}
      <div className="rounded-xl border border-border bg-card p-1.5 shadow-[0_1px_2px_0_rgb(0_0_0/0.04)]">
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5 sm:flex-wrap sm:pb-0">
          {tabs
            .filter((item) => item.visible)
            .map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSwitchTab(item.id)}
                  className={cn(
                    "inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition-all",
                    active
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                  )}
                >
                  <Icon className="size-3.5 shrink-0" />
                  <span className="khmer-safe">{item.label}</span>
                  {item.count !== undefined && (
                    <span
                      className={cn(
                        "rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums",
                        active ? "bg-white/20 text-primary-foreground" : "bg-muted text-muted-foreground"
                      )}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
        </div>
      </div>

      {savedMsg && <StatusBanner tone="success" message={savedMsg} />}
      {pageErr && <StatusBanner tone="danger" message={pageErr} />}

      {/* TAB 1: GARAGE PROFILE & CURRENCY */}
      {tab === "profile" && settings && (
        <form onSubmit={handleSaveSettings} className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <Section
              title={tr("Garage Identity & Contact")}
              description={tr("Branding, bilingual Khmer/English header details & tax registration printed on invoices")}
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <FieldLabel>Garage Name (EN)</FieldLabel>
                  <Input
                    value={settings.garage_name_en}
                    onChange={(e) => setSettings({ ...settings, garage_name_en: e.target.value })}
                  />
                </div>
                <div>
                  <FieldLabel>Garage Name (Khmer)</FieldLabel>
                  <Input
                    className="khmer-safe"
                    value={settings.garage_name_km}
                    onChange={(e) => setSettings({ ...settings, garage_name_km: e.target.value })}
                  />
                </div>
                <div>
                  <FieldLabel>VAT TIN</FieldLabel>
                  <Input
                    className="font-mono"
                    value={settings.vat_tin}
                    onChange={(e) => setSettings({ ...settings, vat_tin: e.target.value })}
                  />
                </div>
                <div>
                  <FieldLabel>Default Language</FieldLabel>
                  <Select
                    value={settings.default_lang || "en"}
                    onChange={(e) => setSettings({ ...settings, default_lang: e.target.value })}
                  >
                    <option value="en">English (EN)</option>
                    <option value="km">Khmer (ភាសាខ្មែរ)</option>
                  </Select>
                </div>
                <div>
                  <FieldLabel>Primary Phone</FieldLabel>
                  <Input
                    value={settings.phone || ""}
                    onChange={(e) => setSettings({ ...settings, phone: e.target.value })}
                  />
                </div>
                <div>
                  <FieldLabel>Contact Email</FieldLabel>
                  <Input
                    type="email"
                    value={settings.email || ""}
                    onChange={(e) => setSettings({ ...settings, email: e.target.value })}
                  />
                </div>
                <div className="sm:col-span-2">
                  <FieldLabel>Workshop Address</FieldLabel>
                  <Input
                    value={settings.address}
                    onChange={(e) => setSettings({ ...settings, address: e.target.value })}
                  />
                </div>
              </div>
            </Section>
          </div>

          <div className="space-y-5 lg:col-span-5">
            <Section
              title={tr("Currency, Tax & Print Defaults")}
              description={tr("Dual-currency USD/KHR conversion & Cambodia VAT parameters")}
            >
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <FieldLabel>Active USD → KHR Rate</FieldLabel>
                    <Input
                      type="number"
                      min={3500}
                      max={5000}
                      className="font-mono tabular-nums"
                      value={settings.exchange_rate_khr}
                      onChange={(e) => setSettings({ ...settings, exchange_rate_khr: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <FieldLabel>Standard VAT (%)</FieldLabel>
                    <Input
                      type="number"
                      step="0.5"
                      min={0}
                      max={100}
                      className="font-mono tabular-nums"
                      value={settings.vat_rate_pct}
                      onChange={(e) => setSettings({ ...settings, vat_rate_pct: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <FieldLabel>KHR Rounding Step</FieldLabel>
                    <Select
                      value={String(settings.khr_rounding_step || 100)}
                      onChange={(e) => setSettings({ ...settings, khr_rounding_step: Number(e.target.value) })}
                    >
                      <option value="1">1 ៛ (Exact)</option>
                      <option value="100">100 ៛ (Standard)</option>
                      <option value="500">500 ៛</option>
                      <option value="1000">1,000 ៛</option>
                    </Select>
                  </div>
                  <div>
                    <FieldLabel>Default Print Template</FieldLabel>
                    <Select
                      value={settings.print_template_default}
                      onChange={(e) => setSettings({ ...settings, print_template_default: e.target.value })}
                    >
                      <option value="A4">A4 Tax Invoice</option>
                      <option value="A5">A5 Half-Page Invoice</option>
                      <option value="80MM">80mm Thermal Receipt</option>
                    </Select>
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-xs">
                  <span className="text-muted-foreground">Live Conversion Preview ($100.00 + {settings.vat_rate_pct}% VAT)</span>
                  <span className="font-mono font-semibold text-foreground tabular-nums">
                    {formatKHRDirect(Math.round((100 * (1 + settings.vat_rate_pct / 100)) * settings.exchange_rate_khr))}
                  </span>
                </div>

                <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-border bg-muted/30 p-3.5 transition-colors hover:border-primary/30">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-foreground">{tr("Express Lube Self-QC Mode (BR-007)")}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {tr("Allow senior mechanics / advisors to self-QC completed jobs when all tasks are finished.")}
                    </div>
                  </div>
                  <span className="relative inline-flex shrink-0 items-center">
                    <input
                      type="checkbox"
                      className="peer sr-only"
                      checked={Boolean(settings.express_lube_mode)}
                      onChange={(e) => setSettings({ ...settings, express_lube_mode: e.target.checked })}
                    />
                    <span className="h-5 w-9 rounded-full border border-border bg-muted transition-colors peer-checked:border-primary peer-checked:bg-primary" />
                    <span className="pointer-events-none absolute left-0.5 top-0.5 size-4 rounded-full bg-card shadow-sm transition-transform peer-checked:translate-x-4" />
                  </span>
                </label>

                {can("settings", "update") && (
                  <div className="flex justify-end pt-1">
                    <Button type="submit" variant="secondary">
                      <Save className="size-4" /> {tr("Save System Settings")}
                    </Button>
                  </div>
                )}
              </div>
            </Section>
          </div>
        </form>
      )}

      {/* TAB 2: USERS & ACCOUNTS */}
      {tab === "users" && (
        <Section
          title={tr("Users & Accounts")}
          description={tr("Manage staff accounts, assigned RBAC roles, and account activation status")}
          flush
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-52">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search user, role, email..."
                  className="h-8 pl-8 text-xs"
                />
              </div>
              <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-[11px] font-medium">
                {(["ALL", "ACTIVE", "DISABLED"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setUserStatusFilter(st)}
                    className={cn(
                      "cursor-pointer rounded-md px-2.5 py-1 transition-colors",
                      userStatusFilter === st ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {st}
                  </button>
                ))}
              </div>
              {can("users", "create") && (
                <Button size="sm" variant="secondary" onClick={() => { setErr(""); setUserOpen(true); }}>
                  <Plus className="size-3.5" /> {tr("Create User")}
                </Button>
              )}
            </div>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 uppercase text-muted-foreground">
                  <Th sortKey="username" pager={usersPager} className="px-4 py-3">{tr("Username")}</Th>
                  <Th sortKey="full_name_en" pager={usersPager} className="px-4 py-3">{tr("Name & Email")}</Th>
                  <Th sortKey="role_code" pager={usersPager} className="px-4 py-3">{tr("Role")}</Th>
                  <Th sortKey="phone" pager={usersPager} className="px-4 py-3">{tr("Phone")}</Th>
                  <Th sortKey="is_active" pager={usersPager} className="px-4 py-3">{tr("Status")}</Th>
                  <Th align="right" className="px-4 py-3">{tr("Actions")}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {usersPager.pagedItems.length === 0 ? (
                  <TableEmpty colSpan={6} message="No user accounts match the current filter." />
                ) : (
                  usersPager.pagedItems.map((u) => (
                    <tr key={u.id} className="transition-colors hover:bg-muted/30">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent text-[11px] font-semibold text-primary">
                            {initialsFrom(u.full_name_en, u.username)}
                          </span>
                          <span className="font-mono font-bold text-foreground">{u.username}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{u.full_name_en}</div>
                        <div className="text-[11px] text-muted-foreground">{u.email}</div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone="indigo">{u.role_code}</Badge>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-muted-foreground">{u.phone || "-"}</td>
                      <td className="px-4 py-3">
                        <Badge dot tone={u.is_active ? "emerald" : "rose"}>
                          {u.is_active ? tr("Active") : tr("Disabled")}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {can("users", "update") && (
                          <Button size="sm" variant="outline" onClick={() => toggleUserActive(u)}>
                            <Power className="size-3.5" /> {u.is_active ? tr("Disable") : tr("Enable")}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="border-t border-border px-4 py-2">
            <PaginationBar
              page={usersPager.page}
              totalPages={usersPager.totalPages}
              totalItems={usersPager.totalItems}
              pageSize={usersPager.pageSize}
              onPageChange={usersPager.setPage}
              onPageSizeChange={usersPager.setPageSize}
            />
          </div>
        </Section>
      )}

      {/* TAB 3: BRANCHES & TAX CODES */}
      {tab === "branches" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Section
            title={tr("Branches")}
            description={tr("Service locations & workshop bay capacities")}
            flush
            actions={
              can("settings", "update") && (
                <Button size="sm" variant="secondary" onClick={() => { setErr(""); setBranchOpen(true); }}>
                  <Plus className="size-3.5" /> {tr("Add Branch")}
                </Button>
              )
            }
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/40 uppercase text-muted-foreground">
                    <Th sortKey="code" pager={branchesPager} className="px-4 py-2.5">Code</Th>
                    <Th sortKey="name_en" pager={branchesPager} className="px-4 py-2.5">{tr("Name")}</Th>
                    <Th sortKey="bay_count" pager={branchesPager} className="px-4 py-2.5">Bays</Th>
                    <Th sortKey="phone" pager={branchesPager} className="px-4 py-2.5">{tr("Phone")}</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {branchesPager.pagedItems.length === 0 ? (
                    <TableEmpty colSpan={4} message="No branches configured." />
                  ) : (
                    branchesPager.pagedItems.map((b) => (
                      <tr key={b.id} className="transition-colors hover:bg-muted/30">
                        <td className="px-4 py-3 font-mono font-bold text-primary">{b.code}</td>
                        <td className="px-4 py-3 font-medium text-foreground">{b.name_en}</td>
                        <td className="px-4 py-3">
                          <Badge tone="slate">{b.bay_count} bays</Badge>
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-muted-foreground">{b.phone || "-"}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="border-t border-border px-4 py-2">
              <PaginationBar
                page={branchesPager.page}
                totalPages={branchesPager.totalPages}
                totalItems={branchesPager.totalItems}
                pageSize={branchesPager.pageSize}
                onPageChange={branchesPager.setPage}
                onPageSizeChange={branchesPager.setPageSize}
              />
            </div>
          </Section>

          <Section
            title={tr("Tax Codes")}
            description={tr("Configured VAT & tax pricing calculation rules")}
            flush
            actions={
              can("settings", "update") && (
                <Button size="sm" variant="secondary" onClick={() => { setErr(""); setTaxOpen(true); }}>
                  <Plus className="size-3.5" /> {tr("Add Tax Code")}
                </Button>
              )
            }
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/40 uppercase text-muted-foreground">
                    <Th sortKey="code" pager={taxCodesPager} className="px-4 py-2.5">Code</Th>
                    <Th sortKey="name_en" pager={taxCodesPager} className="px-4 py-2.5">{tr("Name")}</Th>
                    <Th sortKey="rate_pct" pager={taxCodesPager} className="px-4 py-2.5">Rate %</Th>
                    <Th sortKey="is_inclusive" pager={taxCodesPager} className="px-4 py-2.5">Mode</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {taxCodesPager.pagedItems.length === 0 ? (
                    <TableEmpty colSpan={4} message="No tax codes configured." />
                  ) : (
                    taxCodesPager.pagedItems.map((tx) => (
                      <tr key={tx.id} className="transition-colors hover:bg-muted/30">
                        <td className="px-4 py-3 font-mono font-bold text-primary">{tx.code}</td>
                        <td className="px-4 py-3 font-medium text-foreground">{tx.name_en}</td>
                        <td className="px-4 py-3 font-mono font-semibold tabular-nums">{tx.rate_pct}%</td>
                        <td className="px-4 py-3">
                          <Badge dot tone={tx.is_inclusive ? "amber" : "blue"}>
                            {tx.is_inclusive ? "Inclusive" : "Exclusive"}
                          </Badge>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="border-t border-border px-4 py-2">
              <PaginationBar
                page={taxCodesPager.page}
                totalPages={taxCodesPager.totalPages}
                totalItems={taxCodesPager.totalItems}
                pageSize={taxCodesPager.pageSize}
                onPageChange={taxCodesPager.setPage}
                onPageSizeChange={taxCodesPager.setPageSize}
              />
            </div>
          </Section>
        </div>
      )}

      {/* TAB 4: MESSAGE TEMPLATES */}
      {tab === "templates" && (
        <Section
          title={tr("Message Templates")}
          description={tr("Automated bilingual notification templates for Telegram, SMS & customer alerts")}
          flush
          actions={
            <div className="relative w-60">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={templateSearch}
                onChange={(e) => setTemplateSearch(e.target.value)}
                placeholder="Filter event key or message..."
                className="h-8 pl-8 text-xs"
              />
            </div>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 uppercase text-muted-foreground">
                  <Th sortKey="event_key" pager={templatesPager} className="px-4 py-3">Event Key</Th>
                  <Th sortKey="channel" pager={templatesPager} className="px-4 py-3">Channel</Th>
                  <Th sortKey="template_en" pager={templatesPager} className="px-4 py-3">Template (EN / KM)</Th>
                  <Th align="right" className="px-4 py-3">{tr("Actions")}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {templatesPager.pagedItems.length === 0 ? (
                  <TableEmpty colSpan={4} message="No notification templates match your search." />
                ) : (
                  templatesPager.pagedItems.map((tp) => (
                    <tr key={tp.id} className="transition-colors hover:bg-muted/30">
                      <td className="px-4 py-3 font-mono font-bold text-primary">{tp.event_key}</td>
                      <td className="px-4 py-3">
                        <Badge dot tone="blue">{tp.channel}</Badge>
                      </td>
                      <td className="px-4 py-3 max-w-xl">
                        <div className="font-medium text-foreground">{tp.template_en}</div>
                        {tp.template_km && <div className="mt-0.5 text-muted-foreground khmer-safe">{tp.template_km}</div>}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {can("settings", "update") && (
                          <Button size="sm" variant="outline" onClick={() => sendTestTemplate(tp)}>
                            <Send className="size-3.5" /> {tr("Queue Test")}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="border-t border-border px-4 py-2">
            <PaginationBar
              page={templatesPager.page}
              totalPages={templatesPager.totalPages}
              totalItems={templatesPager.totalItems}
              pageSize={templatesPager.pageSize}
              onPageChange={templatesPager.setPage}
              onPageSizeChange={templatesPager.setPageSize}
            />
          </div>
        </Section>
      )}

      {/* TAB 5: CATALOGS & DVI TEMPLATES */}
      {tab === "catalogs" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Section
            title={tr("Vehicle Makes & Models")}
            description={tr("Supported vehicle makes, origin markets & body classes")}
            flush
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-44">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={makeSearch}
                    onChange={(e) => setMakeSearch(e.target.value)}
                    placeholder="Filter makes..."
                    className="h-8 pl-8 text-xs"
                  />
                </div>
                {can("vehicles", "update") && (
                  <Button size="sm" variant="secondary" onClick={() => { setErr(""); setMakeOpen(true); }}>
                    <Plus className="size-3.5" /> {tr("Add Make / Model")}
                  </Button>
                )}
              </div>
            }
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/40 uppercase text-muted-foreground">
                    <Th sortKey="name" pager={makesPager} className="px-4 py-2.5">Make</Th>
                    <Th sortKey="country" pager={makesPager} className="px-4 py-2.5">Country</Th>
                    <Th sortKey="models.length" pager={makesPager} className="px-4 py-2.5">Models</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {makesPager.pagedItems.length === 0 ? (
                    <TableEmpty colSpan={3} message="No vehicle makes match your search." />
                  ) : (
                    makesPager.pagedItems.map((m) => (
                      <tr key={m.id} className="transition-colors hover:bg-muted/30">
                        <td className="px-4 py-3 font-semibold text-foreground">{m.name}</td>
                        <td className="px-4 py-3 text-muted-foreground">{m.country || "-"}</td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            {m.models.map((md) => (
                              <Badge key={md.id} tone="slate">{md.name}</Badge>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="border-t border-border px-4 py-2">
              <PaginationBar
                page={makesPager.page}
                totalPages={makesPager.totalPages}
                totalItems={makesPager.totalItems}
                pageSize={makesPager.pageSize}
                onPageChange={makesPager.setPage}
                onPageSizeChange={makesPager.setPageSize}
              />
            </div>
          </Section>

          <Section
            title={tr("Inspection Templates")}
            description={tr("Digital Vehicle Inspection (DVI) multi-point checklists")}
            flush
            actions={
              can("inspections", "create") && (
                <Button size="sm" variant="secondary" onClick={() => { setErr(""); setInsTplOpen(true); }}>
                  <Plus className="size-3.5" /> {tr("Add Inspection Template")}
                </Button>
              )
            }
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/40 uppercase text-muted-foreground">
                    <Th sortKey="code" pager={insTplPager} className="px-4 py-2.5">Code</Th>
                    <Th sortKey="name_en" pager={insTplPager} className="px-4 py-2.5">{tr("Name")}</Th>
                    <Th sortKey="sections.length" pager={insTplPager} className="px-4 py-2.5">Sections</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {insTplPager.pagedItems.length === 0 ? (
                    <TableEmpty colSpan={3} message="No inspection templates configured." />
                  ) : (
                    insTplPager.pagedItems.map((it) => (
                      <tr key={it.id} className="transition-colors hover:bg-muted/30">
                        <td className="px-4 py-3 font-mono font-bold text-primary">{it.code}</td>
                        <td className="px-4 py-3 font-medium text-foreground">{it.name_en}</td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            {(it.sections || []).map((sec, idx) => (
                              <Badge key={idx} tone="blue">
                                {typeof sec === "string"
                                  ? sec
                                  : (sec as { label_en?: string; key?: string })?.label_en ||
                                    (sec as { label_en?: string; key?: string })?.key ||
                                    "-"}
                              </Badge>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="border-t border-border px-4 py-2">
              <PaginationBar
                page={insTplPager.page}
                totalPages={insTplPager.totalPages}
                totalItems={insTplPager.totalItems}
                pageSize={insTplPager.pageSize}
                onPageChange={insTplPager.setPage}
                onPageSizeChange={insTplPager.setPageSize}
              />
            </div>
          </Section>
        </div>
      )}

      {/* TAB 6: ROLES & RBAC MATRIX */}
      {tab === "rbac" && (
        <RbacMatrixPanel
          roles={roles}
          canManage={can("roles", "manage")}
          tr={tr}
          onSavePermissions={async (roleId, roleCode, permissions) => {
            try {
              await apiFetch(`/roles/${roleId}/permissions`, {
                method: "PATCH",
                body: JSON.stringify({ permissions }),
              });
              await load();
              flashSuccess(`Updated RBAC matrix for ${roleCode}.`);
            } catch (ex: unknown) {
              setPageErr(ex instanceof Error ? ex.message : "Failed to save RBAC permissions");
            }
          }}
        />
      )}

      {/* TAB 7: PLATFORM TENANTS */}
      {tab === "tenants" && isPlatformAdmin && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <StatCard
              label="Active Platform Tenants"
              value={`${tenants.filter((x) => x.status === "ACTIVE").length} / ${tenants.length}`}
              subvalue="Live multi-tenant organizations"
              icon={<Globe className="size-4" />}
              accent="emerald"
            />
            <StatCard
              label="Provisioned Branches Quota"
              value={`${branches.length} / ${tenants.reduce((acc, x) => acc + x.max_branches, 0)}`}
              subvalue="Allocated workshop locations"
              icon={<GitBranch className="size-4" />}
              accent="blue"
            />
            <StatCard
              label="Provisioned Users Quota"
              value={`${users.length} / ${tenants.reduce((acc, x) => acc + x.max_users, 0)}`}
              subvalue="Active seats across tenants"
              icon={<Users className="size-4" />}
              accent="indigo"
            />
          </div>

          <Section
            title={tr("Platform Tenants")}
            description="Multi-tenant provisioning, subscription plan limits & suspension controls (FR-147 / UI-ADM-05)"
            flush
            actions={
              <Button size="sm" variant="secondary" onClick={() => { setErr(""); setTenantOpen(true); }}>
                <Plus className="size-3.5" /> {tr("Provision Tenant")}
              </Button>
            }
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/40 uppercase text-muted-foreground">
                    <Th sortKey="tenant_code" pager={tenantsPager} className="px-4 py-3">Tenant Code</Th>
                    <Th sortKey="name" pager={tenantsPager} className="px-4 py-3">Organization</Th>
                    <Th sortKey="plan_tier" pager={tenantsPager} className="px-4 py-3">{tr("Plan")}</Th>
                    <Th sortKey="max_branches" pager={tenantsPager} className="px-4 py-3">Quotas (Branches / Users)</Th>
                    <Th sortKey="domain" pager={tenantsPager} className="px-4 py-3">Domain / Contact</Th>
                    <Th sortKey="status" pager={tenantsPager} className="px-4 py-3">{tr("Status")}</Th>
                    <Th align="right" className="px-4 py-3">{tr("Actions")}</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {tenantsPager.pagedItems.length === 0 ? (
                    <TableEmpty colSpan={7} message="No tenants provisioned yet." />
                  ) : (
                    tenantsPager.pagedItems.map((tn) => (
                      <tr key={tn.id} className="transition-colors hover:bg-muted/30">
                        <td className="px-4 py-3 font-mono font-bold text-primary">{tn.tenant_code}</td>
                        <td className="px-4 py-3 font-medium text-foreground">{tn.name}</td>
                        <td className="px-4 py-3">
                          <Badge tone="indigo">{tn.plan_tier}</Badge>
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-muted-foreground">
                          {tn.active_branches}/{tn.max_branches} branches · {tn.active_users}/{tn.max_users} users
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">
                          <div className="text-foreground">{tn.domain || "-"}</div>
                          <div className="text-[11px]">{tn.contact_email || "-"}</div>
                        </td>
                        <td className="px-4 py-3">
                          <Badge dot tone={tn.status === "ACTIVE" ? "emerald" : tn.status === "TRIAL" ? "amber" : "rose"}>
                            {tn.status}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={async () => {
                                const nextPlan =
                                  tn.plan_tier === "STARTER" ? "PRO" : tn.plan_tier === "PRO" ? "ENTERPRISE" : "STARTER";
                                await apiFetch(`/tenants/${tn.id}`, {
                                  method: "PATCH",
                                  body: JSON.stringify({ plan_tier: nextPlan }),
                                });
                                await load();
                                flashSuccess(`Updated ${tn.tenant_code} plan to ${nextPlan}.`);
                              }}
                            >
                              Cycle Plan
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={async () => {
                                const nextStatus = tn.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
                                await apiFetch(`/tenants/${tn.id}`, {
                                  method: "PATCH",
                                  body: JSON.stringify({ status: nextStatus }),
                                });
                                await load();
                                flashSuccess(`${tn.tenant_code} status set to ${nextStatus}.`);
                              }}
                            >
                              <Power className="size-3.5" /> {tn.status === "ACTIVE" ? "Suspend" : "Activate"}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="border-t border-border px-4 py-2">
              <PaginationBar
                page={tenantsPager.page}
                totalPages={tenantsPager.totalPages}
                totalItems={tenantsPager.totalItems}
                pageSize={tenantsPager.pageSize}
                onPageChange={tenantsPager.setPage}
                onPageSizeChange={tenantsPager.setPageSize}
              />
            </div>
          </Section>
        </div>
      )}

      {/* TAB 8: SYSTEM & BACKUP */}
      {tab === "system" && sysHealth && (
        <div className="space-y-5">
          <Section
            title={tr("System Health & Database Metrics")}
            description={tr("Live row counts, background worker heartbeat & JSON snapshot export")}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Badge dot tone="emerald">{sysHealth.database.toUpperCase()}</Badge>
                <Badge dot tone={sysHealth.worker_active ? "emerald" : "amber"}>
                  {sysHealth.worker_active
                    ? `WORKER ACTIVE (${sysHealth.worker_interval_seconds || 300}s)`
                    : "WORKER ON-DEMAND"}
                </Badge>
                {can("settings", "manage") && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => downloadFile("/system/backup/export", "gms-backup-snapshot.json")}
                  >
                    <FileDown className="size-3.5" /> {tr("Backup Snapshot (.json)")}
                  </Button>
                )}
              </div>
            }
          >
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {Object.entries(sysHealth.counts).map(([k, v]) => (
                <div
                  key={k}
                  className="rounded-xl border border-border bg-muted/30 p-3.5 transition-colors hover:border-primary/25"
                >
                  <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    {k.replaceAll("_", " ")}
                  </div>
                  <div className="mt-1.5 text-xl font-bold tracking-tight text-foreground tabular-nums">
                    {v.toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          </Section>

          <Section
            title={tr("Integrations & Backup Gateways")}
            description={tr("Object storage, scheduled PostgreSQL pg_dump archives, and external messaging webhooks")}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {(sysHealth.integrations || []).map((integ) => (
                <div
                  key={integ.key}
                  className="rounded-xl border border-border bg-muted/30 p-3.5 text-xs space-y-2 transition-colors hover:border-primary/25"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">{integ.name}</span>
                    <Badge
                      dot
                      tone={integ.status === "CONFIGURED" ? "emerald" : integ.status === "STANDBY" ? "amber" : "blue"}
                    >
                      {integ.status}
                    </Badge>
                  </div>
                  <div className="truncate font-mono text-[11px] text-muted-foreground" title={integ.endpoint}>
                    {integ.endpoint}
                  </div>
                </div>
              ))}
            </div>
          </Section>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            <div className="xl:col-span-7">
              <Section
                title={tr("Document Numbering Sequences")}
                description={tr("Yearly auto-increment counters across work orders, invoices, POs & GRNs")}
                flush
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 uppercase text-muted-foreground">
                        <Th sortKey="doc_type" pager={seqsPager} className="px-4 py-2.5">Document Type</Th>
                        <Th sortKey="year" pager={seqsPager} className="px-4 py-2.5">Year</Th>
                        <Th sortKey="last_number" pager={seqsPager} className="px-4 py-2.5">Last Sequence #</Th>
                        {can("settings", "manage") && <Th className="px-4 py-2.5">Update Counter</Th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {seqsPager.pagedItems.length === 0 ? (
                        <TableEmpty colSpan={can("settings", "manage") ? 4 : 3} message="No document sequences yet." />
                      ) : (
                        seqsPager.pagedItems.map((sq) => (
                          <tr key={sq.id} className="transition-colors hover:bg-muted/30">
                            <td className="px-4 py-2.5 font-mono font-bold text-primary">{sq.doc_type}</td>
                            <td className="px-4 py-2.5 tabular-nums">{sq.year}</td>
                            <td className="px-4 py-2.5 font-mono font-semibold tabular-nums">{sq.last_number}</td>
                            {can("settings", "manage") && (
                              <td className="px-4 py-2.5">
                                <div className="flex items-center gap-1.5">
                                  <Input
                                    type="number"
                                    min={0}
                                    className="h-8 w-24 font-mono text-xs tabular-nums"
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
                                      flashSuccess(`${sq.doc_type} (${sq.year}) counter set to ${nextNum}.`);
                                    }}
                                  >
                                    {tr("Set Counter")}
                                  </Button>
                                </div>
                              </td>
                            )}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="border-t border-border px-4 py-2">
                  <PaginationBar
                    page={seqsPager.page}
                    totalPages={seqsPager.totalPages}
                    totalItems={seqsPager.totalItems}
                    pageSize={seqsPager.pageSize}
                    onPageChange={seqsPager.setPage}
                    onPageSizeChange={seqsPager.setPageSize}
                  />
                </div>
              </Section>
            </div>

            <div className="xl:col-span-5">
              <Section
                title={tr("Document Number Prefixes")}
                description={tr("Short uppercase prefixes used when generating document IDs")}
              >
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {Object.entries(prefixesDraft).map(([k, val]) => (
                      <div key={k}>
                        <FieldLabel>
                          <span className="font-mono">{k}</span>
                        </FieldLabel>
                        <Input
                          className="font-mono font-semibold"
                          value={val}
                          onChange={(e) => setPrefixesDraft({ ...prefixesDraft, [k]: e.target.value.toUpperCase() })}
                        />
                      </div>
                    ))}
                  </div>
                  {can("settings", "update") && (
                    <div className="flex justify-end">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          await apiFetch("/settings", {
                            method: "PATCH",
                            body: JSON.stringify({ number_prefixes: prefixesDraft }),
                          });
                          await load();
                          flashSuccess(tr("Number prefixes updated."));
                        }}
                      >
                        <Save className="size-3.5" /> {tr("Save Prefixes")}
                      </Button>
                    </div>
                  )}
                </div>
              </Section>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            <div className="xl:col-span-7">
              <Section
                title={tr("Background Jobs")}
                description={tr("Scheduled housekeeping, overdue invoice reminders & maintenance alerts")}
                flush
                actions={
                  can("settings", "manage") && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        await apiFetch("/system/jobs/run", { method: "POST" });
                        await load();
                        flashSuccess(tr("Housekeeping job cycle completed."));
                      }}
                    >
                      <ClipboardCheck className="size-3.5" /> {tr("Run Housekeeping")}
                    </Button>
                  )
                }
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 uppercase text-muted-foreground">
                        <Th sortKey="job_name" pager={jobsPager} className="px-4 py-2.5">Job</Th>
                        <Th sortKey="status" pager={jobsPager} className="px-4 py-2.5">Status</Th>
                        <Th sortKey="summary" pager={jobsPager} className="px-4 py-2.5">Summary</Th>
                        <Th sortKey="ran_at" pager={jobsPager} className="px-4 py-2.5">Ran At</Th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {jobsPager.pagedItems.length === 0 ? (
                        <TableEmpty colSpan={4} message="No background job runs recorded yet." />
                      ) : (
                        jobsPager.pagedItems.map((jb) => (
                          <tr key={jb.id} className="transition-colors hover:bg-muted/30">
                            <td className="px-4 py-2.5 font-mono font-semibold text-foreground">{jb.job_name}</td>
                            <td className="px-4 py-2.5">
                              <Badge dot tone="emerald">{jb.status}</Badge>
                            </td>
                            <td className="px-4 py-2.5 text-muted-foreground">{jb.summary || "-"}</td>
                            <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                              {new Date(jb.ran_at).toLocaleString()}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="border-t border-border px-4 py-2">
                  <PaginationBar
                    page={jobsPager.page}
                    totalPages={jobsPager.totalPages}
                    totalItems={jobsPager.totalItems}
                    pageSize={jobsPager.pageSize}
                    onPageChange={jobsPager.setPage}
                    onPageSizeChange={jobsPager.setPageSize}
                  />
                </div>
              </Section>
            </div>

            {can("settings", "manage") && (
              <div className="xl:col-span-5">
                <Section
                  title={tr("Bulk CSV Data Import")}
                  description={tr("Paste CSV rows or load a .csv file to onboard customers or spare parts")}
                  actions={
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs font-medium text-foreground shadow-sm hover:bg-accent khmer-safe">
                      <Upload className="size-3.5" />
                      <span>{tr("Load .csv")}</span>
                      <input
                        type="file"
                        accept=".csv,text/csv"
                        className="sr-only"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          setCsvText(await file.text());
                        }}
                      />
                    </label>
                  }
                >
                  <div className="space-y-3">
                    <div>
                      <FieldLabel>Target Entity</FieldLabel>
                      <Select
                        value={csvType}
                        onChange={(e) => {
                          const next = e.target.value as "CUSTOMERS" | "SPARE_PARTS";
                          setCsvType(next);
                          setImportResult("");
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
                    </div>
                    <textarea
                      rows={5}
                      value={csvText}
                      onChange={(e) => setCsvText(e.target.value)}
                      className="w-full rounded-lg border border-input bg-background p-3 font-mono text-xs text-foreground shadow-sm focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 focus-visible:outline-none"
                    />
                    {importResult && <StatusBanner tone="success" message={importResult} />}
                    <div className="flex justify-end">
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
                    </div>
                  </div>
                </Section>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 9: IMMUTABLE AUDIT TRAIL */}
      {tab === "audit" && (
        <Section
          title={tr("Immutable Audit Trail")}
          description={tr("Append-only 7-year compliance ledger across security, billing & system mutations")}
          flush
          actions={
            <div className="relative w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Filter role, action, entity..."
                className="h-8 pl-8 text-xs"
              />
            </div>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 uppercase text-muted-foreground">
                  <Th sortKey="created_at" pager={auditsPager} className="px-4 py-3">Timestamp</Th>
                  <Th sortKey="role_code" pager={auditsPager} className="px-4 py-3">Role</Th>
                  <Th sortKey="action" pager={auditsPager} className="px-4 py-3">Action</Th>
                  <Th sortKey="entity_type" pager={auditsPager} className="px-4 py-3">Entity</Th>
                  <Th sortKey="reason" pager={auditsPager} className="px-4 py-3">Reason</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {auditsPager.pagedItems.length === 0 ? (
                  <TableEmpty colSpan={5} message="No audit records match your search." />
                ) : (
                  auditsPager.pagedItems.map((a) => (
                    <tr key={a.id} className="transition-colors hover:bg-muted/30">
                      <td className="px-4 py-3 font-mono text-[11px] tabular-nums text-muted-foreground">
                        {new Date(a.created_at).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold text-foreground">{a.role_code}</td>
                      <td className="px-4 py-3">
                        <Badge dot tone={auditActionTone(a.action)}>{a.action}</Badge>
                      </td>
                      <td className="px-4 py-3 font-mono text-foreground">
                        {a.entity_type} <span className="text-muted-foreground">({a.entity_id?.slice(0, 8)})</span>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{a.reason || "-"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="border-t border-border px-4 py-2">
            <PaginationBar
              page={auditsPager.page}
              totalPages={auditsPager.totalPages}
              totalItems={auditsPager.totalItems}
              pageSize={auditsPager.pageSize}
              onPageChange={auditsPager.setPage}
              onPageSizeChange={auditsPager.setPageSize}
            />
          </div>
        </Section>
      )}

      {/* MODALS */}
      <Modal open={tenantOpen} onClose={() => setTenantOpen(false)} title={tr("Provision Tenant")}>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setErr("");
            try {
              await apiFetch("/tenants", {
                method: "POST",
                body: JSON.stringify({
                  tenant_code: tenantForm.tenant_code,
                  name: tenantForm.name,
                  plan_tier: tenantForm.plan_tier,
                  max_branches: Number(tenantForm.max_branches),
                  max_users: Number(tenantForm.max_users),
                  contact_email: tenantForm.contact_email || undefined,
                  domain: tenantForm.domain || undefined,
                }),
              });
              setTenantOpen(false);
              setTenantForm({
                tenant_code: "",
                name: "",
                plan_tier: "PRO",
                max_branches: "5",
                max_users: "50",
                contact_email: "",
                domain: "",
              });
              await load();
              flashSuccess(tr("Tenant provisioned."));
            } catch (ex: unknown) {
              setErr(ex instanceof Error ? ex.message : "Failed to create tenant");
            }
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-2 gap-3">
            <Input
              placeholder="Code (e.g. TNT-KHM01)*"
              value={tenantForm.tenant_code}
              onChange={(e) => setTenantForm({ ...tenantForm, tenant_code: e.target.value.toUpperCase() })}
              required
            />
            <Select value={tenantForm.plan_tier} onChange={(e) => setTenantForm({ ...tenantForm, plan_tier: e.target.value })}>
              <option value="STARTER">STARTER</option>
              <option value="PRO">PRO</option>
              <option value="ENTERPRISE">ENTERPRISE</option>
            </Select>
          </div>
          <Input
            placeholder="Tenant / Garage Group Name*"
            value={tenantForm.name}
            onChange={(e) => setTenantForm({ ...tenantForm, name: e.target.value })}
            required
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              type="number"
              min="1"
              placeholder="Max Branches"
              value={tenantForm.max_branches}
              onChange={(e) => setTenantForm({ ...tenantForm, max_branches: e.target.value })}
              required
            />
            <Input
              type="number"
              min="1"
              placeholder="Max Users"
              value={tenantForm.max_users}
              onChange={(e) => setTenantForm({ ...tenantForm, max_users: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              type="email"
              placeholder="Contact Email"
              value={tenantForm.contact_email}
              onChange={(e) => setTenantForm({ ...tenantForm, contact_email: e.target.value })}
            />
            <Input
              placeholder="Custom Domain (e.g. srauto.gms.kh)"
              value={tenantForm.domain}
              onChange={(e) => setTenantForm({ ...tenantForm, domain: e.target.value })}
            />
          </div>
          <StatusBanner tone="danger" message={err} />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setTenantOpen(false)}>
              {tr("Cancel")}
            </Button>
            <Button type="submit" variant="secondary">
              {tr("Provision Tenant")}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={userOpen} onClose={() => setUserOpen(false)} title={tr("Create User")}>
        <form onSubmit={handleCreateUser} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Input
              placeholder="Username*"
              value={userForm.username}
              onChange={(e) => setUserForm({ ...userForm, username: e.target.value })}
              required
            />
            <Input
              type="email"
              placeholder="Email*"
              value={userForm.email}
              onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
              required
            />
          </div>
          <Input
            placeholder="Full Name (EN)*"
            value={userForm.full_name_en}
            onChange={(e) => setUserForm({ ...userForm, full_name_en: e.target.value })}
            required
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              placeholder="Phone (012345678)*"
              value={userForm.phone}
              onChange={(e) => setUserForm({ ...userForm, phone: e.target.value })}
              required
            />
            <Select value={userForm.role_id} onChange={(e) => setUserForm({ ...userForm, role_id: e.target.value })} required>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.code} — {r.name_en}
                </option>
              ))}
            </Select>
          </div>
          <Input
            type="password"
            placeholder="Password (min 8 chars)*"
            value={userForm.password}
            onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
            required
          />
          <StatusBanner tone="danger" message={err} />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setUserOpen(false)}>
              {tr("Cancel")}
            </Button>
            <Button type="submit" variant="secondary">
              {tr("Create User")}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={branchOpen} onClose={() => setBranchOpen(false)} title={tr("Add Branch")}>
        <form onSubmit={handleCreateBranch} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Input
              placeholder="Code (e.g. BR-02)*"
              value={branchForm.code}
              onChange={(e) => setBranchForm({ ...branchForm, code: e.target.value })}
              required
            />
            <Input
              type="number"
              min="1"
              placeholder="Bays"
              value={branchForm.bay_count}
              onChange={(e) => setBranchForm({ ...branchForm, bay_count: e.target.value })}
              required
            />
          </div>
          <Input
            placeholder="Branch Name (EN)*"
            value={branchForm.name_en}
            onChange={(e) => setBranchForm({ ...branchForm, name_en: e.target.value })}
            required
          />
          <Input
            placeholder="Phone"
            value={branchForm.phone}
            onChange={(e) => setBranchForm({ ...branchForm, phone: e.target.value })}
          />
          <StatusBanner tone="danger" message={err} />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setBranchOpen(false)}>
              {tr("Cancel")}
            </Button>
            <Button type="submit" variant="secondary">
              {tr("Save")}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={taxOpen} onClose={() => setTaxOpen(false)} title={tr("Add Tax Code")}>
        <form onSubmit={handleCreateTax} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Input
              placeholder="Code (e.g. VAT10)*"
              value={taxForm.code}
              onChange={(e) => setTaxForm({ ...taxForm, code: e.target.value })}
              required
            />
            <Input
              type="number"
              step="0.5"
              min="0"
              max="100"
              placeholder="Rate %*"
              value={taxForm.rate_pct}
              onChange={(e) => setTaxForm({ ...taxForm, rate_pct: e.target.value })}
              required
            />
          </div>
          <Input
            placeholder="Tax Name (EN)*"
            value={taxForm.name_en}
            onChange={(e) => setTaxForm({ ...taxForm, name_en: e.target.value })}
            required
          />
          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-border bg-muted/30 px-3 py-2.5 text-xs">
            <span className="font-medium text-foreground">Tax Inclusive Pricing</span>
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={taxForm.is_inclusive}
              onChange={(e) => setTaxForm({ ...taxForm, is_inclusive: e.target.checked })}
            />
          </label>
          <StatusBanner tone="danger" message={err} />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setTaxOpen(false)}>
              {tr("Cancel")}
            </Button>
            <Button type="submit" variant="secondary">
              {tr("Save")}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={makeOpen} onClose={() => setMakeOpen(false)} title={tr("Add Make / Model")}>
        <form onSubmit={handleCreateMake} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Input
              placeholder="Make (e.g. Toyota)*"
              value={makeForm.make_name}
              onChange={(e) => setMakeForm({ ...makeForm, make_name: e.target.value })}
              required
            />
            <Input
              placeholder="Country (e.g. Japan)"
              value={makeForm.country}
              onChange={(e) => setMakeForm({ ...makeForm, country: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              placeholder="Model (e.g. Alphard)*"
              value={makeForm.model_name}
              onChange={(e) => setMakeForm({ ...makeForm, model_name: e.target.value })}
              required
            />
            <Select value={makeForm.vehicle_type} onChange={(e) => setMakeForm({ ...makeForm, vehicle_type: e.target.value })}>
              {["SEDAN", "SUV", "PICKUP", "VAN", "TRUCK", "EV", "HYBRID"].map((vt) => (
                <option key={vt} value={vt}>
                  {vt}
                </option>
              ))}
            </Select>
          </div>
          <StatusBanner tone="danger" message={err} />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setMakeOpen(false)}>
              {tr("Cancel")}
            </Button>
            <Button type="submit" variant="secondary">
              {tr("Save")}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={insTplOpen} onClose={() => setInsTplOpen(false)} title={tr("Add Inspection Template")}>
        <form onSubmit={handleCreateInsTpl} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Input
              placeholder="Code (e.g. EV-CHECK)*"
              value={insTplForm.code}
              onChange={(e) => setInsTplForm({ ...insTplForm, code: e.target.value })}
              required
            />
            <Input
              placeholder="Template Name*"
              value={insTplForm.name_en}
              onChange={(e) => setInsTplForm({ ...insTplForm, name_en: e.target.value })}
              required
            />
          </div>
          <Input
            placeholder="Sections comma-separated"
            value={insTplForm.sections_csv}
            onChange={(e) => setInsTplForm({ ...insTplForm, sections_csv: e.target.value })}
            required
          />
          <StatusBanner tone="danger" message={err} />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setInsTplOpen(false)}>
              {tr("Cancel")}
            </Button>
            <Button type="submit" variant="secondary">
              {tr("Save")}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
