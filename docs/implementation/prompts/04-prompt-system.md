# Implementation Prompt — Phase 4: Prompt System

## Context

You will implement the prompt registry, renderer, and seed it with the templates from `/docs/prompts/`. The registry powers all later generation phases.

Before coding, read:

- `/docs/prompts/prompt-system.md`
- All `/docs/prompts/*-prompt.md` files.

## Goal

Deliver a prompt registry, a renderer with variable schema validation, and per-call observability that captures template id + version. Seed templates from `/docs/prompts/`.

## Constraints

- `PromptTemplate` is a new entity (not yet in the data model migration). Add a migration.
- Templates are immutable; new versions are additive. Active version per template is tenant-scoped.
- Variable schema and output schema are JSON Schema; renderer validates inputs and outputs.
- A `PromptRenderer` returns `{ rendered, expectedSchema }` and never calls a vendor itself.
- The renderer rejects extra variables and missing required variables.
- Self-tests: each template carries a list of cached test cases that must pass before activation.

## Files to Create

- `/infra/migrations/00xx__prompt_template.sql`.
- `/services/api/src/modules/prompts/` — CRUD for templates and versions.
- `/packages/core/src/prompts/renderer.ts` — variable binding + schema validation.
- `/packages/core/src/prompts/seed/` — JSON files seeded from `/docs/prompts/`.
- `/packages/core/test/prompts/*.test.ts`.

## Files to Modify

- Workers (stub for now) include a helper `renderTemplate(name, vars)` that resolves the active version per tenant.
- Observability: every template render emits `{ templateName, version, hash, latencyMs }`.

## Expected Behavior

- `GET /prompts` lists templates and versions.
- `POST /prompts/{name}/versions` creates a new version in `draft`.
- `POST /prompts/{name}/versions/{version}/stage` runs self-tests; failures block staging.
- `POST /prompts/{name}/versions/{version}/activate` flips active.
- Renderer applies tenant-active version unless a caller pins one.

## Acceptance Criteria

- Renderer rejects malformed variables with field-level errors.
- Hash of rendered prompt is recorded for cache analysis.
- Active versions can be rolled back to a prior version.
- Seed loads all `/docs/prompts/*-prompt.md` templates as `draft` v1.0.0.

## Testing Requirements

- Renderer happy-path tests for each seeded template.
- Schema validation failure tests (missing var, extra var, wrong type).
- Lifecycle test: draft → staged → active → deprecated.
- Self-test execution test against mocked LLM adapter.

## What NOT to Do

- Do not call LLM vendors from this phase (mocks only).
- Do not store rendered prompts indefinitely (hash only by default).
- Do not let the renderer mutate inputs.
- Do not embed prompts in code outside the registry.
