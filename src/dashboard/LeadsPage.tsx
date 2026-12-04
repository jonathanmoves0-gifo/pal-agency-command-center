import { useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { PageProps } from './Dashboard';
import { api } from './api';
import { Badge, Card, Empty, countryName, formatDate, inputClass, nicheName, platformName } from './ui';
import { BandBadge, LeadDrawer } from './LeadDrawer';

export function LeadsPage({ data, refresh, notify, go }: PageProps) {
  const [filter, setFilter] = useState('');
  const [lookingUp, setLookingUp] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const apolloOn = Boolean(data.summary?.apollo);

  const leads = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const list = f ? data.leads.filter((l) => `${l.name} ${l.domain ?? ''} ${l.niche} ${l.country}`.toLowerCase().includes(f)) : data.leads;
    const rank = (l: (typeof list)[number]) => (l.score ? (l.score.gates_passed ? 1000 + l.score.total : l.score.total) : -1);
    return [...list].sort((a, b) => rank(b) - rank(a));
  }, [data.leads, filter]);

  const lookup = async (id: string) => {
    setLookingUp(id);
    notify(null);
    try {
      const r = await api.apollo(id);
      notify({ kind: r.found ? 'ok' : 'warn', text: r.summary });
      await refresh();
    } catch (err) {
      notify({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setLookingUp(null);
    }
  };

  if (data.leads.length === 0) {
    return (
      <Card>
        <Empty title="No leads yet">
          <p>Leads appear here once you confirm a post or add a business yourself.</p>
          <button type="button" onClick={() => go('find')} className="mt-3 text-sm font-medium text-indigo-600 hover:text-indigo-800">
            Find leads
          </button>
        </Empty>
      </Card>
    );
  }

  return (
    <>
    {openId && <LeadDrawer id={openId} onClose={() => setOpenId(null)} onChanged={refresh} notify={notify} />}
    <Card
      title={`${data.leads.length} lead${data.leads.length === 1 ? '' : 's'}`}
      action={<input className={`${inputClass} w-56`} value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by name or website" aria-label="Filter leads" />}
    >
      <div className="-mx-5 -my-5 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-5 py-3 font-medium">Business</th>
              <th className="px-5 py-3 font-medium">Score</th>
              <th className="px-5 py-3 font-medium">Market</th>
              <th className="px-5 py-3 font-medium">Latest proof</th>
              <th className="px-5 py-3 font-medium">Added</th>
              <th className="px-5 py-3 font-medium">Identity</th>
              {apolloOn && <th className="px-5 py-3 font-medium" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {leads.map((l) => (
              <tr key={l.id} className="cursor-pointer align-top hover:bg-slate-50" onClick={() => setOpenId(l.id)}>
                <td className="px-5 py-3">
                  <p className="font-medium text-slate-900">{l.name}</p>
                  {l.domain && <p className="text-xs text-slate-500">{l.domain}</p>}
                  {l.status === 'approved' && <Badge tone="green">Approved</Badge>}
                  {l.status === 'rejected' && <Badge>Rejected</Badge>}
                </td>
                <td className="whitespace-nowrap px-5 py-3">
                  <div className="flex items-center gap-2">
                    {l.score && <span className="font-semibold tabular-nums text-slate-900">{l.score.total}</span>}
                    <BandBadge band={l.score?.band} gatesPassed={l.score?.gates_passed} />
                  </div>
                </td>
                <td className="px-5 py-3 text-slate-600">
                  {nicheName(l.niche)}
                  <p className="text-xs text-slate-500">{countryName(l.country)}</p>
                </td>
                <td className="max-w-sm px-5 py-3">
                  {l.latest_evidence ? (
                    <>
                      <a href={l.latest_evidence.source_url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-800">
                        {platformName(l.latest_evidence.platform)} <ExternalLink className="h-3 w-3" />
                      </a>
                      <p className="line-clamp-2 text-xs text-slate-500">{l.latest_evidence.excerpt}</p>
                    </>
                  ) : (
                    <span className="text-xs text-slate-400">—</span>
                  )}
                </td>
                <td className="whitespace-nowrap px-5 py-3 text-slate-600">{formatDate(l.created)}</td>
                <td className="px-5 py-3">
                  <Badge tone={l.identity_status === 'verified' ? 'green' : l.identity_status === 'probable' ? 'indigo' : 'amber'}>
                    {l.identity_status === 'verified' ? 'Confirmed' : l.identity_status === 'probable' ? 'Likely real' : 'Not confirmed'}
                  </Badge>
                </td>
                {apolloOn && (
                  <td className="whitespace-nowrap px-5 py-3 text-right">
                    {l.domain ? (
                      <button type="button" disabled={lookingUp !== null} onClick={(e) => { e.stopPropagation(); void lookup(l.id); }} className="text-xs font-medium text-indigo-600 hover:text-indigo-800 disabled:opacity-50">
                        {lookingUp === l.id ? 'Looking up…' : 'Company lookup'}
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400" title="Apollo needs the business's website">No website</span>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {leads.length === 0 && <p className="px-5 py-6 text-sm text-slate-500">No leads match that filter.</p>}
      </div>
      <p className="mt-6 text-xs text-slate-500">Click a lead to check it, see its score with the reason for every point, and approve or reject it.</p>
    </Card>
    </>
  );
}
