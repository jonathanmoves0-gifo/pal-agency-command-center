/**
 * PAL dashboard. Strict rule: it shows only what is in PAL's database.
 * No sample, demo or placeholder leads, ever. Empty means empty.
 */
import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Building2, CheckSquare, LayoutDashboard, Send, LogOut, Plug, Search, Trophy, Users } from 'lucide-react';
import { signOut, watchUser } from '../auth/firebaseClient';
import { api, type Candidate, type Connector, type Lead, type LeadBatch, type Summary } from './api';
import { NoticeBar, type Notice } from './ui';
import { OverviewPage } from './OverviewPage';
import { FindLeadsPage } from './FindLeadsPage';
import { ReviewPage } from './ReviewPage';
import { LeadsPage } from './LeadsPage';
import { ConnectionsPage } from './ConnectionsPage';
import { BatchPage } from './BatchPage';
import { BusinessesPage } from './BusinessesPage';
import { OutreachPage } from './OutreachPage';

export type Page = 'overview' | 'batch' | 'find' | 'businesses' | 'review' | 'leads' | 'outreach' | 'connections';

export interface DashboardData {
  summary: Summary | null;
  batch: LeadBatch | null;
  leads: Lead[];
  candidates: Candidate[];
  connectors: Connector[];
  loadError: string | null;
}

export interface PageProps {
  data: DashboardData;
  refresh: () => Promise<void>;
  notify: (n: Notice) => void;
  go: (p: Page) => void;
}

const NAV: Array<{ id: Page; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Today', icon: LayoutDashboard },
  { id: 'batch', label: 'Best 50', icon: Trophy },
  { id: 'review', label: 'Review posts', icon: CheckSquare },
  { id: 'find', label: 'Find leads', icon: Search },
  { id: 'businesses', label: 'Businesses', icon: Building2 },
  { id: 'leads', label: 'All leads', icon: Users },
  { id: 'outreach', label: 'Outreach', icon: Send },
  { id: 'connections', label: 'Connections', icon: Plug },
];

const TITLES: Record<Page, { title: string; subtitle: string }> = {
  overview: { title: 'Today', subtitle: 'Where your best 50 leads stand, and what to do next.' },
  batch: { title: 'Best 50 leads', subtitle: 'The top 20 from Africa and the top 30 international, ranked by score. Only leads that passed every check.' },
  find: { title: 'Find leads', subtitle: 'Search for businesses asking to buy what PAL sells, or add one you saw yourself.' },
  businesses: { title: 'Businesses', subtitle: 'Real dental clinics and home-services businesses from Google Maps. Not leads: a business becomes a lead only when a dated signal is confirmed.' },
  review: { title: 'Review posts', subtitle: 'Posts found by search, strongest buyers first. Nothing becomes a lead until you confirm it.' },
  leads: { title: 'All leads', subtitle: 'Every business saved in PAL, with the proof of where it was found.' },
  outreach: { title: 'Outreach', subtitle: 'Drafts for leads you approved: a diagnosis, the recheck, and a message you edit and send yourself. PAL never sends anything.' },
  connections: { title: 'Connections', subtitle: 'Which sources are switched on, and this month\'s spending.' },
};

export function Dashboard() {
  const [page, setPage] = useState<Page>('overview');
  const [user, setUser] = useState<User | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [data, setData] = useState<DashboardData>({ summary: null, batch: null, leads: [], candidates: [], connectors: [], loadError: null });

  useEffect(() => watchUser(setUser), []);

  const refresh = useCallback(async () => {
    try {
      const [summary, batch, leads, candidates, conn] = await Promise.all([api.summary(), api.batch(), api.leads(), api.candidates(), api.connectors()]);
      setData({ summary, batch, leads, candidates, connectors: conn.connectors, loadError: null });
    } catch (err) {
      setData((d) => ({ ...d, loadError: err instanceof Error ? err.message : String(err) }));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const go = (p: Page) => {
    setPage(p);
    setNotice(null);
  };
  const props: PageProps = { data, refresh, notify: setNotice, go };
  const toReview = data.summary?.to_review ?? data.candidates.length;

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      <aside className="hidden w-60 shrink-0 flex-col bg-slate-900 text-slate-300 md:flex">
        <div className="flex items-center gap-2.5 px-5 py-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500 text-sm font-bold text-white">P</div>
          <div>
            <p className="text-sm font-semibold text-white">PAL Technologies</p>
            <p className="text-xs text-slate-400">Lead dashboard</p>
          </div>
        </div>
        <nav className="flex-1 space-y-1 px-3 py-2">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => go(id)}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${
                page === id ? 'bg-slate-800 font-medium text-white' : 'hover:bg-slate-800/60 hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="flex-1 text-left">{label}</span>
              {id === 'batch' && data.batch && (
                <span className="rounded-full bg-slate-700 px-2 py-0.5 text-xs font-medium text-white tabular-nums">{data.batch.funnel.in_batch}/{data.batch.target}</span>
              )}
              {id === 'review' && toReview > 0 && (
                <span className="rounded-full bg-indigo-500 px-2 py-0.5 text-xs font-medium text-white tabular-nums">{toReview}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="border-t border-slate-800 px-5 py-4 text-xs">
          <p className="truncate text-slate-400">{user?.email}</p>
          <button type="button" onClick={() => void signOut()} className="mt-2 inline-flex items-center gap-1.5 text-slate-400 hover:text-white">
            <LogOut className="h-3.5 w-3.5" /> Sign out
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Small screens: tabs instead of the sidebar. */}
        <div className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 md:hidden">
          {NAV.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => go(id)}
              className={`whitespace-nowrap rounded-md px-3 py-1.5 text-sm ${page === id ? 'bg-slate-900 text-white' : 'text-slate-600'}`}
            >
              {label}
            </button>
          ))}
        </div>

        <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 py-8 sm:px-8">
          <header>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{TITLES[page].title}</h1>
            <p className="mt-1 text-sm text-slate-500">{TITLES[page].subtitle}</p>
          </header>

          {data.loadError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              Could not load PAL's data: {data.loadError}
            </div>
          )}
          <NoticeBar notice={notice} onClose={() => setNotice(null)} />

          {page === 'overview' && <OverviewPage {...props} />}
          {page === 'batch' && <BatchPage {...props} />}
          {page === 'find' && <FindLeadsPage {...props} />}
          {page === 'businesses' && <BusinessesPage {...props} />}
          {page === 'review' && <ReviewPage {...props} />}
          {page === 'leads' && <LeadsPage {...props} />}
          {page === 'outreach' && <OutreachPage {...props} />}
          {page === 'connections' && <ConnectionsPage {...props} />}
        </main>
      </div>
    </div>
  );
}
