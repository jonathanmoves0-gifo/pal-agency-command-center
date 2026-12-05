/**
 * Today: one screen that says where the 50-lead batch stands, what is
 * blocking it, and what to do next. Every number is counted from the database.
 */
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import type { Page, PageProps } from './Dashboard';
import type { Region } from './api';
import { Card, Progress } from './ui';
import { REGION_NAMES } from './BatchPage';

interface Action {
  text: string;
  detail: string;
  page: Page;
  cta: string;
}

export function OverviewPage({ data, go }: PageProps) {
  const b = data.batch;
  const budget = data.summary?.budget;
  if (!b) {
    return <Card><p className="text-sm text-slate-500">{data.loadError ? 'PAL could not load its numbers.' : 'Loading…'}</p></Card>;
  }
  const f = b.funnel;
  const regions: Region[] = ['africa', 'international'];
  const toApprove = regions.reduce((n, r) => n + b.regions[r].picked.filter((l) => l.status !== 'approved').length, 0);

  // What to do next, most useful first.
  const actions: Action[] = [];
  if (f.posts_waiting > 0) {
    actions.push({
      text: `Review ${f.posts_waiting} post${f.posts_waiting === 1 ? '' : 's'} found by search`,
      detail: 'Confirm the real buyers; reject the rest. Confirmed ones are checked and scored automatically.',
      page: 'review',
      cta: 'Review posts',
    });
  }
  if (toApprove > 0) {
    actions.push({
      text: `Approve ${toApprove} lead${toApprove === 1 ? '' : 's'} in your best 50`,
      detail: 'They passed every check. Open each one, look at the proof, then approve.',
      page: 'batch',
      cta: 'Open best 50',
    });
  }
  for (const r of regions) {
    const missing = b.regions[r].target - b.regions[r].picked.length;
    if (missing > 0) {
      actions.push({
        text: `Find ${missing} more ${REGION_NAMES[r].toLowerCase()} lead${missing === 1 ? '' : 's'}`,
        detail: r === 'africa' ? 'Run a buying-intent search for Africa (Automation, Intelligence or Digital).' : 'Run a buying-intent search for International markets.',
        page: 'find',
        cta: 'Find leads',
      });
    }
  }

  const steps = [
    { label: 'Posts found', value: f.posts_found, hint: 'by social search' },
    { label: 'Waiting for you', value: f.posts_waiting, hint: 'to confirm or reject', warn: f.posts_waiting > 0 },
    { label: 'Leads saved', value: f.leads_saved, hint: 'businesses you confirmed' },
    { label: 'Passed checks', value: f.passed_checks, hint: 'real, current problem, reachable' },
    { label: 'In best 50', value: f.in_batch, hint: `of ${b.target}` },
    { label: 'Approved', value: f.approved, hint: 'ready to contact' },
  ];

  return (
    <div className="space-y-6">
      {/* Where the batch stands. */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Your best {b.target} leads</p>
            <p className="mt-1 text-4xl font-semibold tabular-nums text-slate-900">
              {f.in_batch} <span className="text-2xl font-normal text-slate-400">of {b.target} ready</span>
            </p>
            <p className="mt-1 text-sm text-slate-600">{headline(f.in_batch, b.target, f.approved, f.posts_waiting)}</p>
          </div>
          <button type="button" onClick={() => go('batch')} className="inline-flex items-center gap-1.5 text-sm font-medium text-indigo-600 hover:text-indigo-800">
            Open best {b.target} <ArrowRight className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-2">
          {regions.map((r) => {
            const rb = b.regions[r];
            const top = rb.picked[0];
            return (
              <div key={r}>
                <div className="mb-1.5 flex justify-between text-sm">
                  <span className="font-medium text-slate-800">{REGION_NAMES[r]}</span>
                  <span className="tabular-nums text-slate-600">{rb.picked.length} / {rb.target}</span>
                </div>
                <Progress value={rb.picked.length} max={rb.target} tone={rb.picked.length >= rb.target ? 'emerald' : 'indigo'} />
                <p className="mt-1.5 text-xs text-slate-500">
                  {top ? `Top lead: ${top.name} (${top.score} points)` : 'No lead has passed the checks yet.'}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* What to do next. */}
        <Card title="What to do next" className="lg:col-span-2">
          {actions.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-emerald-700">
              <CheckCircle2 className="h-4 w-4" /> Your best {b.target} is full and approved.
            </p>
          ) : (
            <ol className="space-y-4">
              {actions.map((a, i) => (
                <li key={a.text} className="flex items-start gap-4">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-xs font-semibold text-indigo-700">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-900">{a.text}</p>
                    <p className="text-xs text-slate-500">{a.detail}</p>
                  </div>
                  <button type="button" onClick={() => go(a.page)} className="shrink-0 text-sm font-medium text-indigo-600 hover:text-indigo-800">
                    {a.cta}
                  </button>
                </li>
              ))}
            </ol>
          )}
        </Card>

        {/* Spending. */}
        <Card title="Spending this month">
          {budget ? (
            <>
              <p className="text-3xl font-semibold tabular-nums text-slate-900">${budget.spent_usd.toFixed(2)}</p>
              <p className="text-xs text-slate-500">of ${budget.cap_usd.toFixed(2)} cap (estimated)</p>
              <div className="mt-4">
                <Progress value={budget.spent_usd} max={budget.cap_usd} tone={budget.spent_usd / budget.cap_usd >= 0.9 ? 'red' : budget.spent_usd / budget.cap_usd >= 0.7 ? 'amber' : 'indigo'} />
              </div>
              {budget.blocked && <p className="mt-2 text-xs text-red-700">Paid searches are stopped for this month.</p>}
            </>
          ) : (
            <p className="text-sm text-slate-500">—</p>
          )}
        </Card>
      </div>

      {/* The pipeline, step by step. */}
      <Card title="From post to client-ready lead">
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 sm:grid-cols-3 lg:grid-cols-6">
          {steps.map((s) => (
            <div key={s.label} className="bg-white p-4">
              <p className="text-xs text-slate-500">{s.label}</p>
              <p className={`mt-1 text-2xl font-semibold tabular-nums ${s.warn ? 'text-amber-600' : 'text-slate-900'}`}>{s.value}</p>
              <p className="mt-0.5 text-xs text-slate-400">{s.hint}</p>
            </div>
          ))}
        </div>
        {f.posts_rejected > 0 && <p className="mt-3 text-xs text-slate-500">{f.posts_rejected} post{f.posts_rejected === 1 ? '' : 's'} rejected as not useful.</p>}
      </Card>
    </div>
  );
}

function headline(ready: number, target: number, approved: number, waiting: number): string {
  if (ready === 0 && waiting > 0) return `No leads ready yet. ${waiting} posts are waiting for your review: that is where the first leads will come from.`;
  if (ready === 0) return 'No leads ready yet. Run a search to start filling the batch.';
  if (ready >= target) return approved >= target ? 'The batch is full and approved.' : 'The batch is full. Approve the leads to start outreach.';
  return `${target - ready} places still empty. ${approved} approved so far.`;
}
