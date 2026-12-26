import React, { useState } from 'react';
import { Button } from '../Button';
import { Card } from './DeveloperPrimitives';
import { rawPortal } from '../../lib/rawPortal';

interface CredentialsStatus {
  configured?: boolean;
  hasApiUser?: boolean;
  hasPublicKey?: boolean;
  hasPrivateKey?: boolean;
  hasAccountNumber?: boolean;
  hasWebhookSecret?: boolean;
  hasMnotifyKey?: boolean;
  hasMoolreSmsKey?: boolean;
  hasResendKey?: boolean;
  hasResendFrom?: boolean;
  smsProvider?: 'mnotify' | 'unconfigured';
}

interface DeveloperBillingSettingsCardProps {
  billing: any;
  setBilling: React.Dispatch<React.SetStateAction<any>>;
  act: (payload: Record<string, unknown>, msg: string) => Promise<any>;
  token?: string | null;
  credentialsStatus?: CredentialsStatus | null;
}

export const DeveloperBillingSettingsCard: React.FC<DeveloperBillingSettingsCardProps> = ({
  billing,
  setBilling,
  act,
  token,
  credentialsStatus,
}) => {
  const [testing, setTesting] = useState(false);
  const [testEmail, setTestEmail] = useState('');
  const [testResults, setTestResults] = useState<any>(null);

  const runLiveTests = async () => {
    setTesting(true);
    try {
      const res = await rawPortal(
        {
          action: 'devAction',
          op: 'testIntegrations',
          testEmail: testEmail.trim() || undefined,
        },
        token,
      );
      if (res?.success && res?.results) {
        setTestResults(res.results);
      } else {
        setTestResults({
          error: res?.error?.message || res?.error || 'Could not test integrations.',
        });
      }
    } finally {
      setTesting(false);
    }
  };

  const secretItems: Array<{ label: string; envName: string; configured?: boolean }> = [
    { label: 'Moolre Username', envName: 'MOOLRE_API_USER', configured: credentialsStatus?.hasApiUser },
    { label: 'Moolre Public Key', envName: 'MOOLRE_PUBLIC_KEY', configured: credentialsStatus?.hasPublicKey },
    { label: 'Moolre Private Key', envName: 'MOOLRE_PRIVATE_KEY', configured: credentialsStatus?.hasPrivateKey },
    { label: 'Moolre Account #', envName: 'MOOLRE_ACCOUNT_NUMBER', configured: credentialsStatus?.hasAccountNumber },
    { label: 'Moolre Webhook Secret', envName: 'MOOLRE_WEBHOOK_SECRET', configured: credentialsStatus?.hasWebhookSecret },
    { label: 'mNotify BMS API Key', envName: 'MNOTIFY_API_KEY', configured: credentialsStatus?.hasMnotifyKey },
    { label: 'Resend Email Key', envName: 'RESEND_API_KEY', configured: credentialsStatus?.hasResendKey },
  ];

  return (
    <Card title="Monthly payments (Moolre) & APIs">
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

        <div className="rounded-xl bg-muted/60 border border-border p-3.5 text-xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="font-semibold text-foreground flex items-center gap-1.5">
              <span className="material-symbols-outlined text-sm">vpn_key</span>
              Server Secrets Readiness (Supabase Edge Functions)
            </p>
            {credentialsStatus?.smsProvider && (
              <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-background border border-border text-foreground">
                SMS: {credentialsStatus.smsProvider}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {secretItems.map((item) => (
              <div
                key={item.envName}
                className="flex items-center justify-between gap-2 rounded-lg bg-background/80 border border-border px-2.5 py-1.5"
              >
                <span className="truncate font-mono text-[11px] text-foreground">{item.envName}</span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-md shrink-0 ${
                    item.configured
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {item.configured ? 'Configured' : 'Not set'}
                </span>
              </div>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <input
              type="email"
              value={testEmail}
              onChange={(e) => setTestEmail(e.target.value)}
              placeholder="Optional: email for Resend test message"
              className="flex-1 rounded-xl border border-input bg-background px-3 py-1.5 text-xs"
            />
            <Button
              variant="secondary"
              disabled={testing}
              onClick={() => void runLiveTests()}
              className="text-xs px-3 py-1.5 shrink-0"
            >
              {testing ? 'Testing…' : 'Test Live Connections'}
            </Button>
          </div>

          {testResults && (
            <div className="rounded-lg bg-background border border-border p-2.5 space-y-1.5 text-[11px]">
              {testResults.error ? (
                <p className="text-rose-600 font-semibold">{testResults.error}</p>
              ) : (
                <>
                  {[
                    ['Moolre Collections (Public Key)', testResults.moolreCollections],
                    ['Moolre Account (Private Key)', testResults.moolrePrivate],
                    ['mNotify BMS SMS API', testResults.mnotifySms || testResults.moolreSms],
                    ['Resend Email API', testResults.resendEmail],
                    ...(testResults.testEmail ? [['Resend Test Email', testResults.testEmail]] : []),
                  ].map(([title, item]: any) => (
                    <div key={title} className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-foreground shrink-0">{title}:</span>
                      <span className={`text-right ${item?.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`}>
                        {item?.message}
                      </span>
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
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
};
