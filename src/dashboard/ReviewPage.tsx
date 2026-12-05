import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { PageProps } from './Dashboard';
import { api, type Candidate, type IntentClass } from './api';
import { Badge, Button, Card, Empty, inputClass, platformName, relativeDay } from './ui';
import { CLASS_STYLE } from './FindLeadsPage';
import { activeCountries } from '../config/profiles';

const countries = activeCountries();
const SERVICE_NAME: Record<string, string> = { automation: 'PAL Automation', intelligence: 'PAL Intelligence', digital: 'PAL Digital' };
const CAMPAIGN_NAME: Record<string, string> = { buyer: 'Buyer search', procurement: 'Tenders & RFPs', evaluation: 'Vendor evaluation', problem: 'Problem search' };

export function ReviewPage({ data, refresh, notify, go }: PageProps) {
  const [bulk, setBulk] = useState(false);
  if (data.candidates.length === 0) {
    return (
      <Card>
        <Empty title="Nothing to review">
          <p>Run a buying-intent search and the posts it finds will appear here, strongest buyers first.</p>
          <button type="button" onClick={() => go('find')} className="mt-3 text-sm font-medium text-indigo-600 hover:text-indigo-800">
            Find leads
          </button>
        </Empty>
      </Card>
    );
  }
  const counts = data.candidates.reduce<Record<IntentClass, number>>((m, c) => ({ ...m, [c.intent.cls]: (m[c.intent.cls] ?? 0) + 1 }), { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0 });

  const rejectBulk = async (classes: IntentClass[], what: string) => {
    setBulk(true);
    try {
      const r = await api.rejectClasses(classes);
      notify({ kind: 'ok', text: `${r.rejected} ${what} posts rejected. They are marked rejected, not deleted.` });
      await refresh();
    } catch (err) {
      notify({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBulk(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <p className="text-sm text-slate-600">
          Open each post before you confirm it. Confirm only a real business (or organisation) that is asking to buy, comparing providers, or describing a problem PAL solves. PAL sorts them strongest first; the class is PAL's reading of the text, so check it.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {(Object.keys(CLASS_STYLE) as IntentClass[]).map((k) => (
            <Badge key={k} tone={CLASS_STYLE[k].tone}>{CLASS_STYLE[k].label}: {counts[k]}</Badge>
          ))}
          <span className="flex-1" />
          {counts.F > 0 && (
            <Button variant="secondary" disabled={bulk} onClick={() => void rejectBulk(['F'], 'irrelevant')}>
              Reject all irrelevant ({counts.F})
            </Button>
          )}
          {counts.D + counts.E > 0 && (
            <Button variant="ghost" disabled={bulk} onClick={() => void rejectBulk(['D', 'E'], 'weak')}>
              Reject all weak ({counts.D + counts.E})
            </Button>
          )}
        </div>
      </Card>
      {data.candidates.map((c) => (
        <CandidateCard key={c.id} c={c} refresh={refresh} notify={notify} />
      ))}
    </div>
  );
}

function CandidateCard({ c, refresh, notify }: { c: Candidate } & Pick<PageProps, 'refresh' | 'notify'>) {
  const [name, setName] = useState('');
  const [profile, setProfile] = useState('');
  const [country, setCountry] = useState(c.country);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const style = CLASS_STYLE[c.intent.cls];
  const weak = ['D', 'E', 'F'].includes(c.intent.cls);

  const act = async (action: 'confirm' | 'reject') => {
    setBusy(true);
    setError(null);
    try {
      if (action === 'confirm') {
        const r = await api.confirm(c.id, name, profile, country);
        notify({
          kind: 'ok',
          text: r.is_new_business ? `${r.business_name} saved as a lead, with this post as proof. PAL is checking and scoring it now.` : `${r.business_name} was already in PAL; this post was added as more proof.`,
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
    <Card className={weak ? 'opacity-80' : ''}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={style.tone}>{style.label}</Badge>
        <Badge tone="indigo">{platformName(c.platform)}</Badge>
        {c.intent.service && <Badge>{SERVICE_NAME[c.intent.service] ?? c.intent.service}</Badge>}
        {c.campaign && <span className="text-xs text-slate-500">{CAMPAIGN_NAME[c.campaign] ?? c.campaign}</span>}
        <span className="text-xs text-slate-500">
          · {c.published_date ? `posted ${relativeDay(c.published_date)}` : 'post date unknown'}
          {c.intent.deadline && ` · deadline ${relativeDay(c.intent.deadline)}`}
        </span>
        <a href={c.url} target="_blank" rel="noreferrer noopener" className="ml-auto inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:text-indigo-800">
          Open post <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
      <p className="mt-3 text-sm font-medium text-slate-900">{c.title}</p>
      <p className="mt-1 text-sm text-slate-700">{c.snippet.replace(c.title, '').replace(/^\s*—\s*/, '')}</p>
      <p className="mt-2 text-xs text-slate-500">
        <span className="font-medium text-slate-700">Why {style.label.split(' · ')[1].toLowerCase()}:</span> {c.intent.reason}
        {c.intent.matched && <> Words: “{c.intent.matched}”.</>}
      </p>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Business or organisation name" aria-label="Business name" />
        <input className={inputClass} value={profile} onChange={(e) => setProfile(e.target.value)} placeholder="Their website or profile" aria-label="Business profile or website" />
        <select className={inputClass} value={country} onChange={(e) => setCountry(e.target.value)} aria-label="Country">
          <option value="">Country…</option>
          {countries.map((k) => <option key={k.code} value={k.code}>{k.name}</option>)}
        </select>
      </div>
      <div className="mt-4 flex gap-2">
        <Button disabled={busy || !name.trim() || !country} onClick={() => void act('confirm')}>Confirm as lead</Button>
        <Button variant="secondary" disabled={busy} onClick={() => void act('reject')}>Reject</Button>
      </div>
      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
    </Card>
  );
}
