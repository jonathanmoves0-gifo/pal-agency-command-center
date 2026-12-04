import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { PageProps } from './Dashboard';
import { api, type Candidate } from './api';
import { Badge, Button, Card, Empty, countryName, inputClass, nicheName, platformName } from './ui';

const SIGNAL_LABEL: Record<string, string> = {
  complaint: 'Complaint',
  hiring: 'Hiring',
  social_question: 'Customer question',
  ads: 'Ads',
  site_change: 'Website change',
};

export function ReviewPage({ data, refresh, notify, go }: PageProps) {
  if (data.candidates.length === 0) {
    return (
      <Card>
        <Empty title="Nothing to review">
          <p>Run a social media search and the posts it finds will appear here.</p>
          <button type="button" onClick={() => go('find')} className="mt-3 text-sm font-medium text-indigo-600 hover:text-indigo-800">
            Find leads
          </button>
        </Empty>
      </Card>
    );
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        Open each post. Confirm it only if a real local business posted it (or is named in it) and it shows a problem PAL can fix. Posts showing a problem are listed first; reject the rest.
      </p>
      {data.candidates.map((c) => (
        <CandidateCard key={c.id} c={c} refresh={refresh} notify={notify} />
      ))}
    </div>
  );
}

function CandidateCard({ c, refresh, notify }: { c: Candidate } & Pick<PageProps, 'refresh' | 'notify'>) {
  const [name, setName] = useState(c.title === '(name not shown)' ? '' : c.title);
  const [profile, setProfile] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (action: 'confirm' | 'reject') => {
    setBusy(true);
    setError(null);
    try {
      if (action === 'confirm') {
        const r = await api.confirm(c.id, name, profile);
        notify({
          kind: 'ok',
          text: r.is_new_business ? `${r.business_name} saved as a lead, with this post as proof.` : `${r.business_name} was already in PAL; this post was added as more proof.`,
        });
      } else {
        await api.reject(c.id);
        notify({ kind: 'ok', text: 'Post rejected.' });
      }
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="indigo">{platformName(c.platform)}</Badge>
        {c.signal ? (
          <Badge tone="green">{SIGNAL_LABEL[c.signal.category] ?? c.signal.category}: “{c.signal.matched}”</Badge>
        ) : (
          <Badge>No problem shown</Badge>
        )}
        <span className="text-xs text-slate-500">
          {nicheName(c.niche)} · {countryName(c.country)}
        </span>
        <a href={c.url} target="_blank" rel="noreferrer noopener" className="ml-auto inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:text-indigo-800">
          Open post <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
      <p className="mt-3 text-sm text-slate-700">{c.snippet}</p>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Business name" aria-label="Business name" />
        <input className={inputClass} value={profile} onChange={(e) => setProfile(e.target.value)} placeholder="Their profile or website (if the post doesn't show it)" aria-label="Business profile or website" />
      </div>
      <div className="mt-4 flex gap-2">
        <Button disabled={busy || !name.trim()} onClick={() => void act('confirm')}>Confirm as lead</Button>
        <Button variant="secondary" disabled={busy} onClick={() => void act('reject')}>Reject</Button>
      </div>
      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
    </Card>
  );
}
