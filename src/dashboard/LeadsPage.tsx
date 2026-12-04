import { useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { PageProps } from './Dashboard';
import { api } from './api';
import { Badge, Card, Empty, countryName, formatDate, inputClass, nicheName, platformName } from './ui';

export function LeadsPage({ data, refresh, notify, go }: PageProps) {
  const [filter, setFilter] = useState('');
  const [lookingUp, setLookingUp] = useState<string | null>(null);
  const apolloOn = Boolean(data.summary?.apollo);

  const leads = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return f ? data.leads.filter((l) => `${l.name} ${l.domain ?? ''} ${l.niche} ${l.country}`.toLowerCase().includes(f)) : data.leads;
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
    <Card
      title={`${data.leads.length} lead${data.leads.length === 1 ? '' : 's'}`}
      action={<input className={`${inputClass} w-56`} value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by name or website" aria-label="Filter leads" />}
    >
      <div className="-mx-5 -my-5 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-5 py-3 font-medium">Business</th>
              <th className="px-5 py-3 font-medium">Market</th>
              <th className="px-5 py-3 font-medium">Latest proof</th>
              <th className="px-5 py-3 font-medium">Added</th>
              <th className="px-5 py-3 font-medium">Status</th>
              {apolloOn && <th className="px-5 py-3 font-medium" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {leads.map((l) => (
              <tr key={l.id} className="align-top hover:bg-slate-50/60">
                <td className="px-5 py-3">
                  <p className="font-medium text-slate-900">{l.name}</p>
                  {l.domain && <p className="text-xs text-slate-500">{l.domain}</p>}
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
                  <Badge tone={l.identity_status === 'verified' ? 'green' : 'amber'}>{l.identity_status === 'verified' ? 'Verified' : 'Not yet checked'}</Badge>
                </td>
                {apolloOn && (
                  <td className="whitespace-nowrap px-5 py-3 text-right">
                    {l.domain ? (
                      <button type="button" disabled={lookingUp !== null} onClick={() => void lookup(l.id)} className="text-xs font-medium text-indigo-600 hover:text-indigo-800 disabled:opacity-50">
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
    </Card>
  );
}
