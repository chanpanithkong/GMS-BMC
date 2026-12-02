"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Play, Pause, CheckSquare, ShieldCheck } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api";
import { Badge, Button, Card, PageHeader, statusTone } from "@/components/ui";

interface BoardJob {
  id: string;
  wo_number: string;
  status: string;
  priority: string;
  bay_number?: string;
  license_plate: string;
  vehicle_label: string;
  customer_name: string;
  tasks: {
    id: string;
    description_en: string;
    mechanic_name: string;
    task_status: string;
    elapsed_seconds: number;
    is_supplemental: boolean;
    supplemental_approved: boolean;
  }[];
}

export default function WorkshopPage() {
  const { t, can } = useAuth();
  const [jobs, setJobs] = useState<BoardJob[]>([]);

  const load = useCallback(async () => {
    const data = await apiFetch<BoardJob[]>("/workshop/board");
    setJobs(data);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const timerAction = async (taskId: string, action: "START" | "PAUSE" | "COMPLETE") => {
    try {
      await apiFetch(`/workshop/tasks/${taskId}/timer`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      await load();
    } catch (ex: unknown) {
      alert(ex instanceof Error ? ex.message : "Timer action blocked");
    }
  };

  const qcPass = async (woId: string) => {
    await apiFetch(`/work-orders/${woId}/qc-signoff`, {
      method: "POST",
      body: JSON.stringify({ qc_checklist: { bench_check: "PASS", road_test: "PASS" }, passed: true }),
    });
    await load();
  };

  const columns = ["APPROVED", "WAITING_FOR_PARTS", "IN_PROGRESS", "QUALITY_INSPECTION", "READY_FOR_PICKUP"];

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.workshop}
        subtitle="Shop-floor bay Kanban, tablet-ergonomic 48px mechanic timers & mandatory QC sign-off"
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 xl:grid-cols-5">
        {columns.map((col) => {
          const colJobs = jobs.filter((j) => j.status === col);
          return (
            <div key={col} className="rounded-xl border border-slate-200 bg-slate-100/70 p-3 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-slate-700">{col.replaceAll("_", " ")}</span>
                <Badge tone={statusTone(col)}>{colJobs.length}</Badge>
              </div>
              {colJobs.map((job) => (
                <Card key={job.id} className="p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-slate-900">{job.wo_number}</span>
                    <Badge tone="blue">{job.bay_number || "No Bay"}</Badge>
                  </div>
                  <div>
                    <div className="font-mono text-sm font-bold text-blue-700">{job.license_plate}</div>
                    <div className="text-xs text-slate-500">{job.vehicle_label} · {job.customer_name}</div>
                  </div>
                  <div className="space-y-2 pt-1">
                    {job.tasks.map((tk) => (
                      <div key={tk.id} className="rounded-lg border border-slate-200 bg-slate-50 p-2 space-y-2">
                        <div className="text-xs font-medium text-slate-800">{tk.description_en}</div>
                        <div className="flex items-center justify-between text-[11px] text-slate-500">
                          <span>{tk.mechanic_name}</span>
                          <span>{Math.round(tk.elapsed_seconds / 60)}m</span>
                        </div>
                        {tk.task_status !== "COMPLETED" && can("workshop", "update") && (
                          <div className="grid grid-cols-3 gap-1">
                            <Button size="lg" variant="secondary" className="min-h-[48px] px-2 text-xs" onClick={() => timerAction(tk.id, "START")}>
                              <Play className="h-3.5 w-3.5" /> Start
                            </Button>
                            <Button size="lg" variant="outline" className="min-h-[48px] px-2 text-xs" onClick={() => timerAction(tk.id, "PAUSE")}>
                              <Pause className="h-3.5 w-3.5" /> Pause
                            </Button>
                            <Button size="lg" variant="primary" className="min-h-[48px] px-2 text-xs" onClick={() => timerAction(tk.id, "COMPLETE")}>
                              <CheckSquare className="h-3.5 w-3.5" /> Done
                            </Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                  {job.status === "QUALITY_INSPECTION" && can("work_orders", "approve") && (
                    <Button size="lg" variant="secondary" className="w-full min-h-[48px]" onClick={() => qcPass(job.id)}>
                      <ShieldCheck className="h-4 w-4" /> Pass QC Sign-Off
                    </Button>
                  )}
                </Card>
              ))}
              {colJobs.length === 0 && <div className="py-6 text-center text-xs text-slate-400">No active jobs</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
