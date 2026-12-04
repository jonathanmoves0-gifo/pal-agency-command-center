# Firestore Security Specification — PAL

## 1. Design

Only PAL's server touches Firestore. It uses the Firebase Admin SDK, which is not subject to
security rules. `firestore.rules` therefore denies **every** direct read and write from browsers
or any other client.

Every server write goes through `server/firestore/db.ts`, which:

1. Requires a signed-in, allow-listed user on the `/api` route that triggers it (`server/auth.ts`).
2. Validates the full record against `server/firestore/schema.ts` before writing.
3. Sets `id`, `created`, `updated` and `version` itself; callers cannot forge them.
4. Refuses changes and deletes on append-only collections, and deletes on `suppression_list`.
5. Writes an `audit_logs` entry, in the same transaction, for every update and delete.

## 2. Data invariants (enforced by `schema.ts` and `db.ts`)

1. **Strict schema, no shadow fields**: unknown fields are rejected on create and update.
2. **Valid IDs**: `^[A-Za-z0-9_-]{1,128}$`.
3. **Bounded sizes**: every string has a maximum length and every list a maximum item count.
4. **Allowed values**: countries are ISO codes, bands are `A+`, `A`, `B`, `C` or `Rejected`, and score
   categories stay within v4.4's limits (pain 30, freshness 20, solution fit 20, decision-maker 10,
   contact 10, commercial 10).
5. **Append-only**: `evidence_records`, `lead_scores`, `api_usage` and `audit_logs` are never changed
   or deleted.
6. **Opt-outs survive**: `suppression_list` entries can never be deleted.
7. **Immutable fields**: `id` and `created` on every record, plus per-collection fields such as an
   outreach draft's `business_id` and `channel`.
8. **No send trigger**: `outreach_drafts` has no field that sends anything.
9. **Budget**: each paid call is checked and recorded in one transaction on `budget_months`, so
   several servers cannot overshoot the monthly cap together.

## 3. Dirty dozen adversarial requests (all must return PERMISSION_DENIED)

Tested against the Firestore emulator in `tests/firestore/rules.emulator.test.ts`:

1. Unauthenticated create.
2. Write by a user whose email is not verified.
3. Identity spoofing: writing a record owned by another user.
4. Shadow-field injection (`isAdmin: true`).
5. Blanket list scraping, including a list filtered to the caller's own records.
6. Cross-tenant read of a contact's personal data.
7. ID poisoning: bad characters or a 300-character ID.
8. Timestamp forgery.
9. Tampering with a stored lead score.
10. Bypassing the approval step on an outreach draft.
11. Changing or deleting evidence, usage, audit or suppression records.
12. Denial of wallet: a 5,000-character string or a forged negative usage record.

Run them with `npm run test:firestore`. This needs Java 21; the Firestore emulator starts and stops
automatically.
