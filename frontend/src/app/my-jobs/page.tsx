"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Play,
  Pause,
  CheckSquare,
  Clock,
  Wrench,
  RefreshCw,
  Search,
  CalendarClock,
  CheckCircle2,
  ListTodo,
  Timer,
  Lock,
  MessageSquarePlus,
  Sparkles,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, StatCard, Tooltip, cn, statusTone } from "@/components/ui";

interface JobTask {
  id: string;
  description_en: string;
  mechanic_id?: string | null;
  mechanic_name: string;
  task_status: string;
  estimated_hours: number;
  actual_hours: number;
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
  bay_number?: string | null;
  license_plate: string;
  vehicle_label: string;
  customer_name: string;
  estimated_completion?: string | null;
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

function formatHoursMinutes(sec: number): string {
  const totalMin = Math.floor(sec / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${m}m`;
}

export default function MyJobsPage() {
  const { user, t, tr, can } = useAuth();
  const [jobs, setJobs] = useState<BoardJob[]>([]);
  const [onlyMine, setOnlyMine] = useState(user?.role_code === "MECHANIC");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "RUNNING" | "QUEUED" | "COMPLETED" | "WAITING_PARTS">("ALL");
  const [q, setQ] = useState("");
  const [tick, setTick] = useState(0);
  const [err, setErr] = useState("");
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  // Technician note modal when completing or pausing with diagnostic log
  const [noteTarget, setNoteTarget] = useState<{ job: BoardJob; task: JobTask; action: "PAUSE" | "COMPLETE" } | null>(null);
  const [techNote, setTechNote] = useState("");

  const load = useCallback(async () => {
    setErr("");
    try {
      setJobs(await apiFetch<BoardJob[]>("/workshop/board"));
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to load technician queue");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const id = setInterval(() => setTick((v) => v + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const getLiveSeconds = useCallback(
    (tk: JobTask) => {
      void tick;
      if (tk.task_status === "IN_PROGRESS" && tk.timer_started_at) {
        const diff = Math.max(0, Math.floor((Date.now() - new Date(tk.timer_started_at).getTime()) / 1000));
        return tk.elapsed_seconds + diff;
      }
      return tk.elapsed_seconds;
    },
    [tick]
  );

  const timerAction = async (taskId: string, action: "START" | "PAUSE" | "COMPLETE", notes?: string) => {
    setErr("");
    setBusyTaskId(taskId);
    try {
      await apiFetch(`/workshop/tasks/${taskId}/timer`, {
        method: "POST",
        body: JSON.stringify({ action, ...(notes?.trim() ? { notes: notes.trim() } : {}) }),
      });
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Timer action blocked");
    } finally {
      setBusyTaskId(null);
    }
  };

  // Scope jobs to floor stages relevant to technicians + Mine vs Floor toggle
  const scopedJobs = useMemo(() => {
    return jobs
      .filter((j) => ["APPROVED", "WAITING_FOR_PARTS", "IN_PROGRESS", "ON_HOLD"].includes(j.status))
      .map((j) => {
        if (!onlyMine || !user) return j;
        const myTasks = j.tasks.filter(
          (tk) =>
            (user.id && tk.mechanic_id === user.id) ||
            (user.full_name_en && tk.mechanic_name.toLowerCase() === user.full_name_en.toLowerCase())
        );
        return { ...j, tasks: myTasks };
      })
      .filter((j) => !onlyMine || j.tasks.length > 0);
  }, [jobs, onlyMine, user]);

  // Flatten live running tasks for Hero Active Timer strip
  const runningEntries = useMemo(() => {
    const out: { job: BoardJob; task: JobTask }[] = [];
    for (const j of scopedJobs) {
      for (const tk of j.tasks) {
        if (tk.task_status === "IN_PROGRESS") out.push({ job: j, task: tk });
      }
    }
    return out;
  }, [scopedJobs]);

  // KPI metrics
  const kpis = useMemo(() => {
    const allTasks = scopedJobs.flatMap((j) => j.tasks);
    const running = allTasks.filter((tk) => tk.task_status === "IN_PROGRESS").length;
    const queued = allTasks.filter((tk) => tk.task_status !== "COMPLETED" && tk.task_status !== "IN_PROGRESS").length;
    const completed = allTasks.filter((tk) => tk.task_status === "COMPLETED").length;
    const totalSec = allTasks.reduce((acc, tk) => acc + getLiveSeconds(tk), 0);
    return { woCount: scopedJobs.length, running, queued, completed, totalSec };
  }, [scopedJobs, getLiveSeconds]);

  // Apply search & task status filter
  const visibleJobs = useMemo(() => {
    const query = q.trim().toLowerCase();
    return scopedJobs
      .filter((j) => {
        if (statusFilter === "WAITING_PARTS" && j.status !== "WAITING_FOR_PARTS") return false;
        if (statusFilter === "RUNNING" && !j.tasks.some((tk) => tk.task_status === "IN_PROGRESS")) return false;
        if (statusFilter === "QUEUED" && !j.tasks.some((tk) => tk.task_status === "PENDING" || tk.task_status === "PAUSED"))
          return false;
        if (statusFilter === "COMPLETED" && !j.tasks.some((tk) => tk.task_status === "COMPLETED")) return false;
        if (query) {
          const hay = [
            j.wo_number,
            j.license_plate,
            j.vehicle_label,
            j.customer_name,
            j.bay_number ?? "",
            ...j.tasks.map((tk) => `${tk.description_en} ${tk.mechanic_name}`),
          ]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        // Put jobs with live timers or URGENT priority first
        const aRun = a.tasks.some((tk) => tk.task_status === "IN_PROGRESS") ? 1 : 0;
        const bRun = b.tasks.some((tk) => tk.task_status === "IN_PROGRESS") ? 1 : 0;
        if (aRun !== bRun) return bRun - aRun;
        const aUrg = a.priority === "URGENT" ? 1 : 0;
        const bUrg = b.priority === "URGENT" ? 1 : 0;
        return bUrg - aUrg;
      });
  }, [scopedJobs, statusFilter, q]);

  const handleNoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTarget) return;
    await timerAction(noteTarget.task.id, noteTarget.action, techNote);
    setNoteTarget(null);
    setTechNote("");
  };

  return (
    <div className="space-y-5">
      <PageHeader
        icon={Wrench}
        title={t.nav.myJobs}
        subtitle="Technician workbench with live labor clock-in, progress tracking & diagnostic sign-off"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-border bg-card p-0.5 shadow-sm">
              <Button
                size="sm"
                variant={onlyMine ? "primary" : "outline"}
                tooltip={tr("Show only tasks assigned to you")}
                className={!onlyMine ? "border-transparent shadow-none" : ""}
                onClick={() => setOnlyMine(true)}
              >
                {tr("My Assigned Tasks")}
              </Button>
              <Button
                size="sm"
                variant={!onlyMine ? "primary" : "outline"}
                tooltip={tr("Show all active tasks across floor bays")}
                className={onlyMine ? "border-transparent shadow-none" : ""}
                onClick={() => setOnlyMine(false)}
              >
                {tr("All Floor Jobs")}
              </Button>
            </div>
            <Button variant="outline" onClick={load} tooltip={tr("Refresh job queue")}>
              <RefreshCw className="size-4" /> {tr("Refresh")}
            </Button>
          </div>
        }
      />

      {err && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
          {err}
        </div>
      )}

      {/* Active Clock Hero Strip */}
      {runningEntries.length > 0 ? (
        <Card className="border-primary/35 bg-gradient-to-r from-primary/[0.08] via-card to-card p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-3">
              <span className="mt-1 grid size-9 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground shadow-sm">
                <Timer className="size-5 animate-pulse" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="blue" dot>
                    {tr("ACTIVE TIMER")}
                  </Badge>
                  <span className="font-mono text-xs font-bold text-primary">{runningEntries[0].job.license_plate}</span>
                  <span className="font-mono text-xs text-muted-foreground">{runningEntries[0].job.wo_number}</span>
                  <Badge tone="slate">{runningEntries[0].job.bay_number || tr("No Bay")}</Badge>
                </div>
                <div className="mt-1 text-sm font-semibold text-foreground">{runningEntries[0].task.description_en}</div>
                <div className="text-xs text-muted-foreground">
                  {runningEntries[0].job.vehicle_label} · {runningEntries[0].task.mechanic_name}
                  {runningEntries.length > 1 && (
                    <span className="ml-2 font-medium text-primary">
                      +{runningEntries.length - 1} {tr("more active")}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="rounded-xl border border-primary/25 bg-background px-4 py-2 text-right shadow-sm">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {tr("Elapsed Labor")}
                </div>
                <div className="font-mono text-xl font-bold text-primary tabular-nums">
                  {formatDuration(getLiveSeconds(runningEntries[0].task))}
                </div>
              </div>
              {can("workshop", "update") && (
                <div className="flex items-center gap-2">
                  <Button
                    size="md"
                    variant="outline"
                    disabled={busyTaskId === runningEntries[0].task.id}
                    tooltip={tr("Pause running timer")}
                    onClick={() => timerAction(runningEntries[0].task.id, "PAUSE")}
                  >
                    <Pause className="size-4" /> {tr("Pause")}
                  </Button>
                  <Button
                    size="md"
                    variant="primary"
                    disabled={busyTaskId === runningEntries[0].task.id}
                    tooltip={tr("Complete task & log diagnostic note")}
                    onClick={() => {
                      setTechNote("");
                      setNoteTarget({ job: runningEntries[0].job, task: runningEntries[0].task, action: "COMPLETE" });
                    }}
                  >
                    <CheckSquare className="size-4" /> {tr("Complete Task")}
                  </Button>
                </div>
              )}
            </div>
          </div>
        </Card>
      ) : (
        <Card className="border-dashed bg-muted/25 px-4 py-3">
          <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-2">
              <Sparkles className="size-4 text-primary" />
              {tr("No timer currently clocked in. Click Start on any assigned task below to begin tracking labor hours.")}
            </span>
            <span className="hidden font-mono sm:inline">
              {kpis.queued} {tr("queued tasks")}
            </span>
          </div>
        </Card>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={tr("Assigned Job Cards")}
          value={kpis.woCount}
          subvalue={onlyMine ? tr("Filtered to your tasks") : tr("Active shop floor jobs")}
          icon={<Wrench className="size-4" />}
          accent="emerald"
        />
        <StatCard
          label={tr("Running / Queued Tasks")}
          value={`${kpis.running} / ${kpis.queued}`}
          subvalue={`${kpis.running} ${tr("live clocks")} · ${kpis.queued} ${tr("ready")}`}
          icon={<ListTodo className="size-4" />}
          accent="blue"
        />
        <StatCard
          label={tr("Completed Tasks")}
          value={kpis.completed}
          subvalue={tr("Signed off on current floor cards")}
          icon={<CheckCircle2 className="size-4" />}
          accent="success"
        />
        <StatCard
          label={tr("Logged Labor Time")}
          value={formatHoursMinutes(kpis.totalSec)}
          subvalue={tr("Cumulative tracked time on active cards")}
          icon={<Clock className="size-4" />}
          accent="indigo"
        />
      </div>

      {/* Filter & Search Bar */}
      <Card className="p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder={tr("Search plate, WO#, vehicle, or task...")}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["ALL", tr("All")],
                ["RUNNING", tr("Running")],
                ["QUEUED", tr("Ready / Paused")],
                ["WAITING_PARTS", tr("Waiting Parts")],
                ["COMPLETED", tr("Completed")],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                size="sm"
                variant={statusFilter === key ? "primary" : "outline"}
                onClick={() => setStatusFilter(key)}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>
      </Card>

      {/* Work Order Cards */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {visibleJobs.map((job) => {
          const doneCount = job.tasks.filter((tk) => tk.task_status === "COMPLETED").length;
          const totalCount = job.tasks.length;
          const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
          const hasLive = job.tasks.some((tk) => tk.task_status === "IN_PROGRESS");

          return (
            <Card
              key={job.id}
              className={cn(
                "overflow-hidden p-4 space-y-3.5 transition-all",
                hasLive && "border-primary/40 ring-1 ring-primary/15"
              )}
            >
              {/* Work Order Header */}
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="inline-flex items-center rounded-lg border border-primary/25 bg-primary/10 px-2.5 py-1 font-mono text-sm font-bold text-primary">
                    {job.license_plate || "—"}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-foreground">{job.wo_number}</span>
                      {job.priority === "URGENT" && (
                        <Badge tone="rose" dot>
                          URGENT
                        </Badge>
                      )}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                      {job.vehicle_label} · {job.customer_name}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={statusTone(job.status)}>{tr(job.status)}</Badge>
                  <Badge tone={job.bay_number ? "blue" : "slate"}>{job.bay_number || tr("Unassigned Bay")}</Badge>
                  {job.estimated_completion && (
                    <Tooltip content={tr("Estimated completion time")}>
                      <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
                        <CalendarClock className="size-3" />
                        {new Date(job.estimated_completion).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </Tooltip>
                  )}
                </div>
              </div>

              {/* Job Task Progress */}
              {totalCount > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>{tr("Job card task completion")}</span>
                    <span className="font-mono font-semibold text-foreground tabular-nums">
                      {doneCount}/{totalCount} ({pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary transition-all duration-300" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              )}

              {/* Task Items */}
              <div className="space-y-2.5">
                {job.tasks.map((tk) => {
                  const isRunning = tk.task_status === "IN_PROGRESS";
                  const isPaused = tk.task_status === "PAUSED";
                  const isDone = tk.task_status === "COMPLETED";
                  const blockedSupp = tk.is_supplemental && !tk.supplemental_approved;
                  const liveSec = getLiveSeconds(tk);
                  const estSec = Math.max(60, Math.round(tk.estimated_hours * 3600));
                  const timePct = Math.min(100, Math.round((liveSec / estSec) * 100));
                  const isBusy = busyTaskId === tk.id;

                  return (
                    <div
                      key={tk.id}
                      className={cn(
                        "rounded-xl border p-3.5 space-y-2.5 transition-colors",
                        isRunning
                          ? "border-blue-500/40 bg-blue-500/[0.04]"
                          : isDone
                          ? "border-border/70 bg-muted/25"
                          : "border-border bg-card"
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={cn(
                                "text-sm font-semibold",
                                isDone ? "text-muted-foreground line-through" : "text-foreground"
                              )}
                            >
                              {tk.description_en}
                            </span>
                            {tk.is_supplemental && (
                              <Badge tone={blockedSupp ? "amber" : "indigo"}>
                                {blockedSupp ? tr("Pending Approval") : tr("Supplemental")}
                              </Badge>
                            )}
                          </div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            {tr("Technician")}: <b className="font-medium text-foreground">{tk.mechanic_name}</b> · {tr("Est")}:{" "}
                            <span className="font-mono">{tk.estimated_hours}h</span>
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <Badge tone={statusTone(tk.task_status)} dot={isRunning}>
                            {tk.task_status}
                          </Badge>
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 font-mono text-sm font-bold tabular-nums",
                              isRunning ? "text-blue-600 dark:text-blue-400" : isDone ? "text-emerald-700 dark:text-emerald-400" : "text-foreground"
                            )}
                          >
                            <Clock className="size-3.5" /> {formatDuration(liveSec)}
                          </span>
                        </div>
                      </div>

                      {/* Labor vs Estimate Bar */}
                      <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn(
                            "h-full rounded-full transition-all duration-300",
                            liveSec > estSec ? "bg-amber-500" : isDone ? "bg-emerald-500" : "bg-blue-600"
                          )}
                          style={{ width: `${timePct}%` }}
                        />
                      </div>

                      {/* Contextual Action Row */}
                      {can("workshop", "update") && (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {isDone ? (
                            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="size-3.5" />
                              <span>
                                {tr("Completed")} · {tk.actual_hours}h {tr("logged")}
                              </span>
                            </div>
                          ) : blockedSupp ? (
                            <div className="flex w-full items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-700 dark:text-amber-300">
                              <Lock className="size-3.5 shrink-0" />
                              <span>{tr("Customer supplemental approval required before clocking in (BR-006)")}</span>
                            </div>
                          ) : isRunning ? (
                            <>
                              <Button
                                size="md"
                                variant="outline"
                                disabled={isBusy}
                                tooltip={tr("Pause labor timer")}
                                className="flex-1"
                                onClick={() => timerAction(tk.id, "PAUSE")}
                              >
                                <Pause className="size-4" /> {tr("Pause")}
                              </Button>
                              <Button
                                size="md"
                                variant="secondary"
                                disabled={isBusy}
                                tooltip={tr("Mark task complete")}
                                className="flex-1"
                                onClick={() => timerAction(tk.id, "COMPLETE")}
                              >
                                <CheckSquare className="size-4" /> {tr("Complete")}
                              </Button>
                              <Button
                                size="md"
                                variant="ghost"
                                disabled={isBusy}
                                tooltip={tr("Complete & add technician diagnostic note")}
                                onClick={() => {
                                  setTechNote("");
                                  setNoteTarget({ job, task: tk, action: "COMPLETE" });
                                }}
                              >
                                <MessageSquarePlus className="size-4" />
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button
                                size="md"
                                variant="primary"
                                disabled={isBusy}
                                tooltip={isPaused ? tr("Resume paused timer") : tr("Start timer on this task")}
                                className="flex-1"
                                onClick={() => timerAction(tk.id, "START")}
                              >
                                <Play className="size-4" /> {isPaused ? tr("Resume Timer") : tr("Start Timer")}
                              </Button>
                              <Button
                                size="md"
                                variant="outline"
                                disabled={isBusy}
                                tooltip={tr("Complete task directly")}
                                onClick={() => {
                                  setTechNote("");
                                  setNoteTarget({ job, task: tk, action: "COMPLETE" });
                                }}
                              >
                                <CheckSquare className="size-4" /> {tr("Done")}
                              </Button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                {job.tasks.length === 0 && (
                  <div className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                    {tr("No tasks logged yet for this Work Order.")}
                  </div>
                )}
              </div>
            </Card>
          );
        })}

        {visibleJobs.length === 0 && (
          <Card className="col-span-full p-12 text-center space-y-2">
            <Wrench className="mx-auto size-8 text-muted-foreground/50" />
            <div className="text-sm font-medium text-foreground khmer-safe">{tr("No active jobs matching filter")}</div>
            <div className="text-xs text-muted-foreground">
              {onlyMine
                ? tr("Try switching to All Floor Jobs or adjusting your status filter.")
                : tr("Check Work Orders to approve queued vehicles onto the floor.")}
            </div>
          </Card>
        )}
      </div>

      {/* Diagnostic Note Modal */}
      <Modal
        open={Boolean(noteTarget)}
        onClose={() => setNoteTarget(null)}
        title={noteTarget ? `${tr("Task Sign-Off Note")} — ${noteTarget.job.wo_number}` : ""}
        maxWidth="max-w-md"
      >
        {noteTarget && (
          <form onSubmit={handleNoteSubmit} className="space-y-4">
            <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs">
              <div className="font-semibold text-foreground">{noteTarget.task.description_en}</div>
              <div className="mt-0.5 text-muted-foreground">
                {noteTarget.job.license_plate} · {formatDuration(getLiveSeconds(noteTarget.task))} {tr("elapsed")}
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                {tr("Technician Diagnostic / Inspection Note (Optional)")}
              </label>
              <textarea
                rows={3}
                placeholder={tr("e.g., Replaced pads & bled brake lines; test drive smooth with no noise.")}
                value={techNote}
                onChange={(e) => setTechNote(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setNoteTarget(null)}>
                {tr("Cancel")}
              </Button>
              <Button type="submit" variant="primary">
                <CheckSquare className="size-4" />
                {noteTarget.action === "COMPLETE" ? tr("Confirm Completion") : tr("Save Note & Pause")}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
