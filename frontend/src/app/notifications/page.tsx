"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCheck, ExternalLink, Send } from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api";
import { Badge, Button, Card, PageHeader, PaginationBar, usePagination } from "@/components/ui";

interface NotificationRow {
  id: string;
  severity: string;
  title: string;
  message: string;
  href: string;
  is_read: boolean;
  created_at: string;
}

interface DeliveryRow {
  id: string;
  event_key: string;
  channel: string;
  recipient: string;
  message_body: string;
  status: string;
  created_at: string;
}

export default function NotificationsPage() {
  const { tr } = useAuth();
  const [tab, setTab] = useState<"inbox" | "deliveries">("inbox");
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const inboxPager = usePagination(items);
  const delPager = usePagination(deliveries);

  const load = useCallback(async () => {
    const [ntf, del] = await Promise.all([
      apiFetch<{ items: NotificationRow[] }>("/notifications"),
      apiFetch<DeliveryRow[]>("/notifications/deliveries"),
    ]);
    setItems(ntf.items || []);
    setDeliveries(del);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const markAllRead = async () => {
    await apiFetch("/notifications/readall", { method: "POST" });
    await load();
  };

  const markRead = async (id: string) => {
    await apiFetch(`/notifications/${id}/read`, { method: "POST" });
    await load();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={tr("Notifications & Delivery Log")}
        subtitle="In-app operational alerts and outbound Telegram / Email / SMS message delivery audit (M18)"
        action={
          <Button variant="outline" onClick={markAllRead}>
            <CheckCheck className="h-4 w-4" /> {tr("Mark all read")}
          </Button>
        }
      />

      <div className="flex gap-2">
        <Button size="sm" variant={tab === "inbox" ? "primary" : "outline"} onClick={() => setTab("inbox")}>
          {tr("In-App Notifications")} ({items.length})
        </Button>
        <Button size="sm" variant={tab === "deliveries" ? "primary" : "outline"} onClick={() => setTab("deliveries")}>
          <Send className="h-3.5 w-3.5" /> {tr("Outbound Deliveries")} ({deliveries.length})
        </Button>
      </div>

      {tab === "inbox" ? (
        <Card className="p-4">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground">
                  <th className="py-3 px-2">Severity</th>
                  <th className="py-3 px-2">Alert</th>
                  <th className="py-3 px-2">Timestamp</th>
                  <th className="py-3 px-2">Status</th>
                  <th className="py-3 px-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {inboxPager.pagedItems.map((n) => (
                  <tr key={n.id} className="hover:bg-muted/40">
                    <td className="py-3 px-2">
                      <Badge tone={n.severity === "CRITICAL" ? "rose" : n.severity === "WARNING" ? "amber" : "blue"}>{n.severity}</Badge>
                    </td>
                    <td className="py-3 px-2">
                      <div className={n.is_read ? "text-foreground" : "font-semibold text-foreground"}>{n.title}</div>
                      <div className="text-xs text-muted-foreground">{n.message}</div>
                    </td>
                    <td className="py-3 px-2 text-xs text-muted-foreground">{new Date(n.created_at).toLocaleString()}</td>
                    <td className="py-3 px-2">
                      <Badge tone={n.is_read ? "slate" : "emerald"}>{n.is_read ? "Read" : "Unread"}</Badge>
                    </td>
                    <td className="py-3 px-2 text-right space-x-1">
                      {!n.is_read && <Button size="sm" variant="ghost" onClick={() => markRead(n.id)}>Mark Read</Button>}
                      <Link href={n.href}><Button size="sm" variant="outline"><ExternalLink className="h-3.5 w-3.5" /> Open</Button></Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar page={inboxPager.page} totalPages={inboxPager.totalPages} totalItems={inboxPager.totalItems} pageSize={inboxPager.pageSize} onPageChange={inboxPager.setPage} onPageSizeChange={inboxPager.setPageSize} />
        </Card>
      ) : (
        <Card className="p-4">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs font-semibold uppercase text-muted-foreground">
                  <th className="py-3 px-2">Timestamp</th>
                  <th className="py-3 px-2">Event</th>
                  <th className="py-3 px-2">Channel</th>
                  <th className="py-3 px-2">Recipient</th>
                  <th className="py-3 px-2">Message</th>
                  <th className="py-3 px-2">Status</th>
                  <th className="py-3 px-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {delPager.pagedItems.map((d) => (
                  <tr key={d.id} className="hover:bg-muted/40">
                    <td className="py-3 px-2 text-xs text-muted-foreground">{new Date(d.created_at).toLocaleString()}</td>
                    <td className="py-3 px-2 font-mono text-xs">{d.event_key}</td>
                    <td className="py-3 px-2"><Badge tone="blue">{d.channel}</Badge></td>
                    <td className="py-3 px-2 font-mono text-xs">{d.recipient}</td>
                    <td className="py-3 px-2 text-xs max-w-md">{d.message_body}</td>
                    <td className="py-3 px-2"><Badge tone="emerald">{d.status}</Badge></td>
                    <td className="py-3 px-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await apiFetch(`/notifications/deliveries/${d.id}/retry`, { method: "POST" });
                          await load();
                        }}
                      >
                        {tr("Retry Dispatch")}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar page={delPager.page} totalPages={delPager.totalPages} totalItems={delPager.totalItems} pageSize={delPager.pageSize} onPageChange={delPager.setPage} onPageSizeChange={delPager.setPageSize} />
        </Card>
      )}
    </div>
  );
}
