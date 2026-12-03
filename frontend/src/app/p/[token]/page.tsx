"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { CheckCircle2, XCircle, Car, Wrench } from "lucide-react";
import { Badge, Button, Card, statusTone } from "@/components/ui";
import { formatUSD } from "@/lib/api";

interface ProgressData {
  garage_name_en: string;
  garage_phone: string;
  wo_number: string;
  status: string;
  license_plate: string;
  vehicle_label: string;
  customer_name: string;
  customer_complaints: string;
  total_usd: number;
  services: { description_en: string; task_status: string; line_total_usd: number }[];
  parts: { description_en: string; requested_qty: number; line_total_usd: number }[];
  timeline: { actor_name: string; event_type: string; message: string; created_at: string }[];
}

export default function PublicProgressPage() {
  const params = useParams<{ token: string }>();
  const [data, setData] = useState<ProgressData | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/work-orders/public/${params.token}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Invalid progress link");
      setData(json.data);
    } catch (ex: unknown) {
      setErr(ex instanceof Error ? ex.message : "Unable to load repair progress");
    }
  }, [params.token]);

  useEffect(() => {
    load();
  }, [load]);

  const sendDecision = async (decision: "APPROVED" | "REJECTED") => {
    if (!data) return;
    setBusy(true);
    await fetch(`/api/v1/work-orders/public/${params.token}/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision, approver_name: data.customer_name }),
    });
    setBusy(false);
    await load();
  };

  if (err) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <Card className="max-w-md p-6 text-center space-y-2">
          <h1 className="text-lg font-semibold text-foreground">Repair Progress Link Unavailable</h1>
          <p className="text-sm text-muted-foreground">{err}</p>
        </Card>
      </div>
    );
  }

  if (!data) {
    return <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">Loading vehicle status...</div>;
  }

  return (
    <div className="min-h-screen bg-background px-4 py-8">
      <div className="mx-auto max-w-2xl space-y-4">
        <Card className="p-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-primary">{data.garage_name_en}</p>
              <h1 className="mt-1 text-xl font-bold text-foreground font-mono">{data.wo_number}</h1>
              <p className="text-xs text-muted-foreground mt-0.5">Tel: {data.garage_phone}</p>
            </div>
            <Badge tone={statusTone(data.status)}>{data.status.replaceAll("_", " ")}</Badge>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg bg-muted/40 p-3 text-sm">
            <Car className="size-4 text-primary" />
            <span className="font-mono font-bold text-primary">{data.license_plate}</span>
            <span>{data.vehicle_label}</span>
            <span className="text-muted-foreground">· {data.customer_name}</span>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            <strong>Reported issue:</strong> {data.customer_complaints}
          </p>
        </Card>

        {["DRAFT", "PENDING_APPROVAL"].includes(data.status) && (
          <Card className="border-primary/25 bg-primary-soft/20 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-foreground">Estimate Approval Needed ({formatUSD(data.total_usd)})</p>
              <p className="text-xs text-muted-foreground">Please review the work items below and approve or decline.</p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => sendDecision("APPROVED")}>
                <CheckCircle2 className="size-4" /> Approve Estimate
              </Button>
              <Button size="sm" variant="danger" disabled={busy} onClick={() => sendDecision("REJECTED")}>
                <XCircle className="size-4" /> Decline
              </Button>
            </div>
          </Card>
        )}

        <Card className="p-5 space-y-3">
          <h2 className="text-sm font-semibold flex items-center gap-2"><Wrench className="size-4 text-primary" /> Services & Parts</h2>
          <div className="divide-y divide-border text-sm">
            {data.services.map((s, idx) => (
              <div key={idx} className="flex justify-between py-2">
                <span>{s.description_en} <Badge tone="slate">{s.task_status}</Badge></span>
                <span className="font-medium">{formatUSD(s.line_total_usd)}</span>
              </div>
            ))}
            {data.parts.map((p, idx) => (
              <div key={idx} className="flex justify-between py-2">
                <span>{p.description_en} (x{p.requested_qty})</span>
                <span className="font-medium">{formatUSD(p.line_total_usd)}</span>
              </div>
            ))}
          </div>
          <div className="flex justify-between border-t border-border pt-2 font-bold text-sm">
            <span>Estimated Total (before VAT)</span>
            <span>{formatUSD(data.total_usd)}</span>
          </div>
        </Card>

        <Card className="p-5 space-y-3">
          <h2 className="text-sm font-semibold">Live Workshop Updates</h2>
          {data.timeline.length === 0 ? (
            <p className="text-xs text-muted-foreground">No updates posted yet.</p>
          ) : (
            <div className="space-y-2.5">
              {data.timeline.map((ev, i) => (
                <div key={i} className="border-l-2 border-primary/40 pl-3 text-xs">
                  <div className="font-semibold text-foreground">{ev.message}</div>
                  <div className="text-muted-foreground">{ev.actor_name} · {new Date(ev.created_at).toLocaleString()}</div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
