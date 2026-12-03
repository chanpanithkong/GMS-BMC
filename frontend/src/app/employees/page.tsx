"use client";

import React, { useCallback, useEffect, useState } from "react";
import { LogIn, LogOut, Pencil } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, PaginationBar, Th, usePagination } from "@/components/ui";

interface EmployeeRow {
  id: string;
  employee_code: string;
  full_name_en: string;
  full_name_km?: string;
  role_name_en: string;
  department?: string;
  job_title?: string;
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
  const { t, tr, can } = useAuth();
  const [tab, setTab] = useState<"staff" | "attendance" | "productivity">("staff");
  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRow[]>([]);
  const empPager = usePagination(employees);
  const attPager = usePagination(attendance);
  const [editEmp, setEditEmp] = useState<EmployeeRow | null>(null);
  const [empForm, setEmpForm] = useState({ department: "", job_title: "", hourly_cost_usd: "0", specializations_csv: "" });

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
                <Th sortKey="employee_name" pager={attPager}>Employee</Th>
                <Th sortKey="work_date" pager={attPager}>Work Date</Th>
                <Th sortKey="check_in_at" pager={attPager}>Check-In</Th>
                <Th sortKey="check_out_at" pager={attPager}>Check-Out</Th>
                <Th sortKey="status" pager={attPager}>Status</Th>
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
                <Th sortKey="employee_code" pager={empPager}>{tr("Emp ID")}</Th>
                <Th sortKey="full_name_en" pager={empPager}>{tr("Name")}</Th>
                <Th sortKey="role_name_en" pager={empPager}>{tr("Role / Skills")}</Th>
                <Th sortKey="hourly_cost_usd" pager={empPager}>{tr("Hourly Cost")}</Th>
                <Th sortKey="assigned_jobs" pager={empPager}>{tr("Jobs")}</Th>
                <Th sortKey="billed_hours" pager={empPager}>{tr("Billed vs Actual")}</Th>
                <Th sortKey="efficiency_pct" pager={empPager}>{tr("Efficiency")}</Th>
                <Th align="right">{tr("Actions")}</Th>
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
                  <td className="py-3 px-2 text-right">
                    {can("users", "update") && (
                      <Button
                        size="sm"
                        variant="outline"
                        tooltip={tr("Edit HR Profile & Skills")}
                        onClick={() => {
                          setEditEmp(e);
                          setEmpForm({
                            department: e.department || "",
                            job_title: e.job_title || "",
                            hourly_cost_usd: String(e.hourly_cost_usd),
                            specializations_csv: e.specializations.join(", "),
                          });
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </td>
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

      <Modal open={Boolean(editEmp)} onClose={() => setEditEmp(null)} title={`${tr("Edit HR & Skills")} — ${editEmp?.full_name_en}`}>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!editEmp) return;
            await apiFetch(`/users/${editEmp.id}`, {
              method: "PATCH",
              body: JSON.stringify({
                department: empForm.department || undefined,
                job_title: empForm.job_title || undefined,
                hourly_cost_usd: Number(empForm.hourly_cost_usd || 0),
                specializations: empForm.specializations_csv.split(",").map((s) => s.trim()).filter(Boolean),
              }),
            });
            setEditEmp(null);
            await load();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-2 gap-3">
            <Input placeholder="Department (e.g. Workshop)" value={empForm.department} onChange={(e) => setEmpForm({ ...empForm, department: e.target.value })} />
            <Input placeholder="Job Title" value={empForm.job_title} onChange={(e) => setEmpForm({ ...empForm, job_title: e.target.value })} />
          </div>
          <Input type="number" step="0.5" placeholder="Hourly Cost (USD)" value={empForm.hourly_cost_usd} onChange={(e) => setEmpForm({ ...empForm, hourly_cost_usd: e.target.value })} />
          <Input placeholder="Skills / Specializations (comma-separated)" value={empForm.specializations_csv} onChange={(e) => setEmpForm({ ...empForm, specializations_csv: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEditEmp(null)}>{tr("Cancel")}</Button>
            <Button type="submit" variant="secondary">{tr("Save")}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
