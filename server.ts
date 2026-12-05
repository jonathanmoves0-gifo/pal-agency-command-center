import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  CalibrationContext,
  PipelineStreamEvent,
  ProspectInput,
} from './src/shared/types';
import { parseBatchLines } from './src/utils/pipelineLogic';
import {
  attemptCloudVideoRender,
  generateRealisticVideoPlan,
  parseVideoStudioRequest,
} from './server/videoStudio';
import type { VideoStudioStreamEvent } from './src/utils/videoBlueprint';
import {
  BATCH_COOLDOWN_MS,
  getApiHealthStatus,
  sleepWithAbort,
} from './server/llmClient';
import { buildScoutGraph, buildSignalHunterGraph } from './server/signalGraph';
import type { AuditedBusinessData } from './server/webCrawler';
import { createAuthMiddleware, createFirebaseVerifier, parseAllowedEmails } from './server/auth';
import { createRateLimiter, rateLimitMiddleware } from './server/rateLimit';
import { BudgetExceededError, budgetGuard } from './server/budgetGuard';
import { CaptureError, captureBusiness, recentBusinesses } from './server/discovery/capture';
import { connectorStatuses, type DiscoveryConnector } from './server/discovery/connectors';
import { YouTubeConnector } from './server/discovery/youtube';
import { IntentSearchConnector } from './server/discovery/intentSearch';
import { GoogleMapsConnector } from './server/discovery/googleMaps';
import { confirmCandidate, dashboardCounts, pendingCandidates, recheckCandidate, recordCheck, refreshDates, rejectCandidate, rejectClasses, rejectExpired, saveCandidates, searchQuality, type PageFetcher } from './server/discovery/candidates';
import { fetchTextBounded } from './server/webCrawler';
import { buildUniverse, listProspects, scanProspect, scanUnscanned } from './server/discovery/universe';
import { SchemaError } from './server/firestore/db';
import { ApolloClient, lookupBusinessOnApollo } from './server/enrichment/apollo';
import { decideLead, latestScore, leadDetail, verifyBusiness } from './server/verification/verify';
import { leadBatch } from './server/batch/leadBatch';
import { decideDraft, listDrafts, markSent, prepareDraft, suppress } from './server/outreach/drafts';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function initSse<T = PipelineStreamEvent>(res: Response): (event: T) => void {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  return (event: T) => {
    if (res.writableEnded) return;
    const typeName =
      event && typeof event === 'object' && 'type' in event ? String(event.type) : 'message';
    res.write(`event: ${typeName}\ndata: ${JSON.stringify(event)}\n\n`);
  };
}

function normalizeCalibration(input: unknown): CalibrationContext {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<CalibrationContext>;
  return {
    top_winners: Array.isArray(raw.top_winners) ? raw.top_winners.slice(0, 3) : [],
    top_penalized: Array.isArray(raw.top_penalized) ? raw.top_penalized.slice(0, 2) : [],
  };
}

function attachAbortController(req: Request, res: Response): AbortController {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });
  req.on('aborted', () => {
    controller.abort();
  });
  return controller;
}

async function runSequentialProspects(opts: {
  prospects: Array<{ prospect: ProspectInput; preAuditedData?: AuditedBusinessData }>;
  calibration: CalibrationContext;
  send: (event: PipelineStreamEvent) => void;
  signal: AbortSignal;
  cooldownMs: number;
}) {
  const { prospects, calibration, send, signal, cooldownMs } = opts;
  const total = prospects.length;

  for (let i = 0; i < total; i++) {
    if (signal.aborted) break;
    const item = prospects[i];
    const prospect = item.prospect;

    send({
      type: 'prospect_started',
      prospect_index: i + 1,
      prospect_total: total,
      business_name: prospect.business_name,
      domain: prospect.domain,
      message: `Processing qualified business ${i + 1}/${total}: ${prospect.business_name}`,
      timestamp: new Date().toISOString(),
    });

    try {
      const graph = buildSignalHunterGraph((nodeEvt) => {
        send({
          type: nodeEvt.phase,
          node: nodeEvt.node,
          prospect_index: i + 1,
          prospect_total: total,
          business_name: prospect.business_name,
          domain: prospect.domain,
          provider: nodeEvt.provider,
          message: nodeEvt.message,
          data: nodeEvt.data,
          timestamp: new Date().toISOString(),
        });
      }, signal);

      const finalState = await graph.invoke({
        prospect,
        calibration,
        pre_audited_data: item.preAuditedData,
      });

      if (finalState.lead_record) {
        send({
          type: 'lead_completed',
          prospect_index: i + 1,
          prospect_total: total,
          business_name: prospect.business_name,
          domain: prospect.domain,
          lead: finalState.lead_record,
          timestamp: new Date().toISOString(),
        });
      }
    } catch (err) {
      if (signal.aborted) break;
      const msg = err instanceof Error ? err.message : String(err);
      send({
        type: 'prospect_error',
        prospect_index: i + 1,
        prospect_total: total,
        business_name: prospect.business_name,
        domain: prospect.domain,
        message: msg,
        timestamp: new Date().toISOString(),
      });
    }

    if (i < total - 1 && !signal.aborted && cooldownMs > 0) {
      send({
        type: 'node_pacing',
        prospect_index: i + 1,
        prospect_total: total,
        message: `Batch pacing cooldown (${cooldownMs / 1000}s) before next prospect...`,
        timestamp: new Date().toISOString(),
      });
      await sleepWithAbort(cooldownMs, signal);
    }
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  // Every /api route needs a signed-in, allow-listed user, then passes a
  // per-user rate limit (v4.4 Phase 1 security design).
  const projectId = process.env.FIREBASE_PROJECT_ID || firebaseConfig.projectId;
  app.use(
    '/api',
    createAuthMiddleware({
      verifyIdToken: await createFirebaseVerifier(projectId),
      allowedEmails: parseAllowedEmails(process.env.PAL_ALLOWED_EMAILS),
    }),
    rateLimitMiddleware(
      createRateLimiter(
        Number(process.env.PAL_RATE_LIMIT_PER_10_MIN) || 30,
        10 * 60 * 1000
      )
    )
  );

  // Health & API readiness endpoint (booleans + model names only, never secrets)
  app.get('/api/health', async (_req, res) => {
    res.json({ ...getApiHealthStatus(), budget: await budgetGuard.status() });
  });

  // Discovery (v4.4 Phase 2): founder capture, connectors, recent businesses.
  const youtube = new YouTubeConnector();
  const apollo = new ApolloClient();
  const discoveryConnectors: Record<string, DiscoveryConnector> = {
    // Primary (Buying Intent Engine): businesses asking to buy what PAL sells.
    intent_search: new IntentSearchConnector(),
    youtube,
    // Last resort (v4.4): only when social discovery falls short, or to confirm an address.
    google_maps: new GoogleMapsConnector(),
  };

  const sendDiscoveryError = (res: Response, err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    if (err instanceof CaptureError || err instanceof SchemaError) {
      res.status(400).json({ error: msg });
    } else if (err instanceof BudgetExceededError) {
      res.status(402).json({ error: msg });
    } else if (/default credentials|Could not load the default|ECONNREFUSED|UNAVAILABLE/i.test(msg)) {
      res.status(503).json({
        error: 'PAL\'s database is not connected on this computer yet. Run `npm run dev:emulator` for a local test database.',
      });
    } else {
      res.status(500).json({ error: msg });
    }
  };

  app.get('/api/discovery/connectors', (_req, res) => {
    res.json({ connectors: connectorStatuses(Object.values(discoveryConnectors)), apollo: apollo.active });
  });

  app.get('/api/discovery/recent', async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100);
    try {
      const businesses = await recentBusinesses(limit);
      const withScores = await Promise.all(
        businesses.map(async (b) => {
          const s = await latestScore(b.id);
          return { ...b, score: s ? { total: s.total, band: s.band, gates_passed: !Object.values(s.gate_results).some((v) => v.startsWith('fail')) } : null };
        })
      );
      res.json({ businesses: withScores });
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  app.post('/api/discovery/capture', async (req, res) => {
    const b = req.body ?? {};
    try {
      const result = await captureBusiness(
        {
          link: String(b.link ?? ''),
          business_name: String(b.business_name ?? ''),
          extra_links: Array.isArray(b.extra_links) ? b.extra_links.map(String).slice(0, 5) : [],
          country: String(b.country ?? ''),
          niche: String(b.niche ?? ''),
          what_you_saw: String(b.what_you_saw ?? ''),
          published_date: b.published_date ? String(b.published_date) : undefined,
        },
        { actor: req.palUser?.email ?? 'unknown', source: 'founder_capture' }
      );
      void verifyBusiness(result.business_id, { actor: 'system:auto-check' }).catch(() => undefined);
      res.json(result);
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  app.post('/api/discovery/run', async (req, res) => {
    const b = req.body ?? {};
    const connector = discoveryConnectors[String(b.connector ?? '')];
    if (!connector || !connector.status().active) {
      res.status(400).json({ error: 'That connector is not switched on.' });
      return;
    }
    try {
      const service = ['automation', 'intelligence', 'digital'].includes(String(b.service)) ? (String(b.service) as 'automation' | 'intelligence' | 'digital') : undefined;
      const market = ['africa', 'international'].includes(String(b.market)) ? (String(b.market) as 'africa' | 'international') : undefined;
      const hunt = b.hunt === 'opportunities' ? ('opportunities' as const) : ('buyers' as const);
      const query = { niche: String(b.niche ?? '') || 'general', country: String(b.country ?? ''), city: b.city ? String(b.city) : undefined, service, market, hunt };
      const items = await connector.discover(query);
      if (connector.reviewFirst) {
        // v4.4: found posts wait for Jonathan to confirm them.
        const saved = await saveCandidates(items, { connector: connector.id, query });
        res.json({ found: items.length, to_review: saved.added, already_seen: saved.already_seen, by_class: saved.by_class });
        return;
      }
      let added = 0;
      let duplicates = 0;
      const errors: string[] = [];
      for (const item of items) {
        try {
          const r = await captureBusiness(
            {
              link: item.source_url,
              business_name: item.business_name,
              extra_links: item.identity_links,
              country: query.country,
              niche: query.niche,
              what_you_saw: item.excerpt,
              published_date: item.published_date,
            },
            { actor: `connector:${connector.id}`, source: connector.id }
          );
          if (r.is_new_business) added++;
          else duplicates++;
        } catch (err) {
          errors.push(`${item.business_name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      res.json({ found: items.length, added, duplicates, errors: errors.slice(0, 5) });
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  // Phase 3: verify and score one lead (website check, identity, signals, gates, 100 points).
  app.post('/api/leads/:id/verify', async (req, res) => {
    try {
      const r = await verifyBusiness(String(req.params.id), { actor: req.palUser?.email ?? 'unknown' });
      res.json(r);
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  app.get('/api/leads/:id', async (req, res) => {
    try {
      res.json(await leadDetail(String(req.params.id)));
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  // Founder decision. Approval is refused while any verification gate fails.
  app.post('/api/leads/:id/decision', async (req, res) => {
    const decision = String(req.body?.decision ?? '');
    if (decision !== 'approved' && decision !== 'rejected') {
      res.status(400).json({ error: 'Decision must be approved or rejected.' });
      return;
    }
    try {
      await decideLead(String(req.params.id), decision, req.palUser?.email ?? 'unknown');
      res.json({ ok: true, status: decision });
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  // Approach (Audit & Plan v5.0 §5): recheck, diagnosis and a draft for an
  // approved lead. PAL never sends anything; Jonathan edits and sends it himself.
  app.post('/api/leads/:id/draft', async (req, res) => {
    try {
      res.json(await prepareDraft(String(req.params.id), { actor: req.palUser?.email ?? 'unknown', standOutReason: req.body?.stand_out_reason ? String(req.body.stand_out_reason) : undefined }));
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  app.get('/api/outreach', async (_req, res) => {
    try {
      res.json(await listDrafts());
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  app.post('/api/outreach/:id/decision', async (req, res) => {
    const decision = String(req.body?.decision ?? '');
    if (decision !== 'approved' && decision !== 'rejected') {
      res.status(400).json({ error: 'Decision must be approved or rejected.' });
      return;
    }
    try {
      res.json(await decideDraft(String(req.params.id), decision, req.palUser?.email ?? 'unknown', { text: req.body?.text === undefined ? undefined : String(req.body.text), subject: req.body?.subject === undefined ? undefined : String(req.body.subject) }));
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  app.post('/api/outreach/:id/sent', async (req, res) => {
    try {
      res.json(await markSent(String(req.params.id), req.palUser?.email ?? 'unknown'));
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  app.post('/api/outreach/suppress', async (req, res) => {
    try {
      const b = req.body ?? {};
      res.json(await suppress(String(b.business_id ?? ''), String(b.contact ?? ''), String(b.reason ?? ''), req.palUser?.email ?? 'unknown'));
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  // Apollo company lookup for a saved business (free plan: company data only).
  app.post('/api/leads/:id/apollo', async (req, res) => {
    if (!apollo.active) {
      res.status(400).json({ error: 'Apollo is not switched on.' });
      return;
    }
    try {
      res.json(await lookupBusinessOnApollo(String(req.params.id), { client: apollo }));
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  // Dashboard numbers. Everything here is counted from PAL's own database.
  app.get('/api/dashboard/summary', async (_req, res) => {
    try {
      const statuses = connectorStatuses(Object.values(discoveryConnectors));
      res.json({
        ...(await dashboardCounts()),
        budget: await budgetGuard.status(),
        connectors_on: statuses.filter((c) => c.active).length,
        connectors_total: statuses.length,
        apollo: apollo.active,
      });
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  // The best 50: 20 African + 30 international leads that passed every check.
  app.get('/api/batch', async (_req, res) => {
    try {
      res.json(await leadBatch());
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  app.get('/api/discovery/candidates', async (_req, res) => {
    try {
      res.json({ candidates: await pendingCandidates(100) });
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  app.post('/api/discovery/candidates/:id/confirm', async (req, res) => {
    const b = req.body ?? {};
    try {
      const result = await confirmCandidate(
        String(req.params.id),
        {
          business_name: String(b.business_name ?? ''),
          extra_link: b.extra_link ? String(b.extra_link) : undefined,
          country: b.country ? String(b.country) : undefined,
          post_date: b.post_date ? String(b.post_date) : undefined,
        },
        req.palUser?.email ?? 'unknown'
      );
      // Check and score the new lead straight away (website, identity, signals, gates).
      void verifyBusiness(result.business_id, { actor: 'system:auto-check' }).catch(() => undefined);
      res.json(result);
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  // Reject every waiting post in the given classes (e.g. all "Irrelevant"). Marked rejected, never deleted.
  app.post('/api/discovery/candidates/reject-classes', async (req, res) => {
    const classes = (Array.isArray(req.body?.classes) ? req.body.classes : []).filter((c: unknown) => ['D', 'E', 'F'].includes(String(c)));
    if (!classes.length) {
      res.status(400).json({ error: 'Only weak or irrelevant posts (D, E, F) can be rejected in bulk.' });
      return;
    }
    try {
      res.json({ rejected: await rejectClasses(classes, req.palUser?.email ?? 'unknown') });
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  // Freshness (Audit & Plan v5.0 §6). Pages are opened politely: robots.txt,
  // public addresses only, 1 MB and 12 seconds at most.
  const fetchPage: PageFetcher = (url) => fetchTextBounded(url, 12_000);

  // Reject every waiting post past its freshness window. Marked rejected, never deleted.
  app.post('/api/discovery/candidates/reject-expired', async (req, res) => {
    try {
      res.json({ rejected: await rejectExpired(req.palUser?.email ?? 'unknown') });
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  // Find dates for waiting posts: post IDs first, then the pages PAL may open.
  app.post('/api/discovery/candidates/refresh-dates', async (req, res) => {
    try {
      res.json(await refreshDates(fetchPage, req.palUser?.email ?? 'unknown', { limit: 80 }));
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  // Recheck one post before it is confirmed or approached.
  app.post('/api/discovery/candidates/:id/recheck', async (req, res) => {
    try {
      res.json(await recheckCandidate(String(req.params.id), fetchPage, req.palUser?.email ?? 'unknown'));
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  // Jonathan opened the post: its date, whether it is still open, and the competition he saw.
  app.post('/api/discovery/candidates/:id/check', async (req, res) => {
    const b = req.body ?? {};
    const status = ['open', 'closed', 'uncertain'].includes(String(b.open_status)) ? (String(b.open_status) as 'open' | 'closed' | 'uncertain') : undefined;
    const providers = b.competition_providers === '' || b.competition_providers === undefined || b.competition_providers === null ? undefined : Number(b.competition_providers);
    try {
      res.json(
        await recordCheck(
          String(req.params.id),
          {
            post_date: b.post_date ? String(b.post_date) : undefined,
            last_activity_date: b.last_activity_date ? String(b.last_activity_date) : undefined,
            open_status: status,
            competition_providers: providers,
            provider_chosen: typeof b.provider_chosen === 'boolean' ? b.provider_chosen : undefined,
            note: b.note ? String(b.note) : undefined,
          },
          req.palUser?.email ?? 'unknown'
        )
      );
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  // Business list (Audit & Plan v5.0 §5): real dental clinics and home-services
  // businesses from Google Maps, with their newest reviews. Paid (Apify), so
  // it runs only when Jonathan presses it, and counts against the $30 cap.
  app.get('/api/universe', async (_req, res) => {
    try {
      res.json(await listProspects());
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  app.post('/api/universe/build', async (req, res) => {
    const b = req.body ?? {};
    if (!process.env.APIFY_TOKEN?.trim()) {
      res.status(400).json({ error: 'Add APIFY_TOKEN on the server to build the business list.' });
      return;
    }
    try {
      res.json(
        await buildUniverse({
          country: String(b.country ?? ''),
          city: String(b.city ?? ''),
          niche: String(b.niche ?? ''),
          max: Number(b.max ?? 30),
          reviews: Number(b.reviews ?? 10),
        })
      );
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  // Website scans are free (PAL's own polite crawler) and run a few at a time.
  app.post('/api/universe/scan', async (req, res) => {
    try {
      res.json(await scanUnscanned(fetchPage, req.palUser?.email ?? 'unknown', { limit: 25 }));
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  app.post('/api/universe/:id/scan', async (req, res) => {
    try {
      res.json(await scanProspect(String(req.params.id), fetchPage, req.palUser?.email ?? 'unknown'));
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  // Search accuracy, measured from the database (Buying Intent Engine §10).
  app.get('/api/discovery/quality', async (_req, res) => {
    try {
      res.json(await searchQuality());
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  app.post('/api/discovery/candidates/:id/reject', async (req, res) => {
    try {
      await rejectCandidate(String(req.params.id), req.palUser?.email ?? 'unknown');
      res.json({ ok: true });
    } catch (err) {
      sendDiscoveryError(res, err);
    }
  });

  // 1. Single Prospect SSE endpoint
  app.post('/api/pipeline/run', async (req, res) => {
    const body = req.body ?? {};
    const businessName = String(body.business_name ?? '').trim();
    const domain = String(body.domain ?? '').trim();
    const niche = String(body.niche ?? '').trim();
    const marketRaw = String(body.market ?? '').trim().toUpperCase();
    const discoveryNotes = String(body.discovery_notes ?? '').trim();

    if (!businessName || !domain || !niche || (marketRaw !== 'US' && marketRaw !== 'UK')) {
      res.status(400).json({
        error: 'business_name, domain, niche, and market (US or UK) are required.',
      });
      return;
    }

    const send = initSse(res);
    const controller = attachAbortController(req, res);
    const calibration = normalizeCalibration(body.calibration);

    send({
      type: 'run_started',
      prospect_total: 1,
      message: `Initialized LangGraph Signal Hunter for ${businessName}`,
      timestamp: new Date().toISOString(),
    });

    try {
      await runSequentialProspects({
        prospects: [
          {
            prospect: {
              business_name: businessName,
              domain,
              niche,
              market: marketRaw,
              discovery_notes: discoveryNotes,
              intake_mode: 'single',
            },
          },
        ],
        calibration,
        send,
        signal: controller.signal,
        cooldownMs: 0,
      });

      send({
        type: 'run_completed',
        message: 'Single prospect pipeline completed.',
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        send({
          type: 'error',
          message: err instanceof Error ? err.message : String(err),
          timestamp: new Date().toISOString(),
        });
      }
    } finally {
      res.end();
    }
  });

  // 2. Autonomous Niche Scout SSE endpoint
  app.post('/api/pipeline/scout', async (req, res) => {
    const body = req.body ?? {};
    const niche = String(body.niche ?? '').trim();
    const region = String(body.region ?? '').trim();
    const existingLeads = Array.isArray(body.existingLeads)
      ? body.existingLeads
          .filter((x: unknown) => x && typeof x === 'object')
          .map((x: { business_name?: unknown; domain?: unknown }) => ({
            business_name: String(x.business_name ?? ''),
            domain: String(x.domain ?? ''),
          }))
      : [];

    if (!niche || !region) {
      res.status(400).json({
        error: 'Industry niche and target city/region are required.',
      });
      return;
    }

    const send = initSse(res);
    const controller = attachAbortController(req, res);
    const calibration = normalizeCalibration(body.calibration);

    send({
      type: 'run_started',
      message: `Searching live business directories for ${niche} in ${region}...`,
      timestamp: new Date().toISOString(),
    });

    try {
      const scoutGraph = buildScoutGraph((nodeEvt) => {
        send({
          type: nodeEvt.phase,
          node: nodeEvt.node,
          provider: nodeEvt.provider,
          message: nodeEvt.message,
          data: nodeEvt.data,
          timestamp: new Date().toISOString(),
        });
      }, controller.signal);

      const scoutResult = await scoutGraph.invoke({
        niche,
        region,
        existingLeads,
      });

      const qualified = scoutResult.qualifiedProspects ?? [];
      const rawFound = scoutResult.rawFoundCount ?? qualified.length;
      const filteredOut = scoutResult.filteredOutCount ?? 0;

      send({
        type: 'scout_completed',
        prospect_total: qualified.length,
        provider: scoutResult.providerUsed,
        message:
          rawFound > 0
            ? `Found ${rawFound} businesses → Kept ${qualified.length} with verified WhatsApp + Decision Maker (${filteredOut} filtered out)`
            : 'No live public businesses matched this search right now.',
        data: {
          raw_found_count: rawFound,
          qualified_count: qualified.length,
          filtered_out_count: filteredOut,
          missing_phone_count: scoutResult.missingPhoneCount ?? 0,
          missing_decision_maker_count: scoutResult.missingDecisionMakerCount ?? 0,
          prospects: qualified.map((item) => ({
            business_name: item.prospect.business_name,
            domain: item.prospect.domain,
            decision_maker_name: item.crawlData.decisionMakers[0]?.name,
          })),
        },
        timestamp: new Date().toISOString(),
      });

      if (qualified.length > 0) {
        await runSequentialProspects({
          prospects: qualified.map((item) => ({
            prospect: item.prospect,
            preAuditedData: item.crawlData,
          })),
          calibration,
          send,
          signal: controller.signal,
          cooldownMs: BATCH_COOLDOWN_MS,
        });
      }

      send({
        type: 'run_completed',
        message: `Live search finished: ${qualified.length} verified leads added (${filteredOut} filtered out without WhatsApp + decision maker).`,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        send({
          type: 'error',
          message: err instanceof Error ? err.message : String(err),
          timestamp: new Date().toISOString(),
        });
      }
    } finally {
      res.end();
    }
  });

  // 3. Batch Queue SSE endpoint (up to 10 lines with 4-second pacing cooldown)
  app.post('/api/pipeline/batch', async (req, res) => {
    const body = req.body ?? {};
    const rawBatch = String(body.batch_text ?? '');
    const { items, errors } = parseBatchLines(rawBatch);

    if (errors.length > 0 || items.length === 0) {
      res.status(400).json({
        error: errors[0] || 'Invalid batch input.',
        errors,
      });
      return;
    }

    const send = initSse(res);
    const controller = attachAbortController(req, res);
    const calibration = normalizeCalibration(body.calibration);

    send({
      type: 'run_started',
      prospect_total: items.length,
      message: `Initialized Batch Queue (${items.length} prospects, ${BATCH_COOLDOWN_MS / 1000}s cooldown)...`,
      timestamp: new Date().toISOString(),
    });

    try {
      await runSequentialProspects({
        prospects: items.map((prospect) => ({ prospect })),
        calibration,
        send,
        signal: controller.signal,
        cooldownMs: BATCH_COOLDOWN_MS,
      });

      send({
        type: 'run_completed',
        message: `Batch queue completed (${items.length} prospects processed).`,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        send({
          type: 'error',
          message: err instanceof Error ? err.message : String(err),
          timestamp: new Date().toISOString(),
        });
      }
    } finally {
      res.end();
    }
  });

  // 4. Live Video Studio SSE Generation Pipeline (3-stage progress + Realistic Anti-Slop Video Plan + Render Attempt)
  app.post('/api/video-studio/generate', async (req, res) => {
    const input = parseVideoStudioRequest((req.body ?? {}) as Record<string, unknown>);
    if (!input.topic) {
      res.status(400).json({ error: 'Please enter a Business, Brand, or Video Topic first.' });
      return;
    }

    const send = initSse<VideoStudioStreamEvent>(res);
    const controller = attachAbortController(req, res);

    try {
      // Stage 1: Structuring Realistic Scene
      send({
        type: 'stage_started',
        step: 1,
        message: `Structuring realistic scene for ${input.topic} (${input.cameraFraming})...`,
        timestamp: new Date().toISOString(),
      });
      await sleepWithAbort(220, controller.signal);
      send({
        type: 'stage_completed',
        step: 1,
        message: 'Scene structure and exact duration beats locked.',
        timestamp: new Date().toISOString(),
      });

      // Stage 2: Applying Anti-Slop Camera & Lighting Rules
      send({
        type: 'stage_started',
        step: 2,
        message: 'Applying realistic camera, lighting, and anti-slop physics rules...',
        timestamp: new Date().toISOString(),
      });

      const blueprint = await generateRealisticVideoPlan(input, controller.signal);

      send({
        type: 'stage_completed',
        step: 2,
        message: 'Realistic video prompts, spoken script, and motion graphics prepared.',
        blueprint,
        timestamp: new Date().toISOString(),
      });

      // Stage 3: Attempting Live Video Generation & Building Final Timeline
      send({
        type: 'stage_started',
        step: 3,
        message: 'Connecting video generator and finalizing timeline...',
        timestamp: new Date().toISOString(),
      });

      const renderOutcome = await attemptCloudVideoRender(
        blueprint.master_video_prompt,
        input.cloudModel,
        controller.signal
      );

      const finalBlueprint = {
        ...blueprint,
        video_render_status: renderOutcome.status,
        video_render_message: renderOutcome.message,
        video_data_url: renderOutcome.videoDataUrl,
        video_model_used: renderOutcome.modelUsed,
      };

      send({
        type: 'stage_completed',
        step: 3,
        message:
          renderOutcome.status === 'ready'
            ? 'Realistic AI video clip rendered and ready.'
            : 'Prompts & timeline built; cloud render needs attention.',
        timestamp: new Date().toISOString(),
      });

      send({
        type: 'studio_completed',
        blueprint: finalBlueprint,
        message: renderOutcome.message,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        send({
          type: 'error',
          message:
            err instanceof Error
              ? err.message
              : 'Video studio generation could not finish right now. Please try again.',
          timestamp: new Date().toISOString(),
        });
      }
    } finally {
      res.end();
    }
  });

  // 5. Realistic Video Production Blueprint JSON endpoint
  app.post('/api/video-blueprint', async (req, res) => {
    const input = parseVideoStudioRequest((req.body ?? {}) as Record<string, unknown>);
    if (!input.topic) {
      res.status(400).json({ error: 'Please enter a Business, Brand, or Video Topic first.' });
      return;
    }

    try {
      const normalized = await generateRealisticVideoPlan(input);
      res.json(normalized);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not build the video production plan.',
      });
    }
  });

  // Mount Vite middleware in development, or serve dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Pal Agency Command Center running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
