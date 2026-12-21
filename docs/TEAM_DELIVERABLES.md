# Team Deliverables & Mentorship Plan (Frontier Titans)

> Closes evaluation gap for **`capacity` (4/5 → 5/5)**. Total committed capacity: **48 hours/week** across 5 team members.

## 1. Weekly Capacity & Release-1 Deliverables

| Team Member | Role | Hrs/Wk | Primary Release-1 Deliverables |
| :--- | :--- | :---: | :--- |
| **Endurance Ogashi** | Project Lead (AI/ML, Backend, RAG) | 14 | `@langchain/langgraph` 7-step orchestration, Neon PostgreSQL + `pgvector` schema, Gemini API integration, RAG retrieval & citation logic, backend API & security boundaries. |
| **Olalekan Abolaji** | Product & Frontend Engineer | 10 | 9-view BLEN Consult Operations Dashboard, UX parity with approved design, Founder approval drawer, `Settings` Autonomy Dial & AI Disclosure UI, integration testing & `README.md` updates. |
| **Bridget Beebe** | QA, Automation Testing & Docs Lead *(Embedded/IoT bg)* | 10 | Author & verify the **60-enquiry test set** and edge cases (missing info, duplicates, prompt injection, opt-out), CC-BY 4.0 documentation, bug triage & regression logs. |
| **Okia Favour** | Deployment, Reliability & Security Testing *(Hardware/Edge bg)* | 8 | Deployment pipeline & health checks, backup/restore drill, partner-data deletion verification, reliability/error-handling checklist, demo rehearsal fallback runbook. |
| **Ali Abdulrahman** | Domain Validation & UAT Coordinator *(Sector Specialist)* | 6 | Recruit & coordinate **~15 pilot candidates** (to guarantee ≥12 real users), facilitate structured UAT scripts, log user satisfaction & issue themes, validate plain-language UX. |

**Total:** 48 hours/week

---

## 2. Capability Gaps & Mentorship Review Checkpoints

| Capability Gap | Mitigation / Requested ATF Support | Review Gate |
| :--- | :--- | :--- |
| **Data Protection & NDPA 2023 Security** | Security checklist built into PR reviews; request ATF mentorship audit covering RBAC, parameterized SQL, prompt-injection defense, consent notice, retention & purge workflow. | Milestone 1 & Milestone 3 |
| **Backend & DB Testing** | `node:test` deterministic unit tests + parameterized SQL verification + optional mentor review of LangGraph state persistence & Neon `pgvector` indexing. | Milestone 2 & Milestone 3 |
| **Cloud Deployment & Ops** | Managed Neon PostgreSQL + health endpoint + staged demo rehearsal + mentor ops check before Demo Day. | Milestone 4 |
| **BLEN Domain Expertise** | Dedicated weekly sync with the BLEN Consult founder for approved documents, pricing rules, escalation thresholds, and baseline validation. | Every phase |
