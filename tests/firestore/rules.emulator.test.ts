/**
 * The "dirty dozen": 12 adversarial requests a browser or attacker could send
 * straight to Firestore. Every one must be refused (v4.4 Phase 1 gate).
 *
 * Run with `npm run test:firestore` (starts the Firestore emulator; needs Java).
 */
import test, { after, before } from 'node:test';
import fs from 'fs';
import {
  assertFails,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';

let env: RulesTestEnvironment;

const OWNER = 'owner_uid';
const ATTACKER = 'attacker_uid';

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'pal-rules-test',
    firestore: {
      rules: fs.readFileSync('firestore.rules', 'utf8'),
      host: '127.0.0.1',
      port: 8080,
    },
  });
  await env.clearFirestore();
  // Seed records as the server would (Admin access bypasses rules).
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'businesses/biz_1'), { name: 'Victoria Dental', owner_uid: OWNER, status: 'active' });
    await setDoc(doc(db, 'contacts/contact_1'), { business_id: 'biz_1', email: 'owner@victoriadental.example' });
    await setDoc(doc(db, 'evidence_records/ev_1'), { business_id: 'biz_1', excerpt: 'Hiring a receptionist' });
    await setDoc(doc(db, 'lead_scores/score_1'), { business_id: 'biz_1', total: 72, band: 'B' });
    await setDoc(doc(db, 'api_usage/use_1'), { provider: 'gemini', estimated_cost_usd: 0.01 });
    await setDoc(doc(db, 'suppression_list/sup_1'), { contact: 'owner@victoriadental.example', reason: 'opt-out' });
    await setDoc(doc(db, 'audit_logs/log_1'), { actor: OWNER, action: 'approve' });
    await setDoc(doc(db, 'outreach_drafts/draft_1'), { business_id: 'biz_1', approval_status: 'pending' });
  });
});

after(async () => {
  await env?.cleanup();
});

const verifiedOwner = () =>
  env.authenticatedContext(OWNER, { email: 'owner@pal.example', email_verified: true }).firestore();
const attacker = () =>
  env.authenticatedContext(ATTACKER, { email: 'attacker@evil.example', email_verified: true }).firestore();
const anonymous = () => env.unauthenticatedContext().firestore();

test('1. unauthenticated create is refused', async () => {
  await assertFails(setDoc(doc(anonymous(), 'businesses/new_biz'), { name: 'X' }));
});

test('2. unverified-email write is refused', async () => {
  const db = env.authenticatedContext('u2', { email: 'x@pal.example', email_verified: false }).firestore();
  await assertFails(setDoc(doc(db, 'businesses/biz_2'), { name: 'X', owner_uid: 'u2' }));
});

test('3. identity spoofing (writing a record owned by someone else) is refused', async () => {
  await assertFails(setDoc(doc(attacker(), 'businesses/biz_3'), { name: 'X', owner_uid: OWNER }));
});

test('4. shadow-field injection is refused', async () => {
  await assertFails(updateDoc(doc(attacker(), 'businesses/biz_1'), { isAdmin: true }));
});

test('5. blanket list scraping is refused, even filtered to "my" records', async () => {
  await assertFails(getDocs(collection(attacker(), 'businesses')));
  await assertFails(getDocs(query(collection(verifiedOwner(), 'businesses'), where('owner_uid', '==', OWNER))));
});

test('6. cross-tenant contact (personal data) read is refused', async () => {
  await assertFails(getDoc(doc(attacker(), 'contacts/contact_1')));
});

test('7. ID poisoning (bad characters or a 300-character ID) is refused', async () => {
  await assertFails(setDoc(doc(verifiedOwner(), 'businesses', 'bad!id$'), { name: 'X' }));
  await assertFails(setDoc(doc(verifiedOwner(), 'businesses', 'a'.repeat(300)), { name: 'X' }));
});

test('8. timestamp forgery is refused', async () => {
  await assertFails(
    setDoc(doc(verifiedOwner(), 'audit_logs/log_forged'), { action: 'x', at: new Date('2020-01-01') })
  );
});

test('9. tampering with immutable fields of a score is refused', async () => {
  await assertFails(updateDoc(doc(verifiedOwner(), 'lead_scores/score_1'), { total: 100, band: 'A+' }));
});

test('10. bypassing the approval step on an outreach draft is refused', async () => {
  await assertFails(updateDoc(doc(verifiedOwner(), 'outreach_drafts/draft_1'), { approval_status: 'approved' }));
});

test('11. evidence, usage, audit and suppression records cannot be changed or deleted', async () => {
  const db = verifiedOwner();
  await assertFails(updateDoc(doc(db, 'evidence_records/ev_1'), { excerpt: 'edited' }));
  await assertFails(deleteDoc(doc(db, 'api_usage/use_1')));
  await assertFails(deleteDoc(doc(db, 'audit_logs/log_1')));
  await assertFails(deleteDoc(doc(db, 'suppression_list/sup_1')));
});

test('12. denial-of-wallet: oversized strings and bulk writes are refused', async () => {
  const db = verifiedOwner();
  await assertFails(setDoc(doc(db, 'businesses/biz_big'), { name: 'x'.repeat(5000), created: serverTimestamp() }));
  await assertFails(addDoc(collection(db, 'api_usage'), { provider: 'gemini', estimated_cost_usd: -500 }));
});
