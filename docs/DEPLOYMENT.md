# Installation & Deployment Guide

> Applies to the live unified TypeScript application (`React 19 + Vite + Express + @langchain/langgraph + Neon PostgreSQL/pgvector`).

## 1. Prerequisites

- **Node.js 22+** and `npm`
- **Neon PostgreSQL** database (with `pgvector` extension enabled)
- **Gemini API key** (`GEMINI_API_KEY`) for live classification, drafting, and `gemini-embedding-2` vectors

## 2. Environment Variables

Copy `.env.example` to `.env` (never commit `.env`):

```bash
cp .env.example .env
```

| Variable | Purpose | Required |
| :--- | :--- | :--- |
| `DATABASE_URL` | Neon PostgreSQL connection string (`?sslmode=require`) | Required for persistent Postgres + `pgvector` |
| `GEMINI_API_KEY` | Server-side Gemini API key (`gemini-helium` & `gemini-embedding-2`) | Required for live AI & embeddings |
| `APP_URL` | Public deployment URL | Optional |
| `DATA_RETENTION_DAYS` | Default retention period in days (default `365`) | Optional |
| `EMAIL_FROM_ADDRESS` / `EMAIL_API_KEY` | External transactional email integration | Optional |
| `CALENDAR_PROVIDER_URL` | External calendar provider endpoint | Optional |
| `PORT` | HTTP listen port (default `3000`) | Optional |

> If `DATABASE_URL` is omitted locally, the server starts cleanly with an **empty** local JSON fallback store (`.data/blen-normalized.json`) — zero mock data is seeded.

## 3. Local Development

```bash
npm install
npm run dev
```

On boot, `initDatabase()` automatically:
1. Connects to Neon PostgreSQL via `DATABASE_URL`.
2. Runs `CREATE EXTENSION IF NOT EXISTS vector`.
3. Creates all **12 normalized relational tables** (`users`, `sessions`, `clients`, `enquiries`, `consultations` + partial unique slot index, `follow_ups`, `knowledge_docs` + `vector(768)` column, `workflow_runs`, `audit_events`, `evaluation_runs`, `app_settings`, `baseline_metrics`) idempotently.
4. Inserts only neutral configuration defaults (`app_settings` row `1` and empty `baseline_metrics` row `1`).
5. Cleans up expired rows in `sessions`.

Open `http://localhost:3000`. On first run, complete the **Founder / Admin Setup** form (this locks permanently once 1+ account exists).

## 4. Verification Commands

```bash
npm run test    # Deterministic domain, RAG filter & stop-rule unit tests (node:test)
npm run lint    # Strict TypeScript check (tsc --noEmit)
npm run build   # Builds Vite SPA into dist/ and bundles Express server into server.js
```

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
