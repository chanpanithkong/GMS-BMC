"use client";

import React, { useCallback, useEffect, useState } from "react";
import { KeyRound, ShieldCheck, History, Smartphone, LogOut } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api";
import { Badge, Button, Card, Input, PageHeader, PaginationBar, Th, usePagination } from "@/components/ui";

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

export default function MyAccountPage() {
  const { user, tr, refreshProfile } = useAuth();
  const [history, setHistory] = useState<LoginRow[]>([]);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const pager = usePagination(history);
  const sessionsPager = usePagination(sessions);
  const [pwdForm, setPwdForm] = useState({ current_password: "", new_password: "", confirm_password: "" });
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauth_uri: string } | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaDisablePwd, setMfaDisablePwd] = useState("");
  const [mfaMsg, setMfaMsg] = useState("");
  const [mfaErr, setMfaErr] = useState("");

  const load = useCallback(async () => {
    const [h, s] = await Promise.all([
      apiFetch<LoginRow[]>("/auth/login-history"),
      apiFetch<SessionRow[]>("/auth/sessions").catch(() => []),
    ]);
    setHistory(h);
    setSessions(s);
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
      setMfaMsg("Two-factor authentication enabled.");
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
      setMfaMsg("Two-factor authentication disabled.");
    } catch (ex: unknown) {
      setMfaErr(ex instanceof Error ? ex.message : "Failed to disable MFA");
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={tr("My Account")}
        subtitle="Personal identity profile, password management, TOTP MFA & active sessions"
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card className="p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="h-4 w-4 text-primary" /> {tr("Profile Details")}
          </div>
          {user && (
            <div className="grid grid-cols-2 gap-3 rounded-xl bg-muted/40 p-4 text-xs">
              <div><span className="text-muted-foreground">Username:</span> <strong className="font-mono">{user.username}</strong></div>
              <div><span className="text-muted-foreground">Role:</span> <Badge tone="indigo">{user.role_name_en}</Badge></div>
              <div><span className="text-muted-foreground">Full Name:</span> <strong>{user.full_name_en}</strong></div>
              <div><span className="text-muted-foreground">Email:</span> <strong>{user.email}</strong></div>
              <div><span className="text-muted-foreground">Phone:</span> <strong>{user.phone}</strong></div>
              <div><span className="text-muted-foreground">Language:</span> <Badge tone="blue">{user.preferred_lang.toUpperCase()}</Badge></div>
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <KeyRound className="h-4 w-4 text-primary" /> {tr("Change Password")}
          </div>
          <form onSubmit={handleChangePassword} className="space-y-3">
            <Input
              type="password"
              placeholder={tr("Current Password*")}
              value={pwdForm.current_password}
              onChange={(e) => setPwdForm({ ...pwdForm, current_password: e.target.value })}
              required
            />
            <Input
              type="password"
              placeholder={tr("New Password (min 8 chars, upper+lower+digit)*")}
              value={pwdForm.new_password}
              onChange={(e) => setPwdForm({ ...pwdForm, new_password: e.target.value })}
              required
            />
            <Input
              type="password"
              placeholder={tr("Confirm New Password*")}
              value={pwdForm.confirm_password}
              onChange={(e) => setPwdForm({ ...pwdForm, confirm_password: e.target.value })}
              required
            />
            {msg && <div className="rounded-lg bg-emerald-50 p-2.5 text-xs font-medium text-emerald-700">{msg}</div>}
            {err && <div className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-700">{err}</div>}
            <Button type="submit" variant="secondary">{tr("Update Password")}</Button>
          </form>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Smartphone className="h-4 w-4 text-primary" /> {tr("Two-Factor Authentication (TOTP)")}
            </div>
            <Badge tone={user?.mfa_enabled ? "emerald" : "slate"}>{user?.mfa_enabled ? "ENABLED" : "DISABLED"}</Badge>
          </div>
          {!user?.mfa_enabled ? (
            <div className="space-y-3">
              {!mfaSetup ? (
                <Button size="sm" variant="secondary" onClick={handleSetupMfa}>
                  {tr("Setup 2FA")}
                </Button>
              ) : (
                <form onSubmit={handleEnableMfa} className="space-y-3 rounded-xl border border-border bg-muted/30 p-3 text-xs">
                  <div>
                    <div className="text-muted-foreground">Secret Key (Base32):</div>
                    <div className="mt-0.5 font-mono text-sm font-bold tracking-wider text-foreground select-all">{mfaSetup.secret}</div>
                  </div>
                  <div className="break-all font-mono text-[11px] text-muted-foreground">{mfaSetup.otpauth_uri}</div>
                  <div className="flex gap-2">
                    <Input
                      inputMode="numeric"
                      maxLength={6}
                      placeholder={tr("Authenticator Code (6 digits)")}
                      value={mfaCode}
                      onChange={(e) => setMfaCode(e.target.value)}
                      required
                    />
                    <Button type="submit" size="sm">{tr("Enable 2FA")}</Button>
                  </div>
                </form>
              )}
            </div>
          ) : (
            <form onSubmit={handleDisableMfa} className="flex gap-2">
              <Input
                type="password"
                placeholder={tr("Current Password*")}
                value={mfaDisablePwd}
                onChange={(e) => setMfaDisablePwd(e.target.value)}
                required
              />
              <Button type="submit" size="sm" variant="outline">{tr("Disable 2FA")}</Button>
            </form>
          )}
          {mfaMsg && <div className="rounded-lg bg-emerald-50 p-2.5 text-xs font-medium text-emerald-700">{mfaMsg}</div>}
          {mfaErr && <div className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-700">{mfaErr}</div>}
        </Card>

        <Card className="p-4 space-y-3 overflow-x-auto">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <LogOut className="h-4 w-4 text-primary" /> {tr("Active Sessions")}
          </div>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border uppercase text-muted-foreground">
                <Th sortKey="family_id" pager={sessionsPager} className="py-2 px-2">Session Family</Th>
                <Th sortKey="created_at" pager={sessionsPager} className="py-2 px-2">Created</Th>
                <Th sortKey="expires_at" pager={sessionsPager} className="py-2 px-2">Expires</Th>
                <Th className="py-2 px-2">Action</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {sessionsPager.pagedItems.map((s) => (
                <tr key={s.id}>
                  <td className="py-2 px-2 font-mono">{s.family_id.slice(0, 8)}</td>
                  <td className="py-2 px-2 text-muted-foreground">{new Date(s.created_at).toLocaleString()}</td>
                  <td className="py-2 px-2 text-muted-foreground">{new Date(s.expires_at).toLocaleString()}</td>
                  <td className="py-2 px-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await apiFetch(`/auth/sessions/${s.id}`, { method: "DELETE" });
                        await load();
                      }}
                    >
                      {tr("Revoke")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <PaginationBar
            page={sessionsPager.page}
            totalPages={sessionsPager.totalPages}
            totalItems={sessionsPager.totalItems}
            pageSize={sessionsPager.pageSize}
            onPageChange={sessionsPager.setPage}
            onPageSizeChange={sessionsPager.setPageSize}
          />
        </Card>
      </div>

      <Card className="p-4 space-y-3 overflow-x-auto">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <History className="h-4 w-4 text-primary" /> {tr("Recent Login History")}
        </div>
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-border uppercase text-muted-foreground">
              <Th sortKey="created_at" pager={pager} className="py-2.5 px-2">Timestamp</Th>
              <Th sortKey="ip_address" pager={pager} className="py-2.5 px-2">IP Address</Th>
              <Th sortKey="success" pager={pager} className="py-2.5 px-2">Status</Th>
              <Th sortKey="failure_reason" pager={pager} className="py-2.5 px-2">Client / Details</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {pager.pagedItems.map((h) => (
              <tr key={h.id}>
                <td className="py-2.5 px-2 text-muted-foreground">{new Date(h.created_at).toLocaleString()}</td>
                <td className="py-2.5 px-2 font-mono">{h.ip_address || "-"}</td>
                <td className="py-2.5 px-2">
                  <Badge tone={h.success ? "emerald" : "rose"}>{h.success ? "SUCCESS" : "FAILED"}</Badge>
                </td>
                <td className="py-2.5 px-2 text-muted-foreground truncate max-w-md">{h.failure_reason || h.user_agent || "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <PaginationBar page={pager.page} totalPages={pager.totalPages} totalItems={pager.totalItems} pageSize={pager.pageSize} onPageChange={pager.setPage} onPageSizeChange={pager.setPageSize} />
      </Card>
    </div>
  );
}
