import React, { useState } from 'react';
import { Button } from '../Button';
import { Card } from './DeveloperPrimitives';

export function RevenueCard({
  data,
  mode = 'real',
  onModeChange,
  onPageChange,
}: {
  data: any;
  mode?: 'real' | 'test';
  onModeChange?: (mode: 'real' | 'test') => void;
  onPageChange?: (page: number) => void;
}) {
  const [, setPage] = useState(1);
  const rev = data || {
    totalCollected: 0,
    thisMonthCollected: 0,
    paidChurchesCount: 0,
    unpaidChurchesCount: 0,
    totalChurches: 0,
    payments: [],
    pagination: { page: 1, limit: 10, total: 0, totalPages: 1 },
  };

  const handlePage = (newPage: number) => {
    setPage(newPage);
    onPageChange?.(newPage);
  };

  const isReal = mode === 'real';

  return (
    <Card
      title={`Monthly subscription revenue (${isReal ? 'Real Finances' : 'Test Finances — Demo'})`}
      subtitle={
        isReal
          ? 'Live real-money Mobile Money collections from church branches (totals only — payer personal details protected)'
          : 'Sandbox demo transactions and simulated payment runs (isolated from live real collections)'
      }
      right={
        <div className="flex items-center gap-1 p-1 rounded-xl bg-muted/80 border border-border">
          <button
            type="button"
            onClick={() => onModeChange?.('real')}
            className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 ${
              isReal
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <span className="material-symbols-outlined text-sm">payments</span>
            <span>Real Finances (Live)</span>
          </button>
          <button
            type="button"
            onClick={() => onModeChange?.('test')}
            className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 ${
              !isReal
                ? 'bg-amber-600 text-white shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <span className="material-symbols-outlined text-sm">science</span>
            <span>Test Finances (Demo)</span>
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        <div className="flex items-center justify-between pb-1">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${
              isReal
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
            }`}
          >
            <span className="material-symbols-outlined text-sm">
              {isReal ? 'verified' : 'bug_report'}
            </span>
            <span>{isReal ? 'Real Finances (Live Mobile Money)' : 'Test Finances (Sandbox Demo Mode)'}</span>
          </span>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-border bg-card/60 p-4">
            <span className="text-xs font-semibold text-muted-foreground block">
              Total {isReal ? 'Collected' : 'Simulated'} (All Time)
            </span>
            <span className={`text-xl sm:text-2xl font-black font-serif mt-1 block ${isReal ? 'text-primary' : 'text-amber-600 dark:text-amber-400'}`}>
              GH₵ {Number(rev.totalCollected || 0).toLocaleString()}
            </span>
          </div>
          <div className="rounded-2xl border border-border bg-card/60 p-4">
            <span className="text-xs font-semibold text-muted-foreground block">
              This Month ({rev.currentPeriodLabel || rev.currentPeriod || 'Current'})
            </span>
            <span className={`text-xl sm:text-2xl font-black font-serif mt-1 block ${isReal ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
              GH₵ {Number(rev.thisMonthCollected || 0).toLocaleString()}
            </span>
          </div>
          <div className="rounded-2xl border border-border bg-card/60 p-4">
            <span className="text-xs font-semibold text-muted-foreground block">Paid Churches</span>
            <span className="text-xl sm:text-2xl font-black font-serif text-blue-600 dark:text-blue-400 mt-1 block">
              {rev.paidChurchesCount || 0}
            </span>
            <span className="text-[11px] text-muted-foreground">For active period</span>
          </div>
          <div className="rounded-2xl border border-border bg-card/60 p-4">
            <span className="text-xs font-semibold text-muted-foreground block">Unpaid Churches</span>
            <span className="text-xl sm:text-2xl font-black font-serif text-amber-600 dark:text-amber-400 mt-1 block">
              {rev.unpaidChurchesCount || 0}
            </span>
            <span className="text-[11px] text-muted-foreground">Out of {rev.totalChurches || 0} branches</span>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-3">
            <h4 className="text-sm font-bold">Recent Payment Transactions</h4>
            <span className="text-xs text-muted-foreground">
              Showing 10 per page · {rev.pagination?.total || 0} total
            </span>
          </div>

          {rev.payments && rev.payments.length > 0 ? (
            <div className="overflow-x-auto rounded-2xl border border-border">
              <table className="w-full text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/60 text-left font-semibold text-muted-foreground">
                    <th className="p-3">Church Branch</th>
                    <th className="p-3">Period</th>
                    <th className="p-3">Amount</th>
                    <th className="p-3">Date</th>
                    <th className="p-3">Mode</th>
                    <th className="p-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rev.payments.map((p: any) => (
                    <tr key={p.id} className="hover:bg-muted/40 transition">
                      <td className="p-3 font-semibold">{p.churchName}</td>
                      <td className="p-3 text-muted-foreground">{p.periodLabel || p.period}</td>
                      <td className="p-3 font-mono font-bold text-primary">GH₵ {Number(p.amount || 0).toFixed(2)}</td>
                      <td className="p-3 text-muted-foreground">{p.createdAt ? new Date(p.createdAt).toLocaleDateString() : '—'}</td>
                      <td className="p-3">
                        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          p.isTest
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                            : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                        }`}>
                          {p.isTest ? 'Demo' : 'Live'}
                        </span>
                      </td>
                      <td className="p-3">
                        <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          p.status === 'paid'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            : p.status === 'pending'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                            : 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
                        }`}>
                          <span className="material-symbols-outlined text-xs">
                            {p.status === 'paid' ? 'check_circle' : p.status === 'pending' ? 'schedule' : 'cancel'}
                          </span>
                          <span className="capitalize">{p.status}</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
              No {isReal ? 'live' : 'test'} subscription payment records yet.
            </div>
          )}

          {rev.pagination && rev.pagination.totalPages > 1 && (
            <div className="flex items-center justify-between pt-3">
              <span className="text-xs text-muted-foreground">
                Page {rev.pagination.page} of {rev.pagination.totalPages}
              </span>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  disabled={rev.pagination.page <= 1}
                  onClick={() => handlePage(rev.pagination.page - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  disabled={rev.pagination.page >= rev.pagination.totalPages}
                  onClick={() => handlePage(rev.pagination.page + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
