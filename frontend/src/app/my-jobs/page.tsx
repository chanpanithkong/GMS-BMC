"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Play, Pause, CheckSquare, Clock, Wrench } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api";
import { Badge, Button, Card, PageHeader, statusTone } from "@/components/ui";

interface JobTask {
  id: string;
  description_en: string;
  mechanic_name: string;
  task_status: string;
  elapsed_seconds: number;
  timer_started_at?: string | null;
  is_supplemental: boolean;
  supplemental_approved: boolean;
}

interface BoardJob {
  id: string;
  wo_number: string;
  status: string;
  priority: string;
  bay_number?: string;
  license_plate: string;
  vehicle_label: string;
  customer_name: string;
  tasks: JobTask[];
}

function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function MyJobsPage() {
  const { user, t, tr, can } = useAuth();
  const [jobs, setJobs] = useState<BoardJob[]>([]);
  const [onlyMine, setOnlyMine] = useState(user?.role_code === "MECHANIC");
  const [tick, setTick] = useState(0);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    setJobs(await apiFetch<BoardJob[]>("/workshop/board"));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const id = setInterval(() => setTick((v) => v + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const timerAction = async (taskId: string, action: "START" | "PAUSE" | "COMPLETE") => {
    setErr("");
    try {
      await apiFetch(`/workshop/tasks/${taskId}/timer`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Timer action blocked");
    }
  };

  const getLiveSeconds = (tk: JobTask) => {
    void tick;
    if (tk.task_status === "IN_PROGRESS" && tk.timer_started_at) {
      const diff = Math.max(0, Math.floor((Date.now() - new Date(tk.timer_started_at).getTime()) / 1000));
      return tk.elapsed_seconds + diff;
    }
    return tk.elapsed_seconds;
  };

  const activeJobs = jobs
    .filter((j) => ["APPROVED", "WAITING_FOR_PARTS", "IN_PROGRESS", "ON_HOLD"].includes(j.status))
    .map((j) => {
      if (!onlyMine || !user?.full_name_en) return j;
      const myTasks = j.tasks.filter((tk) => tk.mechanic_name.toLowerCase() === user.full_name_en.toLowerCase());
      return { ...j, tasks: myTasks };
    })
    .filter((j) => !onlyMine || j.tasks.length > 0);

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.myJobs}
        subtitle="Touch-first technician task queue with live labor clock-in/pause/complete controls"
        action={
          <div className="flex gap-2">
            <Button size="sm" variant={onlyMine ? "primary" : "outline"} onClick={() => setOnlyMine(true)}>
              {tr("My Assigned Tasks")}
            </Button>
            <Button size="sm" variant={!onlyMine ? "primary" : "outline"} onClick={() => setOnlyMine(false)}>
              {tr("All Floor Jobs")}
            </Button>
          </div>
        }
      />

      {err && <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{err}</div>}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {activeJobs.map((job) => (
          <Card key={job.id} className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wrench className="h-4 w-4 text-primary" />
                <span className="font-mono text-sm font-bold">{job.wo_number}</span>
                <Badge tone={statusTone(job.status)}>{tr(job.status)}</Badge>
              </div>
              <div className="flex items-center gap-1.5">
                {job.priority === "URGENT" && <Badge tone="rose" dot>URGENT</Badge>}
                <Badge tone="blue">{job.bay_number || "BAY-?"}</Badge>
              </div>
            </div>

            <div className="rounded-xl bg-muted/40 px-3 py-2.5 border border-border">
              <div className="font-mono text-base font-bold text-primary">{job.license_plate}</div>
              <div className="text-xs text-muted-foreground">{job.vehicle_label} · {job.customer_name}</div>
            </div>

            <div className="space-y-2.5">
              {job.tasks.map((tk) => (
                <div key={tk.id} className="rounded-xl border border-border bg-card p-3 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-foreground">{tk.description_en}</div>
                      <div className="text-xs text-muted-foreground">{tk.mechanic_name}</div>
                    </div>
                    <Badge tone={statusTone(tk.task_status)}>{tk.task_status}</Badge>
                  </div>

                  <div className="flex items-center justify-between rounded-lg bg-muted/30 px-3 py-2">
                    <span className="text-xs text-muted-foreground">{tr("Elapsed Time")}</span>
                    <span className={`inline-flex items-center gap-1.5 font-mono text-sm font-bold tabular-nums ${tk.task_status === "IN_PROGRESS" ? "text-blue-600" : "text-foreground"}`}>
                      <Clock className="h-4 w-4" /> {formatDuration(getLiveSeconds(tk))}
                    </span>
                  </div>

                  {tk.task_status !== "COMPLETED" && can("workshop", "update") && (
                    <div className="grid grid-cols-3 gap-2">
                      <Button size="lg" variant="secondary" className="min-h-[48px] text-xs" onClick={() => timerAction(tk.id, "START")}>
                        <Play className="h-4 w-4" /> {tr("Start")}
                      </Button>
                      <Button size="lg" variant="outline" className="min-h-[48px] text-xs" onClick={() => timerAction(tk.id, "PAUSE")}>
                        <Pause className="h-4 w-4" /> {tr("Pause")}
                      </Button>
                      <Button size="lg" variant="primary" className="min-h-[48px] text-xs" onClick={() => timerAction(tk.id, "COMPLETE")}>
                        <CheckSquare className="h-4 w-4" /> {tr("Done")}
                      </Button>
                    </div>
                  )}
                </div>
              ))}
              {job.tasks.length === 0 && (
                <div className="rounded-lg border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
                  {tr("No tasks logged yet for this Work Order.")}
                </div>
              )}
            </div>
          </Card>
        ))}

        {activeJobs.length === 0 && (
          <Card className="col-span-full p-10 text-center text-sm text-muted-foreground khmer-safe">
            {tr("No active jobs matching filter")}
          </Card>
        )}
      </div>
    </div>
  );
}
