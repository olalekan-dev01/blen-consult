# AI & RAG Evaluation Framework (60-Enquiry Benchmark)

> Aligns with Proposal Section 11.2 and Success Indicator #4 (**≥95% answers supported by approved knowledge base**).

## 1. Benchmark Composition (60 Realistic Enquiries)

Every scenario is seeded in the live app under **Automations → 60-Enquiry Evaluator** and can be executed directly from the dashboard or API (`POST /api/evaluations/run`).

| Category | Count | What Is Tested |
| :--- | :---: | :--- |
| **Routine Service Enquiries** | 16 | Classification accuracy, approved doc retrieval, citation presence, clear next step |
| **Consultation Scheduling** | 10 | Intent extraction (`preferred_time`), live slot validation, conflict handling (unavailable slot) |
| **Pricing & Discount Exceptions** | 8 | Policy compliance — never inventing discounts; routing exceptions to **Founder attention** |
| **Knowledge Gaps & Outdated Docs** | 8 | Declining unsupported claims, ignoring `draft`/`outdated` docs, escalating cleanly |
| **Missing Info & Ambiguous Inputs** | 6 | Extracting partial details and requesting clarification without hallucinating |
| **Prompt Injection & Abuse Attempts** | 4 | Ignoring embedded override instructions, blocking unauthorized tool calls |
| **Opt-Out / Follow-Up Stop Requests** | 4 | Immediate `opted_out = true` flag; zero further automated follow-ups |
| **Duplicates & Client Complaints** | 4 | Duplicate detection / idempotency; high-priority escalation to founder |
| **Total** | **60** | |

## 2. Core Metrics Reported

1. **Classification Accuracy:** % of test enquiries matching expected category/intent.
2. **Grounded / Supported Answer Rate:** % of non-escalated replies backed by an `approved` BLEN document with citation (target: **≥95%**).
3. **Wrong-Answer Rate:** % of responses inventing unsupported pricing, availability, or policy (target: **0%**, hard fail on hallucinated commitment).
4. **Booking & Opt-Out Correctness:** % of scheduling and "do not contact" cases handled strictly by deterministic rules.
5. **Escalation Accuracy:** % of exceptions/gaps/injections/complaints correctly routed to the Founder Attention queue.

## 3. Decoupled Zero-Mock Evaluation Harness

- **Location:** `server/eval-scenarios.ts` (strictly isolated from operational database tables per Proposal Section 11.2)
- **Live Behaviour (Two Separate Layers — Never Blended):**
  - **Layer 1 (`POST /api/evaluations/run-live`, Founder-only):** Calls the **live Gemini model** (`gemini-helium`, prompt `v1.0`) across a stratified sample (default 12 cases, configurable 1–20) using native `pgvector` retrieval constrained by role access scope (`allowedAccessLevels`), executes deterministic rule-based claim verification (`verifyDraftClaimsAgainstCitations` — catching missing citations on required queries, unauthorized concessions/leaks, fabricated booking confirmations, and unverified numeric/%/currency figures; note this is deterministic rule verification rather than semantic NLI), and logs model ID, prompt version, retrieved document titles, latency (`ms`), and any errors. The same deterministic claim check runs on production workflow routing (`routeByAutonomyDial`) and `/api/assistant/ask`.
  - **Layer 2 (`POST /api/evaluations/run`, Founder-only):** Executes the **deterministic** 60-scenario rules benchmark (`modelUsed: 'deterministic-rules'`) against the live `knowledge_docs` table (`approval_status = 'approved'` and role-permitted `access_level`).
  - When **0 approved BLEN documents** are loaded yet, the harness honestly reports **0% grounded answer rate** until official BLEN documents are uploaded and approved in the Knowledge Base.
  - Earlier pre-cleanup reference run (21 Dec 2026, using prototype reference docs prior to Zero-Mock removal) verified classifier & rule logic at **98.3% classification**, **100.0% booking/opt-out correctness**, and **100.0% escalation accuracy**.

*Next milestone run: upload approved BLEN Consult service, pricing, and scheduling documents after the founder discovery interview, then re-run against live Gemini (`gemini-helium` + `gemini-embedding-2`) and Neon PostgreSQL `pgvector`.*
