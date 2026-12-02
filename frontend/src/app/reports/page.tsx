"use client";

import React, { useEffect, useState } from "react";
import { FileDown, FileSpreadsheet } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch, downloadFile } from "@/lib/api";
import { Badge, Button, Card, PageHeader } from "@/components/ui";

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
  const { t, can } = useAuth();
  const [catalog, setCatalog] = useState<ReportCatalogItem[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string>("revenue-summary");
  const [preview, setPreview] = useState<ReportPreview | null>(null);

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
        subtitle="All 14 standardized operational, inventory, CRM & dual-currency financial reports (PDF & Excel)"
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {catalog.map((rpt) => (
          <button
            key={rpt.slug}
            onClick={() => setSelectedSlug(rpt.slug)}
            className={`rounded-xl border p-3.5 text-left transition ${
              selectedSlug === rpt.slug
                ? "border-blue-600 bg-blue-50/70 shadow-xs"
                : "border-slate-200 bg-white hover:bg-slate-50"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] font-bold text-slate-500">{rpt.id}</span>
              <Badge tone="slate">{rpt.domain}</Badge>
            </div>
            <div className="mt-1.5 text-sm font-semibold text-slate-900">{rpt.title}</div>
          </button>
        ))}
      </div>

      {preview && (
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-slate-900">{preview.title}</h2>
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
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold uppercase text-slate-600">
                  {preview.headers.map((h) => (
                    <th key={h} className="py-2.5 px-3">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {preview.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50">
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="py-2.5 px-3">{String(cell)}</td>
                    ))}
                  </tr>
                ))}
                {preview.rows.length === 0 && (
                  <tr>
                    <td colSpan={preview.headers.length} className="py-8 text-center text-slate-400">
                      No rows match this report yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
