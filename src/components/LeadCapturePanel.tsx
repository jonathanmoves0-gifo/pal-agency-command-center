import { useCallback, useEffect, useState } from 'react';
import { Link2, RefreshCw } from 'lucide-react';
import { authFetch } from '../auth/firebaseClient';
import { activeCountries, activeIndustries } from '../config/profiles';

interface ConnectorStatus {
  id: string;
  name: string;
  tier: number;
  active: boolean;
  note: string;
}

interface RecentBusiness {
  id: string;
  name: string;
  country: string;
  niche: string;
  domain?: string;
  created: string;
  latest_evidence: { source_url: string; platform: string; excerpt: string; observed_date: string | null } | null;
}

interface CaptureResult {
  business_name: string;
  is_new_business: boolean;
  possible_duplicates: Array<{ id: string; name: string }>;
}

interface Candidate {
  id: string;
  connector: string;
  platform: string;
  url: string;
  title: string;
  snippet: string;
}

/** Search buttons, in v4.4 priority order: social first, maps last. */
const SEARCHES: Array<{ id: string; label: string; primary?: boolean; fallback?: boolean }> = [
  { id: 'social_search', label: 'Find posts on social media', primary: true },
  { id: 'youtube', label: 'Find on YouTube' },
  { id: 'google_maps', label: 'Google Maps (fallback only)', fallback: true },
];

const countries = activeCountries();
const industries = activeIndustries();

async function readJson<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

/** v4.4 Phase 2: founder capture + connector status + recently added businesses. */
export function LeadCapturePanel() {
  const [link, setLink] = useState('');
  const [name, setName] = useState('');
  const [extraLink, setExtraLink] = useState('');
  const [country, setCountry] = useState(countries[0]?.code ?? '');
  const [niche, setNiche] = useState(industries[0]?.code ?? '');
  const [seen, setSeen] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'warn' | 'error'; text: string } | null>(null);

  const [connectors, setConnectors] = useState<ConnectorStatus[]>([]);
  const [recent, setRecent] = useState<RecentBusiness[]>([]);
  const [recentError, setRecentError] = useState<string | null>(null);
  const [city, setCity] = useState('');
  const [searching, setSearching] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [apolloOn, setApolloOn] = useState(false);
  const [lookingUp, setLookingUp] = useState<string | null>(null);

  const loadRecent = useCallback(async () => {
    try {
      const data = await readJson<{ businesses: RecentBusiness[] }>(await authFetch('/api/discovery/recent'));
      setRecent(data.businesses);
      setRecentError(null);
    } catch (err) {
      setRecentError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const loadCandidates = useCallback(async () => {
    try {
      const data = await readJson<{ candidates: Candidate[] }>(await authFetch('/api/discovery/candidates'));
      setCandidates(data.candidates);
    } catch {
      setCandidates([]);
    }
  }, []);

  useEffect(() => {
    void loadRecent();
    void loadCandidates();
    void authFetch('/api/discovery/connectors')
      .then((r) => readJson<{ connectors: ConnectorStatus[]; apollo?: boolean }>(r))
      .then((d) => {
        setConnectors(d.connectors);
        setApolloOn(Boolean(d.apollo));
      })
      .catch(() => setConnectors([]));
  }, [loadRecent, loadCandidates]);

  const handleCapture = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const result = await readJson<CaptureResult>(
        await authFetch('/api/discovery/capture', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            link,
            business_name: name,
            extra_links: extraLink.trim() ? [extraLink.trim()] : [],
            country,
            niche,
            what_you_saw: seen,
          }),
        })
      );
      const base = result.is_new_business
        ? `Saved ${result.business_name} as a new business, with this link as evidence.`
        : `${result.business_name} is already in PAL. The new evidence was added to it.`;
      const warn = result.possible_duplicates.length
        ? ` Check by hand: ${result.possible_duplicates.map((d) => d.name).join(', ')} has the same name but different links.`
        : '';
      setMessage({ kind: warn ? 'warn' : 'ok', text: base + warn });
      setLink('');
      setExtraLink('');
      setSeen('');
      if (result.is_new_business) setName('');
      void loadRecent();
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const activeSearches = SEARCHES.filter((x) => connectors.some((c) => c.id === x.id && c.active));

  const handleSearch = async (connectorId: string, label: string) => {
    setSearching(connectorId);
    setMessage(null);
    try {
      const r = await readJson<{ found: number; added?: number; duplicates?: number; to_review?: number; already_seen?: number }>(
        await authFetch('/api/discovery/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ connector: connectorId, country, niche, city }),
        })
      );
      setMessage({
        kind: 'ok',
        text:
          r.to_review !== undefined
            ? `${label}: found ${r.found} posts. ${r.to_review} new to review below${r.already_seen ? `, ${r.already_seen} seen before` : ''}.`
            : `${label}: found ${r.found}, added ${r.added} new ${r.added === 1 ? 'business' : 'businesses'}, ${r.duplicates} already in PAL.`,
      });
      void loadRecent();
      void loadCandidates();
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSearching(null);
    }
  };

  const handleApollo = async (b: RecentBusiness) => {
    setLookingUp(b.id);
    setMessage(null);
    try {
      const r = await readJson<{ found: boolean; summary: string }>(
        await authFetch(`/api/leads/${b.id}/apollo`, { method: 'POST' })
      );
      setMessage({ kind: r.found ? 'ok' : 'warn', text: r.summary });
      void loadRecent();
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setLookingUp(null);
    }
  };

  const onReviewed = (text: string) => {
    setMessage({ kind: 'ok', text });
    void loadRecent();
    void loadCandidates();
  };

  const input =
    'w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F172A] focus:outline-none';
  const label = 'block text-xs font-medium text-[#475569] mb-1';

  return (
    <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-sm space-y-5">
      <div className="flex items-center gap-2">
        <Link2 className="h-4 w-4 text-[#0F172A]" />
        <h2 className="text-sm font-semibold text-[#0F172A]">Add a lead from a link</h2>
      </div>
      <p className="text-xs text-[#475569]">
        Saw a business on Instagram, Facebook, TikTok, LinkedIn or anywhere else showing a problem PAL can fix? Paste the link.
        PAL saves the business with the link and today's date as evidence, and spots it if it is already saved.
      </p>

      <form onSubmit={(e) => void handleCapture(e)} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className={label} htmlFor="cap-link">Link where you saw it</label>
          <input id="cap-link" className={input} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://www.instagram.com/victoriadental/" required />
        </div>
        <div>
          <label className={label} htmlFor="cap-name">Business name</label>
          <input id="cap-name" className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="Victoria Dental Clinic" required />
        </div>
        <div>
          <label className={label} htmlFor="cap-extra">Their website or profile (if the link is a post)</label>
          <input id="cap-extra" className={input} value={extraLink} onChange={(e) => setExtraLink(e.target.value)} placeholder="victoriadental.ug" />
        </div>
        <div>
          <label className={label} htmlFor="cap-country">Country</label>
          <select id="cap-country" className={input} value={country} onChange={(e) => setCountry(e.target.value)}>
            {countries.map((c) => (
              <option key={c.code} value={c.code}>{c.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="cap-niche">Niche</label>
          <select id="cap-niche" className={input} value={niche} onChange={(e) => setNiche(e.target.value)}>
            {industries.map((i) => (
              <option key={i.code} value={i.code}>{i.name}</option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className={label} htmlFor="cap-seen">What you saw</label>
          <textarea id="cap-seen" className={`${input} min-h-[64px]`} value={seen} onChange={(e) => setSeen(e.target.value)} placeholder='e.g. "We are hiring a receptionist" posted 2 days ago' required />
        </div>
        <div className="sm:col-span-2">
          <button type="submit" disabled={busy} className="rounded-lg bg-[#0F172A] px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
            {busy ? 'Saving…' : 'Save lead'}
          </button>
        </div>
      </form>

      {activeSearches.length > 0 && (
        <div className="space-y-2 border-t border-[#E2E8F0] pt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[#475569]">Search for leads</h3>
          <p className="text-xs text-[#475569]">
            Uses the country and niche above. Social media comes first; Google Maps is only a fallback when social search finds too few.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex-1 min-w-[160px]">
              <label className={label} htmlFor="search-city">City (optional)</label>
              <input id="search-city" className={input} value={city} onChange={(e) => setCity(e.target.value)} placeholder="Kampala" />
            </div>
            {activeSearches.map((x) => (
              <button
                key={x.id}
                type="button"
                onClick={() => void handleSearch(x.id, x.label)}
                disabled={searching !== null}
                className={
                  x.primary
                    ? 'rounded-lg bg-[#0F172A] px-4 py-2 text-sm font-medium text-white disabled:opacity-60'
                    : x.fallback
                      ? 'rounded-lg px-3 py-2 text-xs text-[#475569] underline disabled:opacity-60'
                      : 'rounded-lg border border-[#0F172A] px-4 py-2 text-sm font-medium text-[#0F172A] disabled:opacity-60'
                }
              >
                {searching === x.id ? 'Searching…' : x.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {message && (
        <p
          className={`text-sm ${
            message.kind === 'error' ? 'text-[#B91C1C]' : message.kind === 'warn' ? 'text-[#92400E]' : 'text-[#166534]'
          }`}
        >
          {message.text}
        </p>
      )}

      {candidates.length > 0 && (
        <div className="border-t border-[#E2E8F0] pt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[#475569]">Posts to review ({candidates.length})</h3>
          <p className="mt-1 text-xs text-[#475569]">
            Open each post. Confirm it only if a real local business posted it and it shows a problem PAL can fix. Nothing becomes a lead until you confirm it.
          </p>
          <ul className="mt-2 divide-y divide-[#F1F5F9]">
            {candidates.map((cand) => (
              <CandidateRow key={cand.id} candidate={cand} inputClass={input} onDone={onReviewed} />
            ))}
          </ul>
        </div>
      )}

      <div className="border-t border-[#E2E8F0] pt-4">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[#475569]">Recently added businesses</h3>
          <button type="button" onClick={() => void loadRecent()} className="text-[#475569] hover:text-[#0F172A]" aria-label="Refresh">
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
        {recentError ? (
          <p className="mt-2 text-xs text-[#92400E]">{recentError}</p>
        ) : recent.length === 0 ? (
          <p className="mt-2 text-xs text-[#475569]">None yet. Add your first lead above.</p>
        ) : (
          <ul className="mt-2 divide-y divide-[#F1F5F9]">
            {recent.map((b) => (
              <li key={b.id} className="py-2 text-sm">
                <div className="flex justify-between gap-3">
                  <span className="font-medium text-[#0F172A]">{b.name}</span>
                  <span className="text-xs text-[#475569]">{b.country} · {b.niche.replace('_', ' ')}</span>
                </div>
                {apolloOn && b.domain && (
                  <button
                    type="button"
                    disabled={lookingUp !== null}
                    onClick={() => void handleApollo(b)}
                    className="text-xs text-[#0F172A] underline disabled:opacity-60"
                  >
                    {lookingUp === b.id ? 'Looking up…' : 'Company lookup (Apollo, uses Apollo credits)'}
                  </button>
                )}
                {b.latest_evidence && (
                  <p className="text-xs text-[#475569]">
                    <a href={b.latest_evidence.source_url} target="_blank" rel="noreferrer noopener" className="underline">
                      {b.latest_evidence.platform}
                    </a>{' '}
                    · seen {b.latest_evidence.observed_date ? new Date(b.latest_evidence.observed_date).toLocaleDateString() : '—'} ·{' '}
                    {b.latest_evidence.excerpt.slice(0, 120)}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {connectors.length > 0 && (
        <details className="border-t border-[#E2E8F0] pt-3 text-xs text-[#475569]">
          <summary className="cursor-pointer font-medium">Platforms ({connectors.filter((c) => c.active).length} of {connectors.length} on)</summary>
          <ul className="mt-2 space-y-1">
            {connectors.map((c) => (
              <li key={c.id}>
                <span className={c.active ? 'text-[#166534]' : 'text-[#475569]'}>{c.active ? 'On' : 'Off'}</span> · Tier {c.tier} ·{' '}
                <span className="font-medium text-[#0F172A]">{c.name}</span>: {c.note}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function CandidateRow({
  candidate,
  inputClass,
  onDone,
}: {
  candidate: Candidate;
  inputClass: string;
  onDone: (text: string) => void;
}) {
  const [name, setName] = useState(candidate.title === '(name not shown)' ? '' : candidate.title);
  const [profile, setProfile] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (action: 'confirm' | 'reject') => {
    setBusy(true);
    setError(null);
    try {
      const r = await readJson<CaptureResult & { ok?: boolean }>(
        await authFetch(`/api/discovery/candidates/${candidate.id}/${action}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(action === 'confirm' ? { business_name: name, extra_link: profile } : {}),
        })
      );
      onDone(
        action === 'reject'
          ? 'Post rejected.'
          : r.is_new_business
            ? `Confirmed. ${r.business_name} saved as a new lead with this post as evidence.`
            : `Confirmed. ${r.business_name} was already in PAL; this post was added as evidence.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <li className="space-y-2 py-3 text-sm">
      <div>
        <span className="text-xs uppercase text-[#475569]">{candidate.platform}</span>{' '}
        <a href={candidate.url} target="_blank" rel="noreferrer noopener" className="font-medium text-[#0F172A] underline">
          Open post
        </a>
        <p className="text-xs text-[#475569]">{candidate.snippet.slice(0, 240)}</p>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Business name" aria-label="Business name" />
        <input
          className={inputClass}
          value={profile}
          onChange={(e) => setProfile(e.target.value)}
          placeholder="Their profile or website (if the post link doesn't show it)"
          aria-label="Business profile or website"
        />
      </div>
      <div className="flex gap-2">
        <button type="button" disabled={busy || !name.trim()} onClick={() => void act('confirm')} className="rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60">
          Confirm as lead
        </button>
        <button type="button" disabled={busy} onClick={() => void act('reject')} className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs text-[#475569] disabled:opacity-60">
          Reject
        </button>
      </div>
      {error && <p className="text-xs text-[#B91C1C]">{error}</p>}
    </li>
  );
}
