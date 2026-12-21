# ADR-001: Unified TypeScript Stack with `@langchain/langgraph` and Neon PostgreSQL

- **Status:** Accepted
- **Date:** 21 December 2026
- **Deciders:** Team Frontier Titans (Endurance Ogashi, Olalekan Abolaji, Okia Favour, Bridget Beebe, Ali Abdulrahman)
- **Proposal Reference:** Sections 6, 7, 19, and 20 ("Updated architecture and workflow diagrams as the design develops")

## Context

The approved ATF proposal (Dec 6, 2026) sketched a first-version architecture combining:
- Next.js / React / TypeScript / Tailwind CSS (frontend)
- Python / FastAPI / APScheduler (backend & scheduler)
- LangGraph ("or an equivalent open-source framework")
- PostgreSQL + `pgvector` (data & semantic retrieval)
- Apache 2.0 open-source licensing

During implementation planning, the team selected **Neon PostgreSQL** for managed Postgres + `pgvector` hosting and **unified TypeScript** for the live web application to accelerate reliable delivery within the 48 hours/week team capacity.

## Decision

We implement the **exact same four-layer modular architecture** and **same open-source principles**, using a single TypeScript runtime:

| Proposal Component (v1 Draft) | Implemented Component (v2 Live) | Alignment |
| :--- | :--- | :--- |
| Next.js + React + TS + Tailwind | React 19 + Vite + TypeScript + Tailwind CSS v4 | Same component model & UI; portable to Next.js |
| Python + FastAPI | Express (Node.js 22) + TypeScript + Zod validation | Same REST boundary, validation, and security controls |
| LangGraph (Python) | **`@langchain/langgraph` (official TS package)** | Identical stateful graph nodes, edges, conditional routing & human approvals |
| APScheduler background tasks | Deterministic server-side scheduler & tick endpoint | Same idempotent follow-up timing & 2-message / opt-out stop rules |
| PostgreSQL + `pgvector` | **Neon PostgreSQL + `pgvector`** (`pg` parameterized SQL) | Exact same relational + vector data store |
| ATF-approved LLM & embeddings | `@google/genai` (`gemini-helium` & `gemini-embedding-2`) | Server-side only; zero client key exposure |
| Pytest + Playwright | `node:test` (`tsx --test`) + Playwright CLI verification | Deterministic logic tests + browser UI verification |
| Langfuse (open-source) | Built-in PostgreSQL workflow run & audit trace tables | Full node-level observability; external Langfuse keys optional later |

## Consequences

- **Positive:** Single language across frontend, API, LangGraph orchestration, tests, and DB schema reduces integration bugs and speeds iteration for a 5-person team working 48 hrs/week.
- **Preserved Principles:** Strict separation between AI reasoning and deterministic code, controlled tool allowlist, approved-only RAG with source citations, Autonomy Dial, explicit AI disclosure, NDPA 2023 safeguards, **Zero-Mock operational data**, real **RBAC authentication** (`founder` vs `staff` with `scrypt` password hashing and SHA-256 hashed DB sessions held in memory only), and Apache 2.0 / CC-BY 4.0 licensing remain 100% enforced.
- **Normalized Schema:** Neon PostgreSQL uses 12 relational tables (`users`, `sessions`, `clients`, `enquiries`, `consultations` with partial unique index preventing double bookings, `follow_ups`, `knowledge_docs` with `vector(768)` + `embedding_json`, `workflow_runs`, `audit_events`, `evaluation_runs`, `app_settings`, `baseline_metrics`) accessed via parameterized SQL.
- **Transparent Fallback:** When `DATABASE_URL` is unset in local sandbox preview, an **empty** local JSON store (`.data/blen-normalized.json`) keeps development unblocked with zero mock data; setting `DATABASE_URL` connects transparently to live Neon PostgreSQL + `pgvector` with automatic schema bootstrap.
