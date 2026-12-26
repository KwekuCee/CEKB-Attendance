import React from 'react';
import { Button } from '../Button';
import { Card } from './DeveloperPrimitives';

interface DeveloperBillingSettingsCardProps {
  billing: any;
  setBilling: React.Dispatch<React.SetStateAction<any>>;
  act: (payload: Record<string, unknown>, msg: string) => Promise<any>;
}

export const DeveloperBillingSettingsCard: React.FC<DeveloperBillingSettingsCardProps> = ({
  billing,
  setBilling,
  act,
}) => (
  <Card title="Monthly payments (Moolre)">
    <div className="space-y-4 text-sm">
      <label className="flex items-center justify-between gap-3 text-sm cursor-pointer">
        <div>
          <span className="font-semibold block">Monthly payments (Moolre)</span>
          <span className="text-xs text-muted-foreground block">
            Pastors and Admins see payment prompt from the last day of each month.
          </span>
        </div>
        <input
          type="checkbox"
          className="h-4 w-4 accent-primary"
          checked={!!billing.enabled}
          onChange={(e) => setBilling((b: any) => ({ ...b, enabled: e.target.checked }))}
        />
      </label>

      <label className="block space-y-1">
        <span className="text-sm font-semibold">Monthly subscription fee (USD $)</span>
        <div className="relative">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground font-bold text-sm">$</span>
          <input
            type="number"
            min="0"
            step="1"
            value={billing.monthlyFeeUsd ?? 50}
            onChange={(e) => {
              const val = Math.max(0, Number(e.target.value) || 0);
              setBilling((b: any) => ({
                ...b,
                monthlyFeeUsd: val,
                monthlyFee: Math.round(val * 11),
              }));
            }}
            className="w-full rounded-xl border border-input bg-background pl-8 pr-4 py-2 text-sm font-semibold"
          />
        </div>
        <div className="rounded-xl bg-blue-500/10 border border-blue-500/20 p-2.5 text-xs text-blue-700 dark:text-blue-300 font-medium flex items-center justify-between">
          <span>Fixed Rate (1 USD = 11 GHS):</span>
          <strong className="font-mono text-sm">
            ${billing.monthlyFeeUsd ?? 50} × GH₵ 11.00 = GH₵ {Math.round((billing.monthlyFeeUsd ?? 50) * 11)}.00
          </strong>
        </div>
      </label>

      <label className="block space-y-1">
        <span className="text-sm font-semibold">Grace period (days after 1st of month)</span>
        <input
          type="number"
          min="1"
          max="28"
          value={billing.graceDays ?? 5}
          onChange={(e) => setBilling((b: any) => ({ ...b, graceDays: Number(e.target.value) }))}
          className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
        />
        <span className="text-xs text-muted-foreground block">
          After {billing.graceDays ?? 5} days, unpaid church admin dashboards lock into payment screen.
        </span>
      </label>

      <div className="pt-2 border-t border-border space-y-2">
        <div className="flex items-center justify-between">
          <div>
            <span className="font-semibold block text-sm">Payment Mode</span>
            <span className="text-xs text-muted-foreground block">
              {billing.testMode
                ? 'Sandbox Demo: simulates payments without charging real mobile money.'
                : 'Live Mode: real Mobile Money collections via Moolre.'}
            </span>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-xl bg-muted/80 border border-border">
            <button
              type="button"
              onClick={() => setBilling((b: any) => ({ ...b, testMode: false }))}
              className={`px-3 py-1 text-xs font-bold rounded-lg transition-all flex items-center gap-1 ${
                !billing.testMode
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <span className="material-symbols-outlined text-xs">verified</span>
              {!billing.testMode ? 'Live Mode (On)' : 'Live Mode (Off)'}
            </button>
            <button
              type="button"
              onClick={() => setBilling((b: any) => ({ ...b, testMode: true }))}
              className={`px-3 py-1 text-xs font-bold rounded-lg transition-all flex items-center gap-1 ${
                billing.testMode
                  ? 'bg-amber-600 text-white shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <span className="material-symbols-outlined text-xs">science</span>
              {billing.testMode ? 'Sandbox Demo (On)' : 'Sandbox Demo (Off)'}
            </button>
          </div>
        </div>
      </div>

      <div className="pt-2 border-t border-border space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">Exempt Churches (Free Access)</span>
          <span className="text-xs text-muted-foreground">
            {(billing.exemptChurches || []).length} exempt
          </span>
        </div>
        {(billing.exemptChurches || []).length > 0 ? (
          <div className="flex flex-wrap gap-1.5 p-2 rounded-xl bg-muted/40 border border-border max-h-36 overflow-y-auto">
            {(billing.exemptChurches || []).map((chName: string) => (
              <span
                key={chName}
                className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
              >
                <span>{chName}</span>
                <button
                  type="button"
                  onClick={async () => {
                    const updatedList = (billing.exemptChurches || []).filter(
                      (c: string) => c.toLowerCase() !== chName.toLowerCase(),
                    );
                    setBilling((b: any) => ({ ...b, exemptChurches: updatedList }));
                    await act(
                      { op: 'toggleChurchBillingExemption', churchName: chName, exempt: false },
                      `Revoked free access for "${chName}"`,
                    );
                  }}
                  className="hover:bg-emerald-500/30 rounded-full h-4 w-4 inline-flex items-center justify-center text-[11px]"
                  title={`Revoke free access for ${chName}`}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            No churches currently have free access. Toggle directly in the Churches tab.
          </p>
        )}
      </div>

      <div className="rounded-xl bg-muted/60 p-3 text-xs text-muted-foreground space-y-1">
        <p className="font-semibold text-foreground flex items-center gap-1.5">
          <span className="material-symbols-outlined text-sm">vpn_key</span>
          Moolre Secrets Status
        </p>
        <p>
          API credentials are protected via server environment secrets:
          <code className="text-xs font-mono ml-1">MOOLRE_API_KEY</code>,
          <code className="text-xs font-mono ml-1">MOOLRE_API_USER</code>,
          <code className="text-xs font-mono ml-1">MOOLRE_ACCOUNT_NUMBER</code>.
        </p>
      </div>

      <Button
        variant="primary"
        onClick={() => {
          const usd = Number(billing.monthlyFeeUsd ?? 50);
          const ghs = Math.round(usd * 11);
          act(
            {
              op: 'saveBillingSettings',
              settings: {
                ...billing,
                monthlyFeeUsd: usd,
                monthlyFee: ghs,
              },
            },
            'Billing settings saved',
          );
        }}
      >
        Save Billing Settings
      </Button>
    </div>
  </Card>
);
