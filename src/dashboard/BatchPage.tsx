/**
 * The best 50: the top leads PAL has, ranked by score, 20 from Africa and 30
 * international. Only leads that passed every check are listed. Empty places
 * stay empty: PAL never fills them with sample data.
 */
import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { PageProps } from './Dashboard';
import { api, type BatchLead, type Region } from './api';
import { Badge, Button, Card, Empty, Progress, SIGNAL_NAMES, countryName, nicheName, platformName, relativeDay } from './ui';
import { BandBadge, LeadDrawer } from './LeadDrawer';
import { BAND_STYLE } from './ReviewPage';

export const REGION_NAMES: Record<Region, string> = { africa: 'Africa', international: 'International' };

export function BatchPage({ data, refresh, notify, go }: PageProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const b = data.batch;
  if (!b) return <Card><p className="text-sm text-slate-500">Loading…</p></Card>;

  return (
    <div className="space-y-6">
      {openId && <LeadDrawer id={openId} onClose={() => setOpenId(null)} onChanged={refresh} notify={notify} />}
      <p className="text-sm text-slate-600">
        PAL ranks every lead that passed all three checks (real business, a current problem, a way to contact them) and keeps the best{' '}
        {b.regions.africa.target} from Africa and the best {b.regions.international.target} from everywhere else. Click a lead to see the proof and approve it.
      </p>
      {(['africa', 'international'] as Region[]).map((r) => (
        <RegionTable key={r} region={r} batch={b.regions[r]} onOpen={setOpenId} refresh={refresh} notify={notify} go={go} />
      ))}
      {b.not_ready.length > 0 && (
        <Card title={`Not in the batch yet (${b.not_ready.length})`}>
          <ul className="divide-y divide-slate-100">
            {b.not_ready.slice(0, 20).map((l) => (
              <li key={l.id} className="flex cursor-pointer items-center justify-between gap-4 py-2.5 hover:bg-slate-50" onClick={() => setOpenId(l.id)}>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-900">{l.name}</p>
                  <p className="text-xs text-slate-500">{countryName(l.country)} · {nicheName(l.niche)}</p>
                </div>
                <p className="shrink-0 text-right text-xs text-amber-700">{l.status === 'rejected' ? 'You rejected it' : l.failed_checks.join('; ')}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function RegionTable({
  region,
  batch,
  onOpen,
  refresh,
  notify,
  go,
}: {
  region: Region;
  batch: { target: number; picked: BatchLead[]; reserve: BatchLead[] };
  onOpen: (id: string) => void;
} & Pick<PageProps, 'refresh' | 'notify' | 'go'>) {
  const [busy, setBusy] = useState<string | null>(null);
  const empty = batch.target - batch.picked.length;

  const approve = async (l: BatchLead) => {
    setBusy(l.id);
    try {
      await api.decide(l.id, 'approved');
      notify({ kind: 'ok', text: `${l.name} approved.` });
      await refresh();
    } catch (err) {
      notify({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card
      title={`${REGION_NAMES[region]}: best ${batch.target}`}
      action={
        <div className="flex w-48 items-center gap-3">
          <Progress value={batch.picked.length} max={batch.target} tone={batch.picked.length >= batch.target ? 'emerald' : 'indigo'} />
          <span className="shrink-0 text-xs font-medium tabular-nums text-slate-600">{batch.picked.length} / {batch.target}</span>
        </div>
      }
    >
      {batch.picked.length === 0 ? (
        <Empty title={`No ${REGION_NAMES[region].toLowerCase()} leads have passed the checks yet`}>
          <p>Confirm buyers in Review posts, or run a buying-intent search for {region === 'africa' ? 'Africa' : 'International'}.</p>
          <button type="button" onClick={() => go('find')} className="mt-3 text-sm font-medium text-indigo-600 hover:text-indigo-800">Find leads</button>
        </Empty>
      ) : (
        <div className="-mx-5 -my-5 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="w-10 px-5 py-3 font-medium">#</th>
                <th className="px-5 py-3 font-medium">Business</th>
                <th className="px-5 py-3 font-medium">Their problem</th>
                <th className="px-5 py-3 font-medium">Score</th>
                <th className="px-5 py-3 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {batch.picked.map((l, i) => (
                <tr key={l.id} className="cursor-pointer align-top hover:bg-slate-50" onClick={() => onOpen(l.id)}>
                  <td className="px-5 py-3 font-semibold tabular-nums text-slate-400">{i + 1}</td>
                  <td className="px-5 py-3">
                    <p className="font-medium text-slate-900">{l.name}</p>
                    <p className="text-xs text-slate-500">{countryName(l.country)} · {nicheName(l.niche)}</p>
                  </td>
                  <td className="max-w-md px-5 py-3">
                    {l.problem ? (
                      <>
                        <p className="flex items-center gap-2 text-slate-800">
                          {SIGNAL_NAMES[l.problem.category] ?? l.problem.category}
                          <span title={l.problem.band_reason}><Badge tone={BAND_STYLE[l.problem.band].tone}>{BAND_STYLE[l.problem.band].label}</Badge></span>
                        </p>
                        <p className="text-xs text-slate-500">
                          {l.problem.seen && `Posted ${relativeDay(l.problem.seen)}`}
                          {l.problem.expires && ` · goes stale ${relativeDay(l.problem.expires)}`}
                          {l.problem.source_url && (
                            <a href={l.problem.source_url} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className="ml-2 inline-flex items-center gap-0.5 text-indigo-600 hover:text-indigo-800">
                              {platformName(l.problem.platform)} <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </p>
                      </>
                    ) : (
                      <p className="text-xs text-slate-500">{l.why}</p>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-5 py-3">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold tabular-nums text-slate-900">{l.score}</span>
                      <BandBadge band={l.band ?? undefined} gatesPassed />
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-5 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                    {l.status === 'approved' ? (
                      <Badge tone="green">Approved</Badge>
                    ) : (
                      <Button variant="secondary" disabled={busy !== null} onClick={() => void approve(l)}>
                        {busy === l.id ? 'Approving…' : 'Approve'}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {batch.picked.length > 0 && (
        <p className="mt-6 text-xs text-slate-500">
          {empty > 0 ? `${empty} place${empty === 1 ? '' : 's'} still empty. ` : 'All places filled. '}
          {batch.reserve.length > 0 && `${batch.reserve.length} more passed the checks but scored lower; they move up if a lead above them goes stale.`}
        </p>
      )}
    </Card>
  );
}
