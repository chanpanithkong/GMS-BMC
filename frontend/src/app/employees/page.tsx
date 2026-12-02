"use client";

import React, { useCallback, useEffect, useState } from "react";
import { LogIn, LogOut } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, formatUSD } from "@/lib/api";
import { Badge, Button, Card, PageHeader, PaginationBar, usePagination } from "@/components/ui";

interface EmployeeRow {
  id: string;
  employee_code: string;
  full_name_en: string;
  full_name_km?: string;
  role_name_en: string;
  department?: string;
  hourly_cost_usd: number;
  specializations: string[];
  assigned_jobs: number;
  billed_hours: number;
  actual_hours: number;
  efficiency_pct: number;
}
interface AttendanceRow {
  id: string;
  employee_name: string;
  work_date: string;
  check_in_at: string;
  check_out_at?: string | null;
  status: string;
}

export default function EmployeesPage() {
  const { t, tr } = useAuth();
  const [tab, setTab] = useState<"staff" | "attendance" | "productivity">("staff");
  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRow[]>([]);
  const empPager = usePagination(employees);
  const attPager = usePagination(attendance);

  const load = useCallback(async () => {
    const [emps, att] = await Promise.all([
      apiFetch<EmployeeRow[]>("/employees"),
      apiFetch<AttendanceRow[]>("/employees/attendance"),
    ]);
    setEmployees(emps);
    setAttendance(att);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const markAttendance = async (action: "CHECK_IN" | "CHECK_OUT") => {
    await apiFetch("/employees/attendance", {
      method: "POST",
      body: JSON.stringify({ action }),
    });
    setTab("attendance");
    await load();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.employees}
        subtitle="Mechanics & staff profiles, technical skill matrices, attendance & billed efficiency %"
        action={
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => markAttendance("CHECK_IN")}>
              <LogIn className="h-3.5 w-3.5" /> {tr("Check-In Today")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => markAttendance("CHECK_OUT")}>
              <LogOut className="h-3.5 w-3.5" /> {tr("Check-Out")}
            </Button>
          </div>
        }
      />

      <div className="flex gap-2">
        <Button size="sm" variant={tab === "staff" ? "primary" : "outline"} onClick={() => setTab("staff")}>{tr("Staff Directory")}</Button>
        <Button size="sm" variant={tab === "attendance" ? "primary" : "outline"} onClick={() => setTab("attendance")}>{tr("Daily Attendance")}</Button>
        <Button size="sm" variant={tab === "productivity" ? "primary" : "outline"} onClick={() => setTab("productivity")}>{tr("Mechanic Productivity")}</Button>
      </div>

      <Card className="p-4 overflow-x-auto">
        {tab === "attendance" ? (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground">
                <th className="py-3 px-2">Employee</th>
                <th className="py-3 px-2">Work Date</th>
                <th className="py-3 px-2">Check-In</th>
                <th className="py-3 px-2">Check-Out</th>
                <th className="py-3 px-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {attPager.pagedItems.map((a) => (
                <tr key={a.id}>
                  <td className="py-3 px-2 font-medium">{a.employee_name}</td>
                  <td className="py-3 px-2">{a.work_date}</td>
                  <td className="py-3 px-2 text-xs">{new Date(a.check_in_at).toLocaleTimeString()}</td>
                  <td className="py-3 px-2 text-xs">{a.check_out_at ? new Date(a.check_out_at).toLocaleTimeString() : "-"}</td>
                  <td className="py-3 px-2"><Badge tone="emerald">{a.status}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground khmer-safe">
                <th className="py-3 px-2">{tr("Emp ID")}</th>
                <th className="py-3 px-2">{tr("Name")}</th>
                <th className="py-3 px-2">{tr("Role / Skills")}</th>
                <th className="py-3 px-2">{tr("Hourly Cost")}</th>
                <th className="py-3 px-2">{tr("Jobs")}</th>
                <th className="py-3 px-2">{tr("Billed vs Actual")}</th>
                <th className="py-3 px-2">{tr("Efficiency")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {empPager.pagedItems.map((e) => (
                <tr key={e.id}>
                  <td className="py-3 px-2 font-mono text-xs font-bold">{e.employee_code}</td>
                  <td className="py-3 px-2">
                    <div className="font-medium">{e.full_name_en}</div>
                    {e.full_name_km && <div className="text-xs text-muted-foreground khmer-safe">{e.full_name_km}</div>}
                  </td>
                  <td className="py-3 px-2">
                    <div className="text-xs font-medium">{e.role_name_en}</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {e.specializations.map((sp) => <Badge key={sp} tone="blue">{sp}</Badge>)}
                    </div>
                  </td>
                  <td className="py-3 px-2">{formatUSD(e.hourly_cost_usd)}/hr</td>
                  <td className="py-3 px-2">{e.assigned_jobs}</td>
                  <td className="py-3 px-2 text-xs">{e.billed_hours}h / {e.actual_hours}h</td>
                  <td className="py-3 px-2 font-bold text-emerald-700">{e.efficiency_pct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === "attendance" ? (
          <PaginationBar
            page={attPager.page}
            totalPages={attPager.totalPages}
            totalItems={attPager.totalItems}
            pageSize={attPager.pageSize}
            onPageChange={attPager.setPage}
            onPageSizeChange={attPager.setPageSize}
          />
        ) : (
          <PaginationBar
            page={empPager.page}
            totalPages={empPager.totalPages}
            totalItems={empPager.totalItems}
            pageSize={empPager.pageSize}
            onPageChange={empPager.setPage}
            onPageSizeChange={empPager.setPageSize}
          />
        )}
      </Card>
    </div>
  );
}
