/**
 * Outreach (Audit & Plan v5.0 §5 Approach). PAL writes drafts; Jonathan
 * edits, approves and sends each one himself. Nothing is sent automatically.
 * Sending opens only once PAL's own website is live.
 */
import { useEffect, useState } from 'react';
import type { PageProps } from './Dashboard';
import { api, type OutreachDraft } from './api';
import { Badge, Button, Card, Empty, countryName, formatDate, inputClass, labelClass } from './ui';
import { buildMailtoUrl } from '../utils/contactFormatters';

const DIAGNOSIS: Array<[string, string]> = [
  ['doing', 'What the business is doing'],
  ['opportunity', 'Improvement opportunity'],
  ['evidence', 'Evidence'],
  ['help', 'How PAL could help'],
  ['first_step', 'Useful first step'],
  ['why_now', 'Why now'],
];
const QUESTIONS: Array<[string, string]> = [
  ['replied', 'Has the buyer replied?'],
  ['provider_chosen', 'Have they chosen a provider?'],
  ['done', 'Is the project done?'],
  ['new_update', 'Is there a new update?'],
  ['still_open', 'Is it still open?'],
  ['still_relevant', 'Is the problem still relevant?'],
];
const CHANNEL: Record<string, string> = { email: 'Email', whatsapp_business: 'WhatsApp', instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn' };
const STATUS: Record<OutreachDraft['status'], { label: string; tone: 'amber' | 'green' | 'indigo' | 'slate' }> = {
  pending: { label: 'Waiting for you', tone: 'amber' },
  approved: { label: 'Approved, not sent', tone: 'indigo' },
  sent: { label: 'Sent by you', tone: 'green' },
  rejected: { label: 'Rejected', tone: 'slate' },
};

export function OutreachPage({ notify }: PageProps) {
  const [data, setData] = useState<{ drafts: OutreachDraft[]; website_live: boolean; pal_website: string | null } | null>(null);
  const load = async () => {
    try {
      setData(await api.outreach());
    } catch (err) {
      notify({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    }
  };
  useEffect(() => {
    void load();
  }, []);

  if (!data) return <p className="text-sm text-slate-500">Loading…</p>;
  const open = data.drafts.filter((d) => d.status === 'pending' || d.status === 'approved');
  const done = data.drafts.filter((d) => d.status === 'sent' || d.status === 'rejected');

  return (
    <div className="space-y-6">
      {!data.website_live && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Sending is locked until PAL's website is live, as the plan requires. You can still review, edit and approve drafts now.
        </div>
      )}
      {data.drafts.length === 0 ? (
        <Card>
          <Empty title="No drafts yet">Approve a lead in All leads, then press "Write outreach draft". PAL rechecks it first.</Empty>
        </Card>
      ) : (
        <>
          {open.map((d) => <DraftCard key={d.id} d={d} websiteLive={data.website_live} reload={load} notify={notify} />)}
          {done.length > 0 && (
            <Card title={`Finished (${done.length})`}>
              <ul className="divide-y divide-slate-100 text-sm">
                {done.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="font-medium text-slate-900">{d.business_name}</span>
                    <Badge tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Badge>
                    <span className="text-xs text-slate-500">{CHANNEL[d.channel] ?? d.channel} · {d.sent_at ? `sent ${formatDate(d.sent_at)}` : formatDate(d.created)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function DraftCard({ d, websiteLive, reload, notify }: { d: OutreachDraft; websiteLive: boolean; reload: () => Promise<void>; notify: PageProps['notify'] }) {
  const [text, setText] = useState(d.text);
  const [subject, setSubject] = useState(d.subject);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const edited = text !== d.text || subject !== d.subject;

  const act = async (what: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(what);
    setError(null);
    try {
      await fn();
      notify({ kind: 'ok', text: done });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const copy = async () => {
    await navigator.clipboard.writeText(d.channel === 'email' ? `Subject: ${subject}\n\n${text}` : text);
    notify({ kind: 'ok', text: 'Message copied. Paste it into the channel and send it yourself.' });
  };

  return (
    <Card
      title={d.business_name}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Badge>
          {d.score_total !== null && <Badge>{d.score_total}/100</Badge>}
        </div>
      }
    >
      <p className="mb-4 text-xs text-slate-500">
        {countryName(d.country)} · {CHANNEL[d.channel] ?? d.channel}: <span className="font-medium text-slate-700">{d.contact}</span> · competition {d.competition_level} · drafted {formatDate(d.created)}
      </p>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Diagnosis</h3>
          <dl className="space-y-2 text-sm">
            {DIAGNOSIS.map(([k, label]) => (
              <div key={k}>
                <dt className="text-xs font-medium text-slate-500">{label}</dt>
                <dd className="break-words text-slate-800">
                  {k === 'evidence'
                    ? (d.diagnosis[k] ?? '').split(' · ').map((u) => (/^https?:/.test(u) ? <a key={u} href={u} target="_blank" rel="noreferrer" className="mr-2 text-indigo-600 hover:underline">{new URL(u).hostname}</a> : u))
                    : d.diagnosis[k] ?? 'Unknown.'}
                </dd>
              </div>
            ))}
          </dl>
          <h3 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wide text-slate-500">Recheck before outreach</h3>
          <ul className="space-y-1 text-sm">
            {QUESTIONS.map(([k, q]) => {
              const v = d.recheck[k] ?? 'uncertain: Not checked.';
              const ans = v.split(':')[0];
              const tone = ans === 'yes' && (k === 'provider_chosen' || k === 'done') ? 'amber' : ans === 'uncertain' ? 'slate' : ans === 'not_applicable' ? 'slate' : 'green';
              return (
                <li key={k} className="flex flex-wrap items-start gap-2">
                  <span className="w-48 shrink-0 text-slate-700">{q}</span>
                  <Badge tone={tone}>{ans === 'not_applicable' ? 'n/a' : ans}</Badge>
                  <span className="min-w-0 flex-1 text-xs text-slate-500">{v.slice(ans.length + 1).trim()}</span>
                </li>
              );
            })}
          </ul>
          {d.uncertain && <p className="mt-2 text-xs text-amber-700">PAL could not confirm the request is still open, so the message does not assume it is. Opening the post and recording what you saw on Review posts makes this clearer.</p>}
          {d.stand_out_reason && <p className="mt-2 text-xs text-slate-600">How PAL stands out: {d.stand_out_reason}</p>}
        </section>

        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Message (edit freely)</h3>
          {d.channel === 'email' && (
            <div className="mb-2">
              <label className={labelClass} htmlFor={`s-${d.id}`}>Subject</label>
              <input id={`s-${d.id}`} className={inputClass} value={subject} onChange={(e) => setSubject(e.target.value)} disabled={d.status !== 'pending'} />
            </div>
          )}
          <textarea className={`${inputClass} min-h-[300px] font-[inherit]`} value={text} onChange={(e) => setText(e.target.value)} disabled={d.status !== 'pending'} aria-label="Message" />
          {d.outreach_rules.length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-slate-500">
              {d.outreach_rules.map((r) => <li key={r}>{r}</li>)}
            </ul>
          )}
          {error && <p className="mt-2 text-sm text-red-700">{error}</p>}

          <div className="mt-3 flex flex-wrap gap-2">
            {d.status === 'pending' && (
              <>
                <Button disabled={busy !== null} onClick={() => void act('approve', () => api.decideDraft(d.id, 'approved', edited ? text : undefined, edited ? subject : undefined), 'Draft approved. Nothing was sent.')}>
                  {busy === 'approve' ? 'Saving…' : edited ? 'Save and approve' : 'Approve'}
                </Button>
                <Button variant="secondary" disabled={busy !== null} onClick={() => void act('reject', () => api.decideDraft(d.id, 'rejected'), 'Draft rejected.')}>Reject</Button>
              </>
            )}
            {d.status === 'approved' && (
              websiteLive ? (
                <>
                  <Button variant="secondary" onClick={() => void copy()}>Copy message</Button>
                  {d.channel === 'email' && (
                    <a className="inline-flex items-center rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50" href={buildMailtoUrl(d.contact, subject, text)}>Open in email</a>
                  )}
                  {d.channel !== 'email' && d.channel !== 'whatsapp_business' && /^https?:/.test(d.contact) && (
                    <a className="inline-flex items-center rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50" href={d.contact} target="_blank" rel="noreferrer">Open their profile</a>
                  )}
                  <Button disabled={busy !== null} onClick={() => void act('sent', () => api.markSent(d.id), 'Marked as sent by you.')}>I sent it</Button>
                </>
              ) : (
                <p className="text-xs text-slate-500">Approved. Copy and send open once PAL's website is live.</p>
              )
            )}
            <Button
              variant="secondary"
              disabled={busy !== null}
              onClick={() => {
                if (window.confirm(`Record that ${d.business_name} asked not to be contacted? PAL will never draft for them again.`)) {
                  void act('optout', () => api.suppress(d.business_id, d.contact, 'Asked not to be contacted'), `${d.business_name} added to the do-not-contact list.`);
                }
              }}
            >
              They opted out
            </Button>
          </div>
        </section>
      </div>
    </Card>
  );
}
