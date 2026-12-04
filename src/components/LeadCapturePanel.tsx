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
  created: string;
  latest_evidence: { source_url: string; platform: string; excerpt: string; observed_date: string | null } | null;
}

interface CaptureResult {
  business_name: string;
  is_new_business: boolean;
  possible_duplicates: Array<{ id: string; name: string }>;
}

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
  const [ytCity, setYtCity] = useState('');
  const [ytBusy, setYtBusy] = useState(false);

  const loadRecent = useCallback(async () => {
    try {
      const data = await readJson<{ businesses: RecentBusiness[] }>(await authFetch('/api/discovery/recent'));
      setRecent(data.businesses);
      setRecentError(null);
    } catch (err) {
      setRecentError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void loadRecent();
    void authFetch('/api/discovery/connectors')
      .then((r) => readJson<{ connectors: ConnectorStatus[] }>(r))
      .then((d) => setConnectors(d.connectors))
      .catch(() => setConnectors([]));
  }, [loadRecent]);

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

  const youtube = connectors.find((c) => c.id === 'youtube');

  const handleYouTube = async () => {
    setYtBusy(true);
    setMessage(null);
    try {
      const r = await readJson<{ found: number; added: number; duplicates: number }>(
        await authFetch('/api/discovery/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ connector: 'youtube', country, niche, city: ytCity }),
        })
      );
      setMessage({
        kind: 'ok',
        text: `YouTube: found ${r.found}, added ${r.added} new ${r.added === 1 ? 'business' : 'businesses'}, ${r.duplicates} already in PAL.`,
      });
      void loadRecent();
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setYtBusy(false);
    }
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

      {youtube?.active && (
        <div className="flex flex-wrap items-end gap-2 border-t border-[#E2E8F0] pt-4">
          <div className="flex-1 min-w-[160px]">
            <label className={label} htmlFor="yt-city">Search YouTube for the niche and country above, in city (optional)</label>
            <input id="yt-city" className={input} value={ytCity} onChange={(e) => setYtCity(e.target.value)} placeholder="Kampala" />
          </div>
          <button type="button" onClick={() => void handleYouTube()} disabled={ytBusy} className="rounded-lg border border-[#0F172A] px-4 py-2 text-sm font-medium text-[#0F172A] disabled:opacity-60">
            {ytBusy ? 'Searching…' : 'Find on YouTube'}
          </button>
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
