import test from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import { createAuthMiddleware, parseAllowedEmails, type TokenVerifier } from './auth';
import { createRateLimiter } from './rateLimit';

function fakeReq(authorization?: string): Request {
  return { header: (name: string) => (name.toLowerCase() === 'authorization' ? authorization : undefined) } as unknown as Request;
}

function fakeRes() {
  const out: { status?: number; body?: unknown } = {};
  const res = {
    status(code: number) {
      out.status = code;
      return res;
    },
    json(body: unknown) {
      out.body = body;
      return res;
    },
  } as unknown as Response;
  return { res, out };
}

const verifier: TokenVerifier = async (token) => {
  if (token === 'good') return { uid: 'u1', email: 'Owner@PAL.test', email_verified: true };
  if (token === 'unverified') return { uid: 'u2', email: 'owner@pal.test', email_verified: false };
  if (token === 'stranger') return { uid: 'u3', email: 'someone@else.test', email_verified: true };
  throw new Error('bad token');
};

async function run(authorization: string | undefined, allowed = 'owner@pal.test') {
  const mw = createAuthMiddleware({ verifyIdToken: verifier, allowedEmails: parseAllowedEmails(allowed) });
  const req = fakeReq(authorization);
  const { res, out } = fakeRes();
  let nextCalled = false;
  await mw(req, res, () => {
    nextCalled = true;
  });
  return { status: out.status, nextCalled, req };
}

test('auth: allow-listed, verified user gets through (email match ignores case)', async () => {
  const r = await run('Bearer good');
  assert.equal(r.nextCalled, true);
  assert.deepEqual(r.req.palUser, { uid: 'u1', email: 'owner@pal.test' });
});

test('auth: missing or malformed header is 401', async () => {
  assert.equal((await run(undefined)).status, 401);
  assert.equal((await run('Basic abc')).status, 401);
});

test('auth: invalid or expired token is 401', async () => {
  assert.equal((await run('Bearer forged')).status, 401);
});

test('auth: unverified email or email not on the allow-list is 403', async () => {
  assert.equal((await run('Bearer unverified')).status, 403);
  assert.equal((await run('Bearer stranger')).status, 403);
});

test('auth: with no allow-list configured, everyone is refused (fail closed)', async () => {
  const r = await run('Bearer good', '');
  assert.equal(r.status, 503);
  assert.equal(r.nextCalled, false);
});

test('rate limit: blocks after the limit, per user, and resets after the window', () => {
  const limiter = createRateLimiter(2, 60_000);
  assert.equal(limiter.hit('a', 0), 0);
  assert.equal(limiter.hit('a', 1000), 0);
  assert.equal(limiter.hit('a', 2000), 58);
  assert.equal(limiter.hit('b', 2000), 0);
  assert.equal(limiter.hit('a', 60_000), 0);
});
