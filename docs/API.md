# API Documentation — BLEN Consult Business Foundation

All endpoints are served by Express (`server.ts`) under `/api/*`. Request payloads are validated with **Zod**.

## Authentication & Authorization Model

- Protected routes require an opaque Bearer session token returned by `/api/auth/setup` or `/api/auth/login`:
  ```http
  Authorization: Bearer <session-token>
  ```
- Tokens are stored **hashed (SHA-256)** in PostgreSQL `sessions` and kept strictly in **client memory** (never `localStorage` or `sessionStorage`).
- Two roles exist: **`founder`** (`Founder / Admin`) and **`staff`**. Missing/invalid tokens return `401 Unauthorized`; insufficient role returns `403 Forbidden`.

---

## Public Endpoints

| Method & Path | Auth | Description |
| :--- | :---: | :--- |
| `GET /api/health` | Public | Returns service health, `databaseMode` (`neon_postgres` \| `local_fallback`), `pgvectorEnabled`, `appliedMigrations`, `geminiConfigured`, `workflowEngine`, and `needsSetup`. Exposes no operational records or secrets. |
| `GET /api/auth/status` | Public | Checks whether first-run Founder Setup is needed (`needsSetup: true` when `users` count is `0`) and validates an optional Bearer token. |
| `POST /api/auth/setup` | One-time | Creates the initial `founder` account (`fullName`, `email`, `password` min 8 chars) and returns `{ token, user, workspace }`. Returns **`409 Conflict`** permanently once 1+ user exists. |
| `POST /api/auth/login` | Public | Verifies email + `scrypt` password hash using `timingSafeEqual`; returns `{ token, user, workspace }`. |
| `GET /api/public/info` | Public | Returns non-sensitive form configuration (`senderName`, `workingHoursStart`, `workingHoursEnd`, `ndpaNoticeText`, `aiDisclosureEnabled`, `aiDisclosureText`) powering the public `/enquire` page. |
| `POST /api/public/enquiries` | Public *(rate-limited)* | Public website enquiry intake (requires `consentGiven: true` for NDPA 2023 notice; capped at 20 requests per 15 min per IP). Executes the 5-node `@langchain/langgraph` workflow, attempts outbound email only when configured, and returns `{ received: true, enquiryId, referenceCode, status }`. |

---

## Authenticated Endpoints (`founder` or `staff`)

| Method & Path | Description |
| :--- | :--- |
| `POST /api/auth/logout` | Deletes the caller's session row from PostgreSQL `sessions`. |
| `GET /api/workspace` | Returns the caller's workspace snapshot (`currentUser`, `clients`, `enquiries`, `consultations`, `followUps`, role-filtered `knowledgeDocs`, `workflowRuns`, `auditEvents`, `evalScenarios`, `latestEvaluation`, `baseline`, `settings`, `health`, computed `metrics`). Only `founder` receives the full `users` list. |
| `POST /api/enquiries` | Internal enquiry submission; validates with Zod and executes the 5-node LangGraph workflow + persistence/audit. |
| `POST /api/enquiries/:id/action` | Applies `approve_send`, `take_over`, `reject`, or `escalate`. **RBAC:** Sensitive categories (`pricing_exception`, `complaint`, `prompt_injection`) require `founder` for any action other than `escalate`. |
| `PATCH /api/clients/:id` | Updates client `stage`, `notes`, or `optedOut` (setting `optedOut: true` immediately stops all open follow-ups for that client). |
| `GET /api/consultations/availability?date=YYYY-MM-DD` | Deterministic check returning unbooked time slots from business hours. |
| `POST /api/consultations` | Books a consultation slot; rejects conflicts with **`409 Conflict`** (enforced by both application logic and DB partial unique index `idx_consultations_active_slot`). Stops open follow-ups on conversion. |
| `PATCH /api/consultations/:id` | Updates consultation status (`on_track`, `upcoming`, `confirmed`, `completed`, `cancelled`). |
| `POST /api/followups/:id/action` | Applies `send`, `mark_replied`, or `opt_out` strictly through `evaluateFollowUpRule` (max 2 unanswered messages, instant stop on reply/conversion/opt-out). |
| `POST /api/followups/tick` | Manually triggers the shared guarded follow-up scheduler (`server/scheduler.ts`), promoting due `scheduled` items, enforcing stop rules, and sending via HTTPS email provider when configured. Also runs automatically every 15 minutes (`SCHEDULER_INTERVAL_MS`). |
| `POST /api/assistant/ask` | Grounded RAG query over **approved** knowledge documents only (uses `pgvector` cosine search when `pgvectorEnabled` + `GEMINI_API_KEY` are active, falling back to lexical approved-doc retrieval). Filters out `founder_only` docs for `staff`. |
| `POST /api/evaluations/run` | Runs the deterministic 60-scenario rules benchmark (`mode: 'deterministic_rules'`) against live approved `knowledge_docs`. |
| `POST /api/evaluations/run-live` | **Founder-only.** Runs live Gemini classification & extraction (`mode: 'gemini_live'`) over a stratified sample (1–20, default 12), logging model ID, prompt version, citations, latency, and errors separately from deterministic scores. |

---

## Founder-Only Endpoints (`role === 'founder'`)

| Method & Path | Description |
| :--- | :--- |
| `GET /api/users` | Lists all workspace user accounts (never returns `passwordHash`). |
| `POST /api/users` | Creates a new `staff` or `founder` account (`409` on duplicate email). |
| `DELETE /api/users/:id` | Removes a team account (cannot delete the caller's own active account). |
| `POST /api/knowledge` | Adds a knowledge document; generates a 768-dim `gemini-embedding-2` vector when `approvalStatus === 'approved'`. |
| `PATCH /api/knowledge/:id` | Changes document `approvalStatus` (`approved`, `draft`, `outdated`); embeds on first approval. |
| `PATCH /api/settings` | Updates `autonomyLevel` (`draft_only`, `balanced`, `high_autonomy`), AI disclosure text/toggle, retention days, working hours. |
| `PATCH /api/baseline` | Records real pre-pilot BLEN baseline metrics and founder validation flag. |
| `GET /api/export` | Exports workspace records as JSON (NDPA 2023 data access & auditability; excludes raw embedding vectors). |
| `POST /api/retention/enforce` | Manually runs the NDPA 2023 data-retention expiry sweep (`dataRetentionDays`), removing expired sessions and aged closed operational records while preserving `active_client`, knowledge docs, and user accounts. |
| `POST /api/data/purge` | Deletes clients, enquiries, consultations, follow-ups, workflow runs, evaluation runs, internal docs, and audit events per NDPA 2023 end-of-challenge policy while preserving user accounts. |
