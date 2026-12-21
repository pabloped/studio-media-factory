# Prompt System

## Goal

Centralize, version, and observe every prompt the platform uses. Prompts are first-class assets: stored, parameterized, tested, and improved by the optimization loop.

## Prompt Registry Architecture

```mermaid
flowchart LR
    REG[(Prompt Registry)]
    REG --> T1[Templates v1..vN]
    T1 --> R[Renderer]
    R --> LLM[LLM Provider]
    R --> IMG[Image Provider]
    R --> VID[Video Provider]
    OBS[Observability] --> REG
    OPT[Optimization Loop] --> REG
    OP[Operator UI] --> REG
```

- Each template has a stable id, semantic version, and set of variables.
- Templates are immutable once published; new versions are additive.
- Active version per template is tenant-scoped.

## Template Anatomy

```mermaid
flowchart TB
    H[Header: id, version, owner] --> M[Metadata: model hints, schema, guardrails]
    M --> S[System Prompt]
    S --> U["User/Task Prompt with {{variables}}"]
    U --> V[Variable Schema]
    V --> O[Output Format / JSON Schema]
    O --> EX[Examples / Few-shot]
```

## Variable Binding Flow

```mermaid
sequenceDiagram
    participant W as Worker
    participant Reg as Registry
    participant R as Renderer
    participant L as LLM
    W->>Reg: getActive("script.short_form")
    Reg-->>W: template v3
    W->>R: render(template, vars)
    R->>R: validate vars vs schema
    R-->>W: rendered prompt + output schema
    W->>L: generateStructured(prompt, schema)
    L-->>W: JSON output
    W->>W: validate output against schema
```

## Prompt Categories

### Persona Creation

Define a persona's identity in a structured way: visual descriptors, voice/tone, niche, do/don'ts, signature style.

### Persona Voice / Tone Definition

Capture *how* the persona speaks: vocabulary register, sentence rhythm, taboo words, recurring phrases, emotional range.

### Content Idea Generation

Generate batches of ideas conditioned on persona, themes, time-of-year, and platform. Penalize repetition with prior-idea memory.

### Hook Generation

Produce N hooks (≤ 12 words) optimized for retention; output multiple variants for A/B.

### Short-Form Video Scripts

Structured output: hook, beats[], CTA, on-screen text cues, visual notes. Duration-aware.

### Caption Generation

Platform-aware caption variants; style-consistent with the persona.

### Hashtag Generation

Mix of broad / niche / branded tags; per-platform conventions.

### DM Response Templates

Generic, brand-safe responses to inbound messages. Categorized by intent (greeting, question, complaint, off-topic). No impersonation, no commitments on behalf of real people.

### Compliance-Friendly Disclaimers

AI-generated content disclosures, persona-fictional notices, affiliate disclosures.

### A/B Testing Variants

Given a baseline, produce N variants varying on a single dimension (hook / length / tone / CTA / format).

### Performance Analysis

Given analytics rollups, produce a structured diagnosis: what worked, what didn't, hypotheses, recommended next experiments.

### Feedback-Based Prompt Improvement

Given prior prompt + analytics + reviewer notes, propose a new prompt version with rationale and a test plan.

## Output Format Rules

- **Structured by default** — all generation prompts demand JSON conforming to a JSON schema.
- **Refusal mode** — every prompt declares when to refuse and how to signal it (`{ "refusal": "reason" }`).
- **Token budget** — every prompt declares max tokens and target tokens.
- **Style anchors** — voice/tone is referenced by id, not duplicated inline.

## Prompt Lifecycle

```mermaid
stateDiagram-v2
    [*] --> draft
    draft --> staged : passes self-test
    staged --> active : promoted by operator
    active --> deprecated : superseded
    deprecated --> archived : retention expired
```

## Versioning Strategy

- Major version on schema-breaking changes.
- Minor version on prompt copy changes.
- Patch version on guardrail tweaks.
- Active versions are pinned per persona; experiments may pin alternates per variant.

## Observability for Prompts

Each call records:
- Template id + version.
- Rendered prompt hash (for cache analysis).
- Token counts (input/output).
- Latency, cost.
- Schema-validation outcome.
- Reviewer outcome (approved / rejected, with reason).

This data feeds the **prompt scoreboard** powering the optimization loop.

## Optimization Loop

```mermaid
flowchart LR
    AN[Analytics] --> SC[Score by template version]
    REV[Reviewer outcomes] --> SC
    SC --> RANK[Rank variants]
    RANK --> PROP[Propose next version]
    PROP --> TEST[Self-test on cached cases]
    TEST --> STAGE[Stage]
    STAGE --> EXP[Experiment in production]
    EXP --> SC
```

## Safety & Generic Constraints

All prompts in this platform MUST:

- Avoid generating content about specific real, identifiable people.
- Avoid impersonation of real individuals or brands.
- Avoid content tied to political persuasion, protected-class generalizations, explicit adult content, or copyrighted characters.
- Output the persona's fictional nature when persona-creation is involved.
- Refuse politely and structurally on unsafe requests rather than partially complying.

## Storage

Prompt templates live in the `PromptTemplate` table (not enumerated in [data-model](../data/data-model.md) by default; add when implementing the prompt registry):

| Field | Type |
|---|---|
| id | uuid |
| name | text |
| version | semver |
| category | text |
| systemPrompt | text |
| userPrompt | text |
| variableSchema | jsonb |
| outputSchema | jsonb |
| metadata | jsonb |
| status | enum (`draft`,`staged`,`active`,`deprecated`,`archived`) |
| createdBy | uuid |
| createdAt | timestamp |
