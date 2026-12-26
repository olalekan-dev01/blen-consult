# Installation & Deployment Guide

> Applies to the live unified TypeScript application (`React 19 + Vite + Express + @langchain/langgraph + Neon PostgreSQL/pgvector`).

## 1. Prerequisites

- **Node.js 22+** and **Bun** (`bun install --frozen-lockfile` used in CI via `bun.lock`)
- **Neon PostgreSQL** database (with `pgvector` extension enabled)
- **Gemini API key** (`GEMINI_API_KEY`) for live classification, drafting, and `gemini-embedding-2` vectors

## 2. Environment Variables

Copy `.env.example` to `.env` (never commit `.env`):

```bash
cp .env.example .env
```

| Variable | Purpose | Required |
| :--- | :--- | :--- |
| `DATABASE_URL` | Neon PostgreSQL connection string (`?sslmode=require`) | Required in production |
| `GEMINI_API_KEY` | Server-side Gemini API key (`gemini-helium` & `gemini-embedding-2`) | Required for live AI & embeddings |
| `APP_URL` | Public deployment URL | Optional |
| `DATA_RETENTION_DAYS` | Default retention period in days (default `365`) | Optional |
| `FOLLOWUP_RETRY_DAYS` | Days between Attempt 1 acceptance and scheduled Attempt 2 (default `2`) | Optional |
| `SETUP_TOKEN` | Bootstrap secret checked via `x-setup-token` on `POST /api/auth/setup` | **Required** when `NODE_ENV=production` |
| `INBOUND_WEBHOOK_SECRET` | Shared secret (`x-webhook-secret`) guarding `POST /api/webhooks/inbound-email` | Required for inbound reply webhook |
| `EMAIL_FROM_ADDRESS` / `EMAIL_API_KEY` | Transactional outbound email (Resend-compatible HTTPS API; both required to send) | Optional |
| `EMAIL_API_URL` | Override HTTPS email provider endpoint (defaults to `https://api.resend.com/emails`) | Optional |
| `CALENDAR_PROVIDER_URL` | Reserved for future external calendar sync (currently internal PostgreSQL scheduling only) | Reserved |
| `PORT` | HTTP listen port (default `3000`) | Optional |

> If `DATABASE_URL` is omitted locally, the server starts cleanly with an **empty** local JSON fallback store (`.data/blen-normalized.json`) — zero mock data is seeded.

## 3. Local Development

```bash
bun install --frozen-lockfile   # or npm install
npm run dev
```

On boot, `initDatabase()` automatically:
1. Connects to Neon PostgreSQL via `DATABASE_URL` (strict TLS verification for remote hosts).
2. Runs `CREATE EXTENSION IF NOT EXISTS vector`.
3. Runs single-client transactional SQL migrations (`server/migrations.ts`, guarded by `pg_advisory_lock`) tracked in `schema_migrations`, bootstrapping the normalized relational schema (`users`, `sessions`, `clients`, `enquiries`, `consultations` + partial unique slot index, `follow_ups`, `knowledge_docs` + `vector(768)` column, `workflow_runs`, `audit_events`, `evaluation_runs`, `app_settings`, `baseline_metrics`, `outbound_messages`, `inbound_replies`, and `rate_limits`).
4. Inserts only neutral configuration defaults (`app_settings` row `1` and empty `baseline_metrics` row `1`).
5. Cleans up expired rows in `sessions` and starts the cross-instance locked background scheduler (`server/scheduler.ts`), which also dispatches due consultation reminders and runs NDPA retention expiry sweeps (`enforceDataRetention`).

Open `http://localhost:3000` (routes directly to `/login` when signed out, `/dashboard` and `/dashboard/*` when signed in, or `/enquire` for public prospect intake). On first run, complete the **Founder / Admin Setup** form (this locks permanently once 1+ account exists).

## 4. Verification Commands

```bash
npm run test    # Unit tests (src/lib/domain.test.ts) + isolated server integration suite (server/integration.test.ts)
npm run lint    # Strict TypeScript check (tsc --noEmit)
npm run build   # Builds Vite SPA into dist/ and bundles Express server into server.js
```

Continuous integration runs automatically on `push` / `pull_request` to `main` via `.github/workflows/ci.yml` (`oven-sh/setup-bun@v2` pinned to `bun-version: 1.4.5` + `actions/setup-node@v4`), running:
- `verify`: `bun install --frozen-lockfile`, `npm run lint`, `npm run test`, and `npm run build`
- `postgres-integration`: real `pgvector/pgvector:pg16` service container running `npx tsx --test server/postgres.integration.test.ts` (strictly guarded by `ALLOW_DESTRUCTIVE_PG_TESTS=true` so it skips unless explicitly pointed at a disposable test database)

## 5. Production Build & Start

```bash
npm run build
NODE_ENV=production npm start
```

Verify health without exposing sensitive data:

```bash
curl -s http://localhost:3000/api/health
```

Expected response when Neon and Gemini are configured:

```json
{
  "ok": true,
  "databaseMode": "neon_postgres",
  "pgvectorEnabled": true,
  "appliedMigrations": [
    "001_initial_schema",
    "002_outbound_email_tracking",
    "003_evaluation_modes",
    "004_pgvector_knowledge_embeddings",
    "005_outbound_messages_outbox",
    "006_security_integrity_hardening",
    "007_followup_claims_and_outbox_reconciliation"
  ],
  "geminiConfigured": true,
  "workflowEngine": "langgraph_ready",
  "needsSetup": true
}
```

(`needsSetup` switches to `false` permanently once the Founder account is created.)

## 6. Clean GitHub Publishing Checklist

Before pushing to a public GitHub repository:
- Confirm `.gitignore` excludes `.env*` (except `.env.example`), `.data/`, `server.js`, `.playwright-cli/`, and `public/assets/aistudio/`.
- Run `git status` and ensure no secrets or private partner uploads are staged.
- Verify `LICENSE` contains the full Apache License 2.0 text and `NOTICE` documents the CC-BY 4.0 docs scope.
