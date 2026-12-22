# ATF Final MVP Submission Readiness Tracker

> **Team:** Frontier Titans (Lead: Endurance Ogashi)  
> **Partner:** BLEN Consult  
> **ATF Portal Deadline:** **21 March 2027, 14:32 UTC (15:32 WAT)**  
> **Internal Freeze Target:** **19 March 2027** *(2-day verification buffer)*  
> **Form Access:** Only the team lead or co-lead can edit the ATF submission form.

This file tracks every required and optional deliverable for the **Final MVP Submission** so all four artifacts (GitHub repository, MP4 demo video, PowerPoint slides, and supporting documents) tell one truthful, evidence-backed story under the **Zero-Mock Policy**.

---

## 1. Mandatory Deliverables Checklist

| Deliverable | Portal Requirement | Current Status | Evidence / Path | Owner |
| :--- | :--- | :---: | :--- | :--- |
| **GitHub repository** | Required — linked on ATF team page; real source code, schema, AI, tests, docs, `.env.example`, `LICENSE` | **Repo live (`olalekan-dev01/blen-consult`)** — CI + tests configured | Source code in root (`src/`, `server/`, `server.ts`, `server/integration.test.ts`, `.github/workflows/ci.yml`, `docs/`, `README.md`, `LICENSE`, `NOTICE`, `.env.example`) | Endurance Ogashi / Olalekan Abolaji |
| **Apache 2.0 confirmation checkbox** | Required declaration before submission | **Ready to verify & tick** | Full Apache 2.0 text in [`LICENSE`](./LICENSE) + [`NOTICE`](./NOTICE); 216/216 installed npm packages scanned (0 copyleft/restrictive/unknown) | Endurance Ogashi |
| **MP4 demonstration video** | Required — max **100 MB** | **Not started** *(record after live BLEN data & UAT)* | Follow Section 3 walkthrough script below | Olalekan Abolaji / Endurance Ogashi |
| **PowerPoint presentation** | Required — ~12–15 slides | **Not started** *(build after real baselines & UAT)* | Follow Section 4 slide outline below | Olalekan Abolaji / Team |

---

## 2. Optional Supporting Documents (Up to 10 files, max 25 MB each)

Accepted portal formats: **PDF, Office documents, TXT, CSV**.

| # | Document | Current Status | Source File | Purpose |
| :-: | :--- | :---: | :--- | :--- |
| 1 | Architecture Decision Record | **Ready** | [`docs/ADR-001-architecture.md`](./docs/ADR-001-architecture.md) | 4-layer architecture, Option A rationale, Neon PostgreSQL + `pgvector` |
| 2 | API Documentation | **Ready** | [`docs/API.md`](./docs/API.md) | Public, authenticated, and Founder-only endpoints + schemas |
| 3 | Security & Responsible AI Report | **Ready** | [`docs/SECURITY.md`](./docs/SECURITY.md) | Auth/RBAC, `scrypt`, parameterized SQL, NDPA 2023, prompt-injection defense |
| 4 | Deployment & Installation Guide | **Ready** | [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md) | Local setup, env vars, Neon + `pgvector` bootstrap, production build |
| 5 | Milestones & Evaluation Closure | **Ready** | [`docs/MILESTONES_AND_EVALUATION.md`](./docs/MILESTONES_AND_EVALUATION.md) | Proposal 86.7% → 100% closure matrix & cleaned dates |
| 6 | Team Deliverables & Capacity | **Ready** | [`docs/TEAM_DELIVERABLES.md`](./docs/TEAM_DELIVERABLES.md) | 5 members / 48 hrs/week ownership & mentorship plan |
| 7 | Discovery & Baseline Capture | **Template ready** *(pending founder meeting)* | [`docs/DISCOVERY_AND_BASELINE.md`](./docs/DISCOVERY_AND_BASELINE.md) | Real pre-pilot manual BLEN metrics |
| 8 | AI & 60-Enquiry Testing Report | **Harness ready** *(re-run after real BLEN docs loaded)* | [`docs/AI_EVALUATION.md`](./docs/AI_EVALUATION.md) | Live 60-scenario evaluator against approved BLEN docs |
| 9 | User-Testing (UAT) Report | **Pending (Feb–Mar 2027)** | *To be created after ≥12 real users complete UAT* | Raw feedback log, task outcomes, fixes made |
| 10 | Final Impact Report | **Pending (Mar 2027)** | *To be exported from `Reports` after pilot* | Before-vs-after BLEN baseline comparison |

---

## 3. MP4 Demonstration Video Script Outline (≤ 100 MB)

Record a single continuous real flow (target **4–6 minutes**, 1080p MP4 compressed below 100 MB):

1. **Introduction (20s):** BLEN Consult bottleneck + what the platform automates vs. keeps human-controlled.
2. **Authentication & RBAC (20s):** Founder sign-in (`scrypt` + session auth, showing Founder vs. Staff role model).
3. **Dashboard Overview (30s):** Live KPIs loaded from Neon PostgreSQL (`Handled automatically`, `Needs your decision`, `Consultations today`, `Follow-ups on time`), pipeline, and Automation Health bar.
4. **Live Enquiry → LangGraph (60s):** Submit a real enquiry with NDPA consent → show live 5-node LangGraph classification, safety guard, approved RAG citations, routing, and honest email dispatch status.
5. **CRM & Client Pipeline (25s):** Inspect the newly created/updated client record, interaction history, consent timestamp, and opt-out toggle.
6. **Consultation Scheduling (35s):** Check live availability, book an open slot, and demonstrate deterministic double-booking prevention.
7. **Knowledge Base & AI Assistant (40s):** Show approved-only documents, ask a grounded question (with source citation), and ask an uncovered question (clean escalation).
8. **Automations & Follow-ups (30s):** Show the LangGraph trace, audit log, 2-message/opt-out stop rule, and 60-enquiry evaluation tab.
9. **Responsible AI Oversight (35s):** Approve, edit, or take over a sensitive exception (`Pricing exception` / `Complaint` / `Prompt injection`) inside Founder Attention, plus Autonomy Dial & AI disclosure in `Settings`.
10. **Conclusion (25s):** Measured results (real baseline vs. pilot + UAT findings) and next steps.

---

## 4. PowerPoint Slide Outline (12–15 Slides)

1. Title, Team Frontier Titans & Partner (BLEN Consult)
2. Problem Statement & Founder Bottleneck
3. BLEN Consult Operational Challenges (from validated discovery)
4. Target Users (Founder, Staff, Prospective & Existing Clients)
5. Proposed Solution & Core Release Scope
6. Four-Layer System Architecture (`React + Express + @langchain/langgraph + Neon pgvector`)
7. AI Implementation, Grounded RAG & Deterministic Boundary
8. Client Journey & Business Automation Workflows
9. Live Dashboard Screenshots (real captured screens, no mockups)
10. Responsible AI, Security & NDPA 2023 Compliance
11. Testing & 60-Enquiry Evaluation Results *(real run on approved BLEN docs)*
12. User-Testing Feedback *(≥12 real users)*
13. Measurable Impact *(real BLEN baseline vs. pilot)*
14. Challenges, Trade-offs & Lessons Learned
15. Post-Challenge Roadmap & Open-Source Release (Apache 2.0 / CC-BY 4.0)

---

## 5. Pre-Submission Final Gate (19–21 March 2027)

- [ ] No secrets in git history or `.env.example`; `.gitignore` excludes `.env`, `.data/`, and `public/assets/aistudio/`
- [ ] Re-run dependency license audit after final `package.json` lock; confirm **Apache 2.0** text in `LICENSE`
- [ ] `npm run test`, `npm run lint`, `npm run build`, and GitHub Actions CI all pass on the tagged release commit
- [ ] GitHub repository linked on the ATF team page and publicly readable by evaluators
- [ ] Real BLEN discovery baseline recorded and approved docs indexed in Neon PostgreSQL + `pgvector`
- [ ] Live 60-enquiry evaluation executed and documented in `docs/AI_EVALUATION.md`
- [ ] ≥12 real-user UAT completed and findings logged
- [ ] MP4 video verified playable and **≤ 100 MB**
- [ ] PowerPoint exported and verified readable; supporting files ≤ 25 MB each (max 10)
- [ ] Team lead or co-lead submits on the ATF portal **before 21 March 2027, 14:32 UTC**
