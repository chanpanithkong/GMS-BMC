"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Play,
  Pause,
  CheckSquare,
  ShieldCheck,
  Clock,
  RefreshCw,
  Wrench,
  AlertTriangle,
  Package,
  CheckCircle2,
  LayoutGrid,
  Columns3,
  Search,
  UserCog,
  CalendarClock,
  Lock,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api";
import { Badge, Button, Card, Input, Modal, PageHeader, Select, StatCard, Tooltip, cn, statusTone } from "@/components/ui";

interface BoardTask {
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
  tasks: BoardTask[];
}

interface MechanicOption {
  id: string;
  full_name_en: string;
  role_code: string;
}

const DEFAULT_BAYS = ["BAY-1", "BAY-2", "BAY-3", "BAY-4", "BAY-5", "BAY-6"];

function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function WorkshopPage() {
  const { t, tr, can } = useAuth();
  const [jobs, setJobs] = useState<BoardJob[]>([]);
  const [mechanics, setMechanics] = useState<MechanicOption[]>([]);
  const [viewMode, setViewMode] = useState<"board" | "bays">("board");
  const [q, setQ] = useState("");
  const [bayFilter, setBayFilter] = useState("ALL");
  const [mechFilter, setMechFilter] = useState("ALL");
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [tick, setTick] = useState(0);
  const [err, setErr] = useState("");
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  // Assignment modal state
  const [assignCtx, setAssignCtx] = useState<{ job: BoardJob; task: BoardTask } | null>(null);
  const [assignMechId, setAssignMechId] = useState("");
  const [assignBay, setAssignBay] = useState("");

  // QC signoff modal state
  const [qcJob, setQcJob] = useState<BoardJob | null>(null);
  const [qcBenchPass, setQcBenchPass] = useState(true);
  const [qcRoadPass, setQcRoadPass] = useState(true);

  const load = useCallback(async () => {
    setErr("");
    try {
      const [boardData, empData] = await Promise.all([
        apiFetch<BoardJob[]>("/workshop/board"),
        apiFetch<MechanicOption[]>("/employees").catch(() => []),
      ]);
      setJobs(boardData);
      setMechanics(
        Array.isArray(empData) ? empData.filter((e) => ["MECHANIC", "WORKSHOP_SUPERVISOR"].includes(e.role_code)) : []
      );
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to load workshop board");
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
    (tk: BoardTask) => {
      void tick;
      if (tk.task_status === "IN_PROGRESS" && tk.timer_started_at) {
        const diff = Math.max(0, Math.floor((Date.now() - new Date(tk.timer_started_at).getTime()) / 1000));
        return tk.elapsed_seconds + diff;
      }
      return tk.elapsed_seconds;
    },
    [tick]
  );

  const timerAction = async (taskId: string, action: "START" | "PAUSE" | "COMPLETE") => {
    setErr("");
    setBusyTaskId(taskId);
    try {
      await apiFetch(`/workshop/tasks/${taskId}/timer`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Timer action blocked");
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignCtx) return;
    setErr("");
    try {
      await apiFetch(`/workshop/tasks/${assignCtx.task.id}/assign`, {
        method: "POST",
        body: JSON.stringify({
          mechanic_id: assignMechId || null,
          bay_number: assignBay.trim() || null,
        }),
      });
      setAssignCtx(null);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to assign task");
    }
  };

  const handleQcSubmit = async (passed: boolean) => {
    if (!qcJob) return;
    setErr("");
    try {
      await apiFetch(`/work-orders/${qcJob.id}/qc-signoff`, {
        method: "POST",
        body: JSON.stringify({
          qc_checklist: {
            bench_check: qcBenchPass ? "PASS" : "FAIL",
            road_test: qcRoadPass ? "PASS" : "FAIL",
          },
          passed,
        }),
      });
      setQcJob(null);
      await load();
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Failed to submit QC sign-off");
    }
  };

  const bayOptions = useMemo(() => {
    const set = new Set<string>(DEFAULT_BAYS);
    for (const j of jobs) {
      if (j.bay_number) set.add(j.bay_number);
    }
    return Array.from(set).sort();
  }, [jobs]);

  const mechanicNames = useMemo(() => {
    const names = new Set<string>();
    for (const m of mechanics) names.add(m.full_name_en);
    for (const j of jobs) {
      for (const tk of j.tasks) names.add(tk.mechanic_name);
    }
    return Array.from(names).sort();
  }, [mechanics, jobs]);

  const filteredJobs = useMemo(() => {
    const query = q.trim().toLowerCase();
    return jobs.filter((j) => {
      if (urgentOnly && j.priority !== "URGENT") return false;
      if (bayFilter !== "ALL") {
        if (bayFilter === "UNASSIGNED" && j.bay_number) return false;
        if (bayFilter !== "UNASSIGNED" && j.bay_number !== bayFilter) return false;
      }
      if (mechFilter !== "ALL" && !j.tasks.some((tk) => tk.mechanic_name === mechFilter)) {
        return false;
      }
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
    });
  }, [jobs, q, bayFilter, mechFilter, urgentOnly]);

  const kpis = useMemo(() => {
    const urgentCount = jobs.filter((j) => j.priority === "URGENT").length;
    const runningTimers = jobs.reduce(
      (acc, j) => acc + j.tasks.filter((tk) => tk.task_status === "IN_PROGRESS").length,
      0
    );
    const activeBays = new Set(
      jobs.filter((j) => j.bay_number && j.status !== "READY_FOR_PICKUP").map((j) => j.bay_number)
    ).size;
    const waitingParts = jobs.filter((j) => j.status === "WAITING_FOR_PARTS").length;
    const qcCount = jobs.filter((j) => j.status === "QUALITY_INSPECTION").length;
    const readyCount = jobs.filter((j) => j.status === "READY_FOR_PICKUP").length;
    return { urgentCount, runningTimers, activeBays, waitingParts, qcCount, readyCount };
  }, [jobs]);

  const columns = [
    { key: "APPROVED", label: "Approved Queue", dot: "bg-indigo-500", ring: "border-t-indigo-500" },
    { key: "WAITING_FOR_PARTS", label: "Waiting Parts", dot: "bg-amber-500", ring: "border-t-amber-500" },
    { key: "IN_PROGRESS", label: "On Bay / Repairing", dot: "bg-blue-600", ring: "border-t-blue-600" },
    { key: "QUALITY_INSPECTION", label: "QC Inspection", dot: "bg-violet-600", ring: "border-t-violet-600" },
    { key: "READY_FOR_PICKUP", label: "Ready for Pickup", dot: "bg-emerald-500", ring: "border-t-emerald-500" },
  ];

  const renderJobCard = (job: BoardJob) => {
    const totalTasks = job.tasks.length;
    const doneTasks = job.tasks.filter((tk) => tk.task_status === "COMPLETED").length;
    const progressPct = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;
    const hasLiveTask = job.tasks.some((tk) => tk.task_status === "IN_PROGRESS");

    return (
      <Card
        key={job.id}
        interactive
        className={cn(
          "overflow-hidden border bg-card p-3.5 space-y-3 transition-all",
          hasLiveTask && "border-primary/35 ring-1 ring-primary/15"
        )}
      >
        {/* Top Row: WO#, Bay, Priority */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            {hasLiveTask && (
              <Tooltip content={tr("Live technician timer running")}>
                <span className="inline-block size-2 shrink-0 rounded-full bg-emerald-500 animate-pulse" />
              </Tooltip>
            )}
            <span className="font-mono text-xs font-bold tracking-tight text-foreground">{job.wo_number}</span>
          </div>
          <div className="flex items-center gap-1">
            {job.priority === "URGENT" && (
              <Badge tone="rose" dot>
                URGENT
              </Badge>
            )}
            <Badge tone={job.bay_number ? "blue" : "slate"}>{job.bay_number || tr("No Bay")}</Badge>
          </div>
        </div>

        {/* Vehicle & Customer Identity Strip */}
        <div className="rounded-lg border border-border/80 bg-muted/35 p-2.5 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center rounded-md border border-primary/20 bg-primary/10 px-2 py-0.5 font-mono text-xs font-bold text-primary">
              {job.license_plate || "—"}
            </span>
            {job.estimated_completion && (
              <Tooltip content={tr("Estimated completion time")}>
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums">
                  <CalendarClock className="size-3" />
                  {new Date(job.estimated_completion).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </span>
              </Tooltip>
            )}
          </div>
          <div className="text-xs font-medium text-foreground truncate">{job.vehicle_label}</div>
          <div className="text-[11px] text-muted-foreground truncate">{job.customer_name}</div>
        </div>

        {/* Task Progress */}
        {totalTasks > 0 && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>{tr("Tasks progress")}</span>
              <span className="font-mono font-semibold text-foreground tabular-nums">
                {doneTasks}/{totalTasks} ({progressPct}%)
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}

        {/* Task Rows */}
        <div className="space-y-2">
          {job.tasks.map((tk) => {
            const isRunning = tk.task_status === "IN_PROGRESS";
            const isPaused = tk.task_status === "PAUSED";
            const isDone = tk.task_status === "COMPLETED";
            const blockedSupp = tk.is_supplemental && !tk.supplemental_approved;
            const liveSec = getLiveSeconds(tk);
            const isBusy = busyTaskId === tk.id;

            return (
              <div
                key={tk.id}
                className={cn(
                  "rounded-lg border p-2.5 space-y-2 transition-colors",
                  isRunning
                    ? "border-blue-500/35 bg-blue-500/[0.04]"
                    : isDone
                    ? "border-border/70 bg-muted/25"
                    : "border-border bg-card"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className={cn("text-xs font-semibold leading-snug", isDone ? "text-muted-foreground line-through" : "text-foreground")}>
                      {tk.description_en}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span>{tk.mechanic_name}</span>
                      {can("workshop", "update") && !isDone && (
                        <Tooltip content={tr("Assign mechanic or bay")}>
                          <button
                            type="button"
                            onClick={() => {
                              setAssignCtx({ job, task: tk });
                              setAssignMechId(tk.mechanic_id || "");
                              setAssignBay(job.bay_number || "");
                            }}
                            aria-label={tr("Assign mechanic or bay")}
                            className="inline-flex size-5 cursor-pointer items-center justify-center rounded border border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-primary"
                          >
                            <UserCog className="size-3" />
                          </button>
                        </Tooltip>
                      )}
                      {tk.is_supplemental && (
                        <Badge tone={blockedSupp ? "amber" : "indigo"}>
                          {blockedSupp ? tr("Pending Approval") : tr("Supplemental")}
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums",
                        isRunning
                          ? "border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400"
                          : isDone
                          ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                          : "border-border bg-muted/40 text-foreground"
                      )}
                    >
                      <Clock className="size-3" />
                      {formatDuration(liveSec)}
                    </span>
                    <div className="mt-0.5 text-[10px] text-muted-foreground tabular-nums">
                      {tr("Est")}: {tk.estimated_hours}h
                    </div>
                  </div>
                </div>

                {/* Contextual Controls */}
                {!isDone && can("workshop", "update") && (
                  <div className="flex items-center gap-1.5 pt-0.5">
                    {blockedSupp ? (
                      <div className="flex w-full items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                        <Lock className="size-3 shrink-0" />
                        <span className="truncate">{tr("Awaiting customer supplemental sign-off")}</span>
                      </div>
                    ) : isRunning ? (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          tooltip={tr("Pause running timer")}
                          className="flex-1 h-8"
                          onClick={() => timerAction(tk.id, "PAUSE")}
                        >
                          <Pause className="size-3.5" /> {tr("Pause")}
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={isBusy}
                          tooltip={tr("Complete task & record hours")}
                          className="flex-1 h-8"
                          onClick={() => timerAction(tk.id, "COMPLETE")}
                        >
                          <CheckSquare className="size-3.5" /> {tr("Complete")}
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={isBusy}
                          tooltip={isPaused ? tr("Resume paused timer") : tr("Clock in & start task timer")}
                          className="flex-1 h-8"
                          onClick={() => timerAction(tk.id, "START")}
                        >
                          <Play className="size-3.5" /> {isPaused ? tr("Resume") : tr("Start")}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          tooltip={tr("Mark task complete")}
                          className="h-8 px-2.5"
                          onClick={() => timerAction(tk.id, "COMPLETE")}
                        >
                          <CheckSquare className="size-3.5" />
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {job.tasks.length === 0 && (
            <div className="rounded-lg border border-dashed border-border py-4 text-center text-xs text-muted-foreground">
              {tr("No service tasks assigned")}
            </div>
          )}
        </div>

        {/* QC Sign-Off CTA */}
        {job.status === "QUALITY_INSPECTION" && can("work_orders", "approve") && (
          <Button
            size="md"
            variant="secondary"
            tooltip={tr("Inspect & complete final QC sign-off")}
            className="w-full"
            onClick={() => {
              setQcBenchPass(true);
              setQcRoadPass(true);
              setQcJob(job);
            }}
          >
            <ShieldCheck className="size-4" /> {tr("QC Sign-Off Review")}
          </Button>
        )}
      </Card>
    );
  };

  return (
    <div className="space-y-5">
      <PageHeader
        icon={Wrench}
        title={t.nav.workshop}
        subtitle="Live shop-floor bay Kanban, technician timers, bay occupancy & supervisor QC sign-off"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-border bg-card p-0.5 shadow-sm">
              <Button
                size="sm"
                variant={viewMode === "board" ? "primary" : "outline"}
                tooltip={tr("5-stage workshop workflow Kanban")}
                className={viewMode !== "board" ? "border-transparent shadow-none" : ""}
                onClick={() => setViewMode("board")}
              >
                <Columns3 className="size-3.5" /> {tr("Workflow Board")}
              </Button>
              <Button
                size="sm"
                variant={viewMode === "bays" ? "primary" : "outline"}
                tooltip={tr("Live occupancy by physical service bay")}
                className={viewMode !== "bays" ? "border-transparent shadow-none" : ""}
                onClick={() => setViewMode("bays")}
              >
                <LayoutGrid className="size-3.5" /> {tr("Bay Floor")}
              </Button>
            </div>
            <Button variant="outline" onClick={load} tooltip={tr("Refresh workshop board")}>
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

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={tr("Active Shop Floor")}
          value={jobs.length}
          subvalue={`${kpis.activeBays} ${tr("bays occupied")} · ${kpis.urgentCount} ${tr("urgent")}`}
          icon={<Wrench className="size-4" />}
          accent="emerald"
        />
        <StatCard
          label={tr("Live Timers Clocked In")}
          value={kpis.runningTimers}
          subvalue={tr("Technicians actively billing labor")}
          icon={<Clock className="size-4" />}
          accent="blue"
        />
        <StatCard
          label={tr("Waiting Parts")}
          value={kpis.waitingParts}
          subvalue={tr("Blocked pending spare part issue")}
          icon={<Package className="size-4" />}
          accent={kpis.waitingParts > 0 ? "amber" : "success"}
        />
        <StatCard
          label={tr("QC & Ready for Pickup")}
          value={`${kpis.qcCount} / ${kpis.readyCount}`}
          subvalue={`${kpis.qcCount} ${tr("awaiting QC")} · ${kpis.readyCount} ${tr("ready")}`}
          icon={<CheckCircle2 className="size-4" />}
          accent="indigo"
        />
      </div>

      {/* Filter Toolbar */}
      <Card className="p-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder={tr("Search WO#, plate, vehicle, customer, mechanic...")}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="w-40">
            <Select aria-label={tr("Filter by Bay")} value={bayFilter} onChange={(e) => setBayFilter(e.target.value)}>
              <option value="ALL">{tr("All Bays")}</option>
              <option value="UNASSIGNED">{tr("No Bay Assigned")}</option>
              {bayOptions.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-48">
            <Select aria-label={tr("Filter by Mechanic")} value={mechFilter} onChange={(e) => setMechFilter(e.target.value)}>
              <option value="ALL">{tr("All Mechanics")}</option>
              {mechanicNames.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>
          </div>
          <Button
            size="sm"
            variant={urgentOnly ? "danger" : "outline"}
            tooltip={tr("Show urgent priority vehicles only")}
            onClick={() => setUrgentOnly((v) => !v)}
          >
            <AlertTriangle className="size-3.5" /> {tr("Urgent Only")} ({kpis.urgentCount})
          </Button>
        </div>
      </Card>

      {/* Main Content */}
      {viewMode === "board" ? (
        <div className="flex gap-4 overflow-x-auto pb-2 xl:grid xl:grid-cols-5 xl:overflow-visible">
          {columns.map((col) => {
            const colJobs = filteredJobs.filter((j) => j.status === col.key);
            return (
              <div
                key={col.key}
                className={cn(
                  "flex w-[310px] shrink-0 flex-col rounded-xl border border-border border-t-4 bg-muted/30 p-3 space-y-3 xl:w-auto",
                  col.ring
                )}
              >
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={cn("size-2 shrink-0 rounded-full", col.dot)} />
                    <span className="truncate text-xs font-bold uppercase tracking-wider text-foreground khmer-safe">
                      {tr(col.label)}
                    </span>
                  </div>
                  <Badge tone={statusTone(col.key)}>{colJobs.length}</Badge>
                </div>

                <div className="space-y-3 flex-1">
                  {colJobs.map(renderJobCard)}
                  {colJobs.length === 0 && (
                    <div className="rounded-lg border border-dashed border-border/80 bg-card/40 py-8 text-center text-xs text-muted-foreground khmer-safe">
                      {tr("No vehicles in stage")}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {bayOptions.map((bay) => {
            const bayJobs = filteredJobs.filter((j) => j.bay_number === bay && j.status !== "READY_FOR_PICKUP");
            const occupied = bayJobs.length > 0;
            return (
              <Card key={bay} className={cn("p-4 space-y-3 border-t-4", occupied ? "border-t-primary" : "border-t-border")}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-foreground">{bay}</span>
                    <Badge tone={occupied ? "emerald" : "slate"} dot>
                      {occupied ? tr("Occupied") : tr("Available")}
                    </Badge>
                  </div>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {bayJobs.length} {tr("active")}
                  </span>
                </div>
                {bayJobs.length > 0 ? (
                  <div className="space-y-3">{bayJobs.map(renderJobCard)}</div>
                ) : (
                  <div className="rounded-xl border border-dashed border-border bg-muted/20 py-10 text-center text-xs text-muted-foreground">
                    {tr("Bay ready for incoming vehicle check-in")}
                  </div>
                )}
              </Card>
            );
          })}

          {/* Unassigned bay card */}
          {(() => {
            const holding = filteredJobs.filter((j) => !j.bay_number || j.status === "READY_FOR_PICKUP");
            if (holding.length === 0) return null;
            return (
              <Card className="p-4 space-y-3 border-t-4 border-t-amber-500">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-foreground">{tr("Staging / Pickup Area")}</span>
                    <Badge tone="amber">{holding.length}</Badge>
                  </div>
                </div>
                <div className="space-y-3">{holding.map(renderJobCard)}</div>
              </Card>
            );
          })()}
        </div>
      )}

      {/* Assign Mechanic & Bay Modal */}
      <Modal
        open={Boolean(assignCtx)}
        onClose={() => setAssignCtx(null)}
        title={assignCtx ? `${tr("Assign Task")} — ${assignCtx.job.wo_number}` : ""}
        maxWidth="max-w-md"
      >
        {assignCtx && (
          <form onSubmit={handleAssignSubmit} className="space-y-4">
            <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs">
              <div className="font-semibold text-foreground">{assignCtx.task.description_en}</div>
              <div className="mt-0.5 text-muted-foreground">
                {assignCtx.job.license_plate} · {assignCtx.job.vehicle_label}
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Assigned Mechanic")}</label>
              <Select value={assignMechId} onChange={(e) => setAssignMechId(e.target.value)}>
                <option value="">{tr("Select mechanic...")}</option>
                {mechanics.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.full_name_en} ({m.role_code})
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{tr("Service Bay")}</label>
              <Select value={assignBay} onChange={(e) => setAssignBay(e.target.value)}>
                <option value="">{tr("Keep current bay")}</option>
                {bayOptions.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setAssignCtx(null)}>
                {tr("Cancel")}
              </Button>
              <Button type="submit" variant="primary">
                {tr("Save Assignment")}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Supervisor QC Sign-Off Modal */}
      <Modal
        open={Boolean(qcJob)}
        onClose={() => setQcJob(null)}
        title={qcJob ? `${tr("Supervisor QC Sign-Off")} — ${qcJob.wo_number}` : ""}
        maxWidth="max-w-md"
      >
        {qcJob && (
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs">
              <div className="font-mono font-bold text-primary">{qcJob.license_plate}</div>
              <div className="text-foreground font-medium">{qcJob.vehicle_label}</div>
              <div className="text-muted-foreground">{qcJob.customer_name}</div>
            </div>
            <div className="space-y-2.5 text-sm">
              <label className="flex items-center justify-between rounded-lg border border-border p-3 cursor-pointer hover:bg-muted/30">
                <span>{tr("Bench & Visual Verification Check")}</span>
                <input type="checkbox" checked={qcBenchPass} onChange={(e) => setQcBenchPass(e.target.checked)} />
              </label>
              <label className="flex items-center justify-between rounded-lg border border-border p-3 cursor-pointer hover:bg-muted/30">
                <span>{tr("Road Test & Warning Lights Check")}</span>
                <input type="checkbox" checked={qcRoadPass} onChange={(e) => setQcRoadPass(e.target.checked)} />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => handleQcSubmit(false)}>
                {tr("Return to Bay (Fail)")}
              </Button>
              <Button variant="primary" disabled={!qcBenchPass || !qcRoadPass} onClick={() => handleQcSubmit(true)}>
                <ShieldCheck className="size-4" /> {tr("Approve QC & Ready Pickup")}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
