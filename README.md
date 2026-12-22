# BLEN Consult — AI-Powered Business Foundation

> **ATF AI Challenge · Team Frontier Titans · Project Lead: Endurance Ogashi**  
> **Partner:** BLEN Consult  
> **Code License:** Apache 2.0 · **Documentation License:** CC-BY 4.0

A centralized, modular AI-enabled business operations platform that moves BLEN Consult's routine enquiry handling, lead qualification, consultation scheduling, follow-ups, and client records off the founder's desk — while keeping humans in charge of sensitive decisions.

---

## Live Architecture (Option A — Unified TypeScript Stack)

Aligned with the four-layer modular architecture in the approved ATF proposal (see [`docs/ADR-001-architecture.md`](./docs/ADR-001-architecture.md) for the transparent decision record):

| Layer | Technology | Responsibility |
| :--- | :--- | :--- |
| **1. Dashboard & UI** | React 19, TypeScript, Tailwind CSS v4 | 9-view control workspace with explicit `/login`, `/enquire`, and `/dashboard/*` client routes (`Overview`, `Inbox`, `Clients`, `Consultations`, `Follow-ups`, `Knowledge Base`, `Automations`, `Reports`, `Settings`) plus first-run Founder Setup gate. |
| **2. AI & Agent Orchestration** | `@langchain/langgraph`, `@google/genai` (`gemini-helium`, `gemini-embedding-2`) | Stateful **5-node** client journey graph (`ingestAndGuard` → `retrieveApprovedKnowledge` → `classifyAndDraft` → `checkCalendarAndSchedule` → `routeByAutonomyDial`) plus 2 external deterministic services (follow-up scheduler/dispatcher & PostgreSQL audit persistence). |
| **3. Automation & Integration** | Express (Node.js 22), Zod, RBAC + CSRF middleware, deterministic tool layer | Controlled tool execution (AI never touches DB or calendar directly), strict calendar date/business-hour/duration-overlap checks under `pg_advisory_xact_lock`, atomic `outbound_messages` `'sending'` leases + `Idempotency-Key` + `'uncertain'` timeout safety, authenticated inbound reply webhook (`POST /api/webhooks/inbound-email`), automated consultation reminders & 2-attempt follow-up lifecycle (instant stop on reply/booking/opt-out), PostgreSQL rate limiting, NDPA retention enforcement, and audit logging. |
| **4. Data & Knowledge** | **Neon PostgreSQL + `pgvector`** (parameterized SQL via `pg`, `server/migrations.ts`) | Relational schema tracked by single-client transactional SQL migrations (`schema_migrations`, `pg_advisory_lock`): `users`, `sessions`, `clients`, `enquiries`, `consultations`, `follow_ups`, `knowledge_docs` (access-scoped 768-dim `vector` cosine search + fallback), `outbound_messages`, `inbound_replies`, `rate_limits`, `workflow_runs`, `audit_events`, `evaluation_runs`, `app_settings`, and `baseline_metrics`. *(Falls back to an **empty** local JSON store `.data/blen-normalized.json` only if `DATABASE_URL` is unset outside production.)* |

---

## Project Status (Living Tracker)

- [x] Proposal reviewed & evaluation audit mapped (86.7% → 100% plan)
- [x] Architecture Decision Record (`ADR-001`) documenting Option A + Neon PostgreSQL
- [x] Living documentation suite created (`README.md`, `docs/*`) & Apache 2.0 license (`LICENSE`)
- [x] **Zero-Mock Policy Enforced:** Removed all auto-seeded operational rows (`server/seed.ts`), hardcoded KPI deltas, fake timestamps, fabricated fallback percentages, and sample quick-fills. All KPIs show `—` until real records exist. The 60-enquiry benchmark lives strictly inside the evaluator (`server/eval-scenarios.ts`) per Proposal §11.2.
- [x] **Normalized Neon PostgreSQL + `pgvector` Schema:** Normalized relational tables (`001`–`006` migrations) with parameterized SQL, partial unique index + transactional `pg_advisory_xact_lock` preventing overlapping consultation slots, durable outbox leases, `inbound_replies`, `rate_limits`, and native `pgvector` cosine search.
- [x] **Authentication, `HttpOnly` Sessions & RBAC (`founder` vs `staff`):** Added fail-closed production `SETUP_TOKEN` (`x-setup-token` + `timingSafeEqual`) on Founder Setup (`POST /api/auth/setup`), `scrypt` password hashing, SHA-256 hashed tokens stored in Postgres `sessions` and restored via `HttpOnly` cookies (with `Origin`/`X-Requested-With` CSRF protection) or in-memory Bearer headers, and Founder-only redaction/gating of sensitive operations, audit logs, evaluations, and baseline targets.
- [x] **Security Hardening, Outbox Leases & Integration Tests:** Added atomic `'sending'` outbox leases + `'uncertain'` timeout state, authenticated `/api/webhooks/inbound-email` stopping Attempt 2 automatically on prospect reply, real consultation reminder dispatch, production rule-based claim verification (`verifyDraftClaimsAgainstCitations`) on live replies and assistant answers, PostgreSQL-backed rate limiting, isolated integration tests (`server/integration.test.ts`), and pinned Bun (`1.4.5`) frozen-lockfile GitHub Actions CI.
- [ ] Milestone 1–4 External Fieldwork — BLEN founder discovery interview, real BLEN knowledge base upload, live Resend/Gemini/webhook staging checks with partner keys, and ≥12 real-user UAT *(pending partner schedule; templates ready in `docs/`)*

---

## Core Safeguards (Responsible AI, Security & NDPA 2023)

- **Zero-Mock Operational Integrity:** Database starts completely empty (only neutral config defaults exist). No fabricated sample clients, enquiries, KPIs, or default login credentials.
- **Role-Based Access Control (RBAC):** `founder` manages team accounts, approves/indexes knowledge documents, runs evaluations, views audit trails & baseline targets, resolves pricing exceptions/complaints/security escalations, updates settings, exports records, and purges partner data. `staff` handles routine enquiries, clients, consultations, follow-ups, and approved RAG queries (with Founder-only data redacted).
- **Strict AI vs. Deterministic Boundary:** Calendar validation (`isValidCalendarDate`, business hours, `durationMinutes` interval overlap), DB writes, permissions, follow-up caps, and state transitions run in deterministic TypeScript code — never delegated to an LLM.
- **Autonomy Dial & Explicit AI Disclosure:** Founder controls live graph routing across `Draft Only`, `Balanced`, and `High Autonomy`, with configurable AI disclosure appended to drafted replies.
- **Prompt-Injection Defense, Access-Scoped RAG & Rule-Based Claim Verification:** Incoming enquiries and retrieved documents are fenced as untrusted data; only `approval_status = 'approved'` documents matching caller/channel `access_level` (`public` for public intake; `public`+`internal` for staff; all approved docs for founder) are retrieved in `pgvector` SQL and cited. Production workflow routing (`routeByAutonomyDial`) and `/api/assistant/ask` run deterministic rule-based claim verification (`verifyDraftClaimsAgainstCitations`) to hold ungrounded pricing/concession/booking claims rather than auto-sending (note: these are deterministic rule checks, not full semantic NLI).
- **Follow-Up Stop Rules, Inbound Reply Webhook & Real Reminders:** Maximum of 2 unanswered follow-ups (Attempt 2 automatically scheduled after Attempt 1 provider acceptance), immediate automatic stop when a prospect reply arrives via `POST /api/webhooks/inbound-email` or consultation booking, real pre-session consultation reminder dispatch (`reminderSent: true` set only on provider acceptance), and strict **Do Not Contact** opt-out enforcement.
- **NDPA 2023 Data Governance:** Explicit `consentGiven: true` required across public enquiries, internal intake, and new manual consultation bookings; automated & manual `dataRetentionDays` expiry sweeps (`enforceDataRetention`) covering closed enquiries, consultations, follow-ups, settled `outbound_messages`, and `inbound_replies` while preserving `active_client` records and in-flight messages.

---

## Environment Variables

Copy `.env.example` and configure via your environment or Secrets panel (never commit secrets):

| Variable | Purpose | Required |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | Server-side Gemini API key (`gemini-helium` & `gemini-embedding-2`) | For live AI & embeddings |
| `DATABASE_URL` | **Neon PostgreSQL** connection string (`sslmode=require`, `pgvector` enabled) | Required in production |
| `SETUP_TOKEN` | Bootstrap secret checked via `x-setup-token` on `POST /api/auth/setup` | Required when `NODE_ENV=production` |
| `INBOUND_WEBHOOK_SECRET` | Shared secret (`x-webhook-secret`) guarding `POST /api/webhooks/inbound-email` | For inbound email replies |
| `APP_URL` | Public URL of the deployed app | Optional |
| `DATA_RETENTION_DAYS` | Retention period for operational records (default `365`) | Optional |

> **Security Note:** Never expose `GEMINI_API_KEY`, `DATABASE_URL`, `SETUP_TOKEN`, or `INBOUND_WEBHOOK_SECRET` in frontend bundles. All AI, authentication, and database calls happen exclusively in Express server routes.

---

## Quick Start

```bash
cp .env.example .env   # Add DATABASE_URL (Neon) and GEMINI_API_KEY
bun install --frozen-lockfile   # or npm install
npm run dev            # Start Express + Vite on http://localhost:3000
```

Other scripts:

```bash
npm run test           # Run unit tests + isolated server API/Auth/RBAC/Retention integration tests
npm run lint           # Type-check with TypeScript
npm run build          # Build Vite client (dist/) and bundle server.js
NODE_ENV=production npm start
```

See [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md) for Neon PostgreSQL + `pgvector` bootstrap and production checks.

---

## Related Documentation

- [`SUBMISSION_READINESS.md`](./SUBMISSION_READINESS.md) — ATF Final MVP submission tracker (21 Mar 2027 deadline, MP4 script, slide outline, Apache 2.0 gate)
- [`IMPLEMENTATION_PLAN.md`](./IMPLEMENTATION_PLAN.md) — Build sequence and remaining Dec 2026 – Mar 2027 milestones
- [`docs/ADR-001-architecture.md`](./docs/ADR-001-architecture.md) — Why unified TypeScript + `@langchain/langgraph` + Neon PostgreSQL aligns with the approved proposal
- [`docs/API.md`](./docs/API.md) — Public, authenticated, and Founder-only Express API reference
- [`docs/SECURITY.md`](./docs/SECURITY.md) — Auth/RBAC, `scrypt`, parameterized SQL, Responsible AI, and NDPA 2023 controls
- [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md) — Local installation, environment setup, Neon bootstrap, and production deployment
- [`docs/MILESTONES_AND_EVALUATION.md`](./docs/MILESTONES_AND_EVALUATION.md) — Cleaned ATF milestones & 86.7% → 100% evaluation closure tracker
- [`docs/DISCOVERY_AND_BASELINE.md`](./docs/DISCOVERY_AND_BASELINE.md) — BLEN Consult discovery checklist & KPI baseline capture table
- [`docs/TEAM_DELIVERABLES.md`](./docs/TEAM_DELIVERABLES.md) — Weekly hours & deliverables for all 5 Frontier Titans members
- [`docs/AI_EVALUATION.md`](./docs/AI_EVALUATION.md) — 60-enquiry evaluation benchmark rubric, edge cases & honest Zero-Mock note
- [`LICENSE`](./LICENSE) & [`NOTICE`](./NOTICE) — Full Apache License 2.0 text, CC-BY 4.0 docs notice, and verified dependency license audit

