# Milestones & Evaluation Closure Tracker (86.7% → 100%)

- **Approved Proposal Score:** **86.7% (26/30)** — Approved across all six criteria
- **Goal:** Resolve every evaluator note so Milestone 1–4 deliverables satisfy **100% (30/30)** readiness.

---

## 1. Six-Criteria Evaluation Closure Matrix

| Criterion | Proposal Score | Evaluator Feedback | Concrete Action & Evidence | Status |
| :--- | :---: | :--- | :--- | :---: |
| **Understanding of the problem** (`problem`) | 4/5 | Insights stemmed from brief analysis; direct founder interviews pending. | Complete BLEN founder discovery walkthrough using [`DISCOVERY_AND_BASELINE.md`](./DISCOVERY_AND_BASELINE.md), log real edge cases, obtain signed confirmation. | Template ready (pending interview) |
| **Solution and AI fit** (`solution`) | 5/5 | Excellent 4-layer architecture and AI vs. deterministic split. | Maintain strict separation in code: `@langchain/langgraph` handles classification/drafting/RAG; deterministic TS handles calendar slots, DB writes, opt-outs, and state transitions. | Implemented in codebase |
| **Feasibility and delivery** (`feasibility`) | 4/5 | Slight formatting errors in milestone targets in submitted form text. | Standardized, unambiguous milestone table below; resolved internal wording mismatch (risk table previously wrote "10-user minimum"; standardized everywhere to **≥12 real users**, recruiting ~15 early). | Resolved in docs |
| **Responsible AI** (`responsible_ai`) | 5/5 | Highlighted autonomy dial, explicit AI disclosure, prompt-injection defense, NDPA 2023 compliance, escalation rules. | All safeguards built visibly into the live dashboard (`AuthGate` first-run Founder Setup + `scrypt` RBAC; `Settings` Autonomy Dial + AI Disclosure + Team Access + NDPA export/purge; `Automations` prompt-injection checks; `Knowledge Base` approved-only citations; Zero-Mock honest KPIs). | Implemented in codebase |
| **Impact and post-challenge plan** (`impact`) | 4/5 | Strong quantified KPIs; baseline validation with BLEN pending. | Editable Baseline vs. Pilot vs. Target reporting built directly into `Reports` view (shows `—` until real data exists); capture real manual BLEN baseline during Discovery before pilot begins. | UI ready (pending BLEN data) |
| **Team capacity** (`capacity`) | 4/5 | 5 members / 48 hrs/wk listed; gaps in security & domain expertise matched to ATF mentorship. | Full role-to-deliverable mapping and mentorship review schedule published in [`TEAM_DELIVERABLES.md`](./TEAM_DELIVERABLES.md). | Resolved in docs |

---

## 2. Cleaned ATF Milestone Schedule & Exit Criteria

| Milestone | Target Date | Phases / Weeks | Concrete Exit Deliverables | Evidence Produced |
| :--- | :--- | :--- | :--- | :--- |
| **Milestone 1** | **18 Dec 2026** | Phases 1–2 (Weeks 1–2) | Confirmed discovery notes & baseline metrics; Apache 2.0 repo; `ADR-001`; 12-table normalized Neon PostgreSQL + `pgvector` schema; `scrypt` auth & RBAC; first working vertical slice. | `README.md`, `docs/*`, normalized schema, AuthGate + prototype URL *(discovery pending)* |
| **Milestone 2** | **29 Jan 2027** | Phase 3 (Weeks 2–8) | Complete 9-view dashboard (`Overview`, `Inbox`, `Clients`, `Consultations`, `Follow-ups`, `Knowledge Base`, `Automations`, `Reports`, `Settings`); Zero-Mock CRM & booking model; approval queue. | Screenshots, wireframe parity, passing unit tests |
| **Milestone 3** | **12 Feb 2027** | Phases 4–5 (Weeks 5–10) | Live `@langchain/langgraph` 7-step workflow; Gemini API + `gemini-embedding-2` RAG (approved docs only + citations); follow-up scheduler (2-message & opt-out stop rules); **60-enquiry evaluation report**. | Live workflow runs, `docs/AI_EVALUATION.md` results |
| **Milestone 4** | **19 Mar 2027** | Phases 6–7 (Weeks 10–15) | UAT completed with **≥12 real users** (1 founder + 2 staff/reps + 9 target-profile clients; ~15 recruited early); fixes applied; final baseline-vs-pilot KPI report; deployment & demo rehearsal. | UAT log, final KPI pack, Demo Day release |

*Demo Day: June 2027. If ATF shifts milestone dates, the sequence and exit criteria remain unchanged.*
