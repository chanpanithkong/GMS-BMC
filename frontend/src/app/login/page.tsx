"use client";

import React, { useState } from "react";
import { Wrench, ShieldCheck } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { Button, Card, Input } from "@/components/ui";

const DEMO_ACCOUNTS = [
  { label: "Super Admin", u: "admin", p: "Admin@2026!" },
  { label: "Service Advisor", u: "advisor", p: "Advisor@2026!" },
  { label: "Workshop Supervisor", u: "supervisor", p: "Super@2026!" },
  { label: "Mechanic", u: "mechanic", p: "Mech@2026!" },
  { label: "Inventory Mgr", u: "inventory", p: "Inv@2026!" },
  { label: "Cashier", u: "cashier", p: "Cashier@2026!" },
];

export default function LoginPage() {
  const { login } = useAuth();
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("Admin@2026!");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await login(username, password);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Sign in failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-900 p-4">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-lg">
            <Wrench className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold text-white">ICT BMC Garage Management System</h1>
          <p className="mt-1 text-sm text-slate-400 khmer-safe">
            ប្រព័ន្ធគ្រប់គ្រងយានដ្ឋាន ស្តុកគ្រឿងបន្លាស់ និងហិរញ្ញវត្ថុ (USD/KHR)
          </p>
        </div>

        <Card className="p-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase text-slate-600">
                Username or Email
              </label>
              <Input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin"
                required
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase text-slate-600">
                Password
              </label>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
              />
            </div>
            {error && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {error}
              </div>
            )}
            <Button type="submit" variant="secondary" className="w-full" disabled={submitting}>
              <ShieldCheck className="h-4 w-4" />
              {submitting ? "Signing in..." : "Sign In to GMS"}
            </Button>
          </form>

          <div className="mt-5 border-t border-slate-200 pt-4">
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Quick Role Demo Credentials
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.u}
                  type="button"
                  onClick={() => {
                    setUsername(acc.u);
                    setPassword(acc.p);
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  {acc.label}
                </button>
              ))}
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
