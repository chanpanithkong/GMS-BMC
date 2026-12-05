"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  Eye,
  Grid3X3,
  List,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { Badge, Button, Input, Section, Tooltip, cn } from "@/components/ui";

export interface RbacRolePerm {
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

export interface RbacRoleRow {
  id: string;
  code: string;
  name_en: string;
  name_km?: string;
  permissions: RbacRolePerm[];
}

type DomainCategory = "ALL" | "Operations" | "Inventory" | "Finance" | "Administration";
type RbacViewMode = "matrix" | "editor" | "directory";

interface ModuleMeta {
  label: string;
  domain: Exclude<DomainCategory, "ALL">;
}

const MODULE_META: Record<string, ModuleMeta> = {
  dashboard: { label: "Dashboard & Analytics", domain: "Operations" },
  customers: { label: "Customers & CRM", domain: "Operations" },
  vehicles: { label: "Vehicles & Registry", domain: "Operations" },
  appointments: { label: "Appointments & Bays", domain: "Operations" },
  inspections: { label: "MPVI / DVI Inspections", domain: "Operations" },
  work_orders: { label: "Work Orders & Jobs", domain: "Operations" },
  workshop: { label: "Workshop Dispatch & QC", domain: "Operations" },
  services: { label: "Service Catalog", domain: "Operations" },
  warranty: { label: "Warranty & Maintenance", domain: "Operations" },
  spare_parts: { label: "Spare Parts Catalog", domain: "Inventory" },
  inventory: { label: "Inventory & Stock Moves", domain: "Inventory" },
  purchasing: { label: "Purchasing (PR / PO / GRN)", domain: "Inventory" },
  quotations: { label: "Quotations & Estimates", domain: "Finance" },
  invoices: { label: "Invoices & Counter Sale", domain: "Finance" },
  payments: { label: "Payments & Cash Closing", domain: "Finance" },
  expenses: { label: "Expenses & Payables", domain: "Finance" },
  reports: { label: "Financial & Ops Reports", domain: "Finance" },
  users: { label: "Users & Staff Accounts", domain: "Administration" },
  roles: { label: "Roles & RBAC Matrix", domain: "Administration" },
  employees: { label: "Employees & Attendance", domain: "Administration" },
  notifications: { label: "Notifications & Alerts", domain: "Administration" },
  settings: { label: "System Settings & Audit", domain: "Administration" },
};

const DOMAIN_ORDER: Exclude<DomainCategory, "ALL">[] = [
  "Operations",
  "Inventory",
  "Finance",
  "Administration",
];

const ROLE_ORDER: Record<string, number> = {
  SUPER_ADMIN: 1,
  GARAGE_OWNER: 2,
  GENERAL_MANAGER: 3,
  SERVICE_ADVISOR: 4,
  WORKSHOP_SUPERVISOR: 5,
  MECHANIC: 6,
  INVENTORY_MANAGER: 7,
  ACCOUNTANT: 8,
  CASHIER: 9,
  RECEPTIONIST: 10,
};

const ROLE_SHORT: Record<string, string> = {
  SUPER_ADMIN: "SUPER",
  GARAGE_OWNER: "OWNER",
  GENERAL_MANAGER: "GM",
  SERVICE_ADVISOR: "ADVISOR",
  WORKSHOP_SUPERVISOR: "SUPERV",
  MECHANIC: "MECH",
  INVENTORY_MANAGER: "INVENT",
  ACCOUNTANT: "ACCT",
  CASHIER: "CASH",
  RECEPTIONIST: "RECEPT",
};

const FLAG_COLS: {
  key: keyof Pick<
    RbacRolePerm,
    "can_view" | "can_create" | "can_update" | "can_delete" | "can_approve" | "can_cancel" | "can_export" | "can_manage"
  >;
  short: string;
  label: string;
}[] = [
  { key: "can_view", short: "V", label: "View" },
  { key: "can_create", short: "C", label: "Create" },
  { key: "can_update", short: "U", label: "Update" },
  { key: "can_delete", short: "D", label: "Delete" },
  { key: "can_approve", short: "A", label: "Approve" },
  { key: "can_cancel", short: "X", label: "Cancel" },
  { key: "can_export", short: "E", label: "Export" },
  { key: "can_manage", short: "M", label: "Manage" },
];

type AccessTier = "manage" | "approve" | "write" | "view" | "none";

function getAccessTier(p?: RbacRolePerm): AccessTier {
  if (!p) return "none";
  if (p.can_manage) return "manage";
  if (p.can_approve) return "approve";
  if (p.can_create || p.can_update || p.can_delete || p.can_cancel) return "write";
  if (p.can_view || p.can_export) return "view";
  return "none";
}

function activeFlagLabels(p?: RbacRolePerm): string[] {
  if (!p) return [];
  return FLAG_COLS.filter((f) => Boolean(p[f.key])).map((f) => f.label);
}

const TIER_STYLES: Record<
  AccessTier,
  { code: string; label: string; cellClass: string }
> = {
  manage: {
    code: "M",
    label: "Full Manage",
    cellClass: "border-primary/35 bg-primary text-primary-foreground shadow-xs",
  },
  approve: {
    code: "A",
    label: "Approve",
    cellClass: "border-warning/35 bg-warning-soft text-warning",
  },
  write: {
    code: "W",
    label: "Create / Edit",
    cellClass: "border-info/30 bg-info-soft text-info",
  },
  view: {
    code: "V",
    label: "View Only",
    cellClass: "border-border bg-secondary text-secondary-foreground",
  },
  none: {
    code: "—",
    label: "Restricted",
    cellClass: "border-transparent bg-transparent text-muted-foreground/45",
  },
};

function normalizePerm(p: RbacRolePerm): RbacRolePerm {
  return {
    module: p.module,
    can_view: Boolean(p.can_view),
    can_create: Boolean(p.can_create),
    can_update: Boolean(p.can_update),
    can_delete: Boolean(p.can_delete),
    can_approve: Boolean(p.can_approve),
    can_cancel: Boolean(p.can_cancel),
    can_export: Boolean(p.can_export),
    can_manage: Boolean(p.can_manage),
  };
}

function getModuleMeta(mod: string): ModuleMeta {
  if (MODULE_META[mod]) return MODULE_META[mod];
  return {
    label: mod.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase()),
    domain: "Administration",
  };
}

export function RbacMatrixPanel({
  roles,
  canManage,
  onSavePermissions,
  tr,
}: {
  roles: RbacRoleRow[];
  canManage: boolean;
  onSavePermissions: (roleId: string, roleCode: string, permissions: RbacRolePerm[]) => Promise<void>;
  tr: (key: string) => string;
}) {
  const [viewMode, setViewMode] = useState<RbacViewMode>("matrix");
  const [domainFilter, setDomainFilter] = useState<DomainCategory>("ALL");
  const [query, setQuery] = useState("");
  const [selectedRoleId, setSelectedRoleId] = useState<string>("");
  const [draftPerms, setDraftPerms] = useState<RbacRolePerm[]>([]);
  const [saving, setSaving] = useState(false);

  const orderedRoles = useMemo(
    () =>
      [...roles].sort((a, b) => {
        const ra = ROLE_ORDER[a.code] ?? 99;
        const rb = ROLE_ORDER[b.code] ?? 99;
        return ra !== rb ? ra - rb : a.code.localeCompare(b.code);
      }),
    [roles]
  );

  const allModules = useMemo(() => {
    const knownOrder = Object.keys(MODULE_META);
    const set = new Set<string>(knownOrder);
    for (const r of orderedRoles) {
      for (const p of r.permissions) set.add(p.module);
    }
    return Array.from(set).sort((a, b) => {
      const ia = knownOrder.indexOf(a);
      const ib = knownOrder.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });
  }, [orderedRoles]);

  const filteredModules = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allModules.filter((mod) => {
      const meta = getModuleMeta(mod);
      if (domainFilter !== "ALL" && meta.domain !== domainFilter) return false;
      if (!q) return true;
      return (
        mod.toLowerCase().includes(q) ||
        meta.label.toLowerCase().includes(q) ||
        meta.domain.toLowerCase().includes(q)
      );
    });
  }, [allModules, domainFilter, query]);

  const activeRole = useMemo(
    () => orderedRoles.find((r) => r.id === selectedRoleId) ?? orderedRoles[0] ?? null,
    [orderedRoles, selectedRoleId]
  );

  useEffect(() => {
    if (!selectedRoleId && orderedRoles.length > 0) {
      setSelectedRoleId(orderedRoles[0].id);
    }
  }, [orderedRoles, selectedRoleId]);

  useEffect(() => {
    if (!activeRole) {
      setDraftPerms([]);
      return;
    }
    const map = new Map(activeRole.permissions.map((p) => [p.module, normalizePerm(p)]));
    setDraftPerms(
      allModules.map(
        (mod) =>
          map.get(mod) ?? {
            module: mod,
            can_view: false,
            can_create: false,
            can_update: false,
            can_delete: false,
            can_approve: false,
            can_cancel: false,
            can_export: false,
            can_manage: false,
          }
      )
    );
  }, [activeRole, allModules]);

  const isDirty = useMemo(() => {
    if (!activeRole) return false;
    const origMap = new Map(activeRole.permissions.map((p) => [p.module, normalizePerm(p)]));
    return draftPerms.some((cur) => {
      const orig = origMap.get(cur.module);
      return FLAG_COLS.some((f) => Boolean(cur[f.key]) !== Boolean(orig?.[f.key]));
    });
  }, [activeRole, draftPerms]);

  const openRoleEditor = (roleId: string) => {
    setSelectedRoleId(roleId);
    setViewMode("editor");
  };

  const applyPreset = (mod: string, preset: "none" | "view" | "edit" | "full") => {
    setDraftPerms((prev) =>
      prev.map((row) => {
        if (row.module !== mod) return row;
        if (preset === "none") {
          return {
            ...row,
            can_view: false,
            can_create: false,
            can_update: false,
            can_delete: false,
            can_approve: false,
            can_cancel: false,
            can_export: false,
            can_manage: false,
          };
        }
        if (preset === "view") {
          return {
            ...row,
            can_view: true,
            can_create: false,
            can_update: false,
            can_delete: false,
            can_approve: false,
            can_cancel: false,
            can_export: true,
            can_manage: false,
          };
        }
        if (preset === "edit") {
          return {
            ...row,
            can_view: true,
            can_create: true,
            can_update: true,
            can_delete: false,
            can_approve: false,
            can_cancel: false,
            can_export: true,
            can_manage: false,
          };
        }
        return {
          ...row,
          can_view: true,
          can_create: true,
          can_update: true,
          can_delete: true,
          can_approve: true,
          can_cancel: true,
          can_export: true,
          can_manage: true,
        };
      })
    );
  };

  const toggleFlag = (
    mod: string,
    field: (typeof FLAG_COLS)[number]["key"]
  ) => {
    if (!canManage) return;
    setDraftPerms((prev) =>
      prev.map((row) => (row.module === mod ? { ...row, [field]: !row[field] } : row))
    );
  };

  const handleSave = async () => {
    if (!activeRole || !canManage) return;
    setSaving(true);
    try {
      await onSavePermissions(activeRole.id, activeRole.code, draftPerms);
    } finally {
      setSaving(false);
    }
  };

  const resetDraft = () => {
    if (!activeRole) return;
    const map = new Map(activeRole.permissions.map((p) => [p.module, normalizePerm(p)]));
    setDraftPerms(
      allModules.map(
        (mod) =>
          map.get(mod) ?? {
            module: mod,
            can_view: false,
            can_create: false,
            can_update: false,
            can_delete: false,
            can_approve: false,
            can_cancel: false,
            can_export: false,
            can_manage: false,
          }
      )
    );
  };

  const draftStats = useMemo(() => {
    let manage = 0;
    let approve = 0;
    let write = 0;
    let view = 0;
    for (const p of draftPerms) {
      const tier = getAccessTier(p);
      if (tier === "manage") manage++;
      else if (tier === "approve") approve++;
      else if (tier === "write") write++;
      else if (tier === "view") view++;
    }
    return { manage, approve, write, view, totalActive: manage + approve + write + view };
  }, [draftPerms]);

  return (
    <Section
      title={tr("Roles & RBAC Matrix")}
      description={tr("10-role capability comparison matrix and granular module-level permission editor")}
      flush
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {viewMode !== "directory" && (
            <div className="relative w-48">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={tr("Filter modules...")}
                className="h-8 pl-8 text-xs khmer-safe"
              />
            </div>
          )}
          <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs font-medium">
            {(
              [
                { id: "matrix", label: "Matrix Grid", icon: Grid3X3 },
                { id: "editor", label: "Role Editor", icon: SlidersHorizontal },
                { id: "directory", label: "Directory", icon: List },
              ] as const
            ).map((m) => {
              const Icon = m.icon;
              const active = viewMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setViewMode(m.id)}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 transition-all",
                    active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Icon className="size-3.5" />
                  <span>{tr(m.label)}</span>
                </button>
              );
            })}
          </div>
        </div>
      }
    >
      {/* Domain Filter + Capability Legend Toolbar */}
      {viewMode !== "directory" && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/25 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-1">
            {(["ALL", ...DOMAIN_ORDER] as DomainCategory[]).map((dom) => (
              <button
                key={dom}
                type="button"
                onClick={() => setDomainFilter(dom)}
                className={cn(
                  "cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors",
                  domainFilter === dom
                    ? "bg-accent text-primary font-semibold"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
              >
                {dom === "ALL" ? `${tr("All Modules")} (${allModules.length})` : tr(dom)}
              </button>
            ))}
          </div>

          {viewMode === "matrix" && (
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
              {(["manage", "approve", "write", "view"] as const).map((tier) => (
                <span key={tier} className="inline-flex items-center gap-1.5">
                  <span
                    className={cn(
                      "inline-grid size-5 place-items-center rounded-md border font-mono text-[10px] font-bold",
                      TIER_STYLES[tier].cellClass
                    )}
                  >
                    {TIER_STYLES[tier].code}
                  </span>
                  <span className="khmer-safe">{tr(TIER_STYLES[tier].label)}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* VIEW 1: CROSS-ROLE CAPABILITY MATRIX */}
      {viewMode === "matrix" && (
        <div className="overflow-x-auto">
          {orderedRoles.length === 0 ? (
            <div className="px-4 py-12 text-center text-xs text-muted-foreground khmer-safe">
              {tr("No roles found or insufficient permissions.")}
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40">
                  <th className="sticky left-0 z-20 min-w-[220px] border-r border-border bg-muted/95 px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground backdrop-blur khmer-safe">
                    {tr("Module / Capability")}
                  </th>
                  {orderedRoles.map((r) => {
                    const activeCount = r.permissions.filter((p) => getAccessTier(p) !== "none").length;
                    return (
                      <th key={r.id} className="min-w-[76px] px-1.5 py-2.5 text-center align-bottom">
                        <Tooltip content={`${r.code} — ${r.name_en}${r.name_km ? ` (${r.name_km})` : ""}`} side="top">
                          <button
                            type="button"
                            onClick={() => openRoleEditor(r.id)}
                            className="group inline-flex w-full cursor-pointer flex-col items-center gap-0.5 rounded-lg px-1.5 py-1 transition-colors hover:bg-accent/70"
                          >
                            <span className="font-mono text-[11px] font-bold text-foreground group-hover:text-primary">
                              {ROLE_SHORT[r.code] || r.code.slice(0, 7)}
                            </span>
                            <span className="text-[10px] font-medium text-muted-foreground tabular-nums">
                              {activeCount}/{allModules.length}
                            </span>
                          </button>
                        </Tooltip>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {DOMAIN_ORDER.map((domain) => {
                  const mods = filteredModules.filter((m) => getModuleMeta(m).domain === domain);
                  if (mods.length === 0) return null;
                  return (
                    <React.Fragment key={domain}>
                      <tr className="bg-muted/20">
                        <td
                          colSpan={1 + orderedRoles.length}
                          className="sticky left-0 px-4 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground khmer-safe"
                        >
                          {tr(domain)}
                        </td>
                      </tr>
                      {mods.map((mod) => {
                        const meta = getModuleMeta(mod);
                        return (
                          <tr key={mod} className="group transition-colors hover:bg-muted/25">
                            <td className="sticky left-0 z-10 border-r border-border bg-card px-4 py-2.5 group-hover:bg-muted/25">
                              <div className="font-medium text-foreground khmer-safe">{tr(meta.label)}</div>
                              <div className="font-mono text-[10px] text-muted-foreground">{mod}</div>
                            </td>
                            {orderedRoles.map((r) => {
                              const perm = r.permissions.find((p) => p.module === mod);
                              const tier = getAccessTier(perm);
                              const style = TIER_STYLES[tier];
                              const flags = activeFlagLabels(perm);
                              const tip =
                                flags.length > 0
                                  ? `${r.name_en} · ${meta.label}: ${flags.join(", ")}`
                                  : `${r.name_en} · ${meta.label}: No access`;
                              return (
                                <td key={r.id} className="px-1.5 py-2 text-center">
                                  <Tooltip content={tip} side="top">
                                    <button
                                      type="button"
                                      onClick={() => openRoleEditor(r.id)}
                                      className={cn(
                                        "inline-grid size-7 cursor-pointer place-items-center rounded-lg border font-mono text-[11px] font-bold transition-transform hover:scale-105",
                                        style.cellClass
                                      )}
                                    >
                                      {style.code}
                                    </button>
                                  </Tooltip>
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </React.Fragment>
                  );
                })}
                {filteredModules.length === 0 && (
                  <tr>
                    <td colSpan={1 + orderedRoles.length} className="px-4 py-10 text-center text-xs text-muted-foreground khmer-safe">
                      {tr("No modules match your search filter.")}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* VIEW 2: INLINE MASTER-DETAIL ROLE PERMISSION EDITOR */}
      {viewMode === "editor" && (
        <div className="grid grid-cols-1 divide-y divide-border lg:grid-cols-12 lg:divide-x lg:divide-y-0">
          {/* Left Role Selector Rail */}
          <div className="space-y-1.5 p-3 lg:col-span-4 xl:col-span-3">
            <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground khmer-safe">
              {tr("Select Role")} ({orderedRoles.length})
            </div>
            {orderedRoles.map((r) => {
              const selected = activeRole?.id === r.id;
              const activeCount = r.permissions.filter((p) => getAccessTier(p) !== "none").length;
              const pct = allModules.length > 0 ? Math.round((activeCount / allModules.length) * 100) : 0;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedRoleId(r.id)}
                  className={cn(
                    "w-full cursor-pointer rounded-xl border p-3 text-left transition-all",
                    selected
                      ? "border-primary/40 bg-accent/60 shadow-xs"
                      : "border-transparent hover:border-border hover:bg-muted/40"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={cn("font-mono text-xs font-bold", selected ? "text-primary" : "text-foreground")}>
                      {r.code}
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      {activeCount}/{allModules.length}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs font-medium text-foreground">{r.name_en}</div>
                  {r.name_km && <div className="text-[11px] text-muted-foreground khmer-safe">{r.name_km}</div>}
                  <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn("h-full rounded-full transition-all", selected ? "bg-primary" : "bg-primary/55")}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right Permission Switch Grid */}
          <div className="flex flex-col lg:col-span-8 xl:col-span-9">
            {activeRole ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/20 px-4 py-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-primary">{activeRole.code}</span>
                      <span className="text-sm font-semibold text-foreground">{activeRole.name_en}</span>
                      {isDirty && <Badge tone="amber" dot>Unsaved Changes</Badge>}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground khmer-safe">
                      <span>{draftStats.manage} {tr("Manage")}</span>
                      <span>·</span>
                      <span>{draftStats.approve} {tr("Approve")}</span>
                      <span>·</span>
                      <span>{draftStats.write} {tr("Write")}</span>
                      <span>·</span>
                      <span>{draftStats.view} {tr("View")}</span>
                    </div>
                  </div>
                  {canManage && (
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="outline" onClick={resetDraft} disabled={!isDirty || saving}>
                        <RotateCcw className="size-3.5" /> {tr("Reset")}
                      </Button>
                      <Button size="sm" variant="secondary" onClick={handleSave} disabled={!isDirty || saving}>
                        <Save className="size-3.5" /> {saving ? tr("Saving...") : tr("Save Permissions")}
                      </Button>
                    </div>
                  )}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 text-[11px] uppercase text-muted-foreground">
                        <th className="px-4 py-2.5 khmer-safe">{tr("Module")}</th>
                        {FLAG_COLS.map((f) => (
                          <th key={f.key} className="px-1.5 py-2.5 text-center khmer-safe" title={tr(f.label)}>
                            <span className="hidden sm:inline">{tr(f.label)}</span>
                            <span className="sm:hidden">{f.short}</span>
                          </th>
                        ))}
                        {canManage && <th className="px-3 py-2.5 text-right khmer-safe">{tr("Quick Preset")}</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {filteredModules.map((mod) => {
                        const row = draftPerms.find((p) => p.module === mod);
                        if (!row) return null;
                        const meta = getModuleMeta(mod);
                        const tier = getAccessTier(row);
                        return (
                          <tr key={mod} className="transition-colors hover:bg-muted/25">
                            <td className="px-4 py-2.5">
                              <div className="flex items-center gap-2">
                                <span
                                  className={cn(
                                    "inline-grid size-5 shrink-0 place-items-center rounded border font-mono text-[10px] font-bold",
                                    TIER_STYLES[tier].cellClass
                                  )}
                                >
                                  {TIER_STYLES[tier].code}
                                </span>
                                <div className="min-w-0">
                                  <div className="font-medium text-foreground khmer-safe">{tr(meta.label)}</div>
                                  <div className="font-mono text-[10px] text-muted-foreground">{mod}</div>
                                </div>
                              </div>
                            </td>
                            {FLAG_COLS.map((f) => {
                              const checked = Boolean(row[f.key]);
                              return (
                                <td key={f.key} className="px-1.5 py-2 text-center">
                                  <button
                                    type="button"
                                    disabled={!canManage}
                                    onClick={() => toggleFlag(mod, f.key)}
                                    aria-label={`${meta.label} ${f.label}`}
                                    aria-pressed={checked}
                                    className={cn(
                                      "inline-grid size-6 cursor-pointer place-items-center rounded-md border transition-all disabled:cursor-not-allowed disabled:opacity-60",
                                      checked
                                        ? "border-primary bg-primary text-primary-foreground shadow-xs"
                                        : "border-border bg-background text-transparent hover:border-primary/40"
                                    )}
                                  >
                                    <Check className="size-3.5" />
                                  </button>
                                </td>
                              );
                            })}
                            {canManage && (
                              <td className="px-3 py-2 text-right">
                                <div className="inline-flex rounded-md border border-border bg-muted/30 p-0.5 text-[10px] font-medium">
                                  {(["none", "view", "edit", "full"] as const).map((preset) => (
                                    <button
                                      key={preset}
                                      type="button"
                                      onClick={() => applyPreset(mod, preset)}
                                      className="cursor-pointer rounded px-1.5 py-0.5 capitalize text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
                                    >
                                      {preset}
                                    </button>
                                  ))}
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="px-4 py-12 text-center text-xs text-muted-foreground">No role selected.</div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 3: EXECUTIVE ROLE DIRECTORY */}
      {viewMode === "directory" && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/40 uppercase text-muted-foreground">
                <th className="px-4 py-3 khmer-safe">{tr("Role Code")}</th>
                <th className="px-4 py-3 khmer-safe">{tr("Title (EN / KM)")}</th>
                <th className="px-4 py-3 khmer-safe">{tr("Module Coverage")}</th>
                <th className="px-4 py-3 khmer-safe">{tr("Capability Breakdown")}</th>
                <th className="px-4 py-3 text-right khmer-safe">{tr("Actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {orderedRoles.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-xs text-muted-foreground khmer-safe">
                    {tr("No roles found or insufficient permissions.")}
                  </td>
                </tr>
              ) : (
                orderedRoles.map((r) => {
                  const totalMods = allModules.length || 22;
                  const activeMods = r.permissions.filter((p) => getAccessTier(p) !== "none");
                  const manageCnt = r.permissions.filter((p) => p.can_manage).length;
                  const approveCnt = r.permissions.filter((p) => p.can_approve).length;
                  const writeCnt = r.permissions.filter((p) => p.can_create || p.can_update).length;
                  const pct = Math.round((activeMods.length / totalMods) * 100);

                  return (
                    <tr key={r.id} className="transition-colors hover:bg-muted/30">
                      <td className="px-4 py-3 font-mono font-bold text-primary">{r.code}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{r.name_en}</div>
                        {r.name_km && <div className="mt-0.5 text-muted-foreground khmer-safe">{r.name_km}</div>}
                      </td>
                      <td className="px-4 py-3 min-w-[170px]">
                        <div className="flex items-center justify-between text-[11px] font-medium tabular-nums">
                          <span className="text-foreground">{activeMods.length} / {totalMods} modules</span>
                          <span className="text-muted-foreground">{pct}%</span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={manageCnt > 0 ? "indigo" : "slate"} dot>
                            {manageCnt} Manage
                          </Badge>
                          <Badge tone={approveCnt > 0 ? "amber" : "slate"}>
                            {approveCnt} Approve
                          </Badge>
                          <Badge tone={writeCnt > 0 ? "blue" : "slate"}>
                            {writeCnt} Write
                          </Badge>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button size="sm" variant="outline" onClick={() => openRoleEditor(r.id)}>
                          {canManage ? <ShieldCheck className="size-3.5" /> : <Eye className="size-3.5" />}
                          {canManage ? tr("Edit Matrix") : tr("Inspect")}
                        </Button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
