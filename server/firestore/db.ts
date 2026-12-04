/**
 * PAL's only path to Firestore. Uses the Admin SDK (the security rules deny
 * all client access) and validates every write against schema.ts.
 *
 * - create: fails if the ID already exists; sets id/created/updated/version.
 * - update: refused on append-only collections; immutable fields kept;
 *   version bumped in a transaction; the change is written to audit_logs.
 * - delete: refused on append-only and no-delete collections; audited.
 *
 * Credentials: on Cloud Run the service account is used automatically. On a
 * laptop run `gcloud auth application-default login` once. Tests use the
 * emulator (FIRESTORE_EMULATOR_HOST) and need no credentials.
 */
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import {
  ID_PATTERN,
  canDelete,
  immutableFields,
  isAppendOnly,
  validateRecord,
  type CollectionName,
} from './schema';

export class SchemaError extends Error {
  constructor(
    public collection: string,
    public problems: string[]
  ) {
    super(`Invalid ${collection} record: ${problems.join('; ')}`);
    this.name = 'SchemaError';
  }
}

export class WriteRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WriteRefusedError';
  }
}

let cached: Promise<Firestore> | null = null;

/** Firestore handle for PAL's database (non-default database ID from config). */
export function getDb(): Promise<Firestore> {
  if (!cached) {
    cached = (async () => {
      const { initializeApp, getApps } = await import('firebase-admin/app');
      const { getFirestore } = await import('firebase-admin/firestore');
      const projectId = process.env.FIREBASE_PROJECT_ID || firebaseConfig.projectId;
      const app = getApps()[0] ?? initializeApp({ projectId });
      const databaseId = process.env.FIRESTORE_DATABASE_ID || firebaseConfig.firestoreDatabaseId;
      return databaseId ? getFirestore(app, databaseId) : getFirestore(app);
    })();
  }
  return cached;
}

/** For tests: use a specific Firestore instance. */
export function setDbForTesting(db: Firestore | null) {
  cached = db ? Promise.resolve(db) : null;
}

function assertId(recordId: string) {
  if (!ID_PATTERN.test(recordId)) throw new SchemaError('id', [`invalid record ID "${recordId}"`]);
}

function stripCommon(data: Record<string, unknown>) {
  const { id: _id, created: _c, updated: _u, version: _v, ...rest } = data;
  return rest;
}

async function writeAudit(
  db: Firestore,
  tx: Transaction,
  entry: { actor: string; action: string; collection: string; record_id: string; before?: object; after?: object },
  now: Date
) {
  const ref = db.collection('audit_logs').doc();
  const record = { id: ref.id, created: now, updated: now, status: 'recorded', version: 1, ...entry };
  const problems = validateRecord('audit_logs', record);
  if (problems.length) throw new SchemaError('audit_logs', problems);
  tx.create(ref, record);
}

export async function createRecord(
  collection: CollectionName,
  recordId: string,
  data: Record<string, unknown> & { status: string },
  opts: { now?: Date } = {}
): Promise<Record<string, unknown>> {
  assertId(recordId);
  const now = opts.now ?? new Date();
  const record = { ...data, id: recordId, created: now, updated: now, version: 1 };
  const problems = validateRecord(collection, record);
  if (problems.length) throw new SchemaError(collection, problems);
  const db = await getDb();
  // create() fails if the document exists, so nothing is silently overwritten.
  await db.collection(collection).doc(recordId).create(record);
  return record;
}

export async function getRecord(collection: CollectionName, recordId: string) {
  assertId(recordId);
  const db = await getDb();
  const snap = await db.collection(collection).doc(recordId).get();
  return snap.exists ? (snap.data() as Record<string, unknown>) : null;
}

export async function updateRecord(
  collection: CollectionName,
  recordId: string,
  changes: Record<string, unknown>,
  opts: { actor: string; now?: Date }
): Promise<Record<string, unknown>> {
  assertId(recordId);
  if (isAppendOnly(collection)) {
    throw new WriteRefusedError(`${collection} records are append-only and cannot be changed.`);
  }
  const locked = immutableFields(collection).filter((f) => f in changes);
  if (locked.length) throw new WriteRefusedError(`Cannot change ${locked.join(', ')} on ${collection}.`);

  const db = await getDb();
  const now = opts.now ?? new Date();
  const ref = db.collection(collection).doc(recordId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new WriteRefusedError(`${collection}/${recordId} does not exist.`);
    const before = snap.data() as Record<string, unknown>;
    const after: Record<string, unknown> = {
      ...before,
      ...stripCommon(changes),
      updated: now,
      version: Number(before.version ?? 0) + 1,
    };
    for (const [k, v] of Object.entries(after)) if (v === undefined) delete after[k];
    const problems = validateRecord(collection, after);
    if (problems.length) throw new SchemaError(collection, problems);
    tx.set(ref, after);
    if (collection !== 'budget_months') {
      await writeAudit(
        db,
        tx,
        { actor: opts.actor, action: 'update', collection, record_id: recordId, before: stripCommon(before), after: stripCommon(changes) },
        now
      );
    }
    return after;
  });
}

export async function deleteRecord(collection: CollectionName, recordId: string, opts: { actor: string; now?: Date }) {
  assertId(recordId);
  if (!canDelete(collection)) throw new WriteRefusedError(`${collection} records can never be deleted.`);
  const db = await getDb();
  const now = opts.now ?? new Date();
  const ref = db.collection(collection).doc(recordId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    tx.delete(ref);
    await writeAudit(
      db,
      tx,
      { actor: opts.actor, action: 'delete', collection, record_id: recordId, before: stripCommon(snap.data() ?? {}) },
      now
    );
  });
}
