# Direct Supabase access for NTIC Report

This directory stages a direct report API. It does not change the production
website or its Apps Script deployment. The existing Report bridge stays active
until the web transport and remaining journal operations have passed parity tests.

## Staged behavior

- The existing Apps Script login verifies each session before issuing a short
  grant for Supabase. Supabase stores only hashes, keeps the grant backend-only,
  and caps its lifetime at two minutes or the original session expiry.
- The Edge handler has a fixed list of report operations. Its service credential
  stays on the server. The database RPC is executable only by the service role.
- The list reads the current journal, respects the existing report and photo
  trash markers, and paginates after applying filters.
- Text-only submission stores the row, author and revision in one database
  transaction. A retry uses the original submission ID and fingerprint. A
  reused ID with different content returns `SUBMISSION_CONFLICT`.
- Drive uploads, previews, original photos, pending attachments and cleanup
  stay on the authenticated Apps Script route.

## Required integration before enabling

1. Wire grant issuance into the Apps Script gateway after session verification.
   Call the revocation hooks under the same access lock for logout and access
   revocation. Test logged-out, pending, member, revoked member and admin
   sessions. Keep the staging switches off until both services are ready.
2. Backfill report authors and profile labels from the current Apps Script
   sources, and keep new authors visible in both paths during rollout. Use the
   journal's database revision for dashboard and gallery cache invalidation so
   direct writes become visible to older GAS reads.
3. Port bootstrap, dashboard, report editor, follow-up and trash operations.
   For a report with photos, validate the uploaded files through GAS and commit
   the associations with the journal write before pending-photo cleanup can
   remove them. Preserve the existing administrator-only trash permissions.
4. Switch the browser transport after successful verification. Use a single
   authoritative save path per submission. If the network fails after sending,
   retry the same operation ID on the same route.

## Local verification

Run `node test-gateway.mjs` for grant and endpoint tests. Run
`node run-tests.mjs` with PGlite extracted to `package/` in this directory for
PostgreSQL tests using synthetic reports. The tests do not connect to production.
