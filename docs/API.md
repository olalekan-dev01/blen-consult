# API Documentation — BLEN Consult Business Foundation

All endpoints are served by Express (`server.ts`) under `/api/*`. Request payloads are validated with **Zod**.

## Authentication & Authorization Model

- Protected routes accept either an `HttpOnly` session cookie (`blen_session`, set on setup/login and automatically restored across page reloads) or an opaque Bearer session token:
  ```http
  Authorization: Bearer <session-token>
  ```
- Cookie-authenticated mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`) enforce CSRF validation (same-host `Origin` header or `X-Requested-With: XMLHttpRequest`).
- Tokens are stored **hashed (SHA-256)** in PostgreSQL `sessions` (never in browser `localStorage` or `sessionStorage`).
- Two roles exist: **`founder`** (`Founder / Admin`) and **`staff`**. Missing/invalid sessions return `401 Unauthorized`; insufficient role or failed CSRF checks return `403 Forbidden`.

---

## Public & Webhook Endpoints

| Method & Path | Auth | Description |
| :--- | :---: | :--- |
| `GET /api/health` | Public | Returns service health, `databaseMode` (`neon_postgres` \| `local_fallback`), `pgvectorEnabled`, `appliedMigrations`, `geminiConfigured`, `workflowEngine`, and `needsSetup`. Exposes no operational records or secrets. |
| `GET /api/auth/status` | Public | Checks whether first-run Founder Setup is needed (`needsSetup`), whether `SETUP_TOKEN` is required (`setupRequiresToken`), and restores an active `HttpOnly` cookie or Bearer session (`user`). |
| `POST /api/auth/setup` | One-time *(rate-limited)* | Creates the initial `founder` account (`fullName`, `email`, `password` min 8 chars), sets the `HttpOnly` cookie, and returns `{ token, user, workspace }`. Requires `x-setup-token` matching `SETUP_TOKEN` (`403` fail-closed if `NODE_ENV=production` lacks `SETUP_TOKEN`). Returns **`409 Conflict`** permanently once 1+ user exists. |
| `POST /api/auth/login` | Public *(rate-limited)* | Verifies email + `scrypt` password hash using `timingSafeEqual`; sets `HttpOnly` cookie and returns `{ token, user, workspace }`. |
| `GET /api/public/info` | Public | Returns non-sensitive form configuration (`senderName`, `workingHoursStart`, `workingHoursEnd`, `ndpaNoticeText`, `aiDisclosureEnabled`, `aiDisclosureText`) powering the `/enquire` page. |
| `POST /api/public/enquiries` | Public *(rate-limited)* | Public website enquiry intake (requires `consentGiven: true`; PostgreSQL-backed rate limit: 20 requests / 15 min per IP). Executes the 5-node `@langchain/langgraph` workflow scoped strictly to `public` approved knowledge docs, runs rule-based claim verification, syncs `workflow_runs.outcome` after outbox dispatch, and returns `{ received: true, enquiryId, referenceCode, status }`. |
| `POST /api/webhooks/inbound-email` | Shared secret | Authenticated (`x-webhook-secret` matching `INBOUND_WEBHOOK_SECRET`; fails closed `503` if unconfigured). Logs incoming prospect replies in `inbound_replies` (idempotent on `messageId`) and automatically stops active Attempt 2 follow-ups (`stopped_replied`). |

---

## Authenticated Endpoints (`founder` or `staff`)

| Method & Path | Description |
| :--- | :--- |
| `POST /api/auth/logout` | Deletes the caller's session row from PostgreSQL `sessions` and clears the `HttpOnly` cookie. |
| `GET /api/workspace` | Returns the caller's role-filtered workspace snapshot. `staff` receives `clients`, `enquiries`, `consultations`, `followUps`, `public`+`internal` knowledge docs, `workflowRuns`, `settings`, `health`, and `metrics`; Founder-only fields (`users`, `auditEvents`, `evalScenarios`, `latestEvaluation`, `latestLiveEvaluation`, `baseline` metrics) are omitted/redacted for `staff`. |
| `POST /api/enquiries` | Internal enquiry submission; validates with Zod, enforces caller/channel access scope (`website_form` → `public`, staff → `public`+`internal`, founder manual entry → all approved levels), runs rule-based claim checks, persists enquiry + pending outbox intent in one transaction (`persistEnquiryWithOptionalOutbox`), dispatches via atomic `'sending'` leases, and syncs `workflow_runs.outcome`. |
| `POST /api/enquiries/:id/action` | Applies `approve_send`, `take_over`, `reject`, or `escalate`. Blocks `approve_send` with **`409 Conflict`** whenever any outbox row for that enquiry is `uncertain`, actively `sending`, or `accepted_by_provider` (prevents bypass via edited reply text/digest). **RBAC:** Sensitive categories (`pricing_exception`, `complaint`, `prompt_injection`) require `founder` for any action other than `escalate`. |
| `PATCH /api/clients/:id` | Updates client `stage`, `notes`, or `optedOut` (setting `optedOut: true` runs `optOutClientTransactional`, immediately suppressing active/sending follow-ups and pending outbox rows). |
| `GET /api/consultations/availability?date=YYYY-MM-DD&durationMinutes=45` | Validates real calendar dates (`400` on invalid dates like `2026-02-30`) and `durationMinutes` (`15–240`), returning unbooked business-hour slots free of interval overlaps. |
| `POST /api/consultations` | Books a consultation transactionally (`bookConsultationTransactional` + `pg_advisory_xact_lock`); validates real calendar dates, permitted working hours, strict `clientId`/`email` consistency (`404` missing client, `400` mismatch), explicit `consentGiven: true` for new contacts, and `durationMinutes` interval overlap (`409 Conflict`). Initializes `reminderSent: false` and atomically suppresses open/sending follow-ups. |
| `PATCH /api/consultations/:id` | Updates consultation status (`on_track`, `upcoming`, `confirmed`, `completed`, `cancelled`). |
| `POST /api/followups/:id/action` | Applies `send`, `mark_replied`, or `opt_out` coordinated via per-client PostgreSQL advisory locks (`client_outreach:<email>`) and `claim_token` conditional finalization (`claimFollowUpForDispatch` / `finalizeFollowUpDispatch`) so concurrent replies, opt-outs, or bookings are never overwritten. Schedules Attempt 2 (`FOLLOWUP_RETRY_DAYS`, default `2` days) after Attempt 1 acceptance and stops permanently at Attempt 2 (`stopped_max_attempts`). |
| `POST /api/followups/tick` | Manually triggers the cross-instance guarded scheduler (`server/scheduler.ts`), recovering expired `'sending'` leases as `'uncertain'` (never blind-resending), dispatching never-attempted `'pending'` intents after suppression checks, claiming due follow-ups atomically, sending consultation reminders strictly inside the 24-hour `Africa/Lagos` (WAT) pre-session window, and enforcing NDPA retention. |
| `POST /api/assistant/ask` | Grounded RAG query over **approved** knowledge documents strictly constrained by caller role (`founder` → `public`+`internal`+`founder_only`; `staff` → `public`+`internal`). Policy replies run `verifyDraftClaimsAgainstCitations`; operational summaries run `verifyOperationalClaimsAgainstSnapshot` and fall back to the deterministic snapshot if unverified claims appear. |

---

## Founder-Only Endpoints (`role === 'founder'`)

| Method & Path | Description |
| :--- | :--- |
| `POST /api/evaluations/run` | Runs the deterministic 60-scenario rules benchmark (`mode: 'deterministic_rules'`) against live approved `knowledge_docs`. |
| `POST /api/evaluations/run-live` | Runs live Gemini classification & extraction (`mode: 'gemini_live'`) over a stratified sample (1–20, default 12) with deterministic rule-based claim verification (`verifyDraftClaimsAgainstCitations`), logging model ID, prompt version, citations, latency, and errors separately. |
| `GET /api/users` | Lists all workspace user accounts (never returns `passwordHash`). |
| `POST /api/users` | Creates a new `staff` or `founder` account (`409` on duplicate email). |
| `DELETE /api/users/:id` | Removes a team account (cannot delete the caller's own active account). |
| `POST /api/knowledge` | Adds a knowledge document; generates a 768-dim `gemini-embedding-2` vector when `approvalStatus === 'approved'`. |
| `PATCH /api/knowledge/:id` | Changes document `approvalStatus` (`approved`, `draft`, `outdated`); embeds on first approval. |
| `PATCH /api/settings` | Updates `autonomyLevel` (`draft_only`, `balanced`, `high_autonomy`), AI disclosure text/toggle, retention days, working hours. |
| `PATCH /api/baseline` | Records real pre-pilot BLEN baseline metrics and founder validation flag. |
| `GET /api/export` | Exports workspace records as JSON (NDPA 2023 data access & auditability; excludes raw embedding vectors). |
| `GET /api/outbox` | Lists recent `outbound_messages` outbox records (`uncertain`, `pending`, `failed`, `suppressed`, `accepted_by_provider`) for operator inspection and reconciliation. |
| `POST /api/outbox/:id/reconcile` | Reconciles an `uncertain`, `failed`, or `pending` outbox item with `{ resolution: 'confirm_sent' \| 'confirm_not_sent_retry' \| 'suppress', note, providerId? }`, updating the linked enquiry, follow-up, consultation reminder, workflow run, and audit log. |
| `POST /api/retention/enforce` | Manually runs the NDPA 2023 retention expiry sweep (`dataRetentionDays`), removing expired sessions and aged closed enquiries, consultations, follow-ups, settled `outbound_messages`, and `inbound_replies` while preserving `active_client` records, in-flight outbox leases, knowledge docs, and user accounts. |
| `POST /api/data/purge` | Deletes clients, enquiries, consultations, follow-ups, outbox/inbound logs, workflow runs, evaluation runs, internal docs, and audit events per NDPA 2023 end-of-challenge policy while preserving user accounts. |
