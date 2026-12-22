# Implementation Plan — BLEN Consult AI-Powered Business Foundation

> **Team:** Frontier Titans · **Partner:** BLEN Consult  
> **Internal Freeze:** 19 March 2027 · **ATF Portal Cutoff:** 21 March 2027, 14:32 UTC

This plan tracks the actual build sequence under the **Zero-Mock Policy** and keeps living docs synchronized with code.

---

## Completed Engineering Phases

### Phase 1 — Architecture, Normalized Data & Governance
- [x] Selected unified TypeScript stack matching the approved proposal's 4-layer architecture ([`docs/ADR-001-architecture.md`](./docs/ADR-001-architecture.md))
- [x] Connected live **Neon PostgreSQL** with **`pgvector`** enabled
- [x] Replaced prototype JSONB snapshot with normalized relational tables (`001`–`006` migrations) using parameterized SQL, durable `outbound_messages` leases, `inbound_replies`, and `rate_limits`
- [x] Enforced double-booking & interval-overlap protection via calendar validation (`isValidCalendarDate`, working hours, `durationMinutes`), `pg_advisory_xact_lock`, and partial unique DB index `(date, time) WHERE status <> 'cancelled'`

### Phase 2 — Dashboard & Core Operational Views
- [x] Built all 9 operational views matching the approved design (`Overview`, `Inbox`, `Clients`, `Consultations`, `Follow-ups`, `Knowledge Base`, `Automations`, `Reports`, `Settings`) with formal `/login`, `/enquire`, and `/dashboard/*` client routes
- [x] Removed all mock operational rows (`server/seed.ts`), hardcoded KPI deltas, fake timestamps, fallback percentages, and quick-fill presets
- [x] Added honest empty states across dashboard cards, tables, and reports (`—` until real data exists)

### Phase 3 — AI Orchestration, Auth & RBAC
- [x] Implemented stateful `@langchain/langgraph` **5-node** client journey workflow (`server/graph.ts`) plus 2 external deterministic services (follow-up/reminder scheduler + email dispatcher & PostgreSQL audit persistence), syncing `workflow_runs.outcome` after real delivery results
- [x] Removed fabricated `+35s` `firstResponseAt` timestamp and wired atomic `'sending'` outbox leases (`Idempotency-Key` + `'uncertain'` HTTP 5xx/timeout state) with honest `approved_queued` / `delivery_failed` states
- [x] Hardened Neon PostgreSQL TLS (`rejectUnauthorized: true`), fail-fast startup in production, mandatory `SETUP_TOKEN` when `NODE_ENV=production`, atomic `createInitialFounder` claim, transactional SQL migrations (`pg_advisory_lock` in `server/migrations.ts`), `HttpOnly` cookie session restoration with CSRF checks, and PostgreSQL-backed rate limiting
- [x] Enforced pre-retrieval knowledge `access_level` scoping (`public`, `internal`, `founder_only`) inside both native `pgvector` SQL and lexical fallback, plus rule-based claim verification (`verifyDraftClaimsAgainstCitations`) on production replies and `/api/assistant/ask`
- [x] Redacted Founder-only operational telemetry (`auditEvents`, `evalScenarios`, `latestEvaluation`, `latestLiveEvaluation`, `baseline`) from `staff` workspace responses and gated `POST /api/evaluations/run` to `founder`
- [x] Published GitHub repository at `https://github.com/olalekan-dev01/blen-consult`
- [x] Added cross-instance locked background scheduler (`server/scheduler.ts`, `pg_try_advisory_lock`) with authenticated `/api/webhooks/inbound-email` auto-stopping Attempt 2 on prospect reply, real consultation reminder dispatch (`reminderSent: true` only on acceptance), automatic Attempt 2 retry (`FOLLOWUP_RETRY_DAYS`), and NDPA retention cleanup across settled outbox/inbound records
- [x] Connected main LangGraph RAG retrieval node directly to native PostgreSQL `pgvector` cosine search (`vectorSearchApprovedDocs`) with lexical fallback logging
- [x] Implemented separate **live Gemini evaluation** layer (`POST /api/evaluations/run-live`, Founder-only) with deterministic rule-based claim checks (`verifyDraftClaimsAgainstCitations`), never blended with deterministic rules scores
- [x] Integrated server-side `@google/genai` (`gemini-helium` Interactions API & `gemini-embedding-2` 768-dim embeddings)
- [x] Implemented first-run Founder Claim setup (`POST /api/auth/setup`, fail-closed with `SETUP_TOKEN` in production, locked permanently once 1+ user exists)
- [x] Implemented `scrypt` password hashing, `timingSafeEqual` verification, SHA-256 hashed DB sessions (`HttpOnly` cookie + Bearer fallback), and Founder-vs-Staff RBAC
- [x] Isolated 60-enquiry evaluation benchmark strictly in `server/eval-scenarios.ts` (never mixed with operational data)

### Phase 4 — Submission Readiness & Open-Source Hygiene
- [x] Replaced short license header with full **Apache License 2.0** text in [`LICENSE`](./LICENSE) and added [`NOTICE`](./NOTICE)
- [x] Renamed `package.json` to `blen-consult`, synced `esbuild` + `bun.lock`, added isolated end-to-end API/Auth/RBAC/RAG/Outbox integration tests (`server/integration.test.ts`), and configured Bun frozen-lockfile GitHub Actions CI (`.github/workflows/ci.yml`)
- [x] Scanned installed npm packages (0 copyleft, proprietary, or unknown licenses)
- [x] Updated `.gitignore` to exclude `.env*` (except `.env.example`), `.data/`, `server.js`, temporary screenshots, and `public/assets/aistudio/`
- [x] Added [`SUBMISSION_READINESS.md`](./SUBMISSION_READINESS.md), [`docs/API.md`](./docs/API.md), [`docs/SECURITY.md`](./docs/SECURITY.md), and [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md)

---

## Remaining Work (December 2026 – March 2027)

| Period | Milestone Focus | Key Deliverables |
| :--- | :--- | :--- |
| **Late Dec 2026 – Jan 2027** | GitHub Repo + Founder Discovery | Push clean repo to GitHub and link on ATF team page; hold BLEN founder interview using [`docs/DISCOVERY_AND_BASELINE.md`](./docs/DISCOVERY_AND_BASELINE.md); claim Founder account in live Neon DB; upload real approved BLEN knowledge docs |
| **Jan – Feb 2027** | Live RAG Evaluation & Channel Verification | Run live 60-enquiry evaluation against real approved BLEN docs + Gemini + Neon `pgvector`; connect live email/calendar provider keys if approved by BLEN; document results in [`docs/AI_EVALUATION.md`](./docs/AI_EVALUATION.md) |
| **Feb – Early Mar 2027** | UAT with ≥12 Real Users | Run structured enquiry-to-consultation tests with BLEN founder, 2 staff/reps, and 9 target-profile clients (~15 recruited early); fix findings; publish `docs/UAT_REPORT.md` |
| **Early – Mid Mar 2027** | Slides, Video & Impact Pack | Capture real screenshots & baseline-vs-pilot KPIs from `Reports`; build 12–15 slide PowerPoint; record ≤100 MB MP4 walkthrough |
| **19 Mar 2027 (Freeze)** | Final Verification | Re-run license audit, `test`, `lint`, `build`; verify all files meet portal size limits |
| **Before 21 Mar 2027, 14:32 UTC** | Portal Submission | Team lead / co-lead submits GitHub link, MP4, PowerPoint, supporting docs, and ticks Apache 2.0 |
