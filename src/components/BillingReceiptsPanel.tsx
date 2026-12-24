import React, { useEffect, useState } from 'react';
import {
  fetchChurchBillingHistory,
  type ChurchBillingHistoryResponse,
} from '../lib/supabaseService';
import { Button } from './Button';

interface BillingReceiptsPanelProps {
  churchName: string;
}

interface ReceiptData {
  receiptNumber: string;
  churchName: string;
  periodLabel: string;
  amountGhs: number;
  amountUsd: number;
  method: string;
  paidAt: string;
  status: string;
  isTest?: boolean;
}

export const BillingReceiptsPanel: React.FC<BillingReceiptsPanelProps> = ({ churchName }) => {
  const [data, setData] = useState<ChurchBillingHistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeReceipt, setActiveReceipt] = useState<ReceiptData | null>(null);

  const load = async () => {
    setLoading(true);
    setError('');
    const res = await fetchChurchBillingHistory();
    setLoading(false);
    if (res.success) {
      setData(res);
    } else {
      setError(res.error || 'Could not load billing history.');
    }
  };

  useEffect(() => {
    void load();
  }, [churchName]);

  const billing = data?.billing;
  const subscriptions = data?.subscriptions || [];
  const transactions = data?.transactions || [];

  const statusBadge = () => {
    if (!billing) return null;
    if (billing.exempt) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
          <span className="material-symbols-outlined text-[15px]">verified</span>
          Free Access (Exempt)
        </span>
      );
    }
    if (!billing.enabled) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-600 border border-slate-200">
          Billing Paused
        </span>
      );
    }
    if (billing.locked) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200">
          Payment Overdue
        </span>
      );
    }
    if (billing.due) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
          Payment Due ({billing.periodLabel})
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
        <span className="material-symbols-outlined text-[15px]">check_circle</span>
        Up to Date
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <div className="bg-white/90 backdrop-blur-md border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h3 className="font-headline font-bold text-base text-slate-900">
              Subscription Billing & Payment Receipts
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Official subscription status, payment history, and printable receipts for{' '}
              <strong className="text-slate-700">{data?.churchName || churchName}</strong>.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {statusBadge()}
            <Button variant="secondary" onClick={load} className="text-xs py-1.5 px-3">
              Refresh
            </Button>
          </div>
        </div>

        {loading ? (
          <p className="text-xs text-slate-500 py-8 text-center">Loading billing records...</p>
        ) : error ? (
          <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-xs font-semibold text-rose-700">
            {error}
          </div>
        ) : (
          <>
            {billing && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4">
                  <p className="text-[11px] font-bold uppercase text-slate-400">Monthly Plan Rate</p>
                  <p className="text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
                    ${billing.amountUsd ?? 50}
                    <span className="text-xs font-semibold text-slate-500 ml-1.5">
                      (GH₵ {(billing.amount ?? 550).toFixed(2)})
                    </span>
                  </p>
                </div>
                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4">
                  <p className="text-[11px] font-bold uppercase text-slate-400">Current Cycle</p>
                  <p className="text-xl font-extrabold text-slate-900 mt-1">
                    {billing.periodLabel || 'Current Month'}
                  </p>
                </div>
                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4">
                  <p className="text-[11px] font-bold uppercase text-slate-400">Receipts Issued</p>
                  <p className="text-xl font-extrabold text-emerald-700 mt-1 tabular-nums">
                    {subscriptions.filter((s) => s.status === 'paid').length}
                  </p>
                </div>
              </div>
            )}

            {/* Paid Periods & Receipts */}
            <div className="space-y-2">
              <h4 className="font-bold text-xs uppercase tracking-wider text-slate-500">
                Paid Billing Periods
              </h4>
              {subscriptions.length === 0 ? (
                <p className="text-xs text-slate-500 bg-slate-50 border border-slate-100 rounded-xl p-5 text-center">
                  No subscription receipts recorded for this branch yet.
                </p>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase text-[11px]">
                      <tr>
                        <th className="py-2.5 px-3">Billing Period</th>
                        <th className="py-2.5 px-3">Amount</th>
                        <th className="py-2.5 px-3">Reference</th>
                        <th className="py-2.5 px-3">Date Paid</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3 text-right">Receipt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {subscriptions.map((sub) => (
                        <tr key={sub.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-3 font-bold text-slate-900">{sub.periodLabel}</td>
                          <td className="py-3 px-3 font-semibold text-slate-800 tabular-nums">
                            ${sub.amountUsd} (GH₵ {sub.amount.toFixed(2)})
                          </td>
                          <td className="py-3 px-3 font-mono text-[11px] text-slate-600">
                            {sub.reference}
                          </td>
                          <td className="py-3 px-3 text-slate-600">
                            {sub.paidAt ? new Date(sub.paidAt).toLocaleDateString() : '—'}
                          </td>
                          <td className="py-3 px-3">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-50 text-emerald-700 border border-emerald-200">
                              {sub.status}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right">
                            <Button
                              variant="secondary"
                              onClick={() =>
                                setActiveReceipt({
                                  receiptNumber: sub.reference,
                                  churchName: data?.churchName || churchName,
                                  periodLabel: sub.periodLabel,
                                  amountGhs: sub.amount,
                                  amountUsd: sub.amountUsd,
                                  method: sub.reference.startsWith('MANUAL-')
                                    ? 'Manual / Offline Verified'
                                    : 'Mobile Money (Moolre)',
                                  paidAt: sub.paidAt,
                                  status: sub.status,
                                })
                              }
                              className="text-xs py-1 px-2.5"
                            >
                              View Receipt
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Detailed Transactions */}
            {transactions.length > 0 && (
              <div className="space-y-2 pt-2">
                <h4 className="font-bold text-xs uppercase tracking-wider text-slate-500">
                  Payment Attempt Log
                </h4>
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase text-[11px]">
                      <tr>
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3">Period</th>
                        <th className="py-2.5 px-3">Method</th>
                        <th className="py-2.5 px-3">Amount</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3 text-right">Receipt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {transactions.map((t) => (
                        <tr key={t.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3 text-slate-600">
                            {new Date(t.createdAt).toLocaleString()}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-900">
                            {t.periodLabel}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700">
                            {t.method}
                            {t.isTest && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                Demo
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-semibold tabular-nums">
                            ${t.amountUsd} (GH₵ {t.amount.toFixed(2)})
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                                t.status === 'paid'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : t.status === 'failed'
                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                    : 'bg-amber-50 text-amber-700 border-amber-200'
                              }`}
                            >
                              {t.status}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {t.status === 'paid' ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setActiveReceipt({
                                    receiptNumber: t.reference,
                                    churchName: data?.churchName || churchName,
                                    periodLabel: t.periodLabel,
                                    amountGhs: t.amount,
                                    amountUsd: t.amountUsd,
                                    method: t.method,
                                    paidAt: t.createdAt,
                                    status: t.status,
                                    isTest: t.isTest,
                                  })
                                }
                                className="text-blue-700 hover:underline font-bold cursor-pointer"
                              >
                                Receipt
                              </button>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Printable Official Receipt Modal */}
      {activeReceipt && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setActiveReceipt(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-md w-full p-6 space-y-5"
          >
            <div className="flex items-start justify-between border-b border-slate-100 pb-4">
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-widest text-blue-700">
                  CEKB Group Portal · Official Receipt
                </p>
                <h4 className="font-headline font-extrabold text-xl text-slate-900 mt-1">
                  Subscription Payment Receipt
                </h4>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-extrabold uppercase">
                PAID
              </span>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500 font-semibold">Church Branch</span>
                <strong className="text-slate-900">{activeReceipt.churchName}</strong>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500 font-semibold">Billing Period</span>
                <strong className="text-slate-900">{activeReceipt.periodLabel}</strong>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500 font-semibold">Amount Paid</span>
                <strong className="text-slate-900 font-mono">
                  ${activeReceipt.amountUsd} (GH₵ {activeReceipt.amountGhs.toFixed(2)})
                </strong>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500 font-semibold">Payment Method</span>
                <strong className="text-slate-900">
                  {activeReceipt.method}
                  {activeReceipt.isTest ? ' (Demo)' : ''}
                </strong>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500 font-semibold">Receipt Reference</span>
                <strong className="text-slate-900 font-mono text-[11px]">
                  {activeReceipt.receiptNumber}
                </strong>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-slate-500 font-semibold">Date Paid</span>
                <strong className="text-slate-900">
                  {activeReceipt.paidAt ? new Date(activeReceipt.paidAt).toLocaleString() : '—'}
                </strong>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setActiveReceipt(null)}>
                Close
              </Button>
              <Button variant="primary" onClick={() => window.print()}>
                <span className="material-symbols-outlined text-base">print</span>
                <span>Print Receipt</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
