# Implementation Prompt — Phase 1: Bootstrap Project

## Context

You are building the foundation for an AI-powered short-form video generation platform. The platform is documented under `/docs`. The system is vendor-agnostic, queue-driven, and multi-tenant. You will not implement business features in this phase — you set up scaffolding that all later phases depend on.

Before coding, read:

- `/docs/README.md`
- `/docs/architecture/system-architecture.md`
- `/docs/architecture/jobs-and-workers.md`
- `/docs/configuration/environment-variables.md`

## Goal

Stand up a runnable backend skeleton with project structure, configuration management, logging, health checks, and CI scaffolding. No domain features yet.

## Constraints

- Default stack: Node.js / NestJS, TypeScript, PostgreSQL, Redis, S3-compatible object storage. Justify and document if you deviate.
- Strict TypeScript settings; ESLint; Prettier.
- 12-factor configuration via environment variables; never hardcode secrets.
- Structured JSON logging with request correlation ids.
- Containerized: a `Dockerfile` per service plus a `docker-compose` for local dev (api, postgres, redis, minio).
- Health endpoints `/healthz` and `/readyz`.
- One HTTP entrypoint and one worker entrypoint, sharing a common `core` package.

## Files to Create

- `/package.json`, `/tsconfig.json`, `/.eslintrc`, `/.prettierrc`, `/.editorconfig`.
- `/services/api/` — HTTP service.
- `/services/worker/` — worker service.
- `/packages/core/` — shared types, config, logging, error taxonomy.
- `/infra/docker/Dockerfile.api`, `/infra/docker/Dockerfile.worker`, `/infra/docker-compose.yml`.
- `/infra/migrations/` — empty migrations directory and tooling config.
- `/.github/workflows/ci.yml` — lint, typecheck, test on PRs.
- `/.env.example` — every var listed in `/docs/configuration/environment-variables.md`.
- `/README.md` at project root pointing to `/docs/README.md`.

## Files to Modify

None (greenfield).

## Expected Behavior

- `docker compose up` starts API on `:3000`, worker idle, postgres on `:5432`, redis on `:6379`, minio on `:9000`.
- `GET /healthz` returns 200 with build metadata.
- `GET /readyz` checks DB and Redis; returns 503 if either is down.
- Logs are JSON with `level`, `time`, `correlationId`, `service`.
- Worker process starts, connects to Redis, logs ready, idles.

## Acceptance Criteria

- `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` all green.
- Compose stack boots from a clean clone in under 60s.
- No real secrets committed.
- A new dev can follow the root README and reach `/healthz` in under 10 minutes.

## Testing Requirements

- Smoke test for `/healthz` and `/readyz`.
- Config loader test (missing required env → fails fast with a clear error).
- Logger test (correlation id propagation).

## What NOT to Do

- Do not implement personas, jobs, vendors, or any domain logic.
- Do not introduce frameworks not justified by `/docs`.
- Do not add a UI in this phase.
- Do not commit any actual API keys.
- Do not add CLAUDE.md, README, or other docs the user did not ask for at root.
