# Security, Privacy & Responsible AI Report

> Covers implemented controls in the live BLEN Consult codebase (aligned with Proposal Section 13 and the Nigeria Data Protection Act 2023).

## 1. Authentication & Access Control (RBAC)

- **No default accounts or hardcoded passwords:** The database starts with zero users. The first visit displays a one-time **Founder / Admin Setup** form (`POST /api/auth/setup`), which permanently locks (`409 Conflict`) once any user exists.
- **Password storage:** Node.js `crypto.scryptSync` with a 16-byte random salt per user (`<salt>:<hexDerivedKey>`), verified in constant time via `crypto.timingSafeEqual`.
- **Session management:** 32-byte cryptographically random bearer tokens stored **only as SHA-256 hashes** in the PostgreSQL `sessions` table with expiry cleanup on server boot. On the frontend, the token lives strictly in **React memory** (never `localStorage` or `sessionStorage`).
- **Server-side RBAC enforcement:** Every protected endpoint runs `requireAuth`; sensitive endpoints (`users`, `knowledge` mutations, `settings`, `baseline`, `export`, `purge`, and non-escalation actions on `pricing_exception`, `complaint`, and `prompt_injection`) enforce `requireRole('founder')`. Staff users never see `founder_only` knowledge documents or other users' account records.

## 2. Application & Database Security

- **Secrets isolation:** `DATABASE_URL` and `GEMINI_API_KEY` are read exclusively on the Express server (`process.env`). Neither key is ever bundled into Vite client code or exposed via API responses.
- **Parameterized SQL only:** Every PostgreSQL statement in `server/db.ts` uses bound positional parameters (`$1, $2, ...`) via `pg`, eliminating SQL injection risk.
- **Input validation:** All mutating routes validate request bodies strictly with **Zod** schemas before reaching business logic or database queries.
- **Database-level booking integrity:** A partial unique index `idx_consultations_active_slot ON consultations (date, time) WHERE status <> 'cancelled'` prevents race-condition double bookings alongside application checks.
- **HTTP headers:** Sets `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`. (`X-Frame-Options` is intentionally omitted so preview environments can embed the app cleanly.)
- **Zero-Mock Policy:** No fabricated operational records, hardcoded KPI deltas, fake timestamps, or sample credentials exist in the runtime codebase.

## 3. Responsible AI Safeguards

- **Strict AI vs. deterministic boundary:** Calendar availability, database writes, permission checks, follow-up limits, opt-outs, and workflow state transitions are executed strictly by deterministic TypeScript code — never delegated to the LLM.
- **Prompt-injection defense:** Incoming messages are treated as untrusted input and scanned by rule-based guards (`detectPromptInjection`) before LLM classification or tool routing. Flagged requests are quarantined and escalated to the founder.
- **Approved & access-scoped RAG:** Retrieval queries filter strictly on `approval_status = 'approved'` **and** caller/channel `access_level` **inside both PostgreSQL `pgvector` SQL and lexical fallback** (failing closed to `['public']` by default so `internal` and `founder_only` documents can never leak into public intake replies, and `founder_only` docs never enter `staff` queries). Uncovered topics escalate cleanly rather than inventing policies or prices, and live Gemini outputs are checked by `verifyDraftClaimsAgainstCitations`.
- **Human oversight (Autonomy Dial):** Configurable across `Draft Only`, `Balanced`, and `High Autonomy`. Sensitive categories (`pricing_exception`, `complaint`, `prompt_injection`, `knowledge_gap`) always pause for human approval regardless of autonomy setting.
- **Explicit AI disclosure:** Drafted replies automatically append the configurable BLEN Consult AI disclosure footer when enabled.
- **Opt-out & follow-up caps:** Opt-out keywords trigger immediate `opted_out = true` and stop all open follow-ups. Automated follow-ups schedule Attempt 2 automatically after Attempt 1 provider acceptance (`FOLLOWUP_RETRY_DAYS`, default 2 days) and stop deterministically after Attempt 2 (`stopped_max_attempts`), on reply, or on booking.

## 4. NDPA 2023 Data Protection

- **Consent & data minimisation:** Public and internal enquiry endpoints require explicit `consentGiven: true` confirmation and collect only fields needed to handle enquiries and scheduling.
- **Retention & transparency:** Configurable `dataRetentionDays` (default `365`), automated retention expiry sweeps (`enforceDataRetention` executed during scheduler ticks plus Founder-only `POST /api/retention/enforce` — deleting aged operational records while preserving active retainer clients, approved knowledge, and user accounts), immutable `audit_events` logging actor/action/timestamp, and Founder-only JSON export (`GET /api/export`).
- **End-of-challenge cleanup:** `POST /api/data/purge` removes all partner/operational records, internal documents, evaluation runs, and audit logs while keeping login accounts intact.

## 5. Known Production Hardening Items (Post-MVP / Pre-Public Launch)

- **Implemented hardening:** Per-IP sliding-window rate limiting on `/api/auth/login` (10 / 15 min), `/api/auth/setup` (5 / 15 min), and `/api/public/enquiries` (20 / 15 min); strict PostgreSQL TLS certificate verification (`rejectUnauthorized: true`) for remote hosts; atomic `pg_advisory_xact_lock` on first-run Founder claim with optional `SETUP_TOKEN`; aligned 7-day session expiry across `server/auth.ts` and `server/db.ts`; single-client transactional SQL migrations guarded by a cross-instance `pg_advisory_lock` (`server/migrations.ts` → `schema_migrations`); cross-instance scheduler lock (`pg_try_advisory_lock`) + durable DB-first `outbound_messages` outbox preventing duplicate/orphaned outbound emails; automated & manual NDPA data-retention expiry enforcement; fail-fast startup when `DATABASE_URL` fails or is missing in production.
- **Remaining before public launch:**
  - Require `SETUP_TOKEN` unconditionally in non-local production environments if internet-exposed prior to Founder onboarding.
  - Durable distributed rate-limit store (e.g., Redis/PostgreSQL) and `HttpOnly` cookie session restoration if cross-refresh dashboard persistence is desired.
  - Inbound reply webhook/polling integration (e.g., email provider webhook) so prospect replies automatically trigger `stopped_replied` without relying solely on staff `Mark replied`.
  - Automated database backup verification and external error/security monitoring (e.g., Sentry or Langfuse) during pilot rollout.
