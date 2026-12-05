"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  KeyRound,
  ShieldCheck,
  History,
  Smartphone,
  LogOut,
  UserCheck,
  RefreshCw,
  Mail,
  Phone,
  Building2,
  Eye,
  EyeOff,
  Copy,
  Check,
  AlertTriangle,
  CheckCircle2,
  Globe,
  Monitor,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api";
import { Badge, Button, Card, Input, PageHeader, PaginationBar, Section, StatCard, Th, Tooltip, cn, usePagination } from "@/components/ui";

interface LoginRow {
  id: string;
  username_attempted: string;
  ip_address?: string;
  user_agent?: string;
  success: boolean;
  failure_reason?: string;
  created_at: string;
}

interface SessionRow {
  id: string;
  family_id: string;
  expires_at: string;
  created_at: string;
}

function summarizeClient(ua?: string, failureReason?: string): string {
  if (failureReason) return failureReason;
  if (!ua) return "—";
  const browser = ua.includes("Edg/")
    ? "Edge"
    : ua.includes("Chrome/")
    ? "Chrome"
    : ua.includes("Firefox/")
    ? "Firefox"
    : ua.includes("Safari/")
    ? "Safari"
    : ua.includes("python")
    ? "API Client"
    : "Browser";
  const os = ua.includes("Windows")
    ? "Windows"
    : ua.includes("Mac OS")
    ? "macOS"
    : ua.includes("Android")
    ? "Android"
    : ua.includes("iPhone") || ua.includes("iPad")
    ? "iOS"
    : ua.includes("Linux")
    ? "Linux"
    : "";
  return os ? `${browser} · ${os}` : browser;
}

export default function MyAccountPage() {
  const { user, lang, setLang, branches, tr, refreshProfile } = useAuth();
  const [history, setHistory] = useState<LoginRow[]>([]);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const [pwdForm, setPwdForm] = useState({ current_password: "", new_password: "", confirm_password: "" });
  const [showPwd, setShowPwd] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauth_uri: string } | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaDisablePwd, setMfaDisablePwd] = useState("");
  const [mfaMsg, setMfaMsg] = useState("");
  const [mfaErr, setMfaErr] = useState("");
  const [copiedSecret, setCopiedSecret] = useState(false);

  const pager = usePagination(history, 10);
  const sessionsPager = usePagination(sessions, 5);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const [h, s] = await Promise.all([
        apiFetch<LoginRow[]>("/auth/login-history"),
        apiFetch<SessionRow[]>("/auth/sessions").catch(() => []),
      ]);
      setHistory(h);
      setSessions(s);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    if (pwdForm.new_password !== pwdForm.confirm_password) {
      setErr(tr("New passwords do not match"));
      return;
    }
    try {
      await apiFetch("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ current_password: pwdForm.current_password, new_password: pwdForm.new_password }),
      });
      setMsg(tr("Password updated successfully."));
      setPwdForm({ current_password: "", new_password: "", confirm_password: "" });
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to update password");
    }
  };

  const handleSetupMfa = async () => {
    setMfaMsg("");
    setMfaErr("");
    try {
      setMfaSetup(await apiFetch<{ secret: string; otpauth_uri: string }>("/auth/mfa/setup", { method: "POST" }));
    } catch (ex: unknown) {
      setMfaErr(ex instanceof Error ? ex.message : "Failed to setup MFA");
    }
  };

  const handleEnableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setMfaMsg("");
    setMfaErr("");
    try {
      await apiFetch("/auth/mfa/enable", { method: "POST", body: JSON.stringify({ code: mfaCode }) });
      setMfaSetup(null);
      setMfaCode("");
      await refreshProfile();
      setMfaMsg(tr("Two-factor authentication enabled."));
    } catch (ex: unknown) {
      setMfaErr(ex instanceof Error ? ex.message : "Invalid authenticator code");
    }
  };

  const handleDisableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setMfaMsg("");
    setMfaErr("");
    try {
      await apiFetch("/auth/mfa/disable", { method: "POST", body: JSON.stringify({ password: mfaDisablePwd }) });
      setMfaDisablePwd("");
      await refreshProfile();
      setMfaMsg(tr("Two-factor authentication disabled."));
    } catch (ex: unknown) {
      setMfaErr(ex instanceof Error ? ex.message : "Failed to disable MFA");
    }
  };

  const copySecret = async () => {
    if (!mfaSetup?.secret || typeof navigator === "undefined") return;
    await navigator.clipboard.writeText(mfaSetup.secret);
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 1800);
  };

  const stats = useMemo(() => {
    const successCount = history.filter((h) => h.success).length;
    const failedCount = history.filter((h) => !h.success).length;
    return { successCount, failedCount };
  }, [history]);

  const pwdChecks = useMemo(() => {
    const p = pwdForm.new_password;
    return {
      len: p.length >= 8,
      upper: /[A-Z]/.test(p),
      lower: /[a-z]/.test(p),
      digit: /\d/.test(p),
      match: p.length > 0 && p === pwdForm.confirm_password,
    };
  }, [pwdForm.new_password, pwdForm.confirm_password]);

  const initials = useMemo(() => {
    const name = user?.full_name_en || user?.username || "U";
    return name
      .split(/\s+/)
      .map((s) => s[0])
      .filter(Boolean)
      .slice(0, 2)
      .join("")
      .toUpperCase();
  }, [user]);

  const userBranch = useMemo(
    () => branches.find((b) => b.id === user?.branch_id),
    [branches, user?.branch_id]
  );

  return (
    <div className="space-y-5">
      <PageHeader
        icon={UserCheck}
        title={tr("My Account")}
        subtitle="Identity profile, password policy, TOTP two-factor security, active sessions & sign-in audit"
        action={
          <Button variant="outline" onClick={load} tooltip={tr("Refresh sessions and security log")}>
            <RefreshCw className={cn("size-4", refreshing && "animate-spin")} /> {tr("Refresh")}
          </Button>
        }
      />

      {/* Profile Identity Hero Card */}
      {user && (
        <Card className="relative overflow-hidden p-5 sm:p-6">
          <div aria-hidden className="pointer-events-none absolute -top-20 -right-16 size-56 rounded-full bg-primary/[0.06] blur-3xl" />
          <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-4">
              <div className="relative grid size-14 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-primary to-primary/75 text-lg font-bold text-primary-foreground shadow-sm">
                {initials}
                <span className="absolute -right-1 -bottom-1 size-3.5 rounded-full bg-success ring-2 ring-card" />
              </div>
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-semibold tracking-tight text-foreground khmer-safe">
                    {lang === "km" && user.full_name_km ? user.full_name_km : user.full_name_en}
                  </h2>
                  <Badge tone="indigo">
                    {lang === "km" && user.role_name_km ? user.role_name_km : user.role_name_en}
                  </Badge>
                  <Badge tone={user.mfa_enabled ? "emerald" : "amber"} dot>
                    {user.mfa_enabled ? tr("2FA Protected") : tr("2FA Disabled")}
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span className="font-mono font-semibold text-foreground">@{user.username}</span>
                  <span className="inline-flex items-center gap-1.5">
                    <Mail className="size-3.5 text-primary" /> {user.email || "—"}
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-mono">
                    <Phone className="size-3.5 text-primary" /> {user.phone || "—"}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Building2 className="size-3.5 text-primary" />
                    {userBranch ? `${userBranch.code} · ${userBranch.name_en}` : tr("Phnom Penh HQ (All Branches)")}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Globe className="size-3.5" /> {tr("Interface")}:
              </span>
              <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
                {(["en", "km"] as const).map((l) => (
                  <Button
                    key={l}
                    size="sm"
                    variant={lang === l ? "primary" : "outline"}
                    className={lang !== l ? "border-transparent shadow-none" : ""}
                    onClick={() => setLang(l)}
                  >
                    {l === "en" ? "English" : "ខ្មែរ"}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* Security KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={tr("Two-Factor Security")}
          value={user?.mfa_enabled ? tr("ENABLED") : tr("DISABLED")}
          subvalue={user?.mfa_enabled ? tr("TOTP authenticator active") : tr("Recommended for staff accounts")}
          icon={<Smartphone className="size-4" />}
          accent={user?.mfa_enabled ? "success" : "warning"}
        />
        <StatCard
          label={tr("Active Sessions")}
          value={sessions.length}
          subvalue={tr("Active refresh token families")}
          icon={<LogOut className="size-4" />}
          accent="blue"
        />
        <StatCard
          label={tr("Successful Sign-Ins")}
          value={stats.successCount}
          subvalue={tr("Recorded in recent audit trail")}
          icon={<ShieldCheck className="size-4" />}
          accent="emerald"
        />
        <StatCard
          label={tr("Failed Attempts")}
          value={stats.failedCount}
          subvalue={stats.failedCount > 0 ? tr("Review recent login history below") : tr("No failed attempts logged")}
          icon={<AlertTriangle className="size-4" />}
          accent={stats.failedCount > 0 ? "danger" : "success"}
        />
      </div>

      {/* Password & MFA Row */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Section
          title={tr("Change Password")}
          description={tr("Update your sign-in credentials with a strong password")}
          actions={
            <Button
              type="button"
              size="sm"
              variant="ghost"
              tooltip={showPwd ? tr("Hide password fields") : tr("Reveal password fields")}
              onClick={() => setShowPwd((v) => !v)}
            >
              {showPwd ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              {showPwd ? tr("Hide") : tr("Show")}
            </Button>
          }
        >
          <form onSubmit={handleChangePassword} className="space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Current Password*")}</label>
              <Input
                type={showPwd ? "text" : "password"}
                placeholder="••••••••"
                value={pwdForm.current_password}
                onChange={(e) => setPwdForm({ ...pwdForm, current_password: e.target.value })}
                required
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("New Password*")}</label>
                <Input
                  type={showPwd ? "text" : "password"}
                  placeholder="Min 8 chars"
                  value={pwdForm.new_password}
                  onChange={(e) => setPwdForm({ ...pwdForm, new_password: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Confirm Password*")}</label>
                <Input
                  type={showPwd ? "text" : "password"}
                  placeholder="Repeat new password"
                  value={pwdForm.confirm_password}
                  onChange={(e) => setPwdForm({ ...pwdForm, confirm_password: e.target.value })}
                  required
                />
              </div>
            </div>

            {/* Live Password Policy Indicators */}
            <div className="flex flex-wrap gap-1.5 rounded-lg border border-border bg-muted/35 p-2.5 text-[11px]">
              {[
                { ok: pwdChecks.len, label: tr("8+ chars") },
                { ok: pwdChecks.upper, label: tr("Uppercase") },
                { ok: pwdChecks.lower, label: tr("Lowercase") },
                { ok: pwdChecks.digit, label: tr("Number") },
                { ok: pwdChecks.match, label: tr("Matches") },
              ].map((rule) => (
                <span
                  key={rule.label}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium transition-colors",
                    rule.ok
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                      : "border-border bg-background text-muted-foreground"
                  )}
                >
                  <CheckCircle2 className="size-3" /> {rule.label}
                </span>
              ))}
            </div>

            {msg && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs font-medium text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
                {msg}
              </div>
            )}
            {err && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
                {err}
              </div>
            )}
            <div className="flex justify-end">
              <Button type="submit" variant="primary">
                <KeyRound className="size-4" /> {tr("Update Password")}
              </Button>
            </div>
          </form>
        </Section>

        <Section
          title={tr("Two-Factor Authentication (TOTP)")}
          description={tr("Protect your account with Google Authenticator, 1Password, or Authy")}
          actions={<Badge tone={user?.mfa_enabled ? "emerald" : "slate"} dot>{user?.mfa_enabled ? tr("ENABLED") : tr("DISABLED")}</Badge>}
        >
          <div className="space-y-4">
            {!user?.mfa_enabled ? (
              !mfaSetup ? (
                <div className="rounded-xl border border-dashed border-border bg-muted/25 p-5 space-y-3">
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {tr("Add an extra verification step at sign-in. Once enabled, a 6-digit rotating authenticator code will be required alongside your password.")}
                  </p>
                  <Button size="md" variant="secondary" onClick={handleSetupMfa}>
                    <Smartphone className="size-4" /> {tr("Setup Authenticator 2FA")}
                  </Button>
                </div>
              ) : (
                <form onSubmit={handleEnableMfa} className="space-y-3 rounded-xl border border-border bg-muted/30 p-4 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-muted-foreground">{tr("Manual Setup Key (Base32)")}:</div>
                      <div className="mt-1 font-mono text-sm font-bold tracking-wider text-foreground select-all">
                        {mfaSetup.secret}
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      tooltip={tr("Copy Base32 setup key")}
                      onClick={copySecret}
                    >
                      {copiedSecret ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                      {copiedSecret ? tr("Copied") : tr("Copy")}
                    </Button>
                  </div>
                  <div className="rounded-lg border border-border bg-card p-2 break-all font-mono text-[11px] text-muted-foreground">
                    {mfaSetup.otpauth_uri}
                  </div>
                  <div className="flex gap-2">
                    <Input
                      inputMode="numeric"
                      maxLength={6}
                      placeholder={tr("Enter 6-digit authenticator code")}
                      value={mfaCode}
                      onChange={(e) => setMfaCode(e.target.value)}
                      required
                    />
                    <Button type="submit" variant="primary">{tr("Enable 2FA")}</Button>
                  </div>
                </form>
              )
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="size-4 shrink-0" />
                  <span>{tr("Your account is currently protected by TOTP Two-Factor Authentication.")}</span>
                </div>
                <form onSubmit={handleDisableMfa} className="flex flex-wrap gap-2">
                  <Input
                    className="flex-1 min-w-[200px]"
                    type="password"
                    placeholder={tr("Enter current password to disable 2FA*")}
                    value={mfaDisablePwd}
                    onChange={(e) => setMfaDisablePwd(e.target.value)}
                    required
                  />
                  <Button type="submit" variant="outline">{tr("Disable 2FA")}</Button>
                </form>
              </div>
            )}

            {mfaMsg && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs font-medium text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
                {mfaMsg}
              </div>
            )}
            {mfaErr && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
                {mfaErr}
              </div>
            )}
          </div>
        </Section>
      </div>

      {/* Active Sessions & Login Audit */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <Section
          title={tr("Active Sessions")}
          description={tr("Signed-in refresh token families across devices")}
          className="xl:col-span-5"
          flush
          actions={<Badge tone="blue">{sessions.length}</Badge>}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 uppercase text-muted-foreground">
                  <Th sortKey="family_id" pager={sessionsPager} className="py-2.5 px-4">{tr("Session")}</Th>
                  <Th sortKey="created_at" pager={sessionsPager} className="py-2.5 px-3">{tr("Created")}</Th>
                  <Th sortKey="expires_at" pager={sessionsPager} className="py-2.5 px-3">{tr("Expires")}</Th>
                  <Th align="right" className="py-2.5 px-4">{tr("Action")}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {sessionsPager.pagedItems.map((s) => (
                  <tr key={s.id} className="hover:bg-muted/35">
                    <td className="py-2.5 px-4">
                      <span className="rounded border border-border bg-muted/40 px-1.5 py-0.5 font-mono font-semibold text-foreground">
                        {s.family_id.slice(0, 8)}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-muted-foreground tabular-nums">
                      {new Date(s.created_at).toLocaleDateString()}
                    </td>
                    <td className="py-2.5 px-3 text-muted-foreground tabular-nums">
                      {new Date(s.expires_at).toLocaleDateString()}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        tooltip={tr("Revoke & sign out this session")}
                        onClick={async () => {
                          await apiFetch(`/auth/sessions/${s.id}`, { method: "DELETE" });
                          await load();
                        }}
                      >
                        <LogOut className="size-3.5 text-rose-600" /> {tr("Revoke")}
                      </Button>
                    </td>
                  </tr>
                ))}
                {sessionsPager.pagedItems.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-muted-foreground">
                      {tr("No active refresh sessions.")}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="px-4 pb-4">
            <PaginationBar
              page={sessionsPager.page}
              totalPages={sessionsPager.totalPages}
              totalItems={sessionsPager.totalItems}
              pageSize={sessionsPager.pageSize}
              onPageChange={sessionsPager.setPage}
              onPageSizeChange={sessionsPager.setPageSize}
            />
          </div>
        </Section>

        <Section
          title={tr("Recent Login History")}
          description={tr("Audit log of sign-in attempts, IP addresses & client environments")}
          className="xl:col-span-7"
          flush
          actions={
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <History className="size-3.5 text-primary" /> {history.length} {tr("events")}
            </span>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 uppercase text-muted-foreground">
                  <Th sortKey="created_at" pager={pager} className="py-2.5 px-4">{tr("Timestamp")}</Th>
                  <Th sortKey="ip_address" pager={pager} className="py-2.5 px-3">{tr("IP Address")}</Th>
                  <Th sortKey="success" pager={pager} className="py-2.5 px-3">{tr("Status")}</Th>
                  <Th sortKey="user_agent" pager={pager} className="py-2.5 px-4">{tr("Client / Details")}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pager.pagedItems.map((h) => (
                  <tr key={h.id} className="hover:bg-muted/35">
                    <td className="py-2.5 px-4 text-muted-foreground tabular-nums whitespace-nowrap">
                      {new Date(h.created_at).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-foreground">{h.ip_address || "—"}</td>
                    <td className="py-2.5 px-3">
                      <Badge tone={h.success ? "emerald" : "rose"} dot>
                        {h.success ? tr("SUCCESS") : tr("FAILED")}
                      </Badge>
                    </td>
                    <td className="py-2.5 px-4 max-w-xs">
                      <Tooltip content={h.failure_reason || h.user_agent || "—"} side="top">
                        <span className="inline-flex items-center gap-1.5 truncate text-muted-foreground">
                          <Monitor className="size-3.5 shrink-0" />
                          <span className="truncate">{summarizeClient(h.user_agent, h.failure_reason)}</span>
                        </span>
                      </Tooltip>
                    </td>
                  </tr>
                ))}
                {pager.pagedItems.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-muted-foreground">
                      {tr("No login history recorded.")}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="px-4 pb-4">
            <PaginationBar
              page={pager.page}
              totalPages={pager.totalPages}
              totalItems={pager.totalItems}
              pageSize={pager.pageSize}
              onPageChange={pager.setPage}
              onPageSizeChange={pager.setPageSize}
            />
          </div>
        </Section>
      </div>
    </div>
  );
}
