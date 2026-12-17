# Project status

2026-12-17 — r1 documentation baseline proposed (drafted in a ChatGPT session).

2026-12-17 — r2 review and revision. Better Auth claims checked against the main-branch source and docs (latest npm release 1.7.30); see [REVIEW-CHANGES](REVIEW-CHANGES.md). P1 became a walking skeleton through Spring to Better Auth.

2026-12-17 — r3. The owner's modern-spring-ui starter added as a server-rendered frontend candidate, based on the owner's summary (code not inspected). Frontend decision moved to a P2 spike; P1 is backend only. Owner decisions pending: frontend approach (via spike), ID format, Gradle checksum verification.

2026-12-17 — r4. Owner decisions: React TSX frontend; modern-spring-ui is the functional reference only; component behaviour (own React components on daisyUI vs Preline) is an open P5 evaluation; Gradle artifact checksum verification skipped (as ADR 0026). Roadmap order restored to r2. ID format still open.

No implementation, builds, dependency scans or automated tests executed. All milestones pending. No existing SaaS data or source inspected.

2026-12-17 — ID format decided: 24-hex ObjectId strings, as in modern-spring-ui.

2026-12-17 — PostgreSQL runs as an existing local install, not in Docker. Tests use throwaway databases on the local install; no Testcontainers.

Next: P0 after approval of r5. Working name: spring-saas-prototype (provisional).

For each milestone record: commit, test commands and results, manual acceptance, measured latency where relevant, decisions, deviations, risks and next step.
