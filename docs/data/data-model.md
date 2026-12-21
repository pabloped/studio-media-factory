# Data Model

## Overview

The platform uses a relational core (e.g. PostgreSQL) for entities and references, plus object storage for media binaries. Names are generic and tenant-scoped.

## Entity Map

```mermaid
erDiagram
    TENANT ||--o{ PERSONA : owns
    PERSONA ||--o{ PERSONA_VERSION : has
    PERSONA ||--|| VISUAL_IDENTITY : has
    PERSONA ||--|| VOICE_PROFILE : has
    PERSONA ||--o{ CONTENT_IDEA : seeds
    CONTENT_IDEA ||--o{ SCRIPT : produces
    SCRIPT ||--o{ ASSET : generates
    ASSET ||--o| IMAGE_ASSET : type
    ASSET ||--o| AUDIO_ASSET : type
    ASSET ||--o| VIDEO_ASSET : type
    SCRIPT ||--o{ RENDER_JOB : drives
    RENDER_JOB ||--|| ASSET : outputs
    PUBLISHING_ACCOUNT ||--o{ PUBLISHING_SCHEDULE : owns
    PUBLISHING_SCHEDULE ||--o{ PUBLISHED_POST : produces
    PUBLISHED_POST ||--o{ ANALYTICS_SNAPSHOT : measured_by
    EXPERIMENT ||--o{ EXPERIMENT_VARIANT : contains
    EXPERIMENT_VARIANT ||--o{ PUBLISHED_POST : assigned_to
    ASSET ||--o{ COST_RECORD : incurred
    ASSET ||--o{ REVIEW_TASK : reviewed_by
    ASSET ||--o{ COMPLIANCE_CHECK : checked_by
    VENDOR_PROVIDER ||--o{ VENDOR_CREDENTIAL_REFERENCE : has
```

## Lifecycle View — Asset Through the Pipeline

```mermaid
stateDiagram-v2
    [*] --> Idea
    Idea --> ScriptDraft
    ScriptDraft --> ScriptApproved
    ScriptApproved --> ImageGenerated
    ImageGenerated --> IdentityValidated
    IdentityValidated --> VoiceGenerated
    VoiceGenerated --> VideoGenerated
    VideoGenerated --> Lipsynced
    Lipsynced --> Subtitled
    Subtitled --> Composited
    Composited --> InReview
    InReview --> Approved
    InReview --> Rejected
    Approved --> Scheduled
    Scheduled --> Published
    Published --> Measured
    Rejected --> [*]
    Measured --> [*]
```

## Logical Layering

```mermaid
flowchart TB
    subgraph Identity
      P[Persona]
      PV[PersonaVersion]
      VI[VisualIdentity]
      VP[VoiceProfile]
    end
    subgraph Creative
      CI[ContentIdea]
      SC[Script]
    end
    subgraph Production
      A[Asset]
      IA[ImageAsset]
      AA[AudioAsset]
      VA[VideoAsset]
      RJ[RenderJob]
    end
    subgraph Distribution
      PA[PublishingAccount]
      PS[PublishingSchedule]
      PP[PublishedPost]
    end
    subgraph Insight
      AS[AnalyticsSnapshot]
      EX[Experiment]
      EV[ExperimentVariant]
    end
    subgraph Governance
      RT[ReviewTask]
      CC[ComplianceCheck]
      CR[CostRecord]
      VPV[VendorProvider]
      VC[VendorCredentialReference]
    end
```

---

## Tables

### Tenant

**Purpose:** top-level scope for multi-tenant deployments.

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| name | text | |
| status | enum | `active`, `suspended` |
| createdAt | timestamp | |

Indexes: `name unique`.

---

### Persona

**Purpose:** the canonical creative unit; every asset is owned by a persona.

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenantId | uuid FK | |
| handle | text | unique per tenant |
| displayName | text | |
| niche | text[] | tags |
| status | enum | `draft`, `active`, `paused`, `retired` |
| activeVersionId | uuid FK | → PersonaVersion |
| reviewPolicy | jsonb | per-stage review thresholds |
| vendorPolicy | jsonb | per-capability vendor preferences |
| createdAt | timestamp | |

Indexes: `(tenantId, handle) unique`, `status`.

---

### PersonaVersion

**Purpose:** versioned snapshot of a persona's identity, voice, tone, prompts.

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| personaId | uuid FK | |
| version | int | monotonic |
| visualIdentityId | uuid FK | |
| voiceProfileId | uuid FK | |
| toneSpec | jsonb | tone of voice, do/don't lists |
| promptDefaults | jsonb | persona-level defaults |
| createdAt | timestamp | |

Indexes: `(personaId, version) unique`.

---

### VisualIdentity

**Purpose:** reference imagery and embeddings used to enforce face/visual consistency.

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| personaId | uuid FK | |
| referenceAssetIds | uuid[] | reference images |
| embedding | vector | optional, when vector DB present |
| descriptors | jsonb | hair, eyes, build, etc. |
| createdAt | timestamp | |

---

### VoiceProfile

**Purpose:** voice configuration referencing a vendor voice id or cloned profile.

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| personaId | uuid FK | |
| vendor | text | adapter name |
| vendorVoiceId | text | external id |
| settings | jsonb | speed, pitch, style |
| createdAt | timestamp | |

---

### ContentIdea

**Purpose:** seeds for scripts; produced by idea generation jobs or manually.

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| personaId | uuid FK | |
| title | text | |
| summary | text | |
| themes | text[] | |
| sourceJobId | uuid | |
| status | enum | `proposed`, `approved`, `rejected`, `used` |
| createdAt | timestamp | |

Indexes: `(personaId, status)`.

---

### Script

**Purpose:** structured short-form script with hook, beats, CTA.

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| ideaId | uuid FK | |
| personaId | uuid FK | |
| version | int | |
| structure | jsonb | hook, beats[], cta |
| durationTargetSec | int | |
| status | enum | `draft`, `approved`, `rejected` |
| createdAt | timestamp | |

---

### Asset

**Purpose:** generic media artifact; specialized via type-specific tables.

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenantId | uuid FK | |
| personaId | uuid FK | |
| pipelineRunId | uuid | trace correlation |
| type | enum | `image`, `audio`, `video`, `subtitle`, `composite` |
| stage | enum | matches pipeline stage |
| status | enum | `pending`, `generated`, `validated`, `rejected`, `superseded` |
| storagePath | text | object-storage key |
| mimeType | text | |
| sha256 | text | |
| sizeBytes | bigint | |
| sourceVendor | text | |
| sourceModel | text | |
| sourcePrompt | text | |
| sourceSeed | text | |
| metadata | jsonb | |
| createdAt | timestamp | |

Indexes: `(personaId, type, stage)`, `pipelineRunId`, `status`.

---

### ImageAsset

| Field | Type | Notes |
|---|---|---|
| assetId | uuid PK FK | → Asset |
| width | int | |
| height | int | |
| identityScore | float | |

---

### AudioAsset

| Field | Type | Notes |
|---|---|---|
| assetId | uuid PK FK | |
| durationMs | int | |
| sampleRate | int | |
| transcript | text | |

---

### VideoAsset

| Field | Type | Notes |
|---|---|---|
| assetId | uuid PK FK | |
| durationMs | int | |
| width | int | |
| height | int | |
| fps | int | |
| hasSubtitles | bool | |

---

### RenderJob

**Purpose:** a single execution of a stage; one row per generation/render.

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| pipelineRunId | uuid | |
| stage | enum | |
| status | enum | `queued`, `running`, `succeeded`, `failed`, `dead_letter` |
| inputJson | jsonb | normalized input |
| outputAssetId | uuid FK | |
| vendor | text | |
| model | text | |
| attempts | int | |
| lastError | jsonb | |
| startedAt | timestamp | |
| finishedAt | timestamp | |

Indexes: `pipelineRunId`, `(stage, status)`.

---

### PublishingAccount

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenantId | uuid FK | |
| personaId | uuid FK | |
| platform | text | adapter id |
| accountHandle | text | |
| credentialRef | uuid FK | → VendorCredentialReference |
| status | enum | `active`, `auth_expired`, `disabled` |

---

### PublishingSchedule

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| accountId | uuid FK | |
| assetId | uuid FK | |
| caption | text | |
| hashtags | text[] | |
| scheduledFor | timestamp | |
| status | enum | `pending`, `publishing`, `published`, `failed`, `cancelled` |

Indexes: `(accountId, scheduledFor)`, `status`.

---

### PublishedPost

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| scheduleId | uuid FK | |
| platform | text | |
| platformPostId | text | |
| publishedAt | timestamp | |
| permalink | text | |

Indexes: `(platform, platformPostId) unique`.

---

### AnalyticsSnapshot

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| postId | uuid FK | |
| capturedAt | timestamp | |
| impressions | bigint | |
| views | bigint | |
| watchTimeSec | bigint | |
| likes | int | |
| comments | int | |
| shares | int | |
| saves | int | |
| follows | int | |
| conversions | int | |
| raw | jsonb | platform-native metrics |

Indexes: `(postId, capturedAt)`.

---

### Experiment

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| name | text | |
| hypothesis | text | |
| dimension | enum | `hook`, `format`, `length`, `schedule`, `caption` |
| status | enum | `draft`, `running`, `concluded` |
| startedAt | timestamp | |
| endedAt | timestamp | |

---

### ExperimentVariant

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| experimentId | uuid FK | |
| label | text | |
| config | jsonb | |
| trafficWeight | float | |

---

### CostRecord

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenantId | uuid FK | |
| personaId | uuid FK | |
| pipelineRunId | uuid | |
| assetId | uuid FK | |
| capability | text | |
| vendor | text | |
| model | text | |
| inputUnits | numeric | |
| outputUnits | numeric | |
| unitType | text | tokens, seconds, frames, calls |
| costUSD | numeric(12,6) | |
| latencyMs | int | |
| errorClass | text | |
| createdAt | timestamp | |

Indexes: `(tenantId, createdAt)`, `(personaId, createdAt)`, `vendor`.

---

### ReviewTask

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| assetId | uuid FK | |
| stage | enum | |
| status | enum | `pending`, `approved`, `rejected`, `escalated` |
| assignedTo | uuid | |
| decisionAt | timestamp | |
| reviewerNote | text | |

Indexes: `(status, stage)`, `assignedTo`.

---

### ComplianceCheck

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| assetId | uuid FK | |
| checkType | enum | `disclosure`, `likeness`, `copyright`, `policy`, `safety` |
| result | enum | `pass`, `warn`, `fail` |
| detail | jsonb | |
| createdAt | timestamp | |

---

### VendorProvider

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| capability | text | `llm`, `image`, etc. |
| name | text | adapter id |
| config | jsonb | non-secret config |
| status | enum | `enabled`, `disabled`, `degraded` |

---

### VendorCredentialReference

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| vendorProviderId | uuid FK | |
| secretLocator | text | reference to secret manager (NOT the secret itself) |
| label | text | |
| status | enum | `active`, `rotated`, `revoked` |

---

## Cross-Cutting Indexes

- All large tables have `createdAt` index for time-bounded queries.
- All FK columns are indexed.
- Hot read paths (review queue, scheduling, analytics rollups) get composite indexes shown above.

## Retention

- Raw vendor responses: 30–90 days.
- Asset binaries: per-tenant policy.
- Cost records: 24 months minimum.
- Compliance checks: 24 months minimum.
- Analytics snapshots: 24 months minimum.

## Partitioning Suggestions

- `CostRecord`, `AnalyticsSnapshot`, and `RenderJob` can be range-partitioned monthly when volumes warrant it.
