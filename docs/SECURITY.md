# Security, Privacy & Responsible AI Report

> Covers implemented controls in the live BLEN Consult codebase (aligned with Proposal Section 13 and the Nigeria Data Protection Act 2023).

## 1. Authentication & Access Control (RBAC)

- **No default accounts or hardcoded passwords:** The database starts with zero users. The first visit displays a one-time **Founder / Admin Setup** form (`POST /api/auth/setup`), which requires `x-setup-token` matching `SETUP_TOKEN` (failing closed `403` in production if `SETUP_TOKEN` is unset) and permanently locks (`409 Conflict`) once any user exists.
- **Password storage:** Node.js `crypto.scryptSync` with a 16-byte random salt per user (`<salt>:<hexDerivedKey>`), verified in constant time via `crypto.timingSafeEqual`.
- **Session management & CSRF:** 32-byte cryptographically random session tokens stored **only as SHA-256 hashes** in PostgreSQL `sessions` (never in browser `localStorage` or `sessionStorage`). Browser logins receive an `HttpOnly` cookie (`blen_session`; `Secure; SameSite=None; Partitioned` on HTTPS, `SameSite=Lax` on local HTTP) so refreshes preserve signed-in sessions, while all cookie-authenticated mutations enforce same-host `Origin` or `X-Requested-With: XMLHttpRequest` CSRF checks alongside optional `Authorization: Bearer` headers.
- **Server-side RBAC & Staff Redaction:** Every protected endpoint runs `requireAuth`. `founder`-only endpoints (`users`, `knowledge` mutations, `settings`, `baseline`, `evaluations/run`, `evaluations/run-live`, `export`, `retention/enforce`, `purge`, and non-escalation actions on `pricing_exception`, `complaint`, and `prompt_injection`) enforce `requireRole('founder')`. `/api/workspace` redacts `auditEvents`, `evalScenarios`, evaluation runs, and `baseline` metrics from `staff` responses, and `staff` never see `founder_only` knowledge documents.

## 2. Application & Database Security

- **Secrets isolation:** `DATABASE_URL`, `GEMINI_API_KEY`, `SETUP_TOKEN`, and `INBOUND_WEBHOOK_SECRET` are read exclusively on the Express server (`process.env`). None are bundled into Vite client code or exposed via API responses.
- **Parameterized SQL only:** Every PostgreSQL statement in `server/db.ts` uses bound positional parameters (`$1, $2, ...`) via `pg`, eliminating SQL injection risk.
- **Input validation & atomic transactions:** All mutating routes validate request bodies strictly with **Zod** schemas. Consultations run inside `bookConsultationTransactional` (`pg_advisory_xact_lock` + real calendar date, working hours, `durationMinutes` interval overlap checks, and partial unique index `idx_consultations_active_slot`), and outbound email uses atomic `'sending'` leases + `'uncertain'` HTTP 5xx/timeout isolation to eliminate concurrent duplicate sends.
- **HTTP headers & reverse proxy:** Sets `trust proxy = 1`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: strict-origin-when-cross-origin`. (`X-Frame-Options` is intentionally omitted so preview environments can embed the app cleanly.)
- **Zero-Mock Policy:** No fabricated operational records, hardcoded KPI deltas, fake timestamps, or sample credentials exist in the runtime codebase.

## 3. Responsible AI Safeguards

- **Strict AI vs. deterministic boundary:** Calendar validation/booking, database writes, permission checks, follow-up limits, opt-outs, and workflow state transitions are executed strictly by deterministic TypeScript code — never delegated to the LLM.
- **Prompt-injection defense:** Incoming messages are treated as untrusted input and scanned by rule-based guards (`detectPromptInjection`) before LLM classification or tool routing. Flagged requests are quarantined and escalated to the founder.
- **Approved & access-scoped RAG + production claim checks:** Retrieval queries filter strictly on `approval_status = 'approved'` **and** caller/channel `access_level` **inside both PostgreSQL `pgvector` SQL and lexical fallback** (failing closed to `['public']` by default). Production graph routing (`routeByAutonomyDial`) and `/api/assistant/ask` run deterministic rule-based claim verification (`verifyDraftClaimsAgainstCitations`) — holding ungrounded pricing/percentage/concession/booking claims rather than auto-sending. *(Note: `verifyDraftClaimsAgainstCitations` enforces deterministic numeric/policy/pattern rules rather than full semantic NLI.)*
- **Human oversight (Autonomy Dial):** Configurable across `Draft Only`, `Balanced`, and `High Autonomy`. Sensitive categories (`pricing_exception`, `complaint`, `prompt_injection`, `knowledge_gap`) and claim-check failures always pause for human review.
- **Explicit AI disclosure:** Drafted replies automatically append the configurable BLEN Consult AI disclosure footer when enabled.
- **Opt-out, inbound webhook & follow-up caps:** Opt-out keywords trigger immediate `opted_out = true` and stop all open follow-ups. Automated follow-ups schedule Attempt 2 automatically after Attempt 1 provider acceptance (`FOLLOWUP_RETRY_DAYS`, default 2 days) and stop deterministically on `POST /api/webhooks/inbound-email` prospect replies (`hasClientReplied`), booking conversion, or Attempt 2 limit (`stopped_max_attempts`).

## 4. NDPA 2023 Data Protection

- **Consent & data minimisation:** Public enquiries, internal enquiries, and new manual consultation bookings explicitly require `consentGiven: true` and collect only necessary operational fields.
- **Retention & transparency:** Configurable `dataRetentionDays` (default `365`), automated retention expiry sweeps (`enforceDataRetention` executed during scheduler ticks plus Founder-only `POST /api/retention/enforce` — deleting expired sessions and aged closed enquiries, consultations, follow-ups, settled `outbound_messages`, and `inbound_replies` while preserving `active_client` records, in-flight outbox leases, approved knowledge, and user accounts), immutable `audit_events`, and Founder-only JSON export (`GET /api/export`).
- **End-of-challenge cleanup:** `POST /api/data/purge` removes all partner/operational records, outbox/inbound logs, internal documents, evaluation runs, and audit logs while keeping login accounts intact.

## 5. Production Hardening Status & Pre-Pilot External Checks

- **Implemented security & reliability controls:** PostgreSQL-backed `rate_limits` (`checkAndConsumeRateLimit`) on `/api/auth/setup` (5 / 15 min), `/api/auth/login` (10 / 15 min), and `/api/public/enquiries` (20 / 15 min); strict PostgreSQL TLS verification (`rejectUnauthorized: true`); fail-closed production `SETUP_TOKEN` + `INBOUND_WEBHOOK_SECRET`; single-client transactional SQL migrations (`001`–`006` via `pg_advisory_lock`); atomic `outbound_messages` `'sending'` leases + `Idempotency-Key` + `'uncertain'` HTTP 5xx/timeout isolation; `HttpOnly` cookie sessions with CSRF enforcement; Founder-only workspace data redaction; deterministic calendar overlap checks + real reminder dispatch (`reminderSent: true` only on acceptance); production rule-based claim verification; and fail-fast startup when `DATABASE_URL` is missing/unreachable in production.
- **External environment items verified outside CI during BLEN staging rollout:**
  - Live staging smoke checks with real `EMAIL_API_KEY`, `INBOUND_WEBHOOK_SECRET` signed provider payloads, and live `GEMINI_API_KEY` calls against approved partner knowledge documents.
  - External third-party calendar OAuth/sync if BLEN later connects an external calendar (`CALENDAR_PROVIDER_URL` is reserved; current scheduling runs natively in PostgreSQL).
  - Automated Neon backup restore drills and external telemetry alerts (e.g., Sentry/Langfuse) during pilot rollout.
