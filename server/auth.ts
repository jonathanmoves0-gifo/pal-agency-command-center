/**
 * Login for every /api route (v4.4 Phase 1).
 *
 * The browser signs in with Firebase Authentication and sends its ID token as
 * `Authorization: Bearer <token>`. The server verifies the token and accepts
 * only emails on the PAL_ALLOWED_EMAILS allow-list. With no allow-list set,
 * every request is refused (fail closed).
 */
import type { NextFunction, Request, Response } from 'express';

export interface VerifiedUser {
  uid: string;
  email: string;
}

export interface DecodedToken {
  uid: string;
  email?: string;
  email_verified?: boolean;
}

export type TokenVerifier = (idToken: string) => Promise<DecodedToken>;

declare module 'express-serve-static-core' {
  interface Request {
    palUser?: VerifiedUser;
  }
}

export function parseAllowedEmails(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
  );
}

function bearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

export function createAuthMiddleware(opts: {
  verifyIdToken: TokenVerifier;
  allowedEmails: Set<string>;
}) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (opts.allowedEmails.size === 0) {
      res.status(503).json({ error: 'Login is not configured: set PAL_ALLOWED_EMAILS on the server.' });
      return;
    }
    const token = bearerToken(req.header('authorization'));
    if (!token) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }
    let decoded: DecodedToken;
    try {
      decoded = await opts.verifyIdToken(token);
    } catch {
      res.status(401).json({ error: 'Your sign-in has expired. Please sign in again.' });
      return;
    }
    const email = (decoded.email ?? '').toLowerCase();
    if (!email || decoded.email_verified !== true || !opts.allowedEmails.has(email)) {
      res.status(403).json({ error: 'This account is not allowed to use PAL.' });
      return;
    }
    req.palUser = { uid: decoded.uid, email };
    next();
  };
}

/** Real verifier backed by firebase-admin; checks signature, expiry and project. */
export async function createFirebaseVerifier(projectId: string): Promise<TokenVerifier> {
  const { initializeApp, getApps } = await import('firebase-admin/app');
  const { getAuth } = await import('firebase-admin/auth');
  const app = getApps()[0] ?? initializeApp({ projectId });
  const auth = getAuth(app);
  return async (idToken: string) => {
    // Signature, expiry, audience and issuer checks need only the project ID
    // and Google's public keys, so no service-account key is required.
    const decoded = await auth.verifyIdToken(idToken);
    return { uid: decoded.uid, email: decoded.email, email_verified: decoded.email_verified };
  };
}
