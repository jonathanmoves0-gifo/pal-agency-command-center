import { useEffect, useState } from 'react';
import { activeCountries, activeIndustries } from '../config/profiles';
import type { PageProps } from './Dashboard';
import { api, type IntentClass, type PalService, type Region, type SearchQuality } from './api';
import { Badge, Button, Card, inputClass, labelClass } from './ui';

const countries = activeCountries();
const industries = activeIndustries().filter((i) => i.code !== 'general');

/** PAL's three service lines, each its own search campaign. */
const CAMPAIGNS: Array<{ id: PalService; name: string; detail: string }> = [
  { id: 'automation', name: 'PAL Automation', detail: 'CRM, workflow automation, integrations, lead management, appointment booking.' },
  { id: 'intelligence', name: 'PAL Intelligence', detail: 'AI assistants, AI customer support, AI receptionists, agentic systems.' },
  { id: 'digital', name: 'PAL Digital', detail: 'Websites, redesigns, online shops, portals, web apps.' },
];

export const CLASS_STYLE: Record<IntentClass, { label: string; tone: 'green' | 'indigo' | 'amber' | 'slate' }> = {
  A: { label: 'A · Active buyer', tone: 'green' },
  B: { label: 'B · Evaluating vendors', tone: 'indigo' },
  C: { label: 'C · Problem-aware', tone: 'amber' },
  D: { label: 'D · Business trigger', tone: 'slate' },
  E: { label: 'E · Weak signal', tone: 'slate' },
  F: { label: 'F · Irrelevant', tone: 'slate' },
};

/** Fallback sources: only when buying-intent search finds too few. */
const FALLBACKS = [
  { id: 'youtube', label: 'Search YouTube', detail: 'Official YouTube API. Free.' },
  { id: 'google_maps', label: 'Google Maps (fallback)', detail: 'Last resort: listings of businesses, with no buying intent. Use only to confirm an address.' },
];

export function FindLeadsPage({ data, refresh, notify, go }: PageProps) {
  const [market, setMarket] = useState<Region>('africa');
  const [searching, setSearching] = useState<string | null>(null);
  const [quality, setQuality] = useState<SearchQuality | null>(null);
  const intentOn = data.connectors.some((c) => c.id === 'intent_search' && c.active);

  const loadQuality = async () => {
    try {
      setQuality(await api.quality());
    } catch {
      setQuality(null);
    }
  };
  useEffect(() => {
    void loadQuality();
  }, []);

  const searchIntent = async (service: PalService, name: string) => {
    setSearching(service);
    notify(null);
    try {
      const r = await api.run('intent_search', { service, market });
      await refresh();
      await loadQuality();
      const c = r.by_class;
      const mix = c ? ` Buyers: ${c.A}, evaluating vendors: ${c.B}, problem-aware: ${c.C}, weak or irrelevant: ${c.D + c.E + c.F}.` : '';
      notify({
        kind: (r.to_review ?? 0) > 0 ? 'ok' : 'warn',
        text: (r.to_review ?? 0) > 0
          ? `${name}, ${market === 'africa' ? 'Africa' : 'International'}: ${r.found} results, ${r.to_review} new posts to review.${mix}`
          : `${name}: ${r.found} results, none new.`,
      });
      if ((r.to_review ?? 0) > 0) go('review');
    } catch (err) {
      notify({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSearching(null);
    }
  };

  return (
    <div className="space-y-6">
      <Card
        title="Find businesses that want to buy"
        action={
          <div className="flex rounded-lg border border-slate-200 p-0.5 text-sm" role="group" aria-label="Market">
            {(['africa', 'international'] as Region[]).map((m) => (
              <button key={m} type="button" onClick={() => setMarket(m)} className={`rounded-md px-3 py-1 ${market === m ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'}`}>
                {m === 'africa' ? 'Africa' : 'International'}
              </button>
            ))}
          </div>
        }
      >
        <p className="mb-4 text-sm text-slate-600">
          Each search looks for people asking for a provider, tenders and RFPs, businesses replacing their tools, and owners describing the problem, all from the last 60 days. It searches Google's index of public Facebook, LinkedIn and Reddit posts and tender sites; it does not log in to those platforms. About $0.07 a search.
        </p>
        {!intentOn ? (
          <p className="text-sm text-slate-500">Search is switched off: add the Apify token on the server. See Connections.</p>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {CAMPAIGNS.map((c) => (
              <div key={c.id} className="flex flex-col rounded-lg border border-slate-200 p-4">
                <p className="text-sm font-semibold text-slate-900">{c.name}</p>
                <p className="mt-1 flex-1 text-xs text-slate-500">{c.detail}</p>
                <div className="mt-4">
                  <Button disabled={searching !== null} onClick={() => void searchIntent(c.id, c.name)}>
                    {searching === c.id ? 'Searching… (up to 2 min)' : `Search ${market === 'africa' ? 'Africa' : 'International'}`}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {intentOn && <OpportunityHunt market={market} refresh={refresh} notify={notify} go={go} searching={searching} setSearching={setSearching} loadQuality={loadQuality} />}

      <QualityCard q={quality} />

      <Fallbacks data={data} refresh={refresh} notify={notify} searching={searching} setSearching={setSearching} />

      <CaptureForm refresh={refresh} notify={notify} />
    </div>
  );
}

/** Opportunity hunters (Audit & Plan v5.0 §5): growth, operations and technology signals in the two first industries. */
function OpportunityHunt({ market, refresh, notify, go, searching, setSearching, loadQuality }: Pick<PageProps, 'refresh' | 'notify' | 'go'> & {
  market: Region;
  searching: string | null;
  setSearching: (s: string | null) => void;
  loadQuality: () => Promise<void>;
}) {
  const hunts = industries.filter((i) => i.code === 'dental' || i.code === 'home_services');
  const run = async (niche: string, name: string) => {
    const key = `hunt:${niche}`;
    setSearching(key);
    notify(null);
    try {
      const r = await api.run('intent_search', { niche, market, hunt: 'opportunities' });
      await refresh();
      await loadQuality();
      const c = r.by_class;
      const mix = c ? ` Buyers: ${c.A + c.B}, problem or plans to improve: ${c.C}, growth news: ${c.D}, weak or irrelevant: ${c.E + c.F}.` : '';
      notify({ kind: (r.to_review ?? 0) > 0 ? 'ok' : 'warn', text: `${name}: ${r.found} results, ${r.to_review ?? 0} new to review.${mix}` });
      if ((r.to_review ?? 0) > 0) go('review');
    } catch (err) {
      notify({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSearching(null);
    }
  };
  return (
    <Card title="Find businesses that are growing or changing systems">
      <p className="mb-4 text-sm text-slate-600">
        Looks for new branches and openings, owners planning to improve booking or follow-up, and businesses choosing new practice or field-service software, from the last 60 days. Same Google index as above; about $0.07 a search.
      </p>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {hunts.map((i) => (
          <div key={i.code} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-4">
            <p className="text-sm font-semibold text-slate-900">{i.name}</p>
            <Button variant="secondary" disabled={searching !== null} onClick={() => void run(i.code, i.name)}>
              {searching === `hunt:${i.code}` ? 'Searching… (up to 2 min)' : `Search ${market === 'africa' ? 'Africa' : 'International'}`}
            </Button>
          </div>
        ))}
      </div>
    </Card>
  );
}

function pct(v: number | null, of?: number) {
  return v === null ? '—' : `${v}%${of !== undefined ? ` of ${of}` : ''}`;
}

/** Search accuracy, measured from PAL's own records (§10 of the Buying Intent brief). */
function QualityCard({ q }: { q: SearchQuality | null }) {
  if (!q) return null;
  return (
    <Card title="Search accuracy (measured)">
      {q.posts === 0 ? (
        <p className="text-sm text-slate-500">No searches yet.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <Metric label="Active buyers + evaluating" value={`${q.buyer_rate}%`} hint={`of ${q.posts} posts found`} />
            <Metric label="Problem-aware" value={`${q.problem_aware_rate}%`} hint="of posts found" />
            <Metric label="False positives" value={pct(q.false_positive_rate)} hint={`buyers you rejected, of ${q.reviewed_buyers} reviewed`} />
            <Metric label="Business verified" value={pct(q.business_verification_rate)} hint={`of ${q.checked_leads} checked leads`} />
            <Metric label="Contact verified" value={pct(q.contact_verification_rate)} hint={`of ${q.checked_leads} checked leads`} />
            <Metric label="Weak or irrelevant" value={`${q.posts ? Math.round(((q.by_class.D + q.by_class.E + q.by_class.F) / q.posts) * 100) : 0}%`} hint="filtered to the bottom" />
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {(Object.keys(CLASS_STYLE) as IntentClass[]).map((k) => (
              <Badge key={k} tone={CLASS_STYLE[k].tone}>{CLASS_STYLE[k].label}: {q.by_class[k]}</Badge>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-500">Includes posts from older searches, classified with today's rules. False positives count only posts you have confirmed or rejected.</p>
        </>
      )}
    </Card>
  );
}

function Metric({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div>
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{value}</p>
      <p className="text-xs text-slate-400">{hint}</p>
    </div>
  );
}

function Fallbacks({ data, refresh, notify, searching, setSearching }: Pick<PageProps, 'data' | 'refresh' | 'notify'> & { searching: string | null; setSearching: (s: string | null) => void }) {
  const [country, setCountry] = useState(countries[0]?.code ?? '');
  const [niche, setNiche] = useState(industries[0]?.code ?? '');
  const [city, setCity] = useState('');
  const active = FALLBACKS.filter((x) => data.connectors.some((c) => c.id === x.id && c.active));
  if (active.length === 0) return null;

  const run = async (id: string, label: string) => {
    setSearching(id);
    notify(null);
    try {
      const r = await api.run(id, { country, niche, city });
      await refresh();
      notify({ kind: 'ok', text: `${label}: ${r.found} found, ${r.added ?? 0} new businesses saved, ${r.duplicates ?? 0} already in PAL.` });
    } catch (err) {
      notify({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSearching(null);
    }
  };

  return (
    <Card title="Fallback sources (no buying intent)">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label className={labelClass} htmlFor="f-country">Country</label>
          <select id="f-country" className={inputClass} value={country} onChange={(e) => setCountry(e.target.value)}>
            {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label className={labelClass} htmlFor="f-niche">Niche</label>
          <select id="f-niche" className={inputClass} value={niche} onChange={(e) => setNiche(e.target.value)}>
            {industries.map((i) => <option key={i.code} value={i.code}>{i.name}</option>)}
          </select>
        </div>
        <div>
          <label className={labelClass} htmlFor="f-city">City (optional)</label>
          <input id="f-city" className={inputClass} value={city} onChange={(e) => setCity(e.target.value)} placeholder="e.g. Kampala" />
        </div>
      </div>
      <div className="mt-5 space-y-3">
        {active.map((x) => (
          <div key={x.id} className="flex flex-col gap-2 rounded-lg border border-slate-100 p-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-slate-500">{x.detail}</p>
            <Button variant="secondary" disabled={searching !== null} onClick={() => void run(x.id, x.label)}>
              {searching === x.id ? 'Searching…' : x.label}
            </Button>
          </div>
        ))}
      </div>
    </Card>
  );
}

function CaptureForm({ refresh, notify }: Pick<PageProps, 'refresh' | 'notify'>) {
  const [link, setLink] = useState('');
  const [name, setName] = useState('');
  const [extra, setExtra] = useState('');
  const [country, setCountry] = useState(countries[0]?.code ?? '');
  const [niche, setNiche] = useState('general');
  const [seen, setSeen] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    notify(null);
    try {
      const r = await api.capture({ link, business_name: name, extra_links: extra.trim() ? [extra.trim()] : [], country, niche, what_you_saw: seen });
      const base = r.is_new_business
        ? `${r.business_name} saved as a new lead, with this link as proof.`
        : `${r.business_name} is already in PAL. This link was added to it as more proof.`;
      const dup = r.possible_duplicates.length
        ? ` Check by hand: ${r.possible_duplicates.map((d) => d.name).join(', ')} has the same name but different links.`
        : '';
      notify({ kind: dup ? 'warn' : 'ok', text: base + dup });
      setLink('');
      setExtra('');
      setSeen('');
      setName('');
      await refresh();
    } catch (err) {
      notify({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Add a business you saw yourself">
      <p className="mb-4 text-sm text-slate-500">
        Saw a business asking for a provider, a tender, or an owner describing a problem PAL solves? Paste the link. PAL saves it with today's date as proof.
      </p>
      <form onSubmit={(e) => void submit(e)} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className={labelClass} htmlFor="c-link">Link where you saw it</label>
          <input id="c-link" className={inputClass} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://www.instagram.com/…" required />
        </div>
        <div>
          <label className={labelClass} htmlFor="c-name">Business name</label>
          <input id="c-name" className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div>
          <label className={labelClass} htmlFor="c-extra">Their website or profile (if the link is a post)</label>
          <input id="c-extra" className={inputClass} value={extra} onChange={(e) => setExtra(e.target.value)} />
        </div>
        <div>
          <label className={labelClass} htmlFor="c-country">Country</label>
          <select id="c-country" className={inputClass} value={country} onChange={(e) => setCountry(e.target.value)}>
            {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label className={labelClass} htmlFor="c-niche">Niche</label>
          <select id="c-niche" className={inputClass} value={niche} onChange={(e) => setNiche(e.target.value)}>
            {activeIndustries().map((i) => <option key={i.code} value={i.code}>{i.name}</option>)}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className={labelClass} htmlFor="c-seen">What you saw</label>
          <textarea id="c-seen" className={`${inputClass} min-h-[72px]`} value={seen} onChange={(e) => setSeen(e.target.value)} placeholder='e.g. "Looking for someone to set up a booking system for my clinic", posted 2 days ago' required />
        </div>
        <div className="sm:col-span-2">
          <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save lead'}</Button>
        </div>
      </form>
    </Card>
  );
}
