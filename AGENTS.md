# Implementation instructions

Read README, docs/ARCHITECTURE.md, REQUIREMENTS.md, ROADMAP.md, PROJECT-STATUS.md and the relevant detailed documents before changing code. Implement one milestone at a time; update documentation, tests and status together. Report actual test results, blockers, changes and a suggested commit message. Never claim unexecuted tests passed.

Use Kotlin, Spring MVC/Security/Data JPA, Flyway, PostgreSQL and a standalone Better Auth service on `node:http`. The frontend is React/TSX/Vite. modern-spring-ui (docs/architecture/MODERN-SPRING-UI.md) is the functional reference for features and behaviour; do not copy its Thymeleaf or Alpine code. Prefer scalar IDs and repository projections over JPA relationships; no `data class` entities; tenant repositories extend `Repository`, not `JpaRepository`. Avoid unnecessary DTOs and abstractions. Use application-assigned 24-hex ObjectId string business IDs, as in modern-spring-ui. Use optimistic locking for prototype editable entities, not as a generic framework constraint. Never destroy persistent development data on startup; migrations are explicit steps run with migration roles.

Verify every Better Auth and Spring API used against the pinned version's docs or source before relying on it, and note the source in the code review or status entry. Pin dependencies and lockfiles; review additions. No Next.js, Drizzle or migration of existing SaaS data. Do not introduce teams until the core authorization milestone passes. Do not weaken CSRF, CSP, the forwarding-header policy or tenant isolation to make tests pass.

Record architectural decisions and deviations in PROJECT-STATUS.md. Ask before changing agreed scope. Deliver incremental patch and cumulative source archives when requested.
