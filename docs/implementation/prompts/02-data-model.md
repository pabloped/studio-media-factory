# Implementation Prompt — Phase 2: Data Model & Core Backend

## Context

You are extending the bootstrapped backend with persistence, authentication, tenant scoping, and CRUD endpoints for the foundational entities. No vendor calls or generation yet.

Before coding, read:

- `/docs/data/data-model.md`
- `/docs/api/api-design.md`
- `/docs/architecture/system-architecture.md`

## Goal

Implement the relational schema described in `data-model.md`, expose CRUD endpoints listed in `api-design.md` for the entities listed below, and enforce tenant scoping and role-based authorization.

## Constraints

- Use migrations; every schema change is a forward-only migration.
- All tables have `tenantId` where applicable (per the data model).
- All endpoints are tenant-scoped via the bearer token.
- All foreign keys are indexed.
- Use UUID v4 ids generated server-side.
- Use a typed query layer (Prisma or TypeORM with strict types). Justify the choice.
- All write endpoints validate against JSON schema.

## Entities to Implement

- `Tenant`, `Persona`, `PersonaVersion`, `VisualIdentity`, `VoiceProfile`
- `ContentIdea`, `Script`
- `Asset`, `ImageAsset`, `AudioAsset`, `VideoAsset`
- `RenderJob`
- `PublishingAccount`, `PublishingSchedule`, `PublishedPost`
- `AnalyticsSnapshot`
- `Experiment`, `ExperimentVariant`
- `CostRecord`
- `ReviewTask`, `ComplianceCheck`
- `VendorProvider`, `VendorCredentialReference`

## Endpoints to Implement (CRUD only — no generation)

- `POST/GET /personas`, `POST /personas/{id}/versions`, `POST /personas/{id}/activate`
- `POST/GET /content-ideas`, `POST /content-ideas/{id}/approve`
- `POST/GET /scripts`, `POST /scripts/{id}/approve`
- `GET /assets/{id}` (signed URL)
- `GET /render-jobs/{id}` (status read)
- `GET /reviews`, `POST /reviews/{id}/approve`, `POST /reviews/{id}/reject`
- `POST/GET /schedules`, `DELETE /schedules/{id}`
- `GET /posts/{id}`
- `GET /analytics/posts/{id}`
- `GET/POST /vendors`
- `GET /costs/summary`, `GET /costs/records`

## Files to Create

- `/infra/migrations/0001__init.sql` (or framework equivalent).
- `/services/api/src/modules/{domain}/...` — one module per aggregate.
- `/services/api/src/auth/` — bearer auth + role guards.
- `/packages/core/src/types/` — shared TS types matching JSON contracts in `/docs/contracts/`.
- `/services/api/test/integration/` — integration tests using a real DB container.

## Files to Modify

- API entry to register the new modules.
- `.env.example` to include any new vars.

## Expected Behavior

- All endpoints return strongly typed responses matching `/docs/api/api-design.md`.
- Cross-tenant access returns 404.
- Role checks: `admin`, `operator`, `reviewer`, `analyst`.
- Pagination via opaque cursors.
- Errors follow RFC 7807 with a stable `code` field.

## Acceptance Criteria

- All endpoints have integration tests against a live PostgreSQL container.
- Migrations run idempotently from a fresh DB.
- `tenantId` scoping is enforced at the repository layer (no business logic relies on it being passed correctly).
- 100% of CRUD endpoints reject unauthenticated requests.

## Testing Requirements

- Unit tests on guards and validators.
- Integration tests for each module (happy + 1–2 failure paths).
- Migration up + down (or forward-only with reset) test.
- Tenant isolation test: tenant A cannot read tenant B's rows.

## What NOT to Do

- Do not implement vendor calls.
- Do not implement workers (the worker service stays idle).
- Do not implement the prompt registry yet.
- Do not denormalize the schema "for performance" — keep it close to the doc.
- Do not auto-generate a UI.
