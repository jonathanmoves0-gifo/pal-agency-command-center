import { useState } from 'react';
import { activeCountries, activeIndustries } from '../config/profiles';
import type { PageProps } from './Dashboard';
import { api } from './api';
import { Button, Card, inputClass, labelClass } from './ui';

const countries = activeCountries();
const industries = activeIndustries();

/** Search sources, in the plan's priority order: social first, maps last. */
const SEARCHES = [
  { id: 'social_search', label: 'Search social media', detail: 'Instagram, Facebook, TikTok, LinkedIn and Reddit. About $0.02 a search.', variant: 'primary' as const },
  { id: 'youtube', label: 'Search YouTube', detail: 'Official YouTube API. Free.', variant: 'secondary' as const },
  { id: 'google_maps', label: 'Google Maps (fallback)', detail: 'Only when social search finds too few businesses.', variant: 'ghost' as const },
];

export function FindLeadsPage({ data, refresh, notify, go }: PageProps) {
  const [country, setCountry] = useState(countries[0]?.code ?? '');
  const [niche, setNiche] = useState(industries[0]?.code ?? '');
  const [city, setCity] = useState('');
  const [searching, setSearching] = useState<string | null>(null);

  const active = SEARCHES.filter((x) => data.connectors.some((c) => c.id === x.id && c.active));

  const search = async (id: string, label: string) => {
    setSearching(id);
    notify(null);
    try {
      const r = await api.run(id, country, niche, city);
      await refresh();
      if (r.to_review !== undefined) {
        notify({
          kind: r.to_review > 0 ? 'ok' : 'warn',
          text:
            r.to_review > 0
              ? `${label}: ${r.found} posts found, ${r.to_review} new ones added to Review posts${r.already_seen ? ` (${r.already_seen} seen before)` : ''}.`
              : `${label}: ${r.found} posts found, none new. Try another city or niche.`,
        });
        if (r.to_review > 0) go('review');
      } else {
        notify({ kind: 'ok', text: `${label}: ${r.found} found, ${r.added} new leads saved, ${r.duplicates} already in PAL.` });
      }
    } catch (err) {
      notify({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSearching(null);
    }
  };

  return (
    <div className="space-y-6">
      <Card title="Search for businesses">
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

        {active.length === 0 ? (
          <p className="mt-5 text-sm text-slate-500">No search source is switched on. See Connections.</p>
        ) : (
          <div className="mt-5 space-y-3">
            {active.map((x) => (
              <div key={x.id} className="flex flex-col gap-2 rounded-lg border border-slate-100 p-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-slate-500">{x.detail}</p>
                <Button variant={x.variant} disabled={searching !== null} onClick={() => void search(x.id, x.label)}>
                  {searching === x.id ? 'Searching…' : x.label}
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <CaptureForm refresh={refresh} notify={notify} />
    </div>
  );
}

function CaptureForm({ refresh, notify }: Pick<PageProps, 'refresh' | 'notify'>) {
  const [link, setLink] = useState('');
  const [name, setName] = useState('');
  const [extra, setExtra] = useState('');
  const [country, setCountry] = useState(countries[0]?.code ?? '');
  const [niche, setNiche] = useState(industries[0]?.code ?? '');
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
        Saw a business online with a problem PAL can fix? Paste the link. PAL saves it with today's date as proof.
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
            {industries.map((i) => <option key={i.code} value={i.code}>{i.name}</option>)}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className={labelClass} htmlFor="c-seen">What you saw</label>
          <textarea id="c-seen" className={`${inputClass} min-h-[72px]`} value={seen} onChange={(e) => setSeen(e.target.value)} placeholder='e.g. "We are hiring a receptionist", posted 2 days ago' required />
        </div>
        <div className="sm:col-span-2">
          <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save lead'}</Button>
        </div>
      </form>
    </Card>
  );
}
