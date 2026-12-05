/** One lead in full: score with the reason for every point, gates, proof, and the founder's decision. */
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, X, XCircle } from 'lucide-react';
import { api, type LeadDetail } from './api';
import { Badge, Button, countryName, formatDate, nicheName, platformName, type Notice } from './ui';

type Category = { key: string; label: string; max: number };
/** Opportunity model (opportunity-v1): the blueprint's eight parts. */
const OPPORTUNITY_CATEGORIES: Category[] = [
  { key: 'growth', label: 'Growth or change', max: 15 },
  { key: 'problem', label: 'Problem', max: 20 },
  { key: 'motivation', label: 'Motivation to improve', max: 20 },
  { key: 'readiness', label: 'Buying or project readiness', max: 15 },
  { key: 'service_fit', label: 'PAL service fit', max: 10 },
  { key: 'capacity', label: 'Capacity', max: 10 },
  { key: 'access', label: 'Decision-maker and contact', max: 5 },
  { key: 'competition', label: 'Competition and timing', max: 5 },
];

const AREAS: Array<{ key: string; label: string }> = [
  { key: 'fit', label: 'A. Business fit' },
  { key: 'growth', label: 'B. Growth or change' },
  { key: 'problem', label: 'C. Problem' },
  { key: 'motivation', label: 'D. Motivation' },
  { key: 'capacity', label: 'E. Project capacity' },
  { key: 'access', label: 'F. Decision-maker access' },
];
const LEVEL: Record<string, { label: string; tone: 'green' | 'indigo' | 'slate' | 'amber' }> = {
  strong: { label: 'Strong', tone: 'green' },
  supporting: { label: 'Supporting', tone: 'indigo' },
  unknown: { label: 'Unknown', tone: 'slate' },
  contradictory: { label: 'Contradictory', tone: 'amber' },
};

export function tierFor(total: number): string {
  if (total >= 80) return 'Priority for review';
  if (total >= 65) return 'Investigate further';
  if (total >= 50) return 'Monitor';
  return 'Deprioritise';
}

/** Buying-intent model (intent-v1). */
const INTENT_CATEGORIES: Category[] = [
  { key: 'intent', label: 'Buying intent', max: 35 },
  { key: 'specificity', label: 'How specific the request is', max: 20 },
  { key: 'fit', label: 'Business and service fit', max: 15 },
  { key: 'urgency', label: 'Urgency', max: 10 },
  { key: 'decision_maker', label: 'Decision-maker', max: 10 },
  { key: 'contact', label: 'Contact', max: 10 },
];
/** Earlier problem-signal model, for scores made before the change. */
const OLD_CATEGORIES: Category[] = [
  { key: 'pain', label: 'Pain', max: 30 },
  { key: 'freshness', label: 'Freshness', max: 20 },
  { key: 'solution_fit', label: 'Solution fit', max: 20 },
  { key: 'decision_maker', label: 'Decision-maker', max: 10 },
  { key: 'contact', label: 'Contact', max: 10 },
  { key: 'commercial', label: 'Commercial', max: 10 },
];

const GATES: Record<string, string> = { identity: 'Real business', evidence: 'Current buying signal', contact_route: 'Contact route', readiness: 'No contradictory evidence' };

const SIGNAL_LABEL: Record<string, string> = {
  active_buyer: 'Active buyer',
  vendor_evaluation: 'Evaluating vendors',
  problem_aware: 'Problem-aware',
  business_trigger: 'Business trigger',
  weak: 'Weak signal',
  complaint: 'Complaint',
  hiring: 'Hiring',
  social_question: 'Customer question',
  ads: 'Ads',
  site_change: 'Website change',
};

export function BandBadge({ band, gatesPassed }: { band?: string; gatesPassed?: boolean }) {
  if (!band) return <Badge>Not checked</Badge>;
  if (gatesPassed === false) return <Badge tone="amber">Blocked</Badge>;
  const tone = band === 'A+' || band === 'A' ? 'green' : band === 'B' ? 'indigo' : band === 'Rejected' ? 'amber' : 'slate';
  return <Badge tone={tone}>{band === 'Rejected' ? 'Not a fit' : band}</Badge>;
}

export function LeadDrawer({ id, onClose, onChanged, notify }: { id: string; onClose: () => void; onChanged: () => Promise<void>; notify: (n: Notice) => void }) {
  const [detail, setDetail] = useState<LeadDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setDetail(await api.detail(id));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const draft = async (reason?: string) => {
    setBusy('draft');
    setError(null);
    try {
      const r = await api.draft(id, reason);
      notify({ kind: 'ok', text: `Draft written${r.uncertain ? ' (PAL could not confirm the request is still open, so the message does not assume it)' : ''}. Review it on Outreach.` });
      await onChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/saturated/i.test(msg) && !reason) {
        const why = window.prompt('Competition is saturated. How does PAL clearly stand out for this lead?');
        if (why && why.trim().length >= 10) {
          setBusy(null);
          return void draft(why.trim());
        }
      }
      setError(msg);
    } finally {
      setBusy(null);
    }
  };

  const run = async (what: 'verify' | 'approved' | 'rejected') => {
    setBusy(what);
    setError(null);
    try {
      if (what === 'verify') {
        const r = await api.verify(id);
        notify({ kind: r.score.gates_passed ? 'ok' : 'warn', text: `Checked: ${r.score.total}/100${r.score.gates_passed ? `, band ${r.score.band}` : ', blocked by a failed check'}.` });
      } else {
        await api.decide(id, what);
        notify({ kind: 'ok', text: what === 'approved' ? 'Lead approved.' : 'Lead rejected.' });
      }
      await load();
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const s = detail?.score;
  const categories = s && 'growth' in s.points ? OPPORTUNITY_CATEGORIES : s && 'intent' in s.points ? INTENT_CATEGORIES : OLD_CATEGORIES;
  const gateKeys = Object.keys(GATES).filter((k) => s && k in s.gate_results);
  const gatesPassed = s ? !Object.values(s.gate_results).some((v) => v.startsWith('fail')) : false;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/30" onClick={onClose}>
      <aside className="h-full w-full max-w-2xl overflow-y-auto bg-white shadow-xl" onClick={(e) => e.stopPropagation()} aria-label="Lead details">
        <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-200 bg-white px-6 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold text-slate-900">{detail?.business.name ?? 'Loading…'}</h2>
            {detail && (
              <p className="text-sm text-slate-500">
                {nicheName(detail.business.niche)} · {countryName(detail.business.country)}
                {detail.business.domain && ` · ${detail.business.domain}`}
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} className="rounded-md p-1 text-slate-500 hover:bg-slate-100" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="space-y-6 px-6 py-5">
          {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

          {detail && (
            <>
              <section className="flex flex-wrap items-center gap-3">
                {s ? (
                  <>
                    <span className="text-3xl font-semibold tabular-nums text-slate-900">{s.total}</span>
                    <span className="text-sm text-slate-500">/ 100</span>
                    <BandBadge band={s.band} gatesPassed={gatesPassed} />
                    {s.model_version === 'opportunity-v1' && <Badge tone={s.total >= 65 ? 'green' : 'slate'}>{tierFor(s.total)}</Badge>}
                    {s.ready === true && <Badge tone="green">Ready to buy (motivation strong, capacity shown)</Badge>}
                    <span className="text-xs text-slate-500">checked {formatDate(s.created)}</span>
                  </>
                ) : (
                  <span className="text-sm text-slate-600">Not checked yet. Checking reads their website and the saved proof, then scores the lead.</span>
                )}
                {detail.business.status === 'approved' && <Badge tone="green">Approved by you</Badge>}
                {detail.business.status === 'rejected' && <Badge>Rejected by you</Badge>}
              </section>

              <div className="flex flex-wrap gap-2">
                <Button variant={s ? 'secondary' : 'primary'} disabled={busy !== null} onClick={() => void run('verify')}>
                  {busy === 'verify' ? 'Checking… (up to a minute)' : s ? 'Check again' : 'Check this lead'}
                </Button>
                {s && (
                  <>
                    <Button disabled={busy !== null || !gatesPassed || s.band === 'Rejected'} onClick={() => void run('approved')}>
                      Approve
                    </Button>
                    <Button variant="secondary" disabled={busy !== null} onClick={() => void run('rejected')}>
                      Reject
                    </Button>
                    {detail.business.status === 'approved' && (
                      <Button disabled={busy !== null} onClick={() => void draft()}>
                        {busy === 'draft' ? 'Rechecking and drafting…' : 'Write outreach draft'}
                      </Button>
                    )}
                  </>
                )}
              </div>
              {s && (!gatesPassed || s.band === 'Rejected') && (
                <p className="text-xs text-amber-700">Approve is locked: a lead must pass every check and score at least 50.</p>
              )}

              {s && (
                <section>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Checks (must all pass)</h3>
                  <ul className="space-y-2">
                    {gateKeys.map((k) => {
                      const label = GATES[k];
                      const v = s.gate_results[k] ?? '';
                      const pass = v.startsWith('pass');
                      return (
                        <li key={k} className="flex gap-2 text-sm">
                          {pass ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />}
                          <span>
                            <span className="font-medium text-slate-900">{label}:</span>{' '}
                            <span className="text-slate-600">{v.replace(/^(pass|fail): /, '')}</span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {s?.readiness_areas && Object.keys(s.readiness_areas).length > 0 && (
                <section>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Buying readiness (six areas)</h3>
                  <ul className="space-y-2">
                    {AREAS.map(({ key, label }) => {
                      const v = s.readiness_areas?.[key] ?? 'unknown: Not checked.';
                      const level = v.split(':')[0];
                      const style = LEVEL[level] ?? LEVEL.unknown;
                      return (
                        <li key={key} className="flex flex-wrap items-start gap-2 text-sm">
                          <span className="w-44 shrink-0 font-medium text-slate-900">{label}</span>
                          <Badge tone={style.tone}>{style.label}</Badge>
                          <span className="min-w-0 flex-1 text-xs text-slate-600">{v.slice(level.length + 1).trim()}</span>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-2 text-xs text-slate-500">Strong: a dated source says it. Supporting: an indirect source suggests it. Unknown: nothing found, never guessed. Contradictory blocks the lead until you decide.</p>
                </section>
              )}

              {s && (
                <section>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Score, point by point</h3>
                  <ul className="space-y-3">
                    {categories.map((c) => (
                      <li key={c.key}>
                        <div className="flex items-center justify-between text-sm">
                          <span className="font-medium text-slate-900">{c.label}</span>
                          <span className="tabular-nums text-slate-600">
                            {s.points[c.key] ?? 0} / {c.max}
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                          <div className="h-full rounded-full bg-indigo-500" style={{ width: `${((s.points[c.key] ?? 0) / c.max) * 100}%` }} />
                        </div>
                        <p className="mt-1 text-xs text-slate-500">{s.explanations[c.key]}</p>
                      </li>
                    ))}
                  </ul>
                  {s.evidence_confidence !== null && (
                    <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <div className="flex items-center justify-between text-sm">
                        <span className="font-medium text-slate-900">Evidence confidence (separate from the score)</span>
                        <span className="tabular-nums text-slate-600">{s.evidence_confidence} / 100</span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">{s.explanations.evidence_confidence}</p>
                    </div>
                  )}
                </section>
              )}

              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Proof ({detail.evidence.length})</h3>
                <ul className="space-y-3">
                  {detail.evidence.map((e) => {
                    const sig = detail.signals.find((x) => x.evidence_ids?.includes(e.id));
                    const expired = sig?.expiry_date ? new Date(sig.expiry_date) < new Date() : false;
                    return (
                      <li key={e.id} className="rounded-lg border border-slate-200 p-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone="indigo">{platformName(e.platform)}</Badge>
                          {sig && <Badge tone={expired ? 'slate' : 'amber'}>{SIGNAL_LABEL[sig.category] ?? sig.category}{expired ? ' (expired)' : ''}</Badge>}
                          {e.kind === 'indication' && <Badge>Third-party data</Badge>}
                          <span className="text-xs text-slate-500">{e.published_date ? `posted ${formatDate(e.published_date)}` : `seen ${formatDate(e.observed_date)}, post date unknown`}</span>
                          <a href={e.source_url} target="_blank" rel="noreferrer noopener" className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800">
                            Source <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                        <p className="mt-2 text-sm text-slate-700">{e.excerpt}</p>
                      </li>
                    );
                  })}
                </ul>
              </section>

              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">People</h3>
                {detail.contacts.length ? (
                  <ul className="space-y-1 text-sm">
                    {detail.contacts.map((c) => (
                      <li key={c.name}>
                        <span className="font-medium text-slate-900">{c.name}</span>
                        {c.role && <span className="text-slate-600">, {c.role}</span>}{' '}
                        <a href={c.source_url} target="_blank" rel="noreferrer noopener" className="text-xs text-indigo-600 underline">
                          source
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-slate-500">No owner or manager found on a public source yet.</p>
                )}
              </section>

              {detail.business.links.length > 0 && (
                <section>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Their profiles</h3>
                  <ul className="space-y-1 text-sm">
                    {detail.business.links.map((l) => (
                      <li key={l}>
                        <a href={l} target="_blank" rel="noreferrer noopener" className="text-indigo-600 hover:text-indigo-800">
                          {l}
                        </a>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
