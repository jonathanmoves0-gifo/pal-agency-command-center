import { ArrowRight } from 'lucide-react';
import type { PageProps } from './Dashboard';
import { Badge, Card, Empty, Stat, countryName, formatDate, nicheName, platformName } from './ui';

export function OverviewPage({ data, go }: PageProps) {
  const s = data.summary;
  const budget = s?.budget;
  const pct = budget && budget.cap_usd > 0 ? Math.min(100, (budget.spent_usd / budget.cap_usd) * 100) : 0;
  const recent = data.leads.slice(0, 5);
  const qualified = data.leads.filter((l) => l.score?.gates_passed && l.score.band !== 'Rejected' && l.status !== 'rejected').length;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Leads saved" value={s ? s.leads_total : '—'} hint="Businesses confirmed into PAL" />
        <Stat label="Posts to review" value={s ? s.to_review : '—'} hint="Waiting for your yes or no" tone={s && s.to_review > 0 ? 'warn' : 'default'} />
        <Stat
          label="Spent this month"
          value={budget ? `$${budget.spent_usd.toFixed(2)}` : '—'}
          hint={budget ? `of $${budget.cap_usd.toFixed(2)} cap (estimated)` : undefined}
        />
        <Stat label="Passed checks" value={s ? qualified : '—'} hint="Real, current problem, reachable" />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card title="Next step" className="lg:col-span-1">
          {s && s.to_review > 0 ? (
            <NextStep text={`${s.to_review} post${s.to_review === 1 ? '' : 's'} found by search ${s.to_review === 1 ? 'is' : 'are'} waiting. Confirm the real businesses.`} cta="Review posts" onClick={() => go('review')} />
          ) : s && s.leads_total === 0 ? (
            <NextStep text="No leads yet. Search social platforms for businesses in your niche and city." cta="Find leads" onClick={() => go('find')} />
          ) : (
            <NextStep text="Run another search, or add a business you spotted yourself." cta="Find leads" onClick={() => go('find')} />
          )}
          {budget && (
            <div className="mt-6">
              <div className="flex justify-between text-xs text-slate-500">
                <span>Monthly spending cap</span>
                <span className="tabular-nums">{pct.toFixed(0)}%</span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100">
                <div className={`h-full rounded-full ${pct >= 90 ? 'bg-red-500' : pct >= 70 ? 'bg-amber-500' : 'bg-indigo-500'}`} style={{ width: `${pct}%` }} />
              </div>
              {budget.blocked && <p className="mt-2 text-xs text-red-700">Paid searches are stopped for this month.</p>}
            </div>
          )}
        </Card>

        <Card
          title="Latest leads"
          className="lg:col-span-2"
          action={
            data.leads.length > 0 ? (
              <button type="button" onClick={() => go('leads')} className="text-xs font-medium text-indigo-600 hover:text-indigo-800">
                View all
              </button>
            ) : undefined
          }
        >
          {recent.length === 0 ? (
            <Empty title="No leads yet">Leads appear here only after you confirm them. PAL never shows sample data.</Empty>
          ) : (
            <ul className="divide-y divide-slate-100">
              {recent.map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-900">{l.name}</p>
                    <p className="text-xs text-slate-500">
                      {nicheName(l.niche)} · {countryName(l.country)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    {l.latest_evidence && <Badge tone="indigo">{platformName(l.latest_evidence.platform)}</Badge>}
                    <span className="text-xs text-slate-500">{formatDate(l.created)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function NextStep({ text, cta, onClick }: { text: string; cta: string; onClick: () => void }) {
  return (
    <div>
      <p className="text-sm text-slate-600">{text}</p>
      <button type="button" onClick={onClick} className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-indigo-600 hover:text-indigo-800">
        {cta} <ArrowRight className="h-4 w-4" />
      </button>
    </div>
  );
}
