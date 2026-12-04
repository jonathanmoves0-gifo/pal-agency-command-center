import type { PageProps } from './Dashboard';
import { Badge, Card } from './ui';

const TIER_LABEL: Record<number, string> = { 1: 'Priority 1', 2: 'Priority 2', 3: 'Last resort' };

export function ConnectionsPage({ data }: PageProps) {
  const budget = data.summary?.budget;
  return (
    <div className="space-y-6">
      {budget && (
        <Card title="Spending">
          <div className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-3">
            <div>
              <p className="text-xs text-slate-500">Spent in {budget.month} (estimated)</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">${budget.spent_usd.toFixed(2)}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Monthly cap</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">${budget.cap_usd.toFixed(2)}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Paid searches</p>
              <p className="mt-1">
                {budget.kill_switch ? <Badge tone="amber">Stopped by kill switch</Badge> : budget.blocked ? <Badge tone="amber">Stopped: cap reached</Badge> : <Badge tone="green">Allowed</Badge>}
              </p>
            </div>
          </div>
        </Card>
      )}

      <Card title="Lead sources">
        <ul className="divide-y divide-slate-100">
          {data.connectors.map((c) => (
            <li key={c.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:gap-4">
              <div className="flex shrink-0 items-center gap-2 sm:w-64">
                <span className={`h-2 w-2 rounded-full ${c.active ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                <span className="text-sm font-medium text-slate-900">{c.name}</span>
              </div>
              <p className="flex-1 text-sm text-slate-500">{c.note}</p>
              <Badge tone={c.tier === 3 ? 'slate' : 'indigo'}>{TIER_LABEL[c.tier] ?? `Tier ${c.tier}`}</Badge>
            </li>
          ))}
          <li className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:gap-4">
            <div className="flex shrink-0 items-center gap-2 sm:w-64">
              <span className={`h-2 w-2 rounded-full ${data.summary?.apollo ? 'bg-emerald-500' : 'bg-slate-300'}`} />
              <span className="text-sm font-medium text-slate-900">Apollo (company details)</span>
            </div>
            <p className="flex-1 text-sm text-slate-500">
              {data.summary?.apollo
                ? 'Free plan: looks up company details for leads with a website. Finding the owner needs a paid Apollo plan.'
                : 'Add APOLLO_API_KEY on the server to switch on.'}
            </p>
            <Badge>Extra details</Badge>
          </li>
        </ul>
      </Card>
    </div>
  );
}
