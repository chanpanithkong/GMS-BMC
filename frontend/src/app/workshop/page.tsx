"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Play, Pause, CheckSquare, ShieldCheck, Clock } from "lucide-react";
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
    timer_started_at?: string | null;
    is_supplemental: boolean;
    supplemental_approved: boolean;
  }[];
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function WorkshopPage() {
  const { t, tr, can } = useAuth();
  const [jobs, setJobs] = useState<BoardJob[]>([]);
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    const data = await apiFetch<BoardJob[]>("/workshop/board");
    setJobs(data);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const id = setInterval(() => setTick((v) => v + 1), 1000);
    return () => clearInterval(id);
  }, []);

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

  const columns = [
    { key: "APPROVED", label: "Approved Queue", accent: "border-t-indigo-500" },
    { key: "WAITING_FOR_PARTS", label: "Waiting Parts", accent: "border-t-amber-500" },
    { key: "IN_PROGRESS", label: "On Bay / Repairing", accent: "border-t-blue-600" },
    { key: "QUALITY_INSPECTION", label: "QC Inspection", accent: "border-t-violet-600" },
    { key: "READY_FOR_PICKUP", label: "Ready for Pickup", accent: "border-t-emerald-500" },
  ];

  const getLiveSeconds = (tk: BoardJob["tasks"][0]) => {
    void tick;
    if (tk.task_status === "IN_PROGRESS" && tk.timer_started_at) {
      const diff = Math.max(0, Math.floor((Date.now() - new Date(tk.timer_started_at).getTime()) / 1000));
      return tk.elapsed_seconds + diff;
    }
    return tk.elapsed_seconds;
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.workshop}
        subtitle="Live shop-floor bay Kanban, ticking technician timers & mandatory QC sign-off"
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 xl:grid-cols-5">
        {columns.map((col) => {
          const colJobs = jobs.filter((j) => j.status === col.key);
          return (
            <div key={col.key} className={`rounded-2xl border border-border border-t-4 ${col.accent} bg-muted/40 p-3 space-y-3`}>
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-bold uppercase tracking-wider text-foreground khmer-safe">{tr(col.label)}</span>
                <Badge tone={statusTone(col.key)}>{colJobs.length}</Badge>
              </div>
              {colJobs.map((job) => (
                <Card key={job.id} interactive className="p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-foreground">{job.wo_number}</span>
                    <div className="flex items-center gap-1">
                      {job.priority === "URGENT" && <Badge tone="rose" dot>URGENT</Badge>}
                      <Badge tone="blue">{job.bay_number || "No Bay"}</Badge>
                    </div>
                  </div>
                  <div className="rounded-xl bg-muted/40 px-2.5 py-2 border border-border">
                    <div className="font-mono text-sm font-bold text-blue-800">{job.license_plate}</div>
                    <div className="text-xs text-muted-foreground truncate">{job.vehicle_label} · {job.customer_name}</div>
                  </div>
                  <div className="space-y-2 pt-0.5">
                    {job.tasks.map((tk) => (
                      <div key={tk.id} className="rounded-xl border border-border bg-card p-2.5 space-y-2">
                        <div className="text-xs font-semibold text-foreground">{tk.description_en}</div>
                        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                          <span>{tk.mechanic_name}</span>
                          <span className={`inline-flex items-center gap-1 font-mono font-bold tabular-nums ${tk.task_status === "IN_PROGRESS" ? "text-blue-600" : "text-foreground"}`}>
                            <Clock className="h-3 w-3" /> {formatDuration(getLiveSeconds(tk))}
                          </span>
                        </div>
                        {tk.task_status !== "COMPLETED" && can("workshop", "update") && (
                          <div className="grid grid-cols-3 gap-1">
                            <Button size="lg" variant="secondary" className="min-h-[48px] px-2 text-xs" onClick={() => timerAction(tk.id, "START")}>
                              <Play className="h-3.5 w-3.5" /> {tr("Start")}
                            </Button>
                            <Button size="lg" variant="outline" className="min-h-[48px] px-2 text-xs" onClick={() => timerAction(tk.id, "PAUSE")}>
                              <Pause className="h-3.5 w-3.5" /> {tr("Pause")}
                            </Button>
                            <Button size="lg" variant="primary" className="min-h-[48px] px-2 text-xs" onClick={() => timerAction(tk.id, "COMPLETE")}>
                              <CheckSquare className="h-3.5 w-3.5" /> {tr("Done")}
                            </Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                  {job.status === "QUALITY_INSPECTION" && can("work_orders", "approve") && (
                    <Button size="lg" variant="secondary" className="w-full min-h-[48px]" onClick={() => qcPass(job.id)}>
                      <ShieldCheck className="h-4 w-4" /> {tr("Pass QC Sign-Off")}
                    </Button>
                  )}
                </Card>
              ))}
              {colJobs.length === 0 && <div className="py-8 text-center text-xs text-muted-foreground khmer-safe">{tr("No jobs in queue")}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
