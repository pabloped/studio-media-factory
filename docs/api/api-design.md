# API Design

## Conventions

- Base URL: `/api/v1`
- Authentication: an API key per request, sent as `Authorization: Bearer <key>`. There are two keys, `API_KEY_OPERATOR` and `API_KEY_ADMIN`, set in the environment. The roles come from the key, never from the request. Both keys belong to the single tenant, `default`. The health routes, `/healthz` and `/readyz`, need no key.
- A request without a valid key gets `401`. A valid key without the role a route needs gets `403`.
- Content type: `application/json` unless noted.
- IDs: UUID v4.
- Pagination: `?cursor=...&limit=...`.
- Errors: RFC 7807-style `{ "type", "title", "status", "detail", "code" }`.

## Authorization Roles

```mermaid
flowchart LR
    A[Admin] --> Op[Operator]
    Op --> R[Reviewer]
    Op --> An[Analyst]
    A -. manages .-> Vendors
    Op -. produces .-> Content
    R -. approves .-> ReviewTasks
    An -. queries .-> Analytics
```

| Role | Scope |
|---|---|
| Admin | tenant config, vendor config, billing, users |
| Operator | personas, ideas, scripts, jobs, schedules |
| Reviewer | review tasks |
| Analyst | analytics, cost reports |

The table is the design. Today the roles are given by the key:

| Key | Roles | Reaches |
|---|---|---|
| `API_KEY_OPERATOR` | operator | every route except the admin-only ones |
| `API_KEY_ADMIN` | admin, operator, reviewer, analyst | every route |

The admin-only routes are `GET /audit`, `GET /vendors`, `POST /vendors/:capability/:vendor/test`, `POST /prompts/:templateId/versions` and `POST /prompts/versions/:versionId/activate`. The test in `services/api/src/access.test.ts` checks this list against the routes the app registers.

## Resource Map

```mermaid
flowchart LR
    P[/personas/] --> I[/content-ideas/]
    I --> S[/scripts/]
    S --> A[/assets/]
    A --> R[/render-jobs/]
    R --> RV[/reviews/]
    RV --> SC[/schedules/]
    SC --> PUB[/posts/]
    PUB --> AN[/analytics/]
    Conf[/vendors/] -.config.-> All
    Cost[/costs/] -.attribution.-> All
```

## Pipeline Sequence (Operator's View)

```mermaid
sequenceDiagram
    participant Op as Operator
    participant API
    participant Q as Queue
    participant W as Workers
    Op->>API: POST /content-ideas (persona, count)
    API->>Q: enqueue idea-generation
    Q->>W: process
    W-->>API: ideas ready
    Op->>API: POST /scripts (ideaId)
    API->>Q: enqueue script-generation
    W-->>API: script ready
    Op->>API: POST /render-jobs (scriptId)
    API->>Q: enqueue stage chain
    W-->>API: assets ready
    API->>Op: review tasks created
    Op->>API: POST /reviews/{id}/approve
    Op->>API: POST /schedules
    API->>Q: enqueue publishing
    W-->>API: post published
    API->>Op: analytics flowing
```

---

## Endpoints

### Personas

#### `POST /personas`

Create a persona.

Request:
```json
{
  "handle": "alpine_athena",
  "displayName": "Athena",
  "niche": ["fitness", "outdoor"],
  "reviewPolicy": { "image": "auto-if-confident", "video": "manual" },
  "vendorPolicy": { "image": { "tier": "standard" } }
}
```

Response:
```json
{ "id": "p_01H...", "status": "draft" }
```

Validation: `handle` unique per tenant; `displayName` 1–80 chars; `niche` ≤ 10 items.

#### `GET /personas/{id}`

Returns the persona with active version reference.

#### `POST /personas/{id}/versions`

Creates a new persona version (visual, voice, tone). Returns `{ versionId }`.

#### `POST /personas/{id}/activate`

Promotes a version to active.

---

### Content Ideas

#### `POST /content-ideas`

Generate a batch of ideas.

Request:
```json
{ "personaId": "p_...", "count": 20, "themes": ["mornings", "habit"] }
```

Response:
```json
{ "jobId": "j_...", "estimatedCount": 20 }
```

#### `GET /content-ideas?personaId=...&status=proposed`

List ideas.

#### `POST /content-ideas/{id}/approve`

Approve an idea. Authorization: Operator.

---

### Scripts

#### `POST /scripts`

Generate a script.

Request:
```json
{ "ideaId": "i_...", "durationTargetSec": 30, "variants": 3 }
```

Optional fields:

- `format`: `short_form` (the default: one image) or `long_form` (several shots).
- `shotCount`: for `long_form`, how many shots to write, 3 to 30.
- `useIdentity`: `false` when the persona only narrates. The model is then
  asked for scenes with no person in them and the face of the persona is not
  used.
  Left out, the persona appears in the images.

The model writes the narration and, for each image, the scene it shows. A
short script gets one scene, stored as a single shot; when the model leaves
it out, it is asked for the scene alone. A narration more than 15 % over the
words that fit in `durationTargetSec` loses sentences from the end.

Response:
```json
{ "jobId": "j_...", "scriptIds": [] }
```

#### `GET /scripts/{id}`

Returns the structured script:
```json
{
  "id": "s_...",
  "structure": {
    "hook": "string",
    "beats": ["string"],
    "cta": "string"
  },
  "durationTargetSec": 30,
  "status": "draft"
}
```

#### `POST /scripts/{id}/approve`

Approves a script.

---

### Asset Generation

#### `POST /assets/image`

Request:
```json
{ "personaId": "p_...", "prompt": "...", "aspect": "9:16", "count": 4 }
```

Optional fields: `seed` (integer) and `negativePrompt` (string). When
`negativePrompt` is present it replaces the default negative prompt for
that request.

Response: `{ "jobId": "j_..." }`

#### `POST /assets/voice`

Request:
```json
{ "personaId": "p_...", "scriptId": "s_...", "language": "en" }
```

#### `POST /assets/video`

Request:
```json
{ "personaId": "p_...", "scriptId": "s_...", "mode": "lipsync_avatar" }
```

Validation: `mode` ∈ `text2video`, `image2video`, `lipsync_avatar`.

#### `GET /assets/{id}`

Returns metadata + signed URL.

---

### Render Jobs

#### `POST /render-jobs`

Trigger an end-to-end pipeline run from an approved script.

Request:
```json
{ "scriptId": "s_...", "deliverables": ["short_video", "thumbnail"] }
```

Response: `{ "pipelineRunId": "r_..." }`

#### `GET /render-jobs/{pipelineRunId}`

Returns one entry for each job of the run, in the order they were queued.
There is no status of the run as a whole: the client tells it from the
stages. `startedAt` is there once a worker has taken the job, and
`finishedAt` once it has ended.

`imagesDone` counts the images of the run that are stored so far. One image
job makes every image of a run, so its status alone does not say how far it is.

A run made with the persona's face has one `identity` job for each image: the
face check. A script with `useIdentity: false` has none, and its images go
to the editing as soon as the last one is stored.

A job whose attempt failed is tried again by the app, a few times, with a
longer wait each time. While it waits for the next attempt its status is
`retrying`, and `lastError` says why the last one failed: its message, cut to
500 characters, and when. `attempts` counts the attempts that were started.
When the attempts run out the status is `failed`.
```json
{
  "pipelineRunId": "r_...",
  "imagesDone": 2,
  "stages": [
    { "stage": "voice", "status": "succeeded", "attempts": 1, "outputAssetId": "a_...", "createdAt": "2026-01-01T10:00:00.000Z", "startedAt": "2026-01-01T10:00:01.000Z", "finishedAt": "2026-01-01T10:00:40.000Z" },
    { "stage": "image", "status": "running", "attempts": 1, "createdAt": "2026-01-01T10:00:00.000Z", "startedAt": "2026-01-01T10:00:41.000Z" },
    { "stage": "image", "status": "queued", "attempts": 0, "createdAt": "2026-01-01T10:00:00.000Z" }
  ]
}
```

---

### Review Workflow

#### `GET /reviews?status=pending`

Lists review tasks for the current reviewer.

#### `POST /reviews/{id}/approve`

Body: `{ "note": "string?" }`

#### `POST /reviews/{id}/reject`

Body: `{ "reason": "string", "regenerate": true }`

When `regenerate=true`, the orchestrator re-enqueues the failing stage.

---

### Scheduling

#### `POST /schedules`

Request:
```json
{
  "accountId": "a_...",
  "assetId": "as_...",
  "caption": "string",
  "hashtags": ["string"],
  "scheduledFor": "2026-05-01T15:00:00Z"
}
```

Response: `{ "id": "sch_..." }`

#### `GET /schedules?personaId=...&from=...&to=...`

Returns calendar entries.

#### `DELETE /schedules/{id}`

Cancels a pending schedule.

---

### Publishing

Publishing is normally driven by schedules; manual publishing is supported:

#### `POST /posts`

Request:
```json
{ "scheduleId": "sch_..." }
```

Response: `{ "id": "p_...", "status": "publishing" }`

#### `GET /posts/{id}`

Returns publish status, platform post id, permalink.

---

### Analytics

#### `GET /analytics/posts/{postId}`

Returns the latest snapshot.

#### `GET /analytics/personas/{id}/rollup?period=7d`

Returns aggregated metrics:
```json
{
  "period": "7d",
  "totals": { "impressions": 0, "views": 0, "watchTimeSec": 0 },
  "byPlatform": []
}
```

#### `POST /analytics/refresh/{postId}`

Forces a metrics pull.

---

### Vendor Configuration

#### `GET /vendors`

Lists configured vendors per capability.

#### `POST /vendors`

Add or update a vendor configuration:
```json
{
  "capability": "image",
  "name": "vendor-x",
  "config": { "endpoint": "https://...", "tier": "standard" },
  "credentialRef": "secret://...",
  "status": "enabled"
}
```

#### `POST /vendors/{id}/test`

Runs a `healthCheck` against the adapter.

---

### Cost Reporting

#### `GET /costs/summary?period=30d`

Returns aggregates per capability, vendor, persona.

#### `GET /costs/records?personaId=...&from=...&to=...`

Returns paginated cost records.

#### `GET /costs/budgets`

Returns budgets and current utilization with alert thresholds.

---

## Validation Rules (Cross-Cutting)

- All POST bodies validated by JSON schema; invalid requests return 400 with field-level detail.
- Tenant isolation enforced server-side; cross-tenant references return 404.
- Signed URLs expire (default 15 minutes).
- Rate limits applied per token and per tenant.

## Webhooks

- `POST /webhooks/{vendor}` — vendor callbacks (signed). Used by render and publishing adapters.
- Outbound webhooks emitted by the platform on `asset.generated`, `review.completed`, `post.published`, `analytics.updated` (configurable per tenant).
