import { errorText } from '../utils/errorText';
import React, { useEffect, useMemo, useState, useRef } from 'react';
import { Button } from './Button';
import { PasswordInput } from './PasswordInput';
import { ChurchLogo } from './ChurchLogo';
import { rawPortal } from '../lib/rawPortal';
import { FEATURES, ROLE_LABELS, FEATURE_ROLES, isFeatureOn, type FeatureMatrix } from '../lib/features';
import { deleteChurchFromSupabase } from '../lib/supabaseService';

const DEV_TOKEN_KEY = 'cekb_dev_token';

type Tab =
  | 'overview'
  | 'churches'
  | 'registrations'
  | 'growth'
  | 'messaging'
  | 'sms'
  | 'services'
  | 'storage'
  | 'audit'
  | 'health'
  | 'settings';

const NAV: { group: string; items: { id: Tab; label: string; icon: string }[] }[] = [
  {
    group: 'Oversight',
    items: [
      { id: 'overview', label: 'Overview', icon: 'space_dashboard' },
      { id: 'churches', label: 'Churches & Branches', icon: 'church' },
      { id: 'registrations', label: 'Registrations & Approvals', icon: 'how_to_reg' },
      { id: 'growth', label: 'Growth & Analytics', icon: 'trending_up' },
    ],
  },
  {
    group: 'Communications',
    items: [
      { id: 'messaging', label: 'Live Message Log', icon: 'mark_email_read' },
      { id: 'sms', label: 'SMS Gateway & Templates', icon: 'sms' },
    ],
  },
  {
    group: 'Platform & Operations',
    items: [
      { id: 'services', label: 'Service Programs', icon: 'event' },
      { id: 'storage', label: 'Database & Storage', icon: 'database' },
      { id: 'audit', label: 'Audit Logs', icon: 'receipt_long' },
      { id: 'health', label: 'System Health', icon: 'monitor_heart' },
      { id: 'settings', label: 'Settings & Matrix', icon: 'settings' },
    ],
  },
];

const fmt = (n: number) => (n ?? 0).toLocaleString();
const bytes = (b: number) =>
  b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`;
const when = (d?: string | null) => (d ? new Date(d).toLocaleString() : '—');
const parseEmailList = (value: string) =>
  Array.from(new Set(value.split(/[\s,;]+/).map((email) => email.trim().toLowerCase()).filter(Boolean)));

export default function DeveloperPortal() {
  const [token, setToken] = useState<string | null>(() => sessionStorage.getItem(DEV_TOKEN_KEY));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [stats, setStats] = useState<any>(null);
  const [a, setA] = useState<any>(null);
  const [mnotifyData, setMnotifyData] = useState<any>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [menuOpen, setMenuOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [revenueData, setRevenueData] = useState<any>(null);
  const [billingConfig, setBillingConfig] = useState<any>(null);
  const [financesMode, setFinancesMode] = useState<'real' | 'test'>('real');

  const fetchRevenuePage = async (page = 1, mode: 'real' | 'test' = financesMode) => {
    if (!token) return;
    const r = await rawPortal({ action: 'devAction', op: 'getRevenueSummary', page, mode }, token);
    if (r?.success) setRevenueData(r.data);
  };

  const handleFinancesModeChange = async (newMode: 'real' | 'test') => {
    setFinancesMode(newMode);
    await fetchRevenuePage(1, newMode);
  };

  const load = async (t: string, currentMode: 'real' | 'test' = financesMode) => {
    const [s, an, rev, bill] = await Promise.all([
      rawPortal({ action: 'devStats' }, t),
      rawPortal({ action: 'devAnalytics' }, t),
      rawPortal({ action: 'devAction', op: 'getRevenueSummary', page: 1, mode: currentMode }, t),
      rawPortal({ action: 'devAction', op: 'getBillingSettings' }, t),
    ]);
    if (s?.data) {
      setStats(s.data);
      setA(an?.data || null);
      if (rev?.success) setRevenueData(rev.data);
      if (bill?.success) setBillingConfig(bill.settings);
    } else {
      sessionStorage.removeItem(DEV_TOKEN_KEY);
      setToken(null);
    }
  };

  useEffect(() => {
    if (token) load(token);
  }, [token]);

  const act = async (payload: Record<string, unknown>, msg: string) => {
    if (!token) return;
    const r = await rawPortal({ action: 'devAction', ...payload }, token);
    const text = r?.smsError
      ? `Announcement posted; admin SMS failed: ${r.smsError}`
      : r?.sms
        ? `Announcement posted; SMS accepted for ${r.sms.accepted}, failed ${r.sms.failed}; ${r.sms.creditsUsed} credits used.`
        : r?.success ? msg : r?.error?.message || r?.error || 'Action failed.';
    setNotice(text);
    setTimeout(() => setNotice(''), 3500);
    if (r?.success) {
      load(token);
      if (tab === 'sms') refreshMnotify();
    }
    return r;
  };

  const refreshMnotify = async () => {
    if (!token) return;
    const result = await rawPortal({ action: 'devAction', op: 'senderIdOverview' }, token);
    if (result?.success) setMnotifyData(result);
  };

  useEffect(() => {
    if (token && tab === 'sms') void refreshMnotify();
    if (!token || tab !== 'sms') return;
    const timer = window.setInterval(() => void refreshMnotify(), 30000);
    return () => window.clearInterval(timer);
  }, [token, tab]);

  const sendAdminSms = async (message: string) => {
    if (!token) return null;
    return rawPortal({ action: 'sendAdminSms', message }, token);
  };

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const r = await rawPortal({ action: 'devLogin', username, password }, null);
    setBusy(false);
    if (r?.success && r.token) {
      sessionStorage.setItem(DEV_TOKEN_KEY, r.token);
      setToken(r.token);
      setPassword('');
    } else {
      setError(errorText(r?.error, 'Sign-in failed.'));
    }
  };

  const logout = async () => {
    if (token) await rawPortal({ action: 'logout' }, token);
    sessionStorage.removeItem(DEV_TOKEN_KEY);
    setToken(null);
    setStats(null);
    setA(null);
  };

  if (!token) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-background p-6">
        <form
          onSubmit={login}
          className="w-full max-w-sm rounded-3xl border border-border bg-card p-8 shadow-xl space-y-5"
        >
          <div className="flex items-center gap-3">
            <ChurchLogo />
            <div>
              <p className="text-xs uppercase tracking-widest text-muted-foreground">CEKB Group</p>
              <h1 className="text-2xl font-headline">Developer Sign In</h1>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Administrative console for platform operations, churches management, approvals, SMS, and database maintenance.
          </p>
          <label className="block space-y-1">
            <span className="text-sm font-semibold">Username</span>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              required
              className="w-full rounded-xl border border-input bg-background px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-sm font-semibold">Password</span>
            <PasswordInput
              value={password}
              onChange={(e: any) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
              className="w-full rounded-xl border border-input bg-background px-4 py-3 text-sm"
            />
          </label>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={busy} className="w-full">
            {busy ? 'Signing in…' : 'Sign In to Console'}
          </Button>
        </form>
      </main>
    );
  }

  const title = NAV.flatMap((g) => g.items).find((i) => i.id === tab)?.label;

  return (
    <div className="dashboard-shell dev-shell min-h-screen">
      {menuOpen && (
        <div
          className="sidebar-backdrop fixed inset-0 z-40 md:hidden"
          onClick={() => setMenuOpen(false)}
        />
      )}
      <aside aria-label="Developer navigation" className={`dashboard-sidebar dev-sidebar ${menuOpen ? 'is-open' : ''}`}>
        <div className="dev-brand">
          <ChurchLogo />
          <div>
            <strong>CEKB Console</strong>
            <span className="sidebar-caption">Developer Oversight</span>
          </div>
        </div>
        <nav className="sidebar-navigation flex-1" aria-label="Developer menu">
          {NAV.map((g) => (
            <div key={g.group} className="mb-3">
              <p className="sidebar-caption sidebar-section-label">{g.group}</p>
              {g.items.map((i) => (
                <Button
                  key={i.id}
                  variant="ghost"
                  className="sidebar-menu-item"
                  aria-current={tab === i.id ? 'page' : undefined}
                  onClick={() => {
                    setTab(i.id);
                    setMenuOpen(false);
                  }}
                >
                  <span className="sidebar-menu-icon">
                    <span className="material-symbols-outlined" aria-hidden="true">
                      {i.icon}
                    </span>
                  </span>
                  <span className="sidebar-menu-label">{i.label}</span>
                </Button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-account">
          <div className="sidebar-account-row">
            <span className="sidebar-avatar" aria-hidden="true">D</span>
            <div className="sidebar-account-details">
              <strong>Developer</strong>
              <span>Full Platform Autonomy</span>
            </div>
            <Button
              variant="ghost"
              className="sidebar-signout"
              onClick={logout}
              aria-label="Sign Out"
              title="Sign Out"
            >
              <span className="material-symbols-outlined" aria-hidden="true">logout</span>
            </Button>
          </div>
        </div>
      </aside>

      <main className="dashboard-workspace dev-workspace min-w-0 p-5 md:p-8 space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Button
              variant="secondary"
              className="md:hidden"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Menu"
            >
              <span className="material-symbols-outlined">menu</span>
            </Button>
            <div>
              <p className="text-xs uppercase tracking-widest text-muted-foreground">Developer Console</p>
              <h1 className="text-3xl font-headline">{title}</h1>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {notice && (
              <span className="rounded-full bg-primary/10 text-primary border border-primary/20 px-3 py-1 text-sm animate-pulse">
                {notice}
              </span>
            )}
            <Button variant="secondary" onClick={() => token && load(token)}>
              <span className="material-symbols-outlined mr-1 text-base">refresh</span>
              Refresh
            </Button>
          </div>
        </header>

        {!stats ? (
          <div className="p-12 text-center text-muted-foreground">Loading console metrics…</div>
        ) : !a ? (
          <div className="p-12 text-center text-muted-foreground">
            Analytics are loading or unavailable — click Refresh above.
          </div>
        ) : (
          <>
            {tab === 'overview' && (
              <Overview
                s={stats}
                a={a}
                setTab={setTab}
                revenueData={revenueData}
                financesMode={financesMode}
                onFinancesModeChange={handleFinancesModeChange}
                onPageChange={fetchRevenuePage}
              />
            )}
            {tab === 'churches' && (
              <Churches
                a={a}
                act={act}
                token={token}
                load={load}
                setNotice={setNotice}
                billingConfig={billingConfig}
                setBillingConfig={setBillingConfig}
              />
            )}
            {tab === 'registrations' && <Registrations a={a} act={act} />}
            {tab === 'growth' && <Growth s={stats} a={a} />}
            {tab === 'messaging' && <Messaging a={a} act={act} />}
            {tab === 'sms' && <SmsHub a={a} act={act} sendAdminSms={sendAdminSms} mnotifyData={mnotifyData} refreshMnotify={refreshMnotify} />}
            {tab === 'services' && <ServicesManager a={a} act={act} />}
            {tab === 'storage' && (
              <Storage
                a={a}
                token={token}
                reload={() => token && load(token)}
                notify={(m: string) => {
                  setNotice(m);
                  setTimeout(() => setNotice(''), 4000);
                }}
              />
            )}
            {tab === 'audit' && <Audit a={a} />}
            {tab === 'health' && <Health s={stats} a={a} act={act} />}
            {tab === 'settings' && <Settings a={a} act={act} billingConfig={billingConfig} />}
          </>
        )}
      </main>
    </div>
  );
}

/* ========================================================================== */
/*                               BUILDING BLOCKS                              */
/* ========================================================================== */

function Tile({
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

function Card({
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

function SmoothLine({
  series,
  height = 220,
  format = fmt,
}: {
  series: { name: string; data: { label: string; value: number }[] }[];
  height?: number;
  format?: (n: number) => string;
}) {
  const W = 800,
    H = height,
    P = { l: 40, r: 12, t: 14, b: 26 };
  const n = Math.max(1, ...series.map((s) => s.data.length));
  const max = Math.max(1, ...series.flatMap((s) => s.data.map((d) => d.value)));
  const x = (i: number) => P.l + (n === 1 ? 0 : (i / (n - 1)) * (W - P.l - P.r));
  const y = (v: number) => H - P.b - (v / max) * (H - P.t - P.b);
  const path = (d: { value: number }[]) =>
    d
      .map((p, i) => {
        if (i === 0) return `M${x(0)},${y(p.value)}`;
        const p0 = d[Math.max(0, i - 2)],
          p1 = d[i - 1],
          p2 = p,
          p3 = d[Math.min(d.length - 1, i + 1)];
        const c1x = x(i - 1) + (x(i) - x(Math.max(0, i - 2))) / 6,
          c1y = y(p1.value) + (y(p2.value) - y(p0.value)) / 6;
        const c2x = x(i) - (x(Math.min(d.length - 1, i + 1)) - x(i - 1)) / 6,
          c2y = y(p2.value) - (y(p3.value) - y(p1.value)) / 6;
        return `C${c1x},${Math.min(H - P.b, c1y)} ${c2x},${Math.min(H - P.b, c2y)} ${x(i)},${y(p2.value)}`;
      })
      .join(' ');
  const [hover, setHover] = useState<number | null>(null);
  const colors = ['hsl(var(--primary))', 'hsl(var(--navigation))', 'hsl(var(--muted-foreground))'];
  const labels = series[0]?.data || [];
  const ticks = [0, 0.5, 1].map((f) => Math.round(max * f));
  const peakIdx = labels.reduce((p, d, i) => (d.value > (labels[p]?.value ?? -1) ? i : p), 0);
  return (
    <div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        style={{ height }}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          setHover(
            Math.max(0, Math.min(n - 1, Math.round(((px - P.l) / (W - P.l - P.r)) * (n - 1)))),
          );
        }}
      >
        <defs>
          {series.map((_, k) => (
            <linearGradient key={k} id={`dev-fill-${k}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={colors[k % 3]} stopOpacity="0.28" />
              <stop offset="100%" stopColor={colors[k % 3]} stopOpacity="0" />
            </linearGradient>
          ))}
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} stroke="hsl(var(--border))" strokeDasharray="4 6" />
            <text x={P.l - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="hsl(var(--muted-foreground))">
              {format(t)}
            </text>
          </g>
        ))}
        {series.map((s, k) =>
          s.data.length > 0 && (
            <g key={s.name}>
              {k === 0 && (
                <path
                  d={`${path(s.data)} L${x(s.data.length - 1)},${H - P.b} L${x(0)},${H - P.b} Z`}
                  fill={`url(#dev-fill-${k})`}
                />
              )}
              <path
                d={path(s.data)}
                fill="none"
                stroke={colors[k % 3]}
                strokeWidth={k === 0 ? 3 : 2}
                strokeDasharray={k === 0 ? undefined : '6 5'}
                strokeLinecap="round"
              />
            </g>
          ),
        )}
        {labels[peakIdx]?.value > 0 && (
          <circle
            cx={x(peakIdx)}
            cy={y(labels[peakIdx].value)}
            r="5"
            fill="hsl(var(--primary))"
            stroke="hsl(var(--card))"
            strokeWidth="2"
          />
        )}
        {hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} stroke="hsl(var(--border))" />
            {series.map(
              (s, k) =>
                s.data[hover] && (
                  <circle key={k} cx={x(hover)} cy={y(s.data[hover].value)} r="4" fill={colors[k % 3]} />
                ),
            )}
          </g>
        )}
        {[0, Math.floor((n - 1) / 2), n - 1].map(
          (i) =>
            labels[i] && (
              <text
                key={i}
                x={x(i)}
                y={H - 6}
                textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}
                fontSize="11"
                fill="hsl(var(--muted-foreground))"
              >
                {labels[i].label}
              </text>
            ),
        )}
      </svg>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex gap-3">
          {series.map((s, k) => (
            <span key={s.name} className="flex items-center gap-1">
              <span className="inline-block h-2 w-4 rounded-full" style={{ background: colors[k % 3] }} />
              {s.name}
            </span>
          ))}
        </div>
        <span>
          {hover != null && labels[hover]
            ? `${labels[hover].label}: ${series
                .map((s) => `${s.name} ${format(s.data[hover]?.value ?? 0)}`)
                .join(' · ')}`
            : labels[peakIdx]?.value > 0
            ? `Peak ${format(labels[peakIdx].value)} on ${labels[peakIdx].label}`
            : 'No activity yet'}
        </span>
      </div>
    </div>
  );
}

function Donut({ parts }: { parts: { label: string; value: number }[] }) {
  const total = Math.max(1, parts.reduce((t, p) => t + p.value, 0));
  const colors = [
    'hsl(var(--primary))',
    'hsl(var(--navigation))',
    'hsl(var(--muted-foreground))',
    'hsl(var(--primary) / 0.45)',
    'hsl(var(--border))',
  ];
  let acc = 0;
  return (
    <div className="flex items-center gap-6">
      <svg viewBox="0 0 42 42" className="h-36 w-36 -rotate-90">
        {parts.map((p, i) => {
          const len = (p.value / total) * 100;
          const el = (
            <circle
              key={p.label}
              cx="21"
              cy="21"
              r="15.9"
              fill="none"
              stroke={colors[i % 5]}
              strokeWidth="6"
              strokeDasharray={`${len} ${100 - len}`}
              strokeDashoffset={-acc}
            />
          );
          acc += len;
          return el;
        })}
      </svg>
      <div className="space-y-2 text-sm">
        {parts.map((p, i) => (
          <p key={p.label} className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-full" style={{ background: colors[i % 5] }} />
            <span className="font-semibold">{p.label}</span>
            <span className="text-muted-foreground tabular-nums">
              {fmt(p.value)} · {Math.round((p.value / total) * 100)}%
            </span>
          </p>
        ))}
      </div>
    </div>
  );
}

function HBar({ label, value, max, suffix }: { label: string; value: number; max: number; suffix?: string }) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-sm">
        <span className="font-semibold truncate">{label}</span>
        <span className="tabular-nums text-muted-foreground">{suffix ?? fmt(value)}</span>
      </div>
      <div className="h-2 rounded-full bg-muted">
        <div
          className="h-2 rounded-full bg-primary"
          style={{ width: `${Math.max(2, (value / Math.max(1, max)) * 100)}%` }}
        />
      </div>
    </div>
  );
}

function Table({ head, rows, empty }: { head: string[]; rows: React.ReactNode[][]; empty: string }) {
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

const Badge = ({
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

/* ========================================================================== */
/*                                1. OVERVIEW                                 */
/* ========================================================================== */

function RevenueCard({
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
  const [page, setPage] = useState(1);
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

function Overview({ s, a, setTab, revenueData, financesMode, onFinancesModeChange, onPageChange }: any) {
  const [range, setRange] = useState<30 | 90>(30);
  const series = a.series.slice(-range).map((d: any) => ({ label: d.date.slice(5), value: d.count }));
  const active = a.churches.filter((c: any) => c.active),
    inactive = a.churches.filter((c: any) => !c.active);
  const heavy = [...a.churches].sort((x: any, y: any) => y.rows - x.rows).slice(0, 5);
  const growth = a.growth.slice(-12);
  const pendingCount = a.pendingAccounts || 0;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Tile
          featured
          label="Registered Churches"
          value={a.churches.length}
          hint={`${active.length} active · ${inactive.length} inactive`}
        />
        <Tile label="Total Platform Members" value={s.totals.members} />
        <Tile
          label="Check-ins Recorded"
          value={a.tables.attendance_records}
          hint={`${fmt(s.totals.attendanceToday)} today`}
        />
        <Tile
          label="Messages (30 days)"
          value={a.messaging.total30}
          hint={`${fmt(a.messaging.last24)} in last 24h`}
        />
      </div>

      {pendingCount > 0 && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="material-symbols-outlined text-amber-600 dark:text-amber-400 text-2xl">
              pending_actions
            </span>
            <div>
              <p className="font-semibold text-sm">
                {pendingCount} Registration{pendingCount > 1 ? 's' : ''} Awaiting Approval
              </p>
              <p className="text-xs text-muted-foreground">
                Staff or leader registrations pending email verification. You can configure and approve them instantly.
              </p>
            </div>
          </div>
          <Button variant="primary" onClick={() => setTab('registrations')}>
            Review & Approve Registrations
          </Button>
        </div>
      )}

      {/* Subscription Revenue (Moolre Mobile Money) with Segmented Switcher */}
      <RevenueCard
        data={revenueData}
        mode={financesMode}
        onModeChange={onFinancesModeChange}
        onPageChange={onPageChange}
      />

      <Card
        title="Check-in trend"
        right={
          <div className="flex gap-1">
            {[30, 90].map((r) => (
              <Button
                key={r}
                variant={range === r ? 'primary' : 'secondary'}
                onClick={() => setRange(r as 30 | 90)}
              >
                {r} days
              </Button>
            ))}
          </div>
        }
      >
        <SmoothLine series={[{ name: 'Check-ins', data: series }]} />
      </Card>

      <div className="grid lg:grid-cols-2 gap-6">
        <Card title="Church growth trajectory">
          {growth.length ? (
            <SmoothLine
              height={170}
              series={[{ name: 'New members', data: growth.map((g: any) => ({ label: g.month, value: g.members })) }]}
            />
          ) : (
            <p className="text-sm text-muted-foreground">No growth data yet.</p>
          )}
          <p className="mt-2 text-xs text-muted-foreground">New members per month (last 12 months)</p>
        </Card>

        <Card
          title="Unverified registrations queue"
          right={
            <Button variant="ghost" onClick={() => setTab('registrations')}>
              View all ({pendingCount})
            </Button>
          }
        >
          {pendingCount ? (
            <div className="rounded-xl bg-muted/40 p-4">
              <p className="text-2xl font-semibold tabular-nums">{pendingCount}</p>
              <p className="text-sm text-muted-foreground">accounts are awaiting verification.</p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No registrations need attention.</p>
          )}
        </Card>

        <Card title="Active vs inactive churches (30 days)">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <p className="text-sm font-semibold mb-2">Active ({active.length})</p>
              {active.slice(0, 8).map((c: any) => (
                <p key={c.name} className="text-sm truncate">
                  {c.name}
                </p>
              ))}
            </div>
            <div>
              <p className="text-sm font-semibold mb-2 text-destructive">Inactive ({inactive.length})</p>
              {inactive.slice(0, 8).map((c: any) => (
                <p key={c.name} className="text-sm truncate">
                  {c.name}
                </p>
              ))}
            </div>
          </div>
        </Card>

        <Card title="Storage-heavy churches">
          <div className="space-y-3">
            {heavy.map((c: any) => (
              <HBar
                key={c.name}
                label={c.name}
                value={c.rows}
                max={heavy[0]?.rows}
                suffix={`${fmt(c.rows)} rows · ${bytes(c.estBytes)}`}
              />
            ))}
            {!heavy.length && <p className="text-sm text-muted-foreground">No churches yet.</p>}
          </div>
        </Card>
      </div>

      <Card
        title="Recent outbound messages"
        right={
          <Button variant="ghost" onClick={() => setTab('messaging')}>
            Open message log
          </Button>
        }
      >
        <Table
          head={['Template', 'Count (30 days)']}
          empty="No messages sent yet."
          rows={Object.entries(a.messaging.byTemplate)
            .sort((x: any, y: any) => y[1] - x[1])
            .slice(0, 8)
            .map(([t, n]: any) => [t, fmt(n)])}
        />
      </Card>
    </div>
  );
}

/* ========================================================================== */
/*                     2. CHURCHES & BRANCHES (FULL CRUD)                     */
/* ========================================================================== */

function Churches({ a, act, token, load, setNotice, billingConfig, setBillingConfig }: any) {
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [showCreate, setShowCreate] = useState(false);
  const [editChurch, setEditChurch] = useState<any>(null);
  const [deleteTarget, setDeleteTarget] = useState<any>(null);
  const [assignAdminTarget, setAssignAdminTarget] = useState<any>(null);
  const [selectedAdminEmail, setSelectedAdminEmail] = useState('');
  const [migrateData, setMigrateData] = useState(true);
  const [markPaidTarget, setMarkPaidTarget] = useState<any>(null);
  const [paidPeriod, setPaidPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [paidAmount, setPaidAmount] = useState('550');
  const [paidMethod, setPaidMethod] = useState('Bank Transfer');
  const [paidReference, setPaidReference] = useState('');
  const [paidNote, setPaidNote] = useState('');
  const [busy, setBusy] = useState(false);

  // Form states for Create Church
  const [name, setName] = useState('');
  const [pastor, setPastor] = useState('');
  const [zone, setZone] = useState('Zone 1 (Korle Bu)');
  const [status, setStatus] = useState('Active');
  const [createPastor, setCreatePastor] = useState(false);
  const [pastorEmail, setPastorEmail] = useState('');
  const [pastorPassword, setPastorPassword] = useState('');
  const [pastorPhone, setPastorPhone] = useState('');
  const [selectedAdminEmails, setSelectedAdminEmails] = useState<string[]>([]);
  const [migrateOnCreate, setMigrateOnCreate] = useState(true);

  const list = (a.churches || []).filter((c: any) => {
    const matchQ =
      c.name.toLowerCase().includes(q.toLowerCase()) ||
      (c.pastor && c.pastor.toLowerCase().includes(q.toLowerCase())) ||
      (c.zone && c.zone.toLowerCase().includes(q.toLowerCase()));
    const matchStatus = statusFilter === 'All' || c.status === statusFilter;
    return matchQ && matchStatus;
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    await act(
      {
        op: 'createChurch',
        name: name.trim(),
        pastor_name: pastor.trim(),
        zone,
        status,
        createPastor,
        pastor_email: pastorEmail.trim(),
        pastor_password: pastorPassword.trim(),
        pastor_phone: pastorPhone.trim(),
        linkedAdminEmails: selectedAdminEmails,
        migrateData: migrateOnCreate,
      },
      `Created church "${name.trim()}"${createPastor ? ' with Pastor account' : ''}${selectedAdminEmails.length ? ` and linked ${selectedAdminEmails.length} admin(s)` : ''}`,
    );
    setBusy(false);
    setShowCreate(false);
    setName('');
    setPastor('');
    setCreatePastor(false);
    setPastorEmail('');
    setPastorPhone('');
    setSelectedAdminEmails([]);
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editChurch) return;
    setBusy(true);
    await act(
      {
        op: 'updateChurch',
        id: editChurch.id,
        name: editChurch.name,
        newName: editChurch.name,
        ...(editChurch.pastor ? { pastor_name: editChurch.pastor } : {}),
        zone: editChurch.zone,
        status: editChurch.status,
      },
      `Updated church "${editChurch.name}"`,
    );
    setBusy(false);
    setEditChurch(null);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    const targetName = deleteTarget.name;
    const targetId = deleteTarget.id;
    try {
      const result = await deleteChurchFromSupabase(targetId || targetName, token, 'Developer', targetName);
      if (!result.success) {
        setNotice(`Could not delete "${targetName}": ${result.error || 'The server rejected the request.'}`);
        setTimeout(() => setNotice(''), 5000);
        return;
      }
      setNotice(`Church "${targetName}" and its associated records were deleted.`);
      setTimeout(() => setNotice(''), 3500);
      await load(token);
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const handleAssignAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignAdminTarget || !selectedAdminEmail) return;
    setBusy(true);
    await act(
      {
        op: 'linkAdminToPastor',
        adminEmail: selectedAdminEmail,
        targetChurchName: assignAdminTarget.name,
        migrateData,
      },
      `Assigned admin ${selectedAdminEmail} to "${assignAdminTarget.name}"${migrateData ? ' and migrated church database' : ''}`,
    );
    setBusy(false);
    setAssignAdminTarget(null);
    setSelectedAdminEmail('');
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Tile featured label="Registered churches" value={a.churches.length} />
        <Tile label="Active (30 days)" value={a.churches.filter((c: any) => c.active).length} />
        <Tile label="Inactive (30 days)" value={a.churches.filter((c: any) => !c.active).length} />
        <Tile
          label="Avg members / church"
          value={
            a.churches.length
              ? Math.round(a.churches.reduce((t: number, c: any) => t + c.members, 0) / a.churches.length)
              : 0
          }
        />
      </div>

      <Card
        title="Church directory & branch management"
        subtitle="Full administrative autonomy: add new branches, configure pastors and zones, assign existing admins, delete decommissioned churches with full cascade, and recount membership."
        right={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              onClick={() => act({ op: 'recalculateChurchCounts' }, 'Member counts recalculated')}
              title="Recalculate member totals from database"
            >
              <span className="material-symbols-outlined text-base mr-1">sync</span>
              Sync Counts
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setName('');
                setPastor('');
                setCreatePastor(true);
                setShowCreate(true);
              }}
              title="Create a new pastor account and assign church"
            >
              <span className="material-symbols-outlined text-base mr-1">person_add</span>
              Create Pastor Account
            </Button>
            <Button variant="primary" onClick={() => setShowCreate(true)}>
              <span className="material-symbols-outlined text-base mr-1">add</span>
              Add Church Branch
            </Button>
          </div>
        }
      >
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <input
            placeholder="Search church, pastor, zone…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="flex-1 min-w-[200px] rounded-xl border border-input bg-background px-4 py-2 text-sm"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="All">All Statuses</option>
            <option value="Active">Active only</option>
            <option value="Inactive">Inactive only</option>
            <option value="Suspended">Suspended only</option>
          </select>
        </div>

        <Table
          head={['Church & Zone', 'Staff accounts', 'Status', 'Members', 'Leaders', 'Check-ins (30d)', 'Free Access', 'Actions']}
          empty="No churches match your filter."
          rows={list.map((c: any) => {
            const isExempt = (billingConfig?.exemptChurches || []).some(
              (ex: string) => String(ex || '').trim().toLowerCase() === String(c.name || '').trim().toLowerCase()
            );
            return [
              <div>
                <div className="flex items-center gap-2">
                  <strong className="block">{c.name}</strong>
                  {isExempt && (
                    <span className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                      <span className="material-symbols-outlined text-[12px]">verified</span>
                      Free Access
                    </span>
                  )}
                </div>
                <span className="text-xs text-muted-foreground">{c.zone || 'Zone 1 (Korle Bu)'}</span>
              </div>,
              <span className="tabular-nums">{fmt(c.staff)}</span>,
              <select
                className="rounded-lg border border-input bg-background px-2 py-1 text-xs font-semibold"
                value={c.status}
                onChange={async (e) => {
                  const newStatus = e.target.value;
                  await act(
                    { op: 'setChurchStatus', id: c.id, name: c.name, status: newStatus },
                    `${c.name} status updated to ${newStatus}`,
                  );
                  try {
                    const stored = JSON.parse(localStorage.getItem('cekbu_churches') || '[]');
                    localStorage.setItem(
                      'cekbu_churches',
                      JSON.stringify(
                        stored.map((item: any) =>
                          item.id === c.id || (item.name && item.name.toLowerCase() === c.name.toLowerCase())
                            ? { ...item, status: newStatus }
                            : item
                        )
                      )
                    );
                  } catch {}
                }}
              >
                {['Active', 'Inactive', 'Suspended'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>,
              fmt(c.members),
              fmt(c.leaders),
              fmt(c.checkins30),
              <button
                type="button"
                onClick={async () => {
                  const newExempt = !isExempt;
                  // Optimistic state update
                  setBillingConfig?.((prev: any) => {
                    if (!prev) return prev;
                    let list: string[] = Array.isArray(prev.exemptChurches) ? [...prev.exemptChurches] : [];
                    if (newExempt) {
                      if (!list.some((x: string) => x.toLowerCase() === c.name.toLowerCase())) list.push(c.name);
                    } else {
                      list = list.filter((x: string) => x.toLowerCase() !== c.name.toLowerCase());
                    }
                    return { ...prev, exemptChurches: list };
                  });
                  await act(
                    { op: 'toggleChurchBillingExemption', churchName: c.name, exempt: newExempt },
                    newExempt ? `Free access granted to "${c.name}"` : `Free access revoked for "${c.name}"`
                  );
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold transition-all border ${
                  isExempt
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/25 shadow-sm'
                    : 'bg-muted/60 text-muted-foreground border-border hover:bg-muted hover:text-foreground'
                }`}
                title={isExempt ? 'Click to revoke free access' : 'Click to grant free access'}
              >
                <span className={`material-symbols-outlined text-sm ${isExempt ? 'text-emerald-600 dark:text-emerald-400' : ''}`}>
                  {isExempt ? 'check_circle' : 'toggle_off'}
                </span>
                <span>{isExempt ? 'Active' : 'Inactive'}</span>
              </button>,
              <div className="flex items-center gap-1.5">
                <Button
                  variant="secondary"
                  className="px-2.5 py-1 text-xs text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                  onClick={() => {
                    setMarkPaidTarget(c);
                    setPaidPeriod(new Date().toISOString().slice(0, 7));
                    setPaidAmount(String(billingConfig?.monthlyFee ?? 550));
                    setPaidMethod('Bank Transfer');
                    setPaidReference('');
                    setPaidNote('');
                  }}
                  title="Manually record an offline/cash/bank subscription payment for this church"
                >
                  <span className="material-symbols-outlined text-sm mr-1">payments</span>
                  Mark Paid
                </Button>
                <Button
                  variant="secondary"
                  className="px-2.5 py-1 text-xs"
                  onClick={() => { setAssignAdminTarget(c); setSelectedAdminEmail(''); }}
                  title="Assign existing admin to this church by email"
                >
                  <span className="material-symbols-outlined text-sm mr-1">link</span>
                  Assign Admin
                </Button>
                <Button
                  variant="secondary"
                  className="px-2.5 py-1 text-xs"
                  onClick={() => setEditChurch({ ...c })}
                  title="Edit church details"
                >
                  <span className="material-symbols-outlined text-sm mr-1">edit</span>
                  Edit
                </Button>
                <Button
                  variant="ghost"
                  className="px-2 py-1 text-xs text-destructive hover:bg-destructive/10"
                  onClick={() => setDeleteTarget(c)}
                  title="Permanently delete church with all records"
                >
                  <span className="material-symbols-outlined text-sm">delete</span>
                </Button>
              </div>,
            ];
          })}
        />
      </Card>

      {/* Modal: Manual Mark Paid (Offline / Cash / Bank Payment) */}
      {markPaidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              await act(
                {
                  op: 'manualMarkChurchPaid',
                  churchName: markPaidTarget.name,
                  period: paidPeriod,
                  amount: Number(paidAmount) || 0,
                  method: paidMethod,
                  reference: paidReference.trim() || undefined,
                  note: paidNote.trim() || undefined,
                },
                `Recorded manual payment for "${markPaidTarget.name}" (${paidPeriod})`,
              );
              setBusy(false);
              setMarkPaidTarget(null);
            }}
            className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-headline font-bold">Mark Church Paid</h3>
                <p className="text-xs text-muted-foreground">{markPaidTarget.name}</p>
              </div>
              <Button type="button" variant="ghost" onClick={() => setMarkPaidTarget(null)}>
                ✕
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-semibold">Billing Period *</span>
                <input
                  type="month"
                  required
                  value={paidPeriod}
                  onChange={(e) => setPaidPeriod(e.target.value)}
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold">Amount (GH₵) *</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  required
                  value={paidAmount}
                  onChange={(e) => setPaidAmount(e.target.value)}
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm font-semibold"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Payment Method</span>
              <select
                value={paidMethod}
                onChange={(e) => setPaidMethod(e.target.value)}
                className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Cash">Cash</option>
                <option value="Mobile Money (Offline)">Mobile Money (Offline)</option>
                <option value="Cheque">Cheque</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Receipt / Reference (optional)</span>
              <input
                type="text"
                value={paidReference}
                onChange={(e) => setPaidReference(e.target.value)}
                placeholder="Auto-generated if left blank"
                className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Internal Note (optional)</span>
              <input
                type="text"
                value={paidNote}
                onChange={(e) => setPaidNote(e.target.value)}
                placeholder="e.g. Verified deposit slip from Pastor"
                className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setMarkPaidTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={busy}>
                {busy ? 'Recording...' : 'Confirm Payment'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Create Church */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={handleCreate}
            className="w-full max-w-lg rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xl font-headline">Add Church Branch</h3>
              <Button variant="ghost" onClick={() => setShowCreate(false)}>
                ✕
              </Button>
            </div>
            <label className="block space-y-1">
              <span className="text-sm font-semibold">Church Name *</span>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. CE Korle Bu Branch 3"
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-semibold">Pastor in Charge Name</span>
              <input
                value={pastor}
                onChange={(e) => setPastor(e.target.value)}
                placeholder="e.g. Pastor John Doe"
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-sm font-semibold">Zone</span>
                <input
                  value={zone}
                  onChange={(e) => setZone(e.target.value)}
                  placeholder="e.g. Zone 1 (Korle Bu)"
                  className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-sm font-semibold">Status</span>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
                >
                  <option value="Active">Active</option>
                  <option value="Inactive">Inactive</option>
                  <option value="Suspended">Suspended</option>
                </select>
              </label>
            </div>

            {/* Optional Pastor Login Creation */}
            <div className="rounded-2xl border border-border bg-muted/30 p-4 space-y-3">
              <label className="flex items-center gap-2 cursor-pointer font-semibold text-sm">
                <input
                  type="checkbox"
                  checked={createPastor}
                  onChange={(e) => setCreatePastor(e.target.checked)}
                  className="rounded"
                />
                <span>Create Pastor Login Account for this Church</span>
              </label>
              {createPastor && (
                <div className="space-y-3 pt-2">
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold">Pastor Email *</span>
                      <input
                        required={createPastor}
                        type="email"
                        value={pastorEmail}
                        onChange={(e) => setPastorEmail(e.target.value)}
                        placeholder="pastor@cekorlebu.org"
                        className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold">Password</span>
                      <PasswordInput
                        required={createPastor}
                        value={pastorPassword}
                        onChange={(e: any) => setPastorPassword(e.target.value)}
                        minLength={8}
                        placeholder="At least 8 characters"
                        className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                      />
                    </label>
                  </div>
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold">Pastor Phone</span>
                    <input
                      value={pastorPhone}
                      onChange={(e) => setPastorPhone(e.target.value)}
                      placeholder="+233 24 555 0000"
                      className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                    />
                  </label>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-border bg-muted/30 p-4 space-y-3">
                <label className="block space-y-1">
                  <span className="text-sm font-semibold">Link Existing Admin Accounts (optional)</span>
                  <textarea
                    value={selectedAdminEmails.join(', ')}
                    onChange={(e) => setSelectedAdminEmails(parseEmailList(e.target.value))}
                    placeholder="Enter admin email addresses, separated by commas or new lines"
                    rows={2}
                    className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
                  />
                </label>
                {selectedAdminEmails.length > 0 && (
                  <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={migrateOnCreate}
                      onChange={(e) => setMigrateOnCreate(e.target.checked)}
                    />
                    <span>Migrate members, leaders, and check-ins of selected admins to this church</span>
                  </label>
                )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setShowCreate(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !name.trim()}>
                {busy ? 'Creating…' : 'Create Branch'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Edit Church */}
      {editChurch && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={handleUpdate}
            className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xl font-headline">Edit Church Branch</h3>
              <Button variant="ghost" onClick={() => setEditChurch(null)}>
                ✕
              </Button>
            </div>
            <label className="block space-y-1">
              <span className="text-sm font-semibold">Church Name *</span>
              <input
                required
                value={editChurch.name}
                onChange={(e) => setEditChurch({ ...editChurch, name: e.target.value })}
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-semibold">Pastor in Charge</span>
              <input
                value={editChurch.pastor || ''}
                onChange={(e) => setEditChurch({ ...editChurch, pastor: e.target.value })}
                placeholder="Leave blank to keep the current pastor name"
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-semibold">Zone</span>
              <input
                value={editChurch.zone || ''}
                onChange={(e) => setEditChurch({ ...editChurch, zone: e.target.value })}
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-semibold">Status</span>
              <select
                value={editChurch.status || 'Active'}
                onChange={(e) => setEditChurch({ ...editChurch, status: e.target.value })}
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
              >
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
                <option value="Suspended">Suspended</option>
              </select>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setEditChurch(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !editChurch.name.trim()}>
                {busy ? 'Saving…' : 'Save Changes'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Assign Admin Account to Church / Pastor */}
      {assignAdminTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={handleAssignAdmin}
            className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xl font-headline">Assign Admin to Church</h3>
              <Button variant="ghost" onClick={() => setAssignAdminTarget(null)}>
                ✕
              </Button>
            </div>
            <div className="rounded-xl bg-muted/40 p-3 text-xs space-y-1">
              <p><strong>Target Church:</strong> {assignAdminTarget.name}</p>
              <p><strong>Pastor in Charge:</strong> {assignAdminTarget.pastor || 'Pastor in Charge'}</p>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Administrator Email *</span>
              <input
                required
                type="email"
                value={selectedAdminEmail}
                onChange={(e) => setSelectedAdminEmail(e.target.value)}
                placeholder="admin@example.com"
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
              />
            </label>
            <label className="flex items-start gap-2 text-xs font-semibold cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={migrateData}
                onChange={(e) => setMigrateData(e.target.checked)}
                className="mt-0.5"
              />
              <span>Migrate all church database records (members, leaders, check-ins, cell reports) from this admin to <strong>{assignAdminTarget.name}</strong> so the pastor can see everything immediately.</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setAssignAdminTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !selectedAdminEmail}>
                {busy ? 'Assigning…' : 'Link Admin & Migrate Database'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Delete Church Confirmation (Full Database Cascade) */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-3xl border border-destructive/40 bg-card p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-destructive">
              <span className="material-symbols-outlined text-3xl">warning</span>
              <h3 className="text-xl font-headline">Delete Church Branch</h3>
            </div>
            <p className="text-sm">
              Are you sure you want to permanently delete <strong>{deleteTarget.name}</strong>?
            </p>
            <div className="rounded-xl bg-destructive/10 border border-destructive/20 p-3.5 text-xs text-destructive space-y-1.5">
              <strong className="block font-bold">PERMANENT DATABASE DELETION:</strong>
              <p>
                This action will completely delete this church and ALL associated members ({fmt(deleteTarget.members)}), leaders ({fmt(deleteTarget.leaders)}), attendance check-in records, and weekly cell reports completely from the database.
              </p>
              <p className="font-semibold">
                Once deleted, this church and its records cannot be recovered.
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                className="bg-destructive hover:bg-destructive/90 text-destructive-foreground"
                disabled={busy}
                onClick={handleDelete}
              >
                {busy ? 'Deleting completely…' : 'Yes, Delete Completely'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ========================================================================== */
/*               3. ACCOUNTS, PASTORS & ADMIN ASSIGNMENTS                     */
/* ========================================================================== */

function Registrations({ a, act }: any) {
  const [selected, setSelected] = useState<any>(null); // For configure & approve modal
  const [pwdTarget, setPwdTarget] = useState<any>(null); // For set password modal
  const [newPwd, setNewPwd] = useState('');
  const [busy, setBusy] = useState(false);

  // Modals for Pastor & Admin Linking
  const [showCreatePastor, setShowCreatePastor] = useState(false);
  const [pastorName, setPastorName] = useState('');
  const [pastorEmail, setPastorEmail] = useState('');
  const [pastorPassword, setPastorPassword] = useState('');
  const [pastorPhone, setPastorPhone] = useState('');
  const [pastorChurch, setPastorChurch] = useState('');
  const [pastorZone, setPastorZone] = useState('Zone 1 (Korle Bu)');
  const [pastorLinkedAdmins, setPastorLinkedAdmins] = useState<string[]>([]);
  const [migrateOnPastorCreate, setMigrateOnPastorCreate] = useState(true);

  const [linkTargetChurch, setLinkTargetChurch] = useState('');
  const [linkMigrateData, setLinkMigrateData] = useState(true);

  // Form states for configure modal
  const [cfgName, setCfgName] = useState('');
  const [cfgRole, setCfgRole] = useState('');
  const [cfgChurch, setCfgChurch] = useState('');
  const [cfgEmail, setCfgEmail] = useState('');
  const [cfgPhone, setCfgPhone] = useState('');
  const [lookupEmail, setLookupEmail] = useState('');
  const [linkAdminEmail, setLinkAdminEmail] = useState('');

  const roleCounts = a.roleCounts || {};
  const allAccountsCount = Object.values(roleCounts).reduce<number>((total, count) => total + Number(count || 0), 0);
  const pastorCount = Number(roleCounts['Church Pastor'] || 0);
  const adminCount = Number(roleCounts['Church Admin'] || 0) + Number(roleCounts.Usher || 0);
  const pendingAccounts = Number(a.pendingAccounts || 0);

  const openConfigure = async () => {
    const email = lookupEmail.trim().toLowerCase();
    if (!email) return;
    setBusy(true);
    const result = await act({ op: 'getRegistration', email }, 'Loaded account details');
    setBusy(false);
    if (!result?.account) return;
    setSelected(result.account);
    setCfgName(result.account.fullName);
    setCfgRole(result.account.role);
    setCfgChurch(result.account.church);
    setCfgEmail(result.account.email);
    setCfgPhone(result.account.phone);
  };

  const handleSaveAndApprove = async (approveNow: boolean) => {
    if (!selected) return;
    setBusy(true);
    await act(
      {
        op: 'updateRegistration',
        id: selected.id,
        email: cfgEmail.trim(),
        fullName: cfgName,
        role: cfgRole,
        church: cfgChurch,
        phone: cfgPhone,
        verified: approveNow,
      },
      approveNow ? `Approved & activated account for ${cfgName || cfgEmail}` : `Saved configuration for ${cfgName || cfgEmail}`,
    );
    setBusy(false);
    setSelected(null);
  };

  const handleSetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pwdTarget || !newPwd.trim()) return;
    setBusy(true);
    await act(
      {
        op: 'setPasswordRegistration',
        email: pwdTarget.email,
        password: newPwd.trim(),
      },
      `Assigned password and activated account for ${pwdTarget.email}`,
    );
    setBusy(false);
    setPwdTarget(null);
    setNewPwd('');
  };

  const handleCreatePastor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pastorName.trim() || !pastorEmail.trim() || !pastorChurch.trim()) return;
    setBusy(true);
    await act(
      {
        op: 'createPastorAccount',
        fullName: pastorName.trim(),
        email: pastorEmail.trim(),
        password: pastorPassword.trim(),
        phone: pastorPhone.trim(),
        churchName: pastorChurch.trim(),
        zone: pastorZone.trim(),
        linkedAdminEmails: pastorLinkedAdmins,
        migrateData: migrateOnPastorCreate,
      },
      `Created Pastor account for "${pastorName.trim()}" at "${pastorChurch.trim()}"${pastorLinkedAdmins.length ? ` and linked ${pastorLinkedAdmins.length} admin(s)` : ''}`,
    );
    setBusy(false);
    setShowCreatePastor(false);
    setPastorName('');
    setPastorEmail('');
    setPastorChurch('');
    setPastorLinkedAdmins([]);
  };

  const handleLinkAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkAdminEmail.trim() || !linkTargetChurch) return;
    setBusy(true);
    await act(
      {
        op: 'linkAdminToPastor',
        adminEmail: linkAdminEmail.trim(),
        targetChurchName: linkTargetChurch,
        migrateData: linkMigrateData,
      },
      `Linked admin "${linkAdminEmail.trim()}" to "${linkTargetChurch}" and migrated database`,
    );
    setBusy(false);
    setLinkAdminEmail('');
    setLinkTargetChurch('');
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Tile
          featured
          label="All Accounts"
          value={allAccountsCount}
          hint={`${pastorCount} Pastors · ${adminCount} Admins/Staff`}
        />
        <Tile
          label="Church Pastors"
          value={pastorCount}
          hint="Pastoral head accounts"
        />
        <Tile
          label="Church Admins & Ushers"
          value={adminCount}
          hint="Branch operators & scanners"
        />
        <Tile
          label="Pending Verification"
          value={pendingAccounts}
          hint="Awaiting manual activation"
        />
      </div>

      <Card
        title="Accounts, pastors & administrator assignments"
        subtitle="Create pastor accounts, assign registered administrators to pastors, migrate church records, set passwords, and manage platform roles."
        right={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={() => setShowCreatePastor(true)}>
              <span className="material-symbols-outlined text-base mr-1">person_add</span>
              Create Pastor Account
            </Button>
          </div>
        }
      >
        <p className="mb-4 rounded-xl bg-muted/40 p-3 text-sm text-muted-foreground">
          For privacy, this dashboard shows account totals only. To administer an account, enter its email directly; account details are never listed or returned by analytics.
        </p>
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-3 rounded-2xl border border-border p-4">
            <h3 className="font-semibold">Manage an account</h3>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Account email</span>
              <input
                type="email"
                value={lookupEmail}
                onChange={(e) => setLookupEmail(e.target.value)}
                placeholder="account@example.com"
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" disabled={busy || !lookupEmail.includes('@')} onClick={() => void openConfigure()}>
                {busy ? 'Loading…' : 'Configure'}
              </Button>
              <Button
                variant="secondary"
                disabled={!lookupEmail.includes('@')}
                onClick={() => act({ op: 'approveRegistration', email: lookupEmail.trim() }, `Approved ${lookupEmail.trim()}`)}
              >
                Approve
              </Button>
              <Button
                variant="secondary"
                disabled={!lookupEmail.includes('@')}
                onClick={() => setPwdTarget({ email: lookupEmail.trim() })}
              >
                Set Password
              </Button>
              <Button
                variant="ghost"
                disabled={!lookupEmail.includes('@')}
                className="text-destructive"
                onClick={() => {
                  if (window.confirm(`Permanently delete the account ${lookupEmail.trim()}?`)) {
                    act({ op: 'deleteRegistration', email: lookupEmail.trim() }, `Deleted account for ${lookupEmail.trim()}`);
                  }
                }}
              >
                Delete
              </Button>
            </div>
          </div>
          <form
            className="space-y-3 rounded-2xl border border-border p-4"
            onSubmit={(e) => { e.preventDefault(); void handleLinkAdmin(e); }}
          >
            <h3 className="font-semibold">Assign an administrator to a church</h3>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Admin email</span>
              <input
                required
                type="email"
                value={linkAdminEmail}
                onChange={(e) => setLinkAdminEmail(e.target.value)}
                placeholder="admin@example.com"
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Church</span>
              <select
                required
                value={linkTargetChurch}
                onChange={(e) => setLinkTargetChurch(e.target.value)}
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
              >
                <option value="">Choose church</option>
                {(a.churches || []).map((church: any) => <option key={church.id} value={church.name}>{church.name}</option>)}
              </select>
            </label>
            <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" checked={linkMigrateData} onChange={(e) => setLinkMigrateData(e.target.checked)} />
              <span>Migrate existing church records to the selected church</span>
            </label>
            <Button type="submit" disabled={busy || !linkAdminEmail.includes('@') || !linkTargetChurch}>Assign Account</Button>
          </form>
        </div>
      </Card>

      {/* Modal: Create Pastor Account */}
      {showCreatePastor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={handleCreatePastor}
            className="w-full max-w-lg rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xl font-headline">Create Pastor Account</h3>
              <Button variant="ghost" onClick={() => setShowCreatePastor(false)}>
                ✕
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Create a church pastor account, assign their church, and link already registered admin accounts so the pastor can view the entire church database.
            </p>
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-xs font-semibold">Pastor Full Name *</span>
                <input
                  required
                  value={pastorName}
                  onChange={(e) => setPastorName(e.target.value)}
                  placeholder="e.g. Pastor Emmanuel Antwi"
                  className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold">Pastor Email *</span>
                  <input
                    required
                    type="email"
                    value={pastorEmail}
                    onChange={(e) => setPastorEmail(e.target.value)}
                    placeholder="pastor@cekorlebu.org"
                    className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold">Password</span>
                  <PasswordInput
                    required
                    value={pastorPassword}
                    onChange={(e: any) => setPastorPassword(e.target.value)}
                    minLength={8}
                    placeholder="At least 8 characters"
                    className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold">Phone</span>
                  <input
                    value={pastorPhone}
                    onChange={(e) => setPastorPhone(e.target.value)}
                    placeholder="+233 24 555 0000"
                    className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold">Zone</span>
                  <input
                    value={pastorZone}
                    onChange={(e) => setPastorZone(e.target.value)}
                    placeholder="Zone 1 (Korle Bu)"
                    className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-xs font-semibold">Assigned Church Branch *</span>
                <div className="flex gap-2">
                  <select
                    value={pastorChurch}
                    onChange={(e) => setPastorChurch(e.target.value)}
                    className="flex-1 rounded-xl border border-input bg-background px-4 py-2 text-sm"
                  >
                    <option value="">-- Select Existing Branch --</option>
                    {(a.churches || []).map((c: any) => (
                      <option key={c.name} value={c.name}>
                        {c.name} ({c.members || 0} members)
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  placeholder="Or type a new church name to create it automatically"
                  value={pastorChurch}
                  onChange={(e) => setPastorChurch(e.target.value)}
                  className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm mt-1"
                />
              </label>

              <div className="rounded-2xl border border-border bg-muted/30 p-3.5 space-y-2">
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold">Existing admin emails to assign (optional)</span>
                    <textarea
                      value={pastorLinkedAdmins.join(', ')}
                      onChange={(e) => setPastorLinkedAdmins(parseEmailList(e.target.value))}
                      placeholder="admin@example.com, another@example.com"
                      rows={2}
                      className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
                    />
                  </label>
                  {pastorLinkedAdmins.length > 0 && (
                    <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={migrateOnPastorCreate}
                        onChange={(e) => setMigrateOnPastorCreate(e.target.checked)}
                      />
                      <span>Migrate all church database records of linked admins to this church</span>
                    </label>
                  )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setShowCreatePastor(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !pastorName.trim() || !pastorEmail.trim() || !pastorChurch.trim()}>
                {busy ? 'Creating Pastor…' : 'Create Pastor & Link Admins'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Configure & Approve */}
      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-lg rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xl font-headline">Configure Registration & Approve</h3>
              <Button variant="ghost" onClick={() => setSelected(null)}>
                ✕
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Adjust account details, update assigned church branch, and immediately activate their access.
            </p>
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-xs font-semibold">Full Name</span>
                <input
                  value={cfgName}
                  onChange={(e) => setCfgName(e.target.value)}
                  className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold">Role</span>
                  <select
                    value={cfgRole}
                    onChange={(e) => setCfgRole(e.target.value)}
                    className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
                  >
                    <option value="Church Pastor">Church Pastor</option>
                    <option value="Church Admin">Church Admin</option>
                    <option value="Leader">Leader</option>
                    <option value="Usher">Usher</option>
                    <option value="Superadmin">Superadmin</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold">Assigned Church</span>
                  <select
                    value={cfgChurch}
                    onChange={(e) => setCfgChurch(e.target.value)}
                    className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
                  >
                    <option value="">-- Choose Branch --</option>
                    {a.churches.map((c: any) => (
                      <option key={c.name} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold">Email</span>
                  <input
                    value={cfgEmail}
                    onChange={(e) => setCfgEmail(e.target.value)}
                    className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold">Phone</span>
                  <input
                    value={cfgPhone}
                    onChange={(e) => setCfgPhone(e.target.value)}
                    className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
                  />
                </label>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border">
              <Button variant="secondary" onClick={() => setSelected(null)}>
                Cancel
              </Button>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => handleSaveAndApprove(false)}
                >
                  Save (Keep Pending)
                </Button>
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => handleSaveAndApprove(true)}
                >
                  <span className="material-symbols-outlined text-base mr-1">check_circle</span>
                  Approve & Activate Now
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Set Password */}
      {pwdTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={handleSetPassword}
            className="w-full max-w-sm rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xl font-headline">Set Initial Password</h3>
              <Button variant="ghost" onClick={() => setPwdTarget(null)}>
                ✕
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Directly assign a password for <strong>{pwdTarget.email}</strong> and mark their account verified so they can log in immediately.
            </p>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">New Password</span>
              <PasswordInput
                value={newPwd}
                onChange={(e: any) => setNewPwd(e.target.value)}
                required
                minLength={8}
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setPwdTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !newPwd.trim()}>
                {busy ? 'Setting…' : 'Set & Activate'}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/* ========================================================================== */
/*                             4. GROWTH & USAGE                              */
/* ========================================================================== */

function Growth({ s, a }: any) {
  const now = new Date();
  const m = now.toISOString().slice(0, 7);
  const newThisMonth = a.churches.filter((c: any) => String(c.createdAt).startsWith(m)).length;
  const users = Object.values(a.roleCounts as Record<string, number>).reduce((t, n) => t + n, 0);
  const active = a.churches.filter((c: any) => c.active).length;
  const ratio = (x: number, y: number) => (y ? (x / y).toFixed(1) : '0');

  const growthByMonth = new Map<string, { churches: number; members: number }>();
  for (const g of a.growth || []) {
    growthByMonth.set(String(g.month), { churches: Number(g.churches || 0), members: Number(g.members || 0) });
  }
  const months12 = Array.from({ length: 12 }, (_, idx) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (11 - idx), 1));
    const key = d.toISOString().slice(0, 7);
    const item = growthByMonth.get(key) || { churches: 0, members: 0 };
    return { month: key, label: key.slice(2), churches: item.churches, members: item.members };
  });
  let cumChurches = 0;
  let cumMembers = 0;
  const cumulativeMonths = months12.map((pt) => {
    cumChurches += pt.churches;
    cumMembers += pt.members;
    return { ...pt, cumChurches, cumMembers };
  });

  const dailyCheckins = (a.series || []).map((d: any) => ({
    label: String(d.date || '').slice(5),
    value: Number(d.count || 0),
  }));
  const rolling7Checkins = dailyCheckins.map((pt: any, idx: number, arr: any[]) => {
    const win = arr.slice(Math.max(0, idx - 6), idx + 1);
    const avg = win.reduce((sum: number, x: any) => sum + x.value, 0) / Math.max(1, win.length);
    return { label: pt.label, value: Math.round(avg * 10) / 10 };
  });

  const roleParts = Object.entries(a.roleCounts as Record<string, number>).map(([r, n]) => ({
    label: ROLE_LABELS[r] || r,
    value: Number(n || 0),
  }));

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Tile featured label="Churches" value={a.churches.length} />
        <Tile label="New churches this month" value={newThisMonth} />
        <Tile
          label="Active churches"
          value={active}
          hint={`${a.churches.length ? Math.round((active / a.churches.length) * 100) : 0}% activation`}
        />
        <Tile label="Accounts on platform" value={users} />
        <Tile label="Members per leader" value={ratio(s.totals.members, s.totals.leaders)} />
        <Tile label="Members per church" value={ratio(s.totals.members, a.churches.length)} />
        <Tile label="Accounts per church" value={ratio(users, a.churches.length)} />
        <Tile
          label="Check-ins per member (90d)"
          value={ratio(a.series.reduce((t: number, d: any) => t + d.count, 0), s.totals.members)}
        />
      </div>

      <Card title="Check-in usage & 7-day moving average (90 days)">
        <SmoothLine
          height={210}
          series={[
            { name: 'Daily check-ins', data: dailyCheckins },
            { name: '7-day average', data: rolling7Checkins },
          ]}
        />
      </Card>

      <div className="grid lg:grid-cols-2 gap-6">
        <Card title="New churches per month">
          <SmoothLine
            height={190}
            series={[
              { name: 'New churches', data: cumulativeMonths.map((g) => ({ label: g.label, value: g.churches })) },
              { name: 'Cumulative (12m)', data: cumulativeMonths.map((g) => ({ label: g.label, value: g.cumChurches })) },
            ]}
          />
        </Card>
        <Card title="New members per month">
          <SmoothLine
            height={190}
            series={[
              { name: 'New members', data: cumulativeMonths.map((g) => ({ label: g.label, value: g.members })) },
              { name: 'Cumulative (12m)', data: cumulativeMonths.map((g) => ({ label: g.label, value: g.cumMembers })) },
            ]}
          />
        </Card>
        <Card title="Accounts by role">
          {roleParts.length ? <Donut parts={roleParts} /> : <p className="text-sm text-muted-foreground">No accounts yet.</p>}
        </Card>
        <Card title="Most engaged churches (30d check-ins)">
          <div className="space-y-3">
            {[...a.churches]
              .sort((x: any, y: any) => y.checkins30 - x.checkins30)
              .slice(0, 6)
              .map((c: any, _i: number, arr: any[]) => (
                <HBar key={c.name} label={c.name} value={c.checkins30} max={arr[0]?.checkins30 || 1} />
              ))}
            {!a.churches.length && <p className="text-sm text-muted-foreground">No churches yet.</p>}
          </div>
        </Card>
      </div>
    </div>
  );
}

/* ========================================================================== */
/*                      5. MESSAGING (LIVE MESSAGE LOG)                       */
/* ========================================================================== */

function Messaging({ a, act }: any) {
  const m = a.messaging || {};
  const rate = m.total30 ? Math.round((m.sent30 / m.total30) * 100) : 100;
  const [q, setQ] = useState('');
  const [channelFilter, setChannelFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [alsoEmail, setAlsoEmail] = useState(true);
  const [alsoSms, setAlsoSms] = useState(false);
  const [inspectedMessage, setInspectedMessage] = useState<any>(null);

  const rawMessages = a.recentMessages || [];
  const filteredMessages = rawMessages.filter((msg: any) => {
    const isSms = msg.template?.includes('sms') || msg.channel === 'sms';
    const msgChannel = isSms ? 'SMS' : 'Email';
    const matchChannel = channelFilter === 'All' || msgChannel === channelFilter;
    const matchStatus = statusFilter === 'All' || msg.status?.toLowerCase() === statusFilter.toLowerCase();
    const matchQ =
      (msg.recipient && msg.recipient.toLowerCase().includes(q.toLowerCase())) ||
      (msg.template && msg.template.toLowerCase().includes(q.toLowerCase())) ||
      (msg.error && msg.error.toLowerCase().includes(q.toLowerCase()));
    return matchChannel && matchStatus && matchQ;
  });

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Tile featured label="Delivery success" value={`${rate}%`} hint="last 30 days" />
        <Tile label="24-hour velocity" value={m.last24} hint="messages dispatched" />
        <Tile label="Email Volume" value={m.total30} />
        <Tile label="SMS Volume" value={m.sms30 || 0} />
      </div>

      <Card
        title="Live message stream & communications log"
        subtitle="Inspect all outbound messages passing through the platform (verification emails, check-in confirmations, alerts, broadcasts, and test dispatches)."
      >
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <input
            placeholder="Search by recipient, template, error…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="flex-1 min-w-[200px] rounded-xl border border-input bg-background px-4 py-2 text-sm"
          />
          <select
            value={channelFilter}
            onChange={(e) => setChannelFilter(e.target.value)}
            className="rounded-xl border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="All">All Channels</option>
            <option value="Email">Email only</option>
            <option value="SMS">SMS only</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="All">All Statuses</option>
            <option value="sent">Sent / Delivered</option>
            <option value="pending">Pending Queue</option>
            <option value="failed">Failed only</option>
          </select>
        </div>

        <PagedTable
          key={`${q}|${channelFilter}|${statusFilter}`}
          head={['Timestamp', 'Channel', 'Template / Purpose', 'Recipient', 'Status', 'Church', 'Inspect']}
          empty="No messages match your criteria."
          items={filteredMessages}
          pageSize={10}
          noun="messages"
          render={(msg: any) => {
            const isSms = msg.template?.includes('sms') || msg.channel === 'sms';
            const ok = msg.status === 'sent' || msg.status === 'delivered';
            return [
              when(msg.at),
              <Badge variant={isSms ? 'warning' : 'primary'}>{isSms ? 'SMS' : 'EMAIL'}</Badge>,
              <strong>{msg.template}</strong>,
              msg.recipient,
              <Badge ok={ok}>{msg.status}</Badge>,
              msg.church || 'All Churches',
              <Button
                variant="secondary"
                className="px-2.5 py-1 text-xs"
                onClick={() => setInspectedMessage(msg)}
              >
                Inspect
              </Button>,
            ];
          }}
        />
      </Card>

      <div className="grid lg:grid-cols-2 gap-6">
        <Card title="Broadcast announcement composer">
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Dispatch high-priority announcements to all churches, pastors, and admins.
            </p>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Title, e.g. Upcoming Global Communion Service"
              className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
            />
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={4}
              placeholder="Announcement message content…"
              className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
            />
            <div className="space-y-1.5 pt-1">
              <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-primary"
                  checked={alsoEmail}
                  onChange={(e) => setAlsoEmail(e.target.checked)}
                />
                <span>Email to all branch pastors and admins</span>
              </label>
              <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-primary"
                  checked={alsoSms}
                  onChange={(e) => setAlsoSms(e.target.checked)}
                />
                <span>Send SMS to verified Church Admin phone numbers (when enabled)</span>
              </label>
            </div>
            <Button
              disabled={!title.trim() || !message.trim()}
              onClick={() => {
                act(
                  { op: 'broadcast', title, message, email: alsoEmail, sms: alsoSms },
                  alsoEmail ? 'Announcement broadcast dispatched' : 'Announcement posted',
                );
                setTitle('');
                setMessage('');
              }}
            >
              <span className="material-symbols-outlined text-base mr-1">send</span>
              Dispatch Announcement
            </Button>
          </div>
        </Card>

        <Card title="Recent delivery failures">
          <Table
            head={['When', 'Template', 'Status', 'Reason']}
            empty="No failed deliveries. Every message went through successfully!"
            rows={m.failures.map((f: any) => [
              when(f.at),
              f.template,
              <Badge ok={false}>{f.status}</Badge>,
              f.reason,
            ])}
          />
        </Card>
      </div>

      {/* Modal: Message Inspector */}
      {inspectedMessage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-lg rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xl font-headline">Message Inspector</h3>
              <Button variant="ghost" onClick={() => setInspectedMessage(null)}>
                ✕
              </Button>
            </div>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between py-1 border-b border-border">
                <span className="text-muted-foreground">Template</span>
                <strong>{inspectedMessage.template}</strong>
              </div>
              <div className="flex justify-between py-1 border-b border-border">
                <span className="text-muted-foreground">Recipient</span>
                <span className="font-mono">{inspectedMessage.recipient}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-border">
                <span className="text-muted-foreground">Status</span>
                <Badge ok={inspectedMessage.status === 'sent'}>{inspectedMessage.status}</Badge>
              </div>
              <div className="flex justify-between py-1 border-b border-border">
                <span className="text-muted-foreground">Timestamp</span>
                <span>{when(inspectedMessage.at)}</span>
              </div>
              {inspectedMessage.error && (
                <div className="py-2">
                  <span className="text-destructive font-semibold block mb-1">Error Details</span>
                  <pre className="text-xs bg-destructive/10 text-destructive p-3 rounded-xl overflow-auto">
                    {inspectedMessage.error}
                  </pre>
                </div>
              )}
            </div>
            <div className="flex justify-end pt-2">
              <Button variant="secondary" onClick={() => setInspectedMessage(null)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ========================================================================== */
/*                   6. SMS GATEWAY & TEMPLATES (FULL CRUD)                   */
/* ========================================================================== */

function SmsHub({ a, act, sendAdminSms, mnotifyData, refreshMnotify }: any) {
  const [cfg, setCfg] = useState<any>(() => ({
    provider: 'Mnotify',
    senderId: '',
    enabled: false,
    ...(a.smsConfig || {}),
  }));

  const [testMsg, setTestMsg] = useState('');
  const [testBusy, setTestBusy] = useState(false);
  const [sendResult, setSendResult] = useState<any>(null);
  const [sendError, setSendError] = useState('');
  const [deletingSenderId, setDeletingSenderId] = useState<string | null>(null);
  const [managementConfig, setManagementConfig] = useState<any>({
    adminPhone: '',
    alertSenderId: '',
    unitRate: '',
    lowBalanceThreshold: '',
  });

  useEffect(() => {
    if (mnotifyData?.config) setManagementConfig({
      ...mnotifyData.config,
      unitRate: mnotifyData.config.unitRate ?? '',
    });
  }, [mnotifyData?.config]);

  // Template CRUD state
  const [showTplModal, setShowTplModal] = useState(false);
  const [editingTpl, setEditingTpl] = useState<any>(null);
  const [tplTitle, setTplTitle] = useState('');
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState('General');
  const [tplContent, setTplContent] = useState('');

  const defaultTemplates = [
    {
      id: 'tpl-1',
      name: 'welcome_verification',
      title: 'Welcome & Activation SMS',
      category: 'Onboarding',
      content: 'Welcome to CEKB! Your account has been approved. Use code {code} or login at {link}',
      variables: ['{name}', '{code}', '{link}'],
      is_active: true,
    },
    {
      id: 'tpl-2',
      name: 'checkin_confirmation',
      title: 'Check-in Confirmation',
      category: 'Attendance',
      content: 'Dear {name}, thank you for worshipping with us at {church} today! Grace be multiplied to you.',
      variables: ['{name}', '{church}'],
      is_active: true,
    },
    {
      id: 'tpl-3',
      name: 'absence_followup',
      title: 'Absentee Follow-up SMS',
      category: 'Pastoral',
      content: 'Dear {name}, we missed your fellowship today at {church}! We are praying with you this week.',
      variables: ['{name}', '{church}'],
      is_active: true,
    },
    {
      id: 'tpl-4',
      name: 'cell_meeting_reminder',
      title: 'Cell Meeting Reminder',
      category: 'Fellowship',
      content: 'Hi {name}, our Cell fellowship meets this week. Come expectant for a supernatural time!',
      variables: ['{name}', '{church}', '{time}'],
      is_active: true,
    },
    {
      id: 'tpl-5',
      name: 'birthday_blessings',
      title: 'Birthday Blessings SMS',
      category: 'Celebration',
      content: 'Happy Birthday {name}! CEKB family rejoices with you today. Walk in supernatural abundance!',
      variables: ['{name}', '{church}'],
      is_active: true,
    },
  ];

  const templates = (Array.isArray(a.smsTemplates) && a.smsTemplates.length > 0)
    ? a.smsTemplates
    : defaultTemplates;

  const saveConfig = async () => {
    await act({ op: 'saveSmsConfig', config: cfg }, 'SMS Gateway settings saved');
  };

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testMsg.trim()) return;
    setTestBusy(true);
    setSendError('');
    setSendResult(null);
    try {
      const response = await sendAdminSms(testMsg.trim());
      if (response?.success) {
        setSendResult(response.sms);
      } else {
        setSendError(errorText(response?.error, 'Could not send the admin update.'));
        setSendResult(response?.sms || null);
      }
    } catch {
      setSendError('Could not reach the SMS service. Please try again.');
    } finally {
      setTestBusy(false);
    }
  };

  const openCreateTpl = () => {
    setEditingTpl(null);
    setTplTitle('');
    setTplName('');
    setTplCategory('General');
    setTplContent('');
    setShowTplModal(true);
  };

  const openEditTpl = (t: any) => {
    setEditingTpl(t);
    setTplTitle(t.title || '');
    setTplName(t.name || '');
    setTplCategory(t.category || 'General');
    setTplContent(t.content || '');
    setShowTplModal(true);
  };

  const handleSaveTpl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplName.trim() || !tplContent.trim()) return;
    const tplPayload = {
      id: editingTpl?.id,
      name: tplName.trim().toLowerCase().replace(/\s+/g, '_'),
      title: tplTitle.trim() || tplName.trim(),
      category: tplCategory,
      content: tplContent.trim(),
      variables: ['{name}', '{church}'],
      is_active: true,
    };
    await act({ op: 'saveSmsTemplate', template: tplPayload }, `Saved SMS template "${tplPayload.title}"`);
    setShowTplModal(false);
  };

  const handleDeleteTpl = async (id: string, name: string) => {
    await act({ op: 'deleteSmsTemplate', id, name }, `Deleted SMS template "${name}"`);
  };

  return (
    <div className="space-y-6">
      <div className="rounded-3xl border border-primary/20 bg-primary/5 p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-headline flex items-center gap-2">
            <span className="material-symbols-outlined text-primary">sms</span>
            SMS Gateway & Telemetry Configuration
          </h2>
          <p className="text-xs text-muted-foreground mt-1 max-w-2xl">
            Configure an approved mNotify sender ID and send platform updates only to verified Church Admin accounts. The mNotify API key is kept server-side.
          </p>
        </div>
        <Badge variant={cfg.enabled ? 'primary' : 'neutral'}>
          {cfg.enabled ? 'Admin SMS Enabled' : 'Admin SMS Disabled'}
        </Badge>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Gateway settings */}
        <Card title="mNotify sender configuration" subtitle="Only use a sender ID approved in your mNotify account.">
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Approved Sender ID (1–11 letters or numbers)</span>
              <input
                value={cfg.senderId}
                maxLength={11}
                pattern="[A-Za-z0-9]{1,11}"
                onChange={(e) => setCfg({ ...cfg, senderId: e.target.value })}
                placeholder="e.g. CEKBUpdates"
                required
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm font-mono"
              />
            </label>
            <p className="text-xs text-muted-foreground">
              mNotify API key: {a.smsConfig?.apiKeyConfigured ? 'configured as a server secret' : 'not configured — add MNOTIFY_API_KEY in Lovable Secrets'}.
            </p>

            <div className="pt-2 border-t border-border">
              <label className="flex items-center justify-between text-sm cursor-pointer">
                <span>Enable administrator update SMS</span>
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-primary"
                  checked={cfg.enabled}
                  onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })}
                />
              </label>
            </div>

            <Button onClick={saveConfig} className="w-full mt-2">
              <span className="material-symbols-outlined text-base mr-1">save</span>
              Save SMS Configuration
            </Button>
          </div>
        </Card>

        {/* Test SMS Runner */}
        <Card title="Send update to Church Admins" subtitle="Recipients are looked up from verified Church Admin accounts; you cannot enter arbitrary numbers.">
          <form onSubmit={handleSendTest} className="space-y-3">
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Update message</span>
              <textarea
                value={testMsg}
                rows={4}
                maxLength={1000}
                onChange={(e) => setTestMsg(e.target.value)}
                required
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
              />
              <span className="text-xs text-muted-foreground block text-right">
                {testMsg.length}/1,000 characters · mNotify reports actual credits used after sending
              </span>
            </label>
            <Button type="submit" disabled={testBusy || !testMsg.trim() || !cfg.enabled} className="w-full">
              <span className="material-symbols-outlined text-base mr-1">send</span>
              {testBusy ? 'Sending…' : 'Send update to admins'}
            </Button>
          </form>
          {sendError && <p role="alert" className="mt-3 text-sm text-destructive">{sendError}</p>}
          {sendResult && (
            <p role="status" className="mt-3 rounded-xl bg-muted/60 p-3 text-sm">
              mNotify accepted {sendResult.accepted || 0}; failed {sendResult.failed || 0}; skipped without a valid phone {sendResult.skippedNoPhone || 0}. Credits used: {sendResult.creditsUsed || 0}.
              {sendResult.creditsLeft !== null && sendResult.creditsLeft !== undefined ? ` Credits left: ${sendResult.creditsLeft}.` : ''}
              {sendResult.warning ? ` ${sendResult.warning}` : ''}
              {sendResult.error ? ` ${sendResult.error}` : ''}
              {' '}Acceptance is not a final handset delivery receipt.
            </p>
          )}
        </Card>
      </div>

      <Card
        title="Sender ID oversight, approvals & mNotify balance"
        subtitle="Review sender ID purposes and statuses, reconcile campaign delivery, and manage the configured alert destination and credit estimate."
        right={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => void refreshMnotify()}>Refresh dashboard</Button>
            <Button variant="secondary" onClick={() => void act({ op: 'refreshAllMnotify' }, 'mNotify statuses refreshed')}>Poll pending statuses</Button>
            <Button variant="secondary" onClick={() => void act({ op: 'getMnotifyBalance' }, 'mNotify balance refreshed')}>Check live balance</Button>
          </div>
        }
      >
        <div className="grid gap-3 sm:grid-cols-3 mb-5">
          <Tile
            label="mNotify SMS balance"
            value={mnotifyData?.balance ?? 'Unavailable'}
            hint={mnotifyData?.balanceError || (mnotifyData?.config?.balanceCheckedAt ? `Checked ${new Date(mnotifyData.config.balanceCheckedAt).toLocaleString()}` : 'Credits incl. bonus')}
          />
          <Tile label="Sender ID requests" value={(mnotifyData?.senderIds || []).length} />
          <Tile label="SMS campaigns" value={(mnotifyData?.campaigns || []).length} />
        </div>
        <form
          className="grid gap-3 md:grid-cols-4 items-end rounded-xl border border-border p-4 mb-5"
          onSubmit={(event) => {
            event.preventDefault();
            void act({ op: 'saveMnotifyManagement', config: managementConfig }, 'mNotify settings saved');
          }}
        >
          <label className="space-y-1 text-xs">
            <span className="font-semibold">Admin alert phone</span>
            <input value={managementConfig.adminPhone} onChange={(event) => setManagementConfig({ ...managementConfig, adminPhone: event.target.value })} className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm" />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-semibold">Approved alert Sender ID</span>
            <input maxLength={11} value={managementConfig.alertSenderId} onChange={(event) => setManagementConfig({ ...managementConfig, alertSenderId: event.target.value })} className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm" />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-semibold">SMS credit rate per page</span>
            <input type="number" min="0.000001" step="0.000001" required value={managementConfig.unitRate} onChange={(event) => setManagementConfig({ ...managementConfig, unitRate: event.target.value })} className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm" />
          </label>
          <div className="flex gap-2">
            <label className="space-y-1 text-xs flex-1">
              <span className="font-semibold">Low balance alert</span>
              <input type="number" min="0" step="1" value={managementConfig.lowBalanceThreshold} onChange={(event) => setManagementConfig({ ...managementConfig, lowBalanceThreshold: event.target.value })} className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm" />
            </label>
            <Button type="submit">Save</Button>
          </div>
        </form>

        <div className="space-y-5">
          <div>
            <h3 className="font-semibold mb-2">Sender IDs</h3>
            <p className="mb-2 text-xs text-muted-foreground">
              Delete removes a request from this portal and hides it from users. It does not cancel the Sender ID registration in mNotify.
            </p>
            <Table
              head={['Sender ID', 'Purpose', 'Status', 'Submitted', 'Actions']}
              empty="No Sender ID requests have been submitted."
              rows={(mnotifyData?.senderIds || []).map((item: any) => [
                <span><strong>{item.sender_name}</strong>{item.review_required && <Badge variant="warning">Review flagged</Badge>}</span>,
                <div className="max-w-xs whitespace-normal">{item.purpose}{item.submission_response && <details className="mt-1"><summary className="cursor-pointer text-xs">mNotify response</summary><pre className="mt-1 max-w-sm overflow-auto whitespace-pre-wrap text-[10px]">{JSON.stringify(item.submission_response, null, 2)}</pre></details>}</div>,
                <Badge ok={item.status === 'verified'}>{item.status}</Badge>,
                when(item.submitted_to_mnotify_at || item.created_at),
                <div className="flex flex-wrap gap-1">
                  {item.submission_status === 'failed' && <Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => void act({ op: 'retrySenderId', id: item.id }, 'Sender ID registration retried')}>Retry submit</Button>}
                  {['submitted', 'pending'].includes(item.status) && <Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => void act({ op: 'refreshSenderId', id: item.id }, 'Sender ID status refreshed')}>Check mNotify</Button>}
                  {item.status !== 'verified' && <Button variant="primary" className="px-2 py-1 text-xs" onClick={() => void act({ op: 'reviewSenderId', id: item.id, status: 'verified' }, 'Sender ID marked verified')}>Mark verified</Button>}
                  {!['rejected', 'verified'].includes(item.status) && <Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => {
                    const reason = window.prompt('Reason for rejecting this Sender ID?') || '';
                    if (reason.trim()) void act({ op: 'reviewSenderId', id: item.id, status: 'rejected', reason }, 'Sender ID rejected');
                  }}>Reject</Button>}
                  {(mnotifyData?.alerts || []).some((alert: any) => alert.sender_id_request_id === item.id && alert.status === 'failed') && <Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => void act({ op: 'retrySenderAlert', id: item.id }, 'Admin alert retried')}>Retry alert</Button>}
                  <Button
                    variant="secondary"
                    className="px-2 py-1 text-xs text-destructive"
                    disabled={deletingSenderId !== null}
                    onClick={() => {
                      if (window.confirm(`Remove ${item.sender_name} from this portal? Its registration in mNotify will remain active.`)) {
                        setDeletingSenderId(item.id);
                        void act(
                          { op: 'deleteSenderId', id: item.id },
                          `Sender ID ${item.sender_name} removed from the portal. Its mNotify registration remains active.`,
                        ).finally(() => setDeletingSenderId(null));
                      }
                    }}
                  >
                    {deletingSenderId === item.id ? 'Deleting…' : 'Delete'}
                  </Button>
                </div>,
              ])}
            />
          </div>

          <div>
            <h3 className="font-semibold mb-2">SMS campaigns (recipient-level data remains private to the sending account)</h3>
            <PagedTable
              head={['Sender ID', 'Recipients', 'Pages', 'Estimate / actual credits', 'Delivery', 'Status', 'Actions']}
              empty="No SMS campaigns have been sent."
              items={mnotifyData?.campaigns || []}
              pageSize={5}
              noun="campaigns"
              render={(campaign: any) => [
                campaign.sender_name,
                fmt(campaign.recipient_count),
                fmt(campaign.total_pages),
                `${Number(campaign.unit_rate) > 0 ? campaign.estimated_cost : 'n/a'} / ${campaign.actual_credits ?? 'pending'}`,
                `${campaign.delivery?.delivered || 0} delivered / ${campaign.delivery?.failed || 0} failed / ${campaign.delivery?.pending || 0} pending`,
                <Badge ok={campaign.status === 'sent'}>{campaign.status}</Badge>,
                campaign.provider_campaign_id && <Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => void act({ op: 'refreshCampaign', id: campaign.id }, 'Delivery status refreshed')}>Refresh report</Button>,
              ]}
            />
          </div>

          <div>
            <h3 className="font-semibold mb-2">Sender ID admin alerts</h3>
            <PagedTable
              head={['Created', 'Destination', 'Status', 'Attempts', 'Error', 'Action']}
              empty="No sender-ID admin alerts."
              items={mnotifyData?.alerts || []}
              pageSize={5}
              noun="alerts"
              render={(alert: any) => [
                when(alert.created_at),
                alert.recipient,
                <Badge ok={alert.status === 'sent'}>{alert.status}</Badge>,
                alert.attempts,
                alert.error_message || '—',
                alert.status === 'failed' && <Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => void act({ op: 'retrySenderAlert', id: alert.sender_id_request_id }, 'Admin alert retried')}>Retry</Button>,
              ]}
            />
          </div>
        </div>
      </Card>

      {/* Templates CRUD */}
      <Card
        title="SMS Message Templates (CRUD)"
        subtitle="Manage dynamic message templates with variable substitution ({name}, {church}, {code}, {time})."
        right={
          <Button variant="primary" onClick={openCreateTpl}>
            <span className="material-symbols-outlined text-base mr-1">add</span>
            Create SMS Template
          </Button>
        }
      >
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
          {templates.map((t: any) => (
            <div
              key={t.id || t.name}
              className="rounded-2xl border border-border bg-card p-4 flex flex-col justify-between space-y-3"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-semibold text-sm">{t.title}</h4>
                  <Badge variant="warning">{t.category}</Badge>
                </div>
                <code className="text-xs text-muted-foreground block mt-0.5">key: {t.name}</code>
                <p className="mt-2 text-xs bg-muted/50 p-2.5 rounded-xl text-foreground font-mono leading-relaxed">
                  "{t.content}"
                </p>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-border">
                <span className="text-xs text-muted-foreground">
                  Variables: {(t.variables || ['{name}']).join(', ')}
                </span>
                <div className="flex gap-1">
                  <Button
                    variant="secondary"
                    className="px-2 py-1 text-xs"
                    onClick={() => openEditTpl(t)}
                  >
                    Edit
                  </Button>
                  <Button
                    variant="ghost"
                    className="px-2 py-1 text-xs text-destructive hover:bg-destructive/10"
                    onClick={() => handleDeleteTpl(t.id, t.name)}
                  >
                    Delete
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Modal: Create/Edit SMS Template */}
      {showTplModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={handleSaveTpl}
            className="w-full max-w-lg rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xl font-headline">
                {editingTpl ? 'Edit SMS Template' : 'Create SMS Template'}
              </h3>
              <Button variant="ghost" onClick={() => setShowTplModal(false)}>
                ✕
              </Button>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Template Title</span>
              <input
                required
                value={tplTitle}
                onChange={(e) => setTplTitle(e.target.value)}
                placeholder="e.g. Absentee Follow-up SMS"
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-semibold">Key Identifier (slug)</span>
                <input
                  required
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  placeholder="e.g. absence_followup"
                  className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm font-mono"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold">Category</span>
                <select
                  value={tplCategory}
                  onChange={(e) => setTplCategory(e.target.value)}
                  className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
                >
                  <option value="Onboarding">Onboarding</option>
                  <option value="Attendance">Attendance</option>
                  <option value="Pastoral">Pastoral</option>
                  <option value="Fellowship">Fellowship</option>
                  <option value="Celebration">Celebration</option>
                  <option value="General">General</option>
                </select>
              </label>
            </div>
            <label className="block space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">Message Text</span>
                <div className="flex gap-1 text-xs">
                  {['{name}', '{church}', '{code}', '{time}'].map((v) => (
                    <button
                      key={v}
                      type="button"
                      className="px-1.5 py-0.5 rounded bg-muted hover:bg-muted/80 text-primary font-mono text-[10px]"
                      onClick={() => setTplContent((prev) => prev + ` ${v}`)}
                    >
                      +{v}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                required
                rows={4}
                value={tplContent}
                onChange={(e) => setTplContent(e.target.value)}
                placeholder="Write your template text here…"
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setShowTplModal(false)}>
                Cancel
              </Button>
              <Button type="submit">
                {editingTpl ? 'Update Template' : 'Create Template'}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/* ========================================================================== */
/*                 7. SERVICE PROGRAMS (GLOBAL & BRANCH CRUD)                 */
/* ========================================================================== */

function ServicesManager({ a, act }: any) {
  const [showCreate, setShowCreate] = useState(false);
  const [editingSvc, setEditingSvc] = useState<any>(null);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [isActive, setIsActive] = useState(true);

  const svcs = a.serviceTypes || [];

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (editingSvc) {
      await act(
        { op: 'updateServiceType', id: editingSvc.id, name: name.trim(), description: desc.trim(), is_active: isActive },
        `Updated program "${name.trim()}"`,
      );
    } else {
      await act(
        { op: 'createServiceType', name: name.trim(), description: desc.trim(), is_active: isActive },
        `Created service program "${name.trim()}"`,
      );
    }
    setShowCreate(false);
    setEditingSvc(null);
    setName('');
    setDesc('');
  };

  const openEdit = (s: any) => {
    setEditingSvc(s);
    setName(s.name || '');
    setDesc(s.description || '');
    setIsActive(s.is_active !== false);
    setShowCreate(true);
  };

  const handleDelete = async (s: any) => {
    await act({ op: 'deleteServiceType', id: s.id }, `Deleted program "${s.name}"`);
  };

  return (
    <div className="space-y-6">
      <Card
        title="Service programs & meeting schedules"
        subtitle="Manage regular weekly church services and special programs (e.g. Sunday 1st Service, Midweek Service, Youth Meeting, All Night Prayer)."
        right={
          <Button
            variant="primary"
            onClick={() => {
              setEditingSvc(null);
              setName('');
              setDesc('');
              setIsActive(true);
              setShowCreate(true);
            }}
          >
            <span className="material-symbols-outlined text-base mr-1">add</span>
            Add Service Program
          </Button>
        }
      >
        <Table
          head={['Service / Program Name', 'Description / Schedule', 'Scope', 'Status', 'Actions']}
          empty="No service programs defined yet."
          rows={svcs.map((s: any) => [
            <strong>{s.name}</strong>,
            s.description || <span className="text-muted-foreground italic">None</span>,
            <Badge ok={s.is_global !== false}>{s.is_global ? 'All Churches' : 'Branch Specific'}</Badge>,
            <Badge ok={s.is_active !== false}>{s.is_active !== false ? 'Active' : 'Inactive'}</Badge>,
            <div className="flex gap-1.5">
              <Button variant="secondary" className="px-2.5 py-1 text-xs" onClick={() => openEdit(s)}>
                Edit
              </Button>
              <Button
                variant="ghost"
                className="px-2 py-1 text-xs text-destructive hover:bg-destructive/10"
                onClick={() => handleDelete(s)}
              >
                Delete
              </Button>
            </div>,
          ])}
        />
      </Card>

      {/* Modal: Create/Edit Service Type */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={handleSave}
            className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xl font-headline">
                {editingSvc ? 'Edit Service Program' : 'New Service Program'}
              </h3>
              <Button variant="ghost" onClick={() => setShowCreate(false)}>
                ✕
              </Button>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Program Name *</span>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Sunday 2nd Service"
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Description / Schedule</span>
              <input
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                placeholder="e.g. Sunday morning 10:00 AM - 12:00 PM"
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
              />
            </label>
            <label className="flex items-center justify-between text-sm cursor-pointer pt-1">
              <span>Program Active for Check-in</span>
              <input
                type="checkbox"
                className="h-4 w-4 accent-primary"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setShowCreate(false)}>
                Cancel
              </Button>
              <Button type="submit">
                {editingSvc ? 'Save Changes' : 'Create Program'}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/* ========================================================================== */
/*                    8. DATABASE, STORAGE & SQL SCHEMA                       */
/* ========================================================================== */

function Storage({ a, token, reload, notify }: any) {
  const tables = Object.entries(a.tables as Record<string, number>).sort((x, y) => y[1] - x[1]);
  const total = tables.reduce((t, [, n]) => t + n, 0);
  const sorted = [...a.churches].sort((x: any, y: any) => y.rows - x.rows);
  const [archived, setArchived] = useState('');
  const [lastBackup, setLastBackup] = useState('');
  const [busyBackup, setBusyBackup] = useState(false);
  const [busyRestore, setBusyRestore] = useState(false);
  const [passphrase, setPassphrase] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleBackup = async () => {
    if (!token) return;
    setBusyBackup(true);
    const r = await rawPortal({ action: 'devAction', op: 'backup' }, token);
    setBusyBackup(false);
    if (!r?.success || !r.data) {
      notify?.(r?.error || 'Backup failed.');
      return;
    }
    const blob = new Blob([JSON.stringify(r.data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const el = document.createElement('a');
    el.href = url;
    el.download = `cekb-backup-${new Date().toISOString().slice(0, 10)}.json`;
    el.click();
    URL.revokeObjectURL(url);
    const stamp = new Date().toLocaleString();
    setLastBackup(stamp);
    notify?.('Backup downloaded');
    reload?.();
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !token) return;
    try {
      setBusyRestore(true);
      const text = await file.text();
      const backup = JSON.parse(text);
      const r = await rawPortal({ action: 'devAction', op: 'restore', backup }, token);
      setBusyRestore(false);
      if (r?.success) {
        const res = r.restored || {};
        notify?.(
          `Restored ${res.settings ?? 0} settings, ${res.services ?? 0} services, ${res.churches ?? 0} churches`,
        );
        reload?.();
      } else {
        notify?.(r?.error || 'Restore failed.');
      }
    } catch {
      setBusyRestore(false);
      notify?.('This file is not a valid CEKB backup.');
    }
  };

  const exportArchive = async () => {
    const pass = passphrase.trim();
    if (!pass) {
      notify?.('Enter an encryption passphrase first.');
      return;
    }
    const payload = new TextEncoder().encode(
      JSON.stringify({
        exportedAt: new Date().toISOString(),
        churches: a.churches,
        tables: a.tables,
        growth: a.growth,
      }),
    );
    const salt = crypto.getRandomValues(new Uint8Array(16)),
      iv = crypto.getRandomValues(new Uint8Array(12));
    const base = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(pass),
      'PBKDF2',
      false,
      ['deriveKey'],
    );
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: 200000, hash: 'SHA-256' },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt'],
    );
    const enc = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, payload));
    const blob = new Blob([salt, iv, enc], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const el = document.createElement('a');
    el.href = url;
    el.download = `cekb-archive-${new Date().toISOString().slice(0, 10)}.enc`;
    el.click();
    URL.revokeObjectURL(url);
    setArchived(new Date().toLocaleString());
    setPassphrase('');
    notify?.('Encrypted archive downloaded');
  };

  const ok = a.integrity.orphanAtt === 0 && a.integrity.orphanMem === 0;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Tile featured label="Total database rows" value={total} />
        <Tile label="Estimated size" value={bytes(total * 900)} />
        <Tile label="Church data rows" value={sorted.reduce((t: number, c: any) => t + c.rows, 0)} />
        <Tile label="Integrity" value={ok ? 'Healthy' : 'Needs review'} />
      </div>


      <div className="grid lg:grid-cols-2 gap-6">
        <Card title="Churches by storage footprint">
          <Table
            head={['Church', 'Rows', 'Est. size']}
            empty="No churches yet."
            rows={sorted.map((c: any) => [c.name, fmt(c.rows), bytes(c.estBytes)])}
          />
        </Card>

        <Card title="Backup & restore configuration">
          <p className="text-sm text-muted-foreground mb-4">
            Download a JSON backup of global platform settings, service programs, and church statuses, or restore a previous backup file. Personal member records are never included.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={handleBackup} disabled={busyBackup}>
              <span className="material-symbols-outlined mr-1 text-base">download</span>
              <span>{busyBackup ? 'Creating backup…' : 'Backup configuration'}</span>
            </Button>
            <Button variant="secondary" onClick={() => fileInputRef.current?.click()} disabled={busyRestore}>
              <span className="material-symbols-outlined mr-1 text-base">upload_file</span>
              <span>{busyRestore ? 'Restoring…' : 'Restore backup'}</span>
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleRestoreFile}
              className="hidden"
            />
          </div>
          {lastBackup && <p className="mt-3 text-xs text-muted-foreground">Last backup created {lastBackup}</p>}
        </Card>

        <Card title="Database integrity & consistency">
          <div className="space-y-2 text-sm">
            <p className="flex justify-between">
              <span>Check-ins without a church link</span>
              <Badge ok={!a.integrity.orphanAtt}>{fmt(a.integrity.orphanAtt)}</Badge>
            </p>
            <p className="flex justify-between">
              <span>Members without a church link</span>
              <Badge ok={!a.integrity.orphanMem}>{fmt(a.integrity.orphanMem)}</Badge>
            </p>
            <p className="flex justify-between">
              <span>Expired sessions awaiting cleanup</span>
              <Badge ok={a.integrity.expiredSessions < 50}>{fmt(a.integrity.expiredSessions)}</Badge>
            </p>
            <p className="text-xs text-muted-foreground">
              Expired sessions are purged daily automatically; you can also purge them under System Health.
            </p>
          </div>
        </Card>

        <Card title="Encrypted archives">
          <p className="text-sm text-muted-foreground mb-3">
            Download an AES-256 encrypted backup of church-level totals. Personal records are never included.
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Passphrase to encrypt archive"
              className="flex-1 rounded-xl border border-input bg-background px-3 py-2 text-sm"
            />
            <Button onClick={exportArchive} disabled={!passphrase.trim()}>
              Create encrypted archive
            </Button>
          </div>
          {archived && <p className="mt-2 text-sm">Last archive created {archived}</p>}
        </Card>
      </div>
    </div>
  );
}

/* ========================================================================== */
/*                                9. AUDIT LOGS                               */
/* ========================================================================== */

function PagedTable({ head, empty, items, pageSize, render, noun }: { head: string[]; empty: string; items: any[]; pageSize: number; render: (item: any) => any[]; noun: string }) {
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
            <Button variant="secondary" disabled={safePage <= 1} onClick={() => setPage(Math.max(1, safePage - 1))}>Previous</Button>
            <span className="px-2 font-semibold text-foreground tabular-nums">Page {safePage} of {totalPages}</span>
            <Button variant="secondary" disabled={safePage >= totalPages} onClick={() => setPage(Math.min(totalPages, safePage + 1))}>Next</Button>
          </div>
        </div>
      )}
    </>
  );
}

function Audit({ a }: any) {
  const PAGE_SIZE = 10;
  const [cat, setCat] = useState('All');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const cats = useMemo(
    () => ['All', ...Array.from(new Set(a.logs.map((l: any) => l.category)))] as string[],
    [a.logs],
  );
  const list = useMemo(
    () =>
      a.logs.filter(
        (l: any) =>
          (cat === 'All' || l.category === cat) &&
          `${l.action} ${l.church || ''}`.toLowerCase().includes(q.toLowerCase()),
      ),
    [a.logs, cat, q],
  );
  const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = list.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const critical = a.logs.filter((l: any) =>
    ['Security', 'System', 'Church', 'Settings'].includes(l.category),
  ).length;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Tile featured label="Events loaded" value={a.logs.length} />
        <Tile label="Critical actions" value={critical} />
        <Tile label="Developer actions" value={a.logs.filter((l: any) => l.actor === 'Developer').length} />
        <Tile label="Categories" value={cats.length - 1} />
      </div>
      <Card
        title="Event timeline"
        right={
          <div className="flex flex-wrap gap-2">
            <select
              value={cat}
              onChange={(e) => {
                setCat(e.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-input bg-background px-3 py-2 text-sm"
            >
              {cats.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <input
              placeholder="Search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-input bg-background px-3 py-2 text-sm"
            />
          </div>
        }
      >
        <Table
          head={['When', 'Category', 'Event', 'Church', 'Actor']}
          empty="No events."
          rows={pageItems.map((l: any) => [
            when(l.at),
            <Badge ok={l.category !== 'Security'}>{l.category}</Badge>,
            l.action,
            l.church || '—',
            l.actor,
          ])}
        />
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
          <span>
            {list.length === 0
              ? 'Showing 0 events (10 per page)'
              : `Showing ${(safePage - 1) * PAGE_SIZE + 1}–${Math.min(
                  safePage * PAGE_SIZE,
                  list.length,
                )} of ${fmt(list.length)} events (10 per page)`}
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </Button>
            <span className="px-2 font-semibold text-foreground tabular-nums">
              Page {safePage} of {totalPages}
            </span>
            <Button
              variant="secondary"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}

/* ========================================================================== */
/*                             10. SYSTEM HEALTH                              */
/* ========================================================================== */

function Health({ s, a, act }: any) {
  const [ping, setPing] = useState<number | null>(null);
  useEffect(() => {
    const t = performance.now();
    rawPortal({ action: 'featureMatrix' }, null).then(() => setPing(Math.round(performance.now() - t)));
  }, []);
  const failRate = a.messaging.total30 ? a.messaging.failed30 / a.messaging.total30 : 0;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Tile featured label="Server response" value={ping == null ? '…' : `${ping} ms`} />
        <Tile label="Signed-in sessions" value={s.health.activeSessions} />
        <Tile label="Email queue" value={a.messaging.pending} />
        <Tile label="Emails failed (7d)" value={s.health.emailsFailed7} />
      </div>
      <Card title="Service status">
        <div className="space-y-2 text-sm">
          <p className="flex justify-between">
            <span>Data gateway</span>
            <Badge ok={ping != null}>{ping != null ? 'Online' : 'Checking'}</Badge>
          </p>
          <p className="flex justify-between">
            <span>Email delivery</span>
            <Badge ok={failRate < 0.1}>{failRate < 0.1 ? 'Healthy' : 'Degraded'}</Badge>
          </p>
          <p className="flex justify-between">
            <span>Database integrity</span>
            <Badge ok={!a.integrity.orphanAtt && !a.integrity.orphanMem}>
              {!a.integrity.orphanAtt && !a.integrity.orphanMem ? 'Consistent' : 'Review'}
            </Badge>
          </p>
          <p className="flex justify-between">
            <span>Session hygiene</span>
            <Badge ok={a.integrity.expiredSessions < 50}>{fmt(a.integrity.expiredSessions)} expired</Badge>
          </p>
        </div>
        <Button className="mt-4" onClick={() => act({ op: 'purgeSessions' }, 'Expired sessions purged')}>
          Purge expired sessions
        </Button>
      </Card>
    </div>
  );
}

/* ========================================================================== */
/*                    11. PLATFORM SETTINGS & MATRIX                          */
/* ========================================================================== */

function Settings({ a, act, billingConfig }: any) {
  const [p, setP] = useState<any>(() => ({
    platformName: 'CEKB Group',
    tagline: 'Every presence counts.',
    supportEmail: 'support@gcycattendance.online',
    senderName: 'CE Korle Bu',
    primaryColor: '#000f22',
    maintenance: false,
    maintenanceMessage: 'We are making improvements. Please check back shortly.',
    announcementBanner: '',
    allowRegistrations: true,
    allowLeaderSignup: true,
    allowSelfRegistration: true,
    allowSelfCheckin: true,
    allowCellReports: true,
    allowUsherAccounts: true,
    sessionHours: 12,
    requireGroupOtp: true,
    maxChurches: 100,
    plan: 'Free',
    birthdayEmails: true,
    weeklySummary: true,
    reportReminders: true,
    welcomeEmails: true,
    timezone: 'Africa/Accra',
    currency: 'GHS',
    auditRetentionDays: 365,
    ...(a.platform || {}),
  }));

  const [billing, setBilling] = useState(() => ({
    enabled: false,
    monthlyFeeUsd: 50,
    monthlyFee: 550,
    graceDays: 5,
    testMode: true,
    exemptChurches: [] as string[],
    ...(billingConfig || {}),
  }));

  useEffect(() => {
    if (billingConfig) {
      setBilling((prev: any) => ({ ...prev, ...billingConfig }));
    }
  }, [billingConfig]);

  const [matrix, setMatrix] = useState<FeatureMatrix>(() => a.featureMatrix || {});

  const set = (k: string, v: any) => setP((x: any) => ({ ...x, [k]: v }));
  const toggleFeature = (role: string, id: string) => {
    setMatrix((prev) => ({
      ...prev,
      [role]: {
        ...(prev[role] || {}),
        [id]: !isFeatureOn(prev, role, id),
      },
    }));
  };

  const field = (k: string, label: string, type = 'text', placeholder?: string) => (
    <label className="block space-y-1">
      <span className="text-sm font-semibold">{label}</span>
      <input
        type={type}
        value={p[k] ?? ''}
        placeholder={placeholder}
        onChange={(e) => set(k, type === 'number' ? Number(e.target.value) : e.target.value)}
        className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
      />
    </label>
  );

  const toggle = (k: string, label: string) => (
    <label className="flex items-center justify-between gap-3 text-sm cursor-pointer">
      <span>{label}</span>
      <input
        type="checkbox"
        className="h-4 w-4 accent-primary"
        checked={!!p[k]}
        onChange={(e) => set(k, e.target.checked)}
      />
    </label>
  );

  return (
    <div className="space-y-6">
      <div className="grid lg:grid-cols-2 gap-6">
        <Card title="Profile & security">
          <div className="space-y-2 text-sm">
            <p>Signed in as <strong>Developer</strong> (totals-only oversight).</p>
            <p className="text-muted-foreground">
              Developer credentials are protected by server secrets. You have complete autonomy over churches, approvals, messaging, SMS, and schema updates.
            </p>
          </div>
        </Card>
        <Card title="Platform identity">
          <div className="space-y-3">
            {field('platformName', 'Platform name')}
            {field('tagline', 'Tagline')}
            {field('supportEmail', 'Support email', 'email')}
          </div>
        </Card>
        <Card title="Platform branding & regional defaults">
          <div className="space-y-3">
            {field('primaryColor', 'Primary colour', 'color')}
            {field('senderName', 'Email sender name')}
            <div className="grid grid-cols-2 gap-3">
              {field('timezone', 'Timezone', 'text', 'Africa/Accra')}
              {field('currency', 'Currency', 'text', 'GHS')}
            </div>
            {field('auditRetentionDays', 'Audit log retention (days)', 'number')}
          </div>
        </Card>
        <Card title="Global autonomy & portal access controls">
          <div className="space-y-3">
            {toggle('maintenance', 'Maintenance mode')}
            {toggle('allowRegistrations', 'Allow new church registrations')}
            {toggle('allowLeaderSignup', 'Allow leader sign-up')}
            {toggle('allowSelfRegistration', 'Allow member self-registration')}
            {toggle('allowSelfCheckin', 'Allow member self check-in')}
            {toggle('allowCellReports', 'Allow weekly cell report submissions')}
            {toggle('allowUsherAccounts', 'Allow appointing ushers & branch admins')}
          </div>
        </Card>
        <Card title="Maintenance & announcement banner">
          <div className="space-y-3">
            {field('maintenanceMessage', 'Maintenance screen message', 'text')}
            {field('announcementBanner', 'Public announcement banner (leave blank to hide)', 'text')}
          </div>
        </Card>
        <Card title="Authentication & session security">
          <div className="space-y-3">
            {toggle('requireGroupOtp', 'Require two-step email code for Group Pastor sign-in')}
            {field('sessionHours', 'Session duration (hours, 1–72)', 'number')}
          </div>
        </Card>
        <Card title="Automated communications & scheduled jobs">
          <div className="space-y-3">
            {toggle('birthdayEmails', 'Daily birthday reminder communications')}
            {toggle('weeklySummary', 'Monday weekly summary to Group Pastor')}
            {toggle('reportReminders', 'Weekly missing cell report reminders to leaders')}
            {toggle('welcomeEmails', 'Welcome & verification communications for new accounts')}
          </div>
        </Card>
        <Card title="Commercial plans">
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-sm font-semibold">Current plan</span>
              <select
                value={p.plan}
                onChange={(e) => set('plan', e.target.value)}
                className="w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
              >
                {['Free', 'Standard', 'Premium', 'Enterprise'].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            {field('maxChurches', 'Church limit', 'number')}
          </div>
        </Card>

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

            {/* Mode switch: Clear toggle between Sandbox (Demo) and Live Mode */}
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

            {/* Master list of exempt churches visible as summary tags */}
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
                            (c: string) => c.toLowerCase() !== chName.toLowerCase()
                          );
                          setBilling((b: any) => ({ ...b, exemptChurches: updatedList }));
                          await act(
                            { op: 'toggleChurchBillingExemption', churchName: chName, exempt: false },
                            `Revoked free access for "${chName}"`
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
                  'Billing settings saved'
                );
              }}
            >
              Save Billing Settings
            </Button>
          </div>
        </Card>
      </div>

      <div className="flex flex-wrap gap-3">
        <Button onClick={() => act({ op: 'saveSetting', key: 'platform_config', value: p }, 'Platform settings saved')}>
          Save Platform Settings
        </Button>
      </div>

      <Card
        title="Role permissions & feature matrix"
        right={
          <Button
            variant="secondary"
            onClick={() => act({ op: 'saveSetting', key: 'feature_matrix', value: matrix }, 'Feature matrix saved')}
          >
            Save feature matrix
          </Button>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="p-2.5">Feature</th>
                {FEATURE_ROLES.map((r) => (
                  <th key={r} className="p-2.5 text-center whitespace-nowrap">
                    {ROLE_LABELS[r] || r}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {FEATURES.map((item) => (
                <tr key={item.id} className="border-b border-border/60">
                  <td className="p-2.5 font-semibold">{item.label}</td>
                  {FEATURE_ROLES.map((r) => (
                    <td key={r} className="p-2.5 text-center">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-primary"
                        checked={isFeatureOn(matrix, r, item.id)}
                        onChange={() => toggleFeature(r, item.id)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
