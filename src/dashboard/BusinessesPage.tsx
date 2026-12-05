/**
 * The business list (Audit & Plan v5.0 §5): real dental clinics and
 * home-services businesses from Google Maps. These are not leads. A business
 * becomes a lead only when a dated signal (a recent review describing a
 * problem PAL solves, or growth news on its website) is confirmed on Review.
 */
import { useEffect, useState } from 'react';
import { activeCountries, activeIndustries, getCountryProfile } from '../config/profiles';
import type { PageProps } from './Dashboard';
import { api, type Prospect, type ProspectList } from './api';
import { Badge, Button, Card, Empty, Stat, inputClass, labelClass, nicheName } from './ui';

const countries = activeCountries();
const industries = activeIndustries().filter((i) => i.code === 'dental' || i.code === 'home_services');

/** Same formula as the server's estimate (Maps actor pricing). */
const estimate = (max: number, reviews: number) => 0.01 + max * (0.005 + reviews * 0.0006);

export function BusinessesPage({ data, refresh, notify, go }: PageProps) {
  const [list, setList] = useState<ProspectList | null>(null);
  const [country, setCountry] = useState(countries[0]?.code ?? '');
  const [city, setCity] = useState('');
  const [niche, setNiche] = useState(industries[0]?.code ?? 'dental');
  const [max, setMax] = useState(20);
  const [reviews, setReviews] = useState(10);
  const [busy, setBusy] = useState<'build' | 'scan' | null>(null);
  const mapsOn = data.connectors.some((c) => c.id === 'google_maps' && c.active);
  const cities = (getCountryProfile(country)?.places ?? []).filter((p) => p !== getCountryProfile(country)?.name);

  const load = async () => {
    try {
      setList(await api.universe());
    } catch (err) {
      notify({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    }
  };
  useEffect(() => {
    void load();
  }, []);
  useEffect(() => {
    setCity(cities[0] ?? '');
  }, [country]);

  const build = async () => {
    setBusy('build');
    notify(null);
    try {
      const r = await api.buildUniverse({ country, city, niche, max, reviews });
      await Promise.all([load(), refresh()]);
      notify({
        kind: r.added > 0 ? 'ok' : 'warn',
        text: `${r.places} open businesses found in ${city}: ${r.added} added, ${r.already_listed} already listed. Read ${r.reviews_read} reviews; ${r.review_signals} recent ones describe a problem and wait on Review. About $${r.estimated_cost_usd.toFixed(2)}.`,
      });
    } catch (err) {
      notify({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const scan = async () => {
    setBusy('scan');
    notify(null);
    try {
      const r = await api.scanUniverse();
      await Promise.all([load(), refresh()]);
      notify({
        kind: 'ok',
        text: r.scanned === 0
          ? 'Every website on the list is already scanned.'
          : `Scanned ${r.scanned} businesses: ${r.signals} growth or systems signals found (${r.with_signals} businesses). ${r.unreachable} had no website or could not be opened.`,
      });
    } catch (err) {
      notify({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const unscanned = list ? list.total - list.scanned : 0;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Businesses listed" value={list?.total ?? '—'} hint="From Google Maps" />
        <Stat label="Websites scanned" value={list?.scanned ?? '—'} hint={`${unscanned} waiting`} />
        <Stat label="With a signal" value={list?.with_signals ?? '—'} hint="Waiting on Review" />
        <Stat label="This month's spend" value={data.summary ? `$${data.summary.budget.spent_usd.toFixed(2)}` : '—'} hint={data.summary ? `of $${data.summary.budget.cap_usd}` : undefined} />
      </div>

      <Card title="Add businesses from Google Maps">
        <p className="mb-4 text-sm text-slate-600">
          Lists open businesses in one city with their newest reviews. Reviews from the last 60 days that describe missed calls, slow replies or booking trouble wait on Review. Nobody is contacted.
        </p>
        {!mapsOn ? (
          <p className="text-sm text-slate-500">Google Maps is switched off: add the Apify token on the server. See Connections.</p>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-5">
              <div>
                <label className={labelClass} htmlFor="u-niche">Industry</label>
                <select id="u-niche" className={inputClass} value={niche} onChange={(e) => setNiche(e.target.value)}>
                  {industries.map((i) => <option key={i.code} value={i.code}>{i.name}</option>)}
                </select>
              </div>
              <div>
                <label className={labelClass} htmlFor="u-country">Country</label>
                <select id="u-country" className={inputClass} value={country} onChange={(e) => setCountry(e.target.value)}>
                  {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className={labelClass} htmlFor="u-city">City</label>
                <input id="u-city" list="u-cities" className={inputClass} value={city} onChange={(e) => setCity(e.target.value)} required />
                <datalist id="u-cities">{cities.map((c) => <option key={c} value={c} />)}</datalist>
              </div>
              <div>
                <label className={labelClass} htmlFor="u-max">Businesses (1–40)</label>
                <input id="u-max" type="number" min={1} max={40} className={inputClass} value={max} onChange={(e) => setMax(Math.max(1, Math.min(40, Number(e.target.value) || 1)))} />
              </div>
              <div>
                <label className={labelClass} htmlFor="u-reviews">Reviews each (0–20)</label>
                <input id="u-reviews" type="number" min={0} max={20} className={inputClass} value={reviews} onChange={(e) => setReviews(Math.max(0, Math.min(20, Number(e.target.value) || 0)))} />
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button disabled={busy !== null || !city.trim()} onClick={() => void build()}>
                {busy === 'build' ? 'Searching Google Maps… (up to 3 min)' : `Add ${nicheName(niche).toLowerCase()} in ${city || '…'}`}
              </Button>
              <span className="text-xs text-slate-500">About ${estimate(max, reviews).toFixed(2)}, counted against the $30 monthly cap.</span>
            </div>
          </>
        )}
      </Card>

      <Card
        title="Business list"
        action={
          <Button variant="secondary" disabled={busy !== null || unscanned === 0} onClick={() => void scan()}>
            {busy === 'scan' ? 'Scanning websites…' : `Scan ${Math.min(unscanned, 25)} websites (free)`}
          </Button>
        }
      >
        {!list ? (
          <p className="text-sm text-slate-500">Loading…</p>
        ) : list.total === 0 ? (
          <Empty title="No businesses listed yet">Add businesses from Google Maps above.</Empty>
        ) : (
          <>
            <p className="mb-3 text-xs text-slate-500">
              Businesses with signals first. The website scan reads the homepage and up to three news, about or branch pages, and records how customers can book. {list.with_signals > 0 && (
                <button type="button" className="font-medium text-indigo-600 hover:underline" onClick={() => go('review')}>Review the signals →</button>
              )}
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="py-2 pr-4 font-medium">Business</th>
                    <th className="py-2 pr-4 font-medium">Where</th>
                    <th className="py-2 pr-4 font-medium">Reviews</th>
                    <th className="py-2 pr-4 font-medium">How customers reach them</th>
                    <th className="py-2 pr-4 font-medium">Signals</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {list.prospects.map((p) => <Row key={p.id} p={p} />)}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

function Row({ p }: { p: Prospect }) {
  return (
    <tr className="align-top">
      <td className="py-2.5 pr-4">
        <a href={p.maps_url} target="_blank" rel="noreferrer" className="font-medium text-slate-900 hover:underline">{p.name}</a>
        <p className="text-xs text-slate-500">
          {nicheName(p.niche)}
          {p.branches > 1 && ` · ${p.branches} branches`}
          {p.website && (
            <>
              {' · '}
              <a href={p.website} target="_blank" rel="noreferrer" className="text-indigo-600 hover:underline">website</a>
            </>
          )}
        </p>
      </td>
      <td className="py-2.5 pr-4 text-slate-600">{p.city}, {p.country}</td>
      <td className="py-2.5 pr-4 tabular-nums text-slate-600">{p.rating !== null ? `${p.rating}★ · ${p.reviews_count ?? 0}` : '—'}</td>
      <td className="py-2.5 pr-4">
        <Reach p={p} />
      </td>
      <td className="py-2.5 pr-4">{p.signal_count > 0 ? <Badge tone="green">{p.signal_count}</Badge> : <span className="text-slate-400">0</span>}</td>
    </tr>
  );
}

/** What the website scan saw; unscanned and unreachable are said plainly. */
function Reach({ p }: { p: Prospect }) {
  if (p.website_status === 'unscanned') return <span className="text-xs text-slate-400">Not scanned yet</span>;
  if (p.website_status === 'none') return <span className="text-xs text-slate-500">No website listed</span>;
  if (p.website_status !== 'scanned') return <span className="text-xs text-slate-500">Website could not be opened</span>;
  const items: Array<[string, boolean | null]> = [
    [p.booking_tools.length ? `Online booking (${p.booking_tools.join(', ')})` : 'Online booking', p.online_booking],
    ['Live chat', p.live_chat],
    ['WhatsApp link', p.whatsapp_link],
    ['Enquiry form', p.enquiry_form],
  ];
  return (
    <div className="flex flex-wrap gap-1">
      {items.map(([label, v]) => (
        <Badge key={label} tone={v ? 'green' : 'slate'}>{v ? label : `No ${label.toLowerCase()}`}</Badge>
      ))}
    </div>
  );
}
