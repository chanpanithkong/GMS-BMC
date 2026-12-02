"use client";

import React, { useEffect, useMemo, useState } from "react";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useAuth } from "@/components/auth-provider";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function Card({
  className,
  interactive = false,
  children,
}: {
  className?: string;
  interactive?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      data-slot="card"
      className={cn(
        "rounded-xl border border-border bg-card text-card-foreground shadow-[0_1px_2px_0_rgb(0_0_0/0.04)]",
        interactive && "transition-all hover:-translate-y-px hover:border-primary/30 hover:shadow-md",
        className
      )}
    >
      {children}
    </div>
  );
}

export function StatCard({
  label,
  value,
  subvalue,
  footer,
  icon,
  accent = "emerald",
}: {
  label: string;
  value: React.ReactNode;
  subvalue?: React.ReactNode;
  footer?: React.ReactNode;
  icon: React.ReactNode;
  accent?: "emerald" | "gold" | "info" | "success" | "danger" | "warning" | "blue" | "amber" | "rose" | "indigo";
}) {
  const ringMap: Record<string, string> = {
    emerald: "bg-accent text-primary",
    default: "bg-accent text-primary",
    gold: "bg-gold/15 text-gold-foreground",
    amber: "bg-gold/15 text-gold-foreground",
    info: "bg-info-soft text-info",
    blue: "bg-info-soft text-info",
    indigo: "bg-info-soft text-info",
    success: "bg-success-soft text-success",
    warning: "bg-warning-soft text-warning",
    danger: "bg-danger-soft text-danger",
    rose: "bg-danger-soft text-danger",
  };
  return (
    <Card
      interactive
      className="relative h-full overflow-hidden bg-gradient-to-b from-card to-muted/30 p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-[13px] font-medium text-muted-foreground">{label}</p>
        <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", ringMap[accent] ?? ringMap.emerald)}>
          {icon}
        </span>
      </div>
      <div className="mt-2 text-[1.65rem] font-semibold tracking-tight text-foreground tabular-nums">{value}</div>
      {subvalue && <p className="mt-0.5 text-xs font-medium text-muted-foreground tabular-nums">{subvalue}</p>}
      {footer && <div className="mt-2 border-t border-border/60 pt-2 text-xs text-muted-foreground">{footer}</div>}
    </Card>
  );
}

export function Section({
  title,
  description,
  actions,
  children,
  className,
  flush = false,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  flush?: boolean;
}) {
  return (
    <Card className={cn("overflow-hidden", className)}>
      <div className="flex flex-wrap items-start justify-between gap-2 px-5 pt-4 pb-3">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold tracking-tight text-foreground">{title}</h2>
          {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
        </div>
        {actions}
      </div>
      <div className={cn(flush ? "border-t border-border" : "px-5 pb-5")}>{children}</div>
    </Card>
  );
}

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "outline" | "danger" | "ghost";
  size?: "sm" | "md" | "lg";
}) {
  const variants = {
    primary: "bg-primary text-primary-foreground shadow-xs hover:bg-primary/90",
    secondary: "bg-primary text-primary-foreground shadow-xs hover:bg-primary/90",
    outline: "border border-input bg-card text-foreground shadow-xs hover:bg-accent hover:text-accent-foreground",
    danger: "bg-destructive text-white shadow-xs hover:bg-destructive/90",
    ghost: "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
  };
  const sizes = {
    sm: "h-8 px-3 text-xs",
    md: "h-9 px-3.5 text-sm",
    lg: "min-h-[48px] px-5 text-sm",
  };
  return (
    <button
      className={cn(
        "inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg font-medium transition-all active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50",
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    />
  );
}

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      data-slot="input"
      className={cn(
        "flex h-9 w-full min-w-0 rounded-md border border-input bg-card px-3 py-1 text-sm text-foreground shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 focus-visible:outline-none disabled:opacity-50",
        className
      )}
      {...props}
    />
  );
}

export function Select({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      data-slot="select"
      className={cn(
        "flex h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm text-foreground shadow-xs transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 focus-visible:outline-none disabled:opacity-50",
        className
      )}
      {...props}
    >
      {children}
    </select>
  );
}

export function Badge({
  tone = "slate",
  dot = false,
  className,
  children,
}: {
  tone?: "slate" | "blue" | "emerald" | "amber" | "rose" | "indigo" | "gold";
  dot?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const { tr } = useAuth();
  const tones = {
    slate: "bg-secondary text-secondary-foreground border-border",
    blue: "bg-info-soft text-info border-info/20",
    indigo: "bg-accent text-accent-foreground border-primary/20",
    emerald: "bg-success-soft text-success border-success/20",
    amber: "bg-warning-soft text-warning border-warning/25",
    rose: "bg-danger-soft text-danger border-danger/20",
    gold: "bg-gold/15 text-gold-foreground border-gold/30",
  };
  const dotColors = {
    slate: "bg-muted-foreground",
    blue: "bg-info",
    indigo: "bg-primary",
    emerald: "bg-success",
    amber: "bg-warning",
    rose: "bg-danger",
    gold: "bg-gold",
  };
  const label = typeof children === "string" ? tr(children) : children;
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium whitespace-nowrap khmer-safe",
        tones[tone],
        className
      )}
    >
      {dot && <span className={cn("size-1.5 rounded-full", dotColors[tone])} />}
      {label}
    </span>
  );
}

export function statusTone(status: string): "slate" | "blue" | "emerald" | "amber" | "rose" | "indigo" {
  const s = status.toUpperCase();
  if (["PAID", "DELIVERED", "APPROVED", "COMPLETED", "RECEIVED", "READY_FOR_PICKUP", "PASS", "POSTED"].includes(s)) return "emerald";
  if (["IN_PROGRESS", "CONFIRMED", "CHECKED_IN", "SENT", "CONVERTED"].includes(s)) return "blue";
  if (["WAITING_FOR_PARTS", "PENDING_APPROVAL", "PARTIAL", "PARTIAL_RECEIVED", "ON_HOLD", "QUALITY_INSPECTION", "ATTENTION", "PENDING_SUPERVISOR_APPROVAL"].includes(s)) return "amber";
  if (["CANCELLED", "REJECTED", "OVERDUE", "UNPAID", "NO_SHOW", "FAIL"].includes(s)) return "rose";
  return "slate";
}

export function Modal({
  open,
  onClose,
  title,
  children,
  maxWidth = "max-w-2xl",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  const { tr } = useAuth();
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
      <div className={cn("w-full rounded-xl border border-border bg-card text-card-foreground shadow-lg max-h-[90vh] flex flex-col overflow-hidden", maxWidth)}>
        <div className="flex items-center justify-between border-b border-border bg-muted/40 px-6 py-4">
          <h3 className="text-lg font-semibold khmer-safe">{tr(title)}</h3>
          <button
            onClick={onClose}
            className="grid size-8 place-items-center rounded-md text-muted-foreground opacity-75 transition-opacity hover:bg-muted hover:opacity-100"
          >
            ✕
          </button>
        </div>
        <div className="overflow-y-auto p-6">{children}</div>
      </div>
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  action,
  icon: Icon,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
}) {
  const { tr } = useAuth();
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        {Icon && (
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-primary">
            <Icon className="size-5" />
          </span>
        )}
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight text-foreground khmer-safe">{tr(title)}</h1>
          {subtitle && <p className="mt-1 max-w-3xl text-sm text-muted-foreground khmer-safe">{tr(subtitle)}</p>}
        </div>
      </div>
      {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}

export function usePagination<T>(items: T[], defaultPageSize = 10) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const pagedItems = useMemo(() => {
    const start = (page - 1) * pageSize;
    return items.slice(start, start + pageSize);
  }, [items, page, pageSize]);

  return { page, setPage, pageSize, setPageSize, totalPages, totalItems, pagedItems };
}

export function PaginationBar({
  page,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: {
  page: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (p: number) => void;
  onPageSizeChange?: (s: number) => void;
}) {
  const { tr } = useAuth();
  const start = totalItems === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(totalItems, page * pageSize);

  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-xs text-muted-foreground">
      <span className="tabular-nums khmer-safe">
        <b className="font-semibold text-foreground">{start}–{end}</b> {tr("of")}{" "}
        <b className="font-semibold text-foreground">{totalItems}</b> {tr("records")}
      </span>
      <div className="flex items-center gap-2">
        {onPageSizeChange && (
          <label className="flex items-center gap-1.5 khmer-safe">
            <span>{tr("Rows")}:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                onPageSizeChange(Number(e.target.value));
                onPageChange(1);
              }}
              className="h-7 rounded-md border border-input bg-card px-1.5 text-xs text-foreground"
            >
              {[10, 25, 50].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="tabular-nums khmer-safe">
          {tr("Page")} {page} {tr("of")} {totalPages}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            aria-label="Previous page"
            className="grid size-7 cursor-pointer place-items-center rounded-md border border-input bg-card text-foreground transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-45"
          >
            <ChevronLeft className="size-3.5" />
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            aria-label="Next page"
            className="grid size-7 cursor-pointer place-items-center rounded-md border border-input bg-card text-foreground transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-45"
          >
            <ChevronRight className="size-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
