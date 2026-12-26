import React, { useState } from 'react';
import { Button } from '../Button';

export const fmt = (n: number) => (n ?? 0).toLocaleString();

export const bytes = (b: number) =>
  b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`;

export const when = (d?: string | null) => (d ? new Date(d).toLocaleString() : '—');

export const parseEmailList = (value: string) =>
  Array.from(
    new Set(
      value
        .split(/[\s,;]+/)
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean),
    ),
  );

export function Tile({
  label,
  value,
  hint,
  featured,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  featured?: boolean;
}) {
  return (
    <div
      className={`rounded-3xl border border-border p-5 shadow-sm transition-all ${
        featured ? 'bg-primary text-primary-foreground' : 'bg-card'
      }`}
    >
      <p className={`text-xs uppercase tracking-wider ${featured ? 'opacity-80' : 'text-muted-foreground'}`}>
        {label}
      </p>
      <p className="mt-2 text-3xl font-stat tabular-nums">
        {typeof value === 'number' ? fmt(value) : value}
      </p>
      {hint && <p className={`mt-1 text-xs ${featured ? 'opacity-80' : 'text-muted-foreground'}`}>{hint}</p>}
    </div>
  );
}

export function Card({
  title,
  children,
  right,
  subtitle,
}: {
  title: string;
  children: React.ReactNode;
  right?: React.ReactNode;
  subtitle?: string;
}) {
  return (
    <section className="rounded-3xl border border-border bg-card p-5 md:p-6 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-headline">{title}</h2>
          {subtitle && <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export function Table({ head, rows, empty }: { head: string[]; rows: React.ReactNode[][]; empty: string }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-border">
      <table className="w-full text-sm">
        <thead className="bg-muted text-left">
          <tr>
            {head.map((h) => (
              <th key={h} className="p-3 whitespace-nowrap font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-border hover:bg-muted/30 transition-colors">
              {r.map((c, j) => (
                <td key={j} className="p-3">
                  {c}
                </td>
              ))}
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={head.length} className="p-6 text-center text-muted-foreground">
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export const Badge = ({
  ok,
  variant,
  children,
}: {
  ok?: boolean;
  variant?: 'primary' | 'destructive' | 'warning' | 'neutral';
  children: React.ReactNode;
}) => {
  let cls = 'bg-primary/15 text-primary';
  if (variant === 'destructive' || ok === false) cls = 'bg-destructive/15 text-destructive';
  else if (variant === 'warning') cls = 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
  else if (variant === 'neutral') cls = 'bg-muted text-muted-foreground';
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${cls}`}>{children}</span>;
};

export function PagedTable({
  head,
  empty,
  items,
  pageSize,
  render,
  noun,
}: {
  head: string[];
  empty: string;
  items: any[];
  pageSize: number;
  render: (item: any) => any[];
  noun: string;
}) {
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageItems = items.slice((safePage - 1) * pageSize, safePage * pageSize);
  return (
    <>
      <Table head={head} empty={empty} rows={pageItems.map(render)} />
      {items.length > pageSize && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
          <span>
            Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, items.length)} of {fmt(items.length)} {noun} ({pageSize} per page)
          </span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" disabled={safePage <= 1} onClick={() => setPage(Math.max(1, safePage - 1))}>
              Previous
            </Button>
            <span className="px-2 font-semibold text-foreground tabular-nums">
              Page {safePage} of {totalPages}
            </span>
            <Button variant="secondary" disabled={safePage >= totalPages} onClick={() => setPage(Math.min(totalPages, safePage + 1))}>
              Next
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
