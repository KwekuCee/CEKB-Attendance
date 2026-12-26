import React, { useEffect, useMemo, useState } from 'react';
import { Button } from '../Button';
import { rawPortal } from '../../lib/rawPortal';
import { Badge, Card, fmt, Table, Tile, when } from './DeveloperPrimitives';

export function Audit({ a }: any) {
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

export function Health({ s, a, act }: any) {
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
