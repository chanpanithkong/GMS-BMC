"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  BookOpenCheck,
  Boxes,
  CalendarRange,
  CheckCircle2,
  DollarSign,
  FileDown,
  FileSpreadsheet,
  Filter,
  RefreshCw,
  Search,
  ShoppingCart,
  Table2,
  Wrench,
  XCircle,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, downloadFile, formatKHRDirect, formatUSD } from "@/lib/api";
import { Badge, Button, Card, Input, PageHeader, PaginationBar, Section, StatCard, Th, Tooltip, cn, statusTone, usePagination } from "@/components/ui";

interface ReportCatalogItem {
  slug: string;
  id: string;
  title: string;
  domain: string;
}

interface ReportPreview {
  slug: string;
  title: string;
  headers: string[];
  rows: (string | number)[][];
}

interface JournalLine {
  date: string;
  source: string;
  account: string;
  debit: number;
  credit: number;
}

interface JournalData {
  total_debit_usd: number;
  total_credit_usd: number;
  balanced: boolean;
  lines: JournalLine[];
}

const DOMAIN_META: Record<
  string,
  { icon: React.ComponentType<{ className?: string }>; tone: "emerald" | "blue" | "amber" | "indigo" }
> = {
  Financial: { icon: DollarSign, tone: "emerald" },
  Operational: { icon: Wrench, tone: "blue" },
  Inventory: { icon: Boxes, tone: "amber" },
  Procurement: { icon: ShoppingCart, tone: "indigo" },
};

const STATUS_VALUES = new Set([
  "PAID",
  "PARTIAL",
  "UNPAID",
  "OVERDUE",
  "CANCELLED",
  "COMPLETED",
  "APPROVED",
  "IN_PROGRESS",
  "PENDING",
  "WAITING_FOR_PARTS",
  "DRAFT",
  "RECEIVED",
  "PARTIAL_RECEIVED",
  "SENT",
  "CONVERTED",
  "ACTIVE",
  "VOIDED",
  "PASS",
  "FAIL",
  "LOW_STOCK",
  "LOW STOCK",
  "OK",
  "YES",
  "NO",
]);

function isNumericHeader(header: string): boolean {
  const h = header.toLowerCase();
  return (
    h.includes("$") ||
    h.includes("usd") ||
    h.includes("khr") ||
    h.includes("total") ||
    h.includes("amount") ||
    h.includes("paid") ||
    h.includes("balance") ||
    h.includes("payable") ||
    h.includes("cost") ||
    h.includes("price") ||
    h.includes("qty") ||
    h.includes("count") ||
    h.includes("days") ||
    h.includes("hours") ||
    h.includes("%")
  );
}

function isUsdHeader(header: string): boolean {
  const h = header.toLowerCase();
  return (h.includes("$") || h.includes("usd")) && !h.includes("khr");
}

function isKhrHeader(header: string): boolean {
  return header.toLowerCase().includes("khr");
}

function isStatusHeader(header: string): boolean {
  const h = header.toLowerCase();
  return h === "status" || h.endsWith(" status") || h === "state";
}

export default function ReportsPage() {
  const { t, tr, can } = useAuth();
  const [catalog, setCatalog] = useState<ReportCatalogItem[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string>("revenue-summary");
  const [preview, setPreview] = useState<ReportPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [mode, setMode] = useState<"reports" | "journal">("reports");
  const [journal, setJournal] = useState<JournalData | null>(null);
  const [loadingJournal, setLoadingJournal] = useState(false);

  const [domainFilter, setDomainFilter] = useState<string>("ALL");
  const [catalogQuery, setCatalogQuery] = useState("");
  const [rowQuery, setRowQuery] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    apiFetch<ReportCatalogItem[]>("/reports")
      .then(setCatalog)
      .catch((ex) => setErr(ex instanceof Error ? ex.message : "Failed to load report catalog"));
  }, []);

  const buildDateParams = useCallback(() => {
    const p = new URLSearchParams();
    if (startDate) p.set("start_date", startDate);
    if (endDate) p.set("end_date", endDate);
    const s = p.toString();
    return s ? `?${s}` : "";
  }, [startDate, endDate]);

  const loadPreview = useCallback(async () => {
    if (!selectedSlug) return;
    setErr("");
    setLoadingPreview(true);
    try {
      const data = await apiFetch<ReportPreview>(`/reports/${selectedSlug}${buildDateParams()}`);
      setPreview(data);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Failed to load report preview");
    } finally {
      setLoadingPreview(false);
    }
  }, [selectedSlug, buildDateParams]);

  const loadJournal = useCallback(async () => {
    setErr("");
    setLoadingJournal(true);
    try {
      const data = await apiFetch<JournalData>(`/reports/accounting-journal${buildDateParams()}`);
      setJournal(data);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Failed to load accounting journal");
    } finally {
      setLoadingJournal(false);
    }
  }, [buildDateParams]);

  useEffect(() => {
    if (mode === "reports") {
      loadPreview();
    } else {
      loadJournal();
    }
  }, [mode, loadPreview, loadJournal]);

  const applyDatePreset = (preset: "all" | "month" | "30d" | "year") => {
    const today = new Date();
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    if (preset === "all") {
      setStartDate("");
      setEndDate("");
    } else if (preset === "month") {
      const first = new Date(today.getFullYear(), today.getMonth(), 1);
      setStartDate(fmt(first));
      setEndDate(fmt(today));
    } else if (preset === "30d") {
      const ago = new Date(today);
      ago.setDate(today.getDate() - 30);
      setStartDate(fmt(ago));
      setEndDate(fmt(today));
    } else if (preset === "year") {
      const jan1 = new Date(today.getFullYear(), 0, 1);
      setStartDate(fmt(jan1));
      setEndDate(fmt(today));
    }
  };

  const domains = useMemo(() => {
    const set = new Set(catalog.map((c) => c.domain));
    return ["ALL", ...Array.from(set)];
  }, [catalog]);

  const filteredCatalog = useMemo(() => {
    const q = catalogQuery.trim().toLowerCase();
    return catalog.filter((r) => {
      if (domainFilter !== "ALL" && r.domain !== domainFilter) return false;
      if (q && !`${r.id} ${r.title} ${r.domain}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [catalog, domainFilter, catalogQuery]);

  const selectedMeta = useMemo(
    () => catalog.find((c) => c.slug === selectedSlug) ?? null,
    [catalog, selectedSlug]
  );

  const filteredRows = useMemo(() => {
    const rows = preview?.rows ?? [];
    const q = rowQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => r.some((cell) => String(cell).toLowerCase().includes(q)));
  }, [preview, rowQuery]);

  const filteredJournalLines = useMemo(() => {
    const lines = journal?.lines ?? [];
    const q = rowQuery.trim().toLowerCase();
    if (!q) return lines;
    return lines.filter((l) => `${l.date} ${l.source} ${l.account}`.toLowerCase().includes(q));
  }, [journal, rowQuery]);

  const reportPager = usePagination(filteredRows, 10);
  const jPager = usePagination(filteredJournalLines, 10);

  // Automatic summary highlights from numeric columns of the currently loaded report
  const previewHighlights = useMemo(() => {
    if (!preview) return [];
    const out: { label: string; value: string; accent: "emerald" | "blue" | "indigo" | "gold" }[] = [];
    const accents: ("emerald" | "blue" | "gold")[] = ["emerald", "blue", "gold"];
    preview.headers.forEach((h, idx) => {
      if (!isNumericHeader(h) || out.length >= 2) return;
      if (!isUsdHeader(h) && !isKhrHeader(h)) return;
      const sum = filteredRows.reduce((acc, row) => {
        const val = Number(row[idx]);
        return acc + (Number.isFinite(val) ? val : 0);
      }, 0);
      out.push({
        label: tr(h),
        value: isKhrHeader(h) ? formatKHRDirect(sum) : formatUSD(sum),
        accent: accents[out.length % accents.length],
      });
    });
    return out;
  }, [preview, filteredRows, tr]);

  const exportUrl = (fmt: "pdf" | "xlsx") => {
    if (!preview) return "";
    const p = new URLSearchParams({ format: fmt });
    if (startDate) p.set("start_date", startDate);
    if (endDate) p.set("end_date", endDate);
    return `/reports/${preview.slug}/export?${p.toString()}`;
  };

  return (
    <div className="space-y-5">
      <PageHeader
        icon={BarChart3}
        title={t.nav.reports}
        subtitle="Standardized operational, inventory, CRM & dual-currency financial intelligence (PDF & Excel)"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-border bg-card p-0.5 shadow-sm">
              <Button
                size="sm"
                variant={mode === "reports" ? "primary" : "outline"}
                tooltip={tr("Browse all 24 standardized operational & financial reports")}
                className={mode !== "reports" ? "border-transparent shadow-none" : ""}
                onClick={() => {
                  setRowQuery("");
                  setMode("reports");
                }}
              >
                <Table2 className="size-3.5" /> {tr("24 Report Explorer")}
              </Button>
              <Button
                size="sm"
                variant={mode === "journal" ? "primary" : "outline"}
                tooltip={tr("Balanced general ledger entries (Appendix F)")}
                className={mode !== "journal" ? "border-transparent shadow-none" : ""}
                onClick={() => {
                  setRowQuery("");
                  setMode("journal");
                }}
              >
                <BookOpenCheck className="size-3.5" /> {tr("Accounting Journal")}
              </Button>
            </div>
            <Button
              variant="outline"
              tooltip={tr("Refresh active dataset")}
              onClick={() => (mode === "reports" ? loadPreview() : loadJournal())}
            >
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

      {/* Global Date Range & Filter Bar */}
      <Card className="p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <CalendarRange className="size-4 text-primary" /> {tr("Date Range")}:
            </span>
            <Input
              type="date"
              aria-label={tr("Start date")}
              className="w-36 h-8 text-xs"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
            <span className="text-xs text-muted-foreground">→</span>
            <Input
              type="date"
              aria-label={tr("End date")}
              className="w-36 h-8 text-xs"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  ["all", tr("All Time")],
                  ["month", tr("This Month")],
                  ["30d", tr("Last 30d")],
                  ["year", tr("YTD")],
                ] as const
              ).map(([preset, label]) => (
                <Button
                  key={preset}
                  size="sm"
                  variant="ghost"
                  className="h-8 px-2.5 text-xs"
                  onClick={() => applyDatePreset(preset)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="h-8 pl-8 text-xs"
              placeholder={mode === "reports" ? tr("Filter rows in active report...") : tr("Filter journal source or account...")}
              value={rowQuery}
              onChange={(e) => setRowQuery(e.target.value)}
            />
          </div>
        </div>
      </Card>

      {mode === "journal" ? (
        <div className="space-y-5">
          {/* Journal KPI Strip */}
          {journal && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label={tr("Total Debit (USD)")}
                value={formatUSD(journal.total_debit_usd)}
                subvalue={tr("All asset & expense postings")}
                icon={<DollarSign className="size-4" />}
                accent="emerald"
              />
              <StatCard
                label={tr("Total Credit (USD)")}
                value={formatUSD(journal.total_credit_usd)}
                subvalue={tr("All revenue, AR & liability postings")}
                icon={<DollarSign className="size-4" />}
                accent="blue"
              />
              <StatCard
                label={tr("Trial Balance Status")}
                value={journal.balanced ? tr("BALANCED") : tr("IMBALANCE")}
                subvalue={tr("Appendix F double-entry verification")}
                icon={journal.balanced ? <CheckCircle2 className="size-4" /> : <XCircle className="size-4" />}
                accent={journal.balanced ? "success" : "danger"}
              />
              <StatCard
                label={tr("Journal Postings")}
                value={filteredJournalLines.length}
                subvalue={tr("Matching ledger lines")}
                icon={<BookOpenCheck className="size-4" />}
                accent="indigo"
              />
            </div>
          )}

          <Section
            title={tr("Balanced Daily Accounting Journal (Appendix F)")}
            description={tr("Double-entry general ledger postings generated from invoices, payments, deposits & expenses")}
            flush
            actions={
              journal && (
                <Badge tone={journal.balanced ? "emerald" : "rose"} dot>
                  {journal.balanced ? tr("Debit = Credit Balanced") : tr("Out of Balance")}
                </Badge>
              )
            }
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/40 font-semibold uppercase text-muted-foreground">
                    <Th sortKey="date" pager={jPager} className="py-2.5 px-4">{tr("Date")}</Th>
                    <Th sortKey="source" pager={jPager} className="py-2.5 px-4">{tr("Source Doc")}</Th>
                    <Th sortKey="account" pager={jPager} className="py-2.5 px-4">{tr("Ledger Account")}</Th>
                    <Th sortKey="debit" pager={jPager} align="right" className="py-2.5 px-4">{tr("Debit ($)")}</Th>
                    <Th sortKey="credit" pager={jPager} align="right" className="py-2.5 px-4">{tr("Credit ($)")}</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {loadingJournal && (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-muted-foreground">
                        {tr("Loading accounting journal...")}
                      </td>
                    </tr>
                  )}
                  {!loadingJournal &&
                    jPager.pagedItems.map((l, i) => (
                      <tr key={`${l.source}-${l.account}-${i}`} className="hover:bg-muted/35">
                        <td className="py-2.5 px-4 font-mono text-muted-foreground">{l.date}</td>
                        <td className="py-2.5 px-4">
                          <span className="rounded border border-border bg-muted/40 px-2 py-0.5 font-mono font-semibold text-foreground">
                            {l.source}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 font-medium text-foreground">{l.account}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                          {l.debit > 0 ? formatUSD(l.debit) : "—"}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-blue-700 dark:text-blue-400">
                          {l.credit > 0 ? formatUSD(l.credit) : "—"}
                        </td>
                      </tr>
                    ))}
                  {!loadingJournal && jPager.pagedItems.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-muted-foreground">
                        {tr("No journal entries match the current filter.")}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="px-4 pb-4">
              <PaginationBar
                page={jPager.page}
                totalPages={jPager.totalPages}
                totalItems={jPager.totalItems}
                pageSize={jPager.pageSize}
                onPageChange={jPager.setPage}
                onPageSizeChange={jPager.setPageSize}
              />
            </div>
          </Section>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
          {/* Left Panel: Domain-Filtered Report Catalog */}
          <Card className="lg:col-span-4 xl:col-span-3 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-foreground">
                <Filter className="size-3.5 text-primary" /> {tr("Report Library")}
              </span>
              <Badge tone="slate">{filteredCatalog.length} / {catalog.length}</Badge>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-8 pl-8 text-xs"
                placeholder={tr("Search reports (RPT-01...)")}
                value={catalogQuery}
                onChange={(e) => setCatalogQuery(e.target.value)}
              />
            </div>

            <div className="flex flex-wrap gap-1">
              {domains.map((dom) => (
                <button
                  key={dom}
                  type="button"
                  onClick={() => setDomainFilter(dom)}
                  className={cn(
                    "cursor-pointer rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
                    domainFilter === dom
                      ? "border-primary bg-primary text-primary-foreground shadow-sm"
                      : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
                  )}
                >
                  {dom === "ALL" ? tr("All") : tr(dom)}
                </button>
              ))}
            </div>

            <div className="max-h-[560px] space-y-1.5 overflow-y-auto pr-1 scrollbar-thin">
              {filteredCatalog.map((rpt) => {
                const active = selectedSlug === rpt.slug;
                const meta = DOMAIN_META[rpt.domain] ?? { icon: BarChart3, tone: "slate" as const };
                const Icon = meta.icon;
                return (
                  <button
                    key={rpt.slug}
                    type="button"
                    onClick={() => {
                      setRowQuery("");
                      setSelectedSlug(rpt.slug);
                    }}
                    className={cn(
                      "flex w-full cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-left transition-all",
                      active
                        ? "border-primary bg-primary/[0.08] shadow-sm ring-1 ring-primary/20"
                        : "border-border/80 bg-card hover:border-primary/35 hover:bg-muted/40"
                    )}
                  >
                    <span
                      className={cn(
                        "mt-0.5 grid size-7 shrink-0 place-items-center rounded-md border",
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-muted/50 text-muted-foreground"
                      )}
                    >
                      <Icon className="size-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-[10.5px] font-bold text-muted-foreground">{rpt.id}</span>
                        <Badge tone={meta.tone}>{rpt.domain}</Badge>
                      </div>
                      <div className={cn("mt-0.5 text-xs font-semibold leading-snug khmer-safe", active ? "text-primary" : "text-foreground")}>
                        {tr(rpt.title)}
                      </div>
                    </div>
                  </button>
                );
              })}
              {filteredCatalog.length === 0 && (
                <div className="rounded-lg border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                  {tr("No reports match search")}
                </div>
              )}
            </div>
          </Card>

          {/* Right Panel: Active Report Preview & Exports */}
          <div className="lg:col-span-8 xl:col-span-9 space-y-4">
            {/* Dynamic Report Summary Cards */}
            {preview && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <StatCard
                  label={selectedMeta ? `${selectedMeta.id} · ${tr(selectedMeta.domain)}` : tr("Report Rows")}
                  value={filteredRows.length}
                  subvalue={rowQuery ? `${tr("Filtered from")} ${preview.rows.length} ${tr("total")}` : tr("Records in current range")}
                  icon={<Table2 className="size-4" />}
                  accent="indigo"
                />
                {previewHighlights.map((hi, idx) => (
                  <StatCard
                    key={idx}
                    label={hi.label}
                    value={hi.value}
                    subvalue={tr("Computed column total")}
                    icon={<DollarSign className="size-4" />}
                    accent={hi.accent}
                  />
                ))}
              </div>
            )}

            <Section
              title={preview ? `${selectedMeta ? `${selectedMeta.id} — ` : ""}${tr(preview.title)}` : tr("Select a Report")}
              description={
                startDate || endDate
                  ? `${tr("Range")}: ${startDate || "…"} → ${endDate || "…"}`
                  : tr("Showing all recorded periods · click column headers to sort")
              }
              flush
              actions={
                preview &&
                can("reports", "export") && (
                  <div className="flex flex-wrap gap-2">
                    <Tooltip content={tr("Download formatted A4 PDF report")}>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => downloadFile(exportUrl("pdf"), `${preview.slug}.pdf`)}
                      >
                        <FileDown className="size-3.5" /> {t.common.exportPdf}
                      </Button>
                    </Tooltip>
                    <Tooltip content={tr("Download native Excel (.xlsx) workbook")}>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => downloadFile(exportUrl("xlsx"), `${preview.slug}.xlsx`)}
                      >
                        <FileSpreadsheet className="size-3.5" /> {t.common.exportExcel}
                      </Button>
                    </Tooltip>
                  </div>
                )
              }
            >
              {preview && (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 font-semibold uppercase text-muted-foreground">
                          {preview.headers.map((h, hIdx) => (
                            <Th
                              key={h}
                              sortKey={String(hIdx)}
                              pager={reportPager}
                              align={isNumericHeader(h) ? "right" : "left"}
                              className="py-2.5 px-3.5 whitespace-nowrap"
                            >
                              {tr(h)}
                            </Th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {loadingPreview && (
                          <tr>
                            <td colSpan={preview.headers.length} className="py-10 text-center text-muted-foreground">
                              {tr("Generating report dataset...")}
                            </td>
                          </tr>
                        )}
                        {!loadingPreview &&
                          reportPager.pagedItems.map((row, idx) => (
                            <tr key={idx} className="hover:bg-muted/35">
                              {row.map((cell, cIdx) => {
                                const header = preview.headers[cIdx] ?? "";
                                const strVal = String(cell ?? "");
                                const upper = strVal.toUpperCase();

                                if (isStatusHeader(header) || STATUS_VALUES.has(upper)) {
                                  return (
                                    <td key={cIdx} className="py-2.5 px-3.5 whitespace-nowrap">
                                      <Badge tone={statusTone(upper)}>{strVal}</Badge>
                                    </td>
                                  );
                                }
                                if (typeof cell === "number" && isUsdHeader(header)) {
                                  return (
                                    <td
                                      key={cIdx}
                                      className={cn(
                                        "py-2.5 px-3.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap",
                                        cell < 0 ? "text-rose-600 dark:text-rose-400" : "text-foreground"
                                      )}
                                    >
                                      {formatUSD(cell)}
                                    </td>
                                  );
                                }
                                if (typeof cell === "number" && isKhrHeader(header)) {
                                  return (
                                    <td key={cIdx} className="py-2.5 px-3.5 text-right font-mono font-medium tabular-nums whitespace-nowrap text-emerald-700 dark:text-emerald-400">
                                      {formatKHRDirect(cell)}
                                    </td>
                                  );
                                }
                                if (typeof cell === "number" || isNumericHeader(header)) {
                                  return (
                                    <td key={cIdx} className="py-2.5 px-3.5 text-right font-mono tabular-nums whitespace-nowrap">
                                      {typeof cell === "number" ? cell.toLocaleString() : strVal}
                                    </td>
                                  );
                                }
                                return (
                                  <td key={cIdx} className="py-2.5 px-3.5">
                                    {strVal}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        {!loadingPreview && reportPager.pagedItems.length === 0 && (
                          <tr>
                            <td colSpan={preview.headers.length} className="py-10 text-center text-muted-foreground">
                              {tr("No rows match this report and date range.")}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  <div className="px-4 pb-4">
                    <PaginationBar
                      page={reportPager.page}
                      totalPages={reportPager.totalPages}
                      totalItems={reportPager.totalItems}
                      pageSize={reportPager.pageSize}
                      onPageChange={reportPager.setPage}
                      onPageSizeChange={reportPager.setPageSize}
                    />
                  </div>
                </>
              )}
            </Section>
          </div>
        </div>
      )}
    </div>
  );
}
