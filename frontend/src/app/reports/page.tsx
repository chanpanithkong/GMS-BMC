"use client";

import React, { useEffect, useState } from "react";
import { FileDown, FileSpreadsheet } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, downloadFile } from "@/lib/api";
import { Badge, Button, Card, PageHeader, PaginationBar, Th, usePagination } from "@/components/ui";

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

export default function ReportsPage() {
  const { t, tr, can } = useAuth();
  const [catalog, setCatalog] = useState<ReportCatalogItem[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string>("revenue-summary");
  const [preview, setPreview] = useState<ReportPreview | null>(null);
  const [journal, setJournal] = useState<{ total_debit_usd: number; total_credit_usd: number; balanced: boolean; lines: { date: string; source: string; account: string; debit: number; credit: number }[] } | null>(null);
  const [showJournal, setShowJournal] = useState(false);
  const reportPager = usePagination(preview?.rows ?? []);
  const jPager = usePagination(journal?.lines ?? []);

  useEffect(() => {
    apiFetch<ReportCatalogItem[]>("/reports").then(setCatalog);
  }, []);

  useEffect(() => {
    if (!selectedSlug) return;
    apiFetch<ReportPreview>(`/reports/${selectedSlug}`).then(setPreview);
  }, [selectedSlug]);

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.reports}
        subtitle="All 24 standardized operational, inventory, warranty, CRM & dual-currency financial reports (PDF & Excel)"
        action={
          <Button
            variant={showJournal ? "primary" : "outline"}
            onClick={async () => {
              const next = !showJournal;
              setShowJournal(next);
              if (next && !journal) {
                setJournal(await apiFetch("/reports/accounting-journal"));
              }
            }}
          >
            {tr("Accounting Journal")}
          </Button>
        }
      />

      {showJournal && journal && (
        <Card className="p-5 space-y-3 border-primary/25">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-foreground">Balanced Daily Accounting Journal (Appendix F)</h2>
              <p className="text-xs text-muted-foreground">
                Total Debit: ${journal.total_debit_usd.toLocaleString()} · Total Credit: ${journal.total_credit_usd.toLocaleString()} · Balanced:{" "}
                <b>{journal.balanced ? "YES" : "NO"}</b>
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 font-semibold uppercase text-muted-foreground">
                  <Th sortKey="date" pager={jPager} className="py-2 px-3">Date</Th>
                  <Th sortKey="source" pager={jPager} className="py-2 px-3">Source</Th>
                  <Th sortKey="account" pager={jPager} className="py-2 px-3">Account</Th>
                  <Th sortKey="debit" pager={jPager} align="right" className="py-2 px-3">Debit ($)</Th>
                  <Th sortKey="credit" pager={jPager} align="right" className="py-2 px-3">Credit ($)</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {jPager.pagedItems.map((l, i) => (
                  <tr key={i}>
                    <td className="py-2 px-3 font-mono">{l.date}</td>
                    <td className="py-2 px-3 font-mono font-semibold">{l.source}</td>
                    <td className="py-2 px-3">{l.account}</td>
                    <td className="py-2 px-3 text-right font-mono">{l.debit > 0 ? l.debit.toFixed(2) : "-"}</td>
                    <td className="py-2 px-3 text-right font-mono">{l.credit > 0 ? l.credit.toFixed(2) : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar page={jPager.page} totalPages={jPager.totalPages} totalItems={jPager.totalItems} pageSize={jPager.pageSize} onPageChange={jPager.setPage} onPageSizeChange={jPager.setPageSize} />
        </Card>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {catalog.map((rpt) => (
          <button
            key={rpt.slug}
            onClick={() => setSelectedSlug(rpt.slug)}
            className={`rounded-xl border p-3.5 text-left transition ${
              selectedSlug === rpt.slug
                ? "border-primary bg-accent shadow-sm"
                : "border-border bg-card hover:bg-muted/40"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] font-bold text-muted-foreground">{rpt.id}</span>
              <Badge tone="slate">{rpt.domain}</Badge>
            </div>
            <div className="mt-1.5 text-sm font-semibold text-foreground khmer-safe">{tr(rpt.title)}</div>
          </button>
        ))}
      </div>

      {preview && (
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-foreground khmer-safe">{tr(preview.title)}</h2>
            {can("reports", "export") && (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => downloadFile(`/reports/${preview.slug}/export?format=pdf`, `${preview.slug}.pdf`)}>
                  <FileDown className="h-3.5 w-3.5" /> {t.common.exportPdf}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => downloadFile(`/reports/${preview.slug}/export?format=xlsx`, `${preview.slug}.xlsx`)}>
                  <FileSpreadsheet className="h-3.5 w-3.5" /> {t.common.exportExcel}
                </Button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 font-semibold uppercase text-muted-foreground">
                  {preview.headers.map((h, hIdx) => (
                    <Th key={h} sortKey={String(hIdx)} pager={reportPager} className="py-2.5 px-3">{h}</Th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {reportPager.pagedItems.map((row, idx) => (
                  <tr key={idx} className="hover:bg-muted/40">
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="py-2.5 px-3">{String(cell)}</td>
                    ))}
                  </tr>
                ))}
                {preview.rows.length === 0 && (
                  <tr>
                    <td colSpan={preview.headers.length} className="py-8 text-center text-muted-foreground">
                      No rows match this report yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <PaginationBar
            page={reportPager.page}
            totalPages={reportPager.totalPages}
            totalItems={reportPager.totalItems}
            pageSize={reportPager.pageSize}
            onPageChange={reportPager.setPage}
            onPageSizeChange={reportPager.setPageSize}
          />
        </Card>
      )}
    </div>
  );
}
