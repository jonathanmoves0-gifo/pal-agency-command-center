import { useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import type { PageProps } from './Dashboard';
import { api, type Candidate, type DateSource, type FreshBand, type IntentClass, type OpenStatus } from './api';
import { Badge, Button, Card, Empty, inputClass, labelClass, platformName, relativeDay } from './ui';
import { CLASS_STYLE } from './FindLeadsPage';
import { activeCountries } from '../config/profiles';

const countries = activeCountries();
const SERVICE_NAME: Record<string, string> = { automation: 'PAL Automation', intelligence: 'PAL Intelligence', digital: 'PAL Digital' };
const CAMPAIGN_NAME: Record<string, string> = { buyer: 'Buyer search', procurement: 'Tenders & RFPs', evaluation: 'Vendor evaluation', problem: 'Problem search' };

/** Freshness bands (Audit & Plan v5.0 §6). */
export const BAND_STYLE: Record<FreshBand, { label: string; tone: 'green' | 'indigo' | 'amber' | 'slate' }> = {
  hot: { label: 'Hot', tone: 'green' },
  warm: { label: 'Warm', tone: 'indigo' },
  cooling: { label: 'Cooling', tone: 'amber' },
  old: { label: 'Old', tone: 'amber' },
  unknown: { label: 'Date unknown', tone: 'slate' },
  expired: { label: 'Expired', tone: 'slate' },
};
const BANDS: FreshBand[] = ['hot', 'warm', 'cooling', 'old', 'unknown', 'expired'];
const SOURCE_NAME: Record<DateSource, string> = {
  page: 'read on the page',
  url_id: 'from the post ID',
  founder: 'checked by you',
  search: 'search date only',
  snippet: 'search snippet only',
};
const PROOF: DateSource[] = ['page', 'url_id', 'founder'];
const OPENABLE = new Set(['website', 'youtube']);

export function ReviewPage({ data, refresh, notify, go }: PageProps) {
  const [bulk, setBulk] = useState(false);
  if (data.candidates.length === 0) {
    return (
      <Card>
        <Empty title="Nothing to review">
          <p>Run a buying-intent search and the posts it finds will appear here, freshest buyers first.</p>
          <button type="button" onClick={() => go('find')} className="mt-3 text-sm font-medium text-indigo-600 hover:text-indigo-800">
            Find leads
          </button>
        </Empty>
      </Card>
    );
  }
  const counts = data.candidates.reduce<Record<IntentClass, number>>((m, c) => ({ ...m, [c.intent.cls]: (m[c.intent.cls] ?? 0) + 1 }), { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0 });
  const bands = data.candidates.reduce<Record<FreshBand, number>>(
    (m, c) => ({ ...m, [c.freshness.band]: (m[c.freshness.band] ?? 0) + 1 }),
    { hot: 0, warm: 0, cooling: 0, old: 0, unknown: 0, expired: 0 }
  );

  const run = async (what: () => Promise<string>) => {
    setBulk(true);
    try {
      notify({ kind: 'ok', text: await what() });
      await refresh();
    } catch (err) {
      notify({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBulk(false);
    }
  };
  const rejectBulk = (classes: IntentClass[], what: string) =>
    run(async () => `${(await api.rejectClasses(classes)).rejected} ${what} posts rejected. They are marked rejected, not deleted.`);

  return (
    <div className="space-y-4">
      <Card>
        <p className="text-sm text-slate-600">
          Freshest real buyers come first. Open each post before you confirm it: check it is a real business asking to buy, comparing providers or describing a problem PAL solves, and note the date it was posted. A post needs a proven date to be confirmed, and expired posts can't be.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500">Freshness:</span>
          {BANDS.map((b) => (
            <Badge key={b} tone={BAND_STYLE[b].tone}>{BAND_STYLE[b].label}: {bands[b]}</Badge>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500">Type:</span>
          {(Object.keys(CLASS_STYLE) as IntentClass[]).map((k) => (
            <Badge key={k} tone={CLASS_STYLE[k].tone}>{CLASS_STYLE[k].label}: {counts[k]}</Badge>
          ))}
        </div>
        <p className="mt-2 text-xs text-slate-400">Counts are for the {data.candidates.length} posts shown here.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={bulk}
            onClick={() =>
              void run(async () => {
                const r = await api.refreshDates();
                return `Checked ${r.checked} posts: ${r.dated} dates found, ${r.opened} pages opened, ${r.closed} found closed. Social posts PAL can't open still need you to check them.`;
              })
            }
          >
            <RefreshCw className="h-4 w-4" /> Find missing dates
          </Button>
          {bands.expired > 0 && (
            <Button variant="secondary" disabled={bulk} onClick={() => void run(async () => `${(await api.rejectExpired()).rejected} expired posts rejected. They are marked rejected, not deleted.`)}>
              Reject all expired
            </Button>
          )}
          {counts.F > 0 && (
            <Button variant="secondary" disabled={bulk} onClick={() => void rejectBulk(['F'], 'irrelevant')}>
              Reject all irrelevant
            </Button>
          )}
          {counts.D + counts.E > 0 && (
            <Button variant="ghost" disabled={bulk} onClick={() => void rejectBulk(['D', 'E'], 'weak')}>
              Reject all weak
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

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : '');

function CandidateCard({ c, refresh, notify }: { c: Candidate } & Pick<PageProps, 'refresh' | 'notify'>) {
  const proven = Boolean(c.date_source && PROOF.includes(c.date_source));
  // A business-list signal already names the business (from its Maps place).
  const [name, setName] = useState(c.connector === 'business_scan' ? c.title : '');
  const [profile, setProfile] = useState('');
  const [country, setCountry] = useState(c.country);
  const [postDate, setPostDate] = useState(proven ? day(c.published_date) : '');
  const [showCheck, setShowCheck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const style = CLASS_STYLE[c.intent.cls];
  const band = BAND_STYLE[c.freshness.band];
  const weak = ['D', 'E', 'F'].includes(c.intent.cls) || c.freshness.band === 'expired';

  const act = async (action: 'confirm' | 'reject' | 'recheck') => {
    setBusy(true);
    setError(null);
    try {
      if (action === 'confirm') {
        const r = await api.confirm(c.id, name, profile, country, postDate);
        notify({
          kind: 'ok',
          text: r.is_new_business ? `${r.business_name} saved as a lead, with this post as proof. PAL is checking and scoring it now.` : `${r.business_name} was already in PAL; this post was added as more proof.`,
        });
      } else if (action === 'recheck') {
        const r = await api.recheck(c.id);
        notify({ kind: 'ok', text: r.note });
      } else {
        await api.reject(c.id);
        notify({ kind: 'ok', text: 'Post rejected.' });
      }
      await refresh();
      setBusy(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <Card className={weak ? 'opacity-80' : ''}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={band.tone}>{band.label}</Badge>
        <Badge tone={style.tone}>{style.label}</Badge>
        <Badge tone="indigo">{platformName(c.platform)}</Badge>
        {c.intent.service && <Badge>{SERVICE_NAME[c.intent.service] ?? c.intent.service}</Badge>}
        {c.campaign && <span className="text-xs text-slate-500">{CAMPAIGN_NAME[c.campaign] ?? c.campaign}</span>}
        <a href={c.url} target="_blank" rel="noreferrer noopener" className="ml-auto inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:text-indigo-800">
          Open post <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        {c.published_date ? `Posted ${relativeDay(c.published_date)} (${day(c.published_date)}, ${SOURCE_NAME[c.date_source ?? 'search']})` : 'Post date unknown'}
        {c.intent.deadline && ` · deadline ${day(c.intent.deadline)}`}
        {` · found ${relativeDay(c.created)}`}
        {c.last_verified_at && ` · checked ${relativeDay(c.last_verified_at)}`}
        {c.open_status && ` · ${c.open_status === 'open' ? 'still open' : c.open_status === 'closed' ? 'closed' : 'status uncertain'}`}
        {c.competition_providers !== null && ` · ${c.competition_providers} provider${c.competition_providers === 1 ? '' : 's'} replying`}
      </p>
      <p className="mt-1 text-xs text-slate-500">{c.freshness.reason}</p>
      <p className="mt-3 text-sm font-medium text-slate-900">{c.title}</p>
      <p className="mt-1 text-sm text-slate-700">{c.snippet.replace(c.title, '').replace(/^\s*—\s*/, '')}</p>
      <p className="mt-2 text-xs text-slate-500">
        <span className="font-medium text-slate-700">Why {style.label.split(' · ')[1].toLowerCase()}:</span> {c.intent.reason}
        {c.intent.matched && <> Words: “{c.intent.matched}”.</>}
      </p>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Business or organisation name" aria-label="Business name" />
        <input className={inputClass} value={profile} onChange={(e) => setProfile(e.target.value)} placeholder="Their website or profile" aria-label="Business profile or website" />
        <select className={inputClass} value={country} onChange={(e) => setCountry(e.target.value)} aria-label="Country">
          <option value="">Country…</option>
          {countries.map((k) => <option key={k.code} value={k.code}>{k.name}</option>)}
        </select>
        <input
          type="date"
          className={inputClass}
          value={postDate}
          onChange={(e) => setPostDate(e.target.value)}
          aria-label="Date the post was published"
          title={proven ? 'Proven date. Change it only if the post shows a different date.' : 'Open the post and enter the date it was posted'}
        />
      </div>
      {!proven && <p className="mt-1 text-xs text-amber-700">Enter the post date from the post itself before you confirm.</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button disabled={busy || !name.trim() || !country || (!proven && !postDate)} onClick={() => void act('confirm')}>Confirm as lead</Button>
        <Button variant="secondary" disabled={busy} onClick={() => void act('reject')}>Reject</Button>
        {OPENABLE.has(c.platform) && (
          <Button variant="ghost" disabled={busy} onClick={() => void act('recheck')}>Recheck page</Button>
        )}
        <Button variant="ghost" disabled={busy} onClick={() => setShowCheck((v) => !v)}>{showCheck ? 'Hide check' : 'Record what you saw'}</Button>
      </div>
      {showCheck && <CheckForm c={c} onSaved={async () => { setShowCheck(false); await refresh(); }} notify={notify} />}
      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
    </Card>
  );
}

/** What Jonathan saw on the post: date, status, competition (§6 recheck, §10). */
function CheckForm({ c, onSaved, notify }: { c: Candidate; onSaved: () => Promise<void> } & Pick<PageProps, 'notify'>) {
  const [postDate, setPostDate] = useState(day(c.published_date));
  const [activity, setActivity] = useState(day(c.last_buyer_activity_at));
  const [status, setStatus] = useState<OpenStatus | ''>(c.open_status ?? '');
  const [providers, setProviders] = useState(c.competition_providers === null ? '' : String(c.competition_providers));
  const [chosen, setChosen] = useState(Boolean(c.provider_chosen));
  const [note, setNote] = useState(c.check_note);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.check(c.id, {
        post_date: postDate || undefined,
        last_activity_date: activity || undefined,
        open_status: status || undefined,
        competition_providers: providers === '' ? undefined : Number(providers),
        provider_chosen: chosen,
        note: note || undefined,
      });
      notify({ kind: 'ok', text: `Saved. This post is now ${r.freshness.label.toLowerCase()}.` });
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="block">
          <span className={labelClass}>Date posted</span>
          <input type="date" className={inputClass} value={postDate} onChange={(e) => setPostDate(e.target.value)} />
        </label>
        <label className="block">
          <span className={labelClass}>Their latest reply or update (if newer)</span>
          <input type="date" className={inputClass} value={activity} onChange={(e) => setActivity(e.target.value)} />
        </label>
        <label className="block">
          <span className={labelClass}>Still open?</span>
          <select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value as OpenStatus | '')}>
            <option value="">Not checked</option>
            <option value="open">Open: still asking</option>
            <option value="closed">Closed: found someone or done</option>
            <option value="uncertain">Can't tell</option>
          </select>
        </label>
        <label className="block">
          <span className={labelClass}>Providers offering in the replies</span>
          <input type="number" min={0} className={inputClass} value={providers} onChange={(e) => setProviders(e.target.value)} placeholder="Count agencies, not comments" />
        </label>
        <label className="flex items-center gap-2 pt-6 text-sm text-slate-700">
          <input type="checkbox" checked={chosen} onChange={(e) => setChosen(e.target.checked)} /> They've chosen someone
        </label>
        <label className="block">
          <span className={labelClass}>Note</span>
          <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. replied to two agencies" />
        </label>
      </div>
      <div className="mt-3 flex gap-2">
        <Button disabled={busy} onClick={() => void save()}>Save check</Button>
      </div>
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}
