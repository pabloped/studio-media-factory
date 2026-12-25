/**
 * Drizzle schema: every record the app keeps. The first tables below are
 * the ones the "Mara generates an asset" loop needs (tenants → personas →
 * identity → assets); the rest follow further down.
 *
 * Deliberate decisions:
 *  - Application-generated string IDs (uuids with a prefix). DB just
 *    stores them as `text` — no generated columns, no client/server
 *    UUID-format bickering.
 *  - JSONB for nested objects (descriptors, settings, metadata).
 *    Postgres handles them natively, easier to evolve than relational
 *    breakouts of a few sub-fields.
 *  - Timestamps as ISO strings (not Postgres `timestamp`) to match the
 *    existing in-memory shape exactly. Avoids per-call (de)serialization
 *    surprises when tests share fixtures across both backends.
 */
import { sql } from 'drizzle-orm';
import {
  bigserial,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const tenants = pgTable(
  'tenants',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    status: text('status').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => ({
    nameUx: uniqueIndex('tenants_name_ux').on(t.name),
  }),
);

export const personas = pgTable(
  'personas',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    handle: text('handle').notNull(),
    displayName: text('display_name').notNull(),
    niche: jsonb('niche').notNull().$type<string[]>(),
    status: text('status').notNull(),
    activeVersionId: text('active_version_id'),
    reviewPolicy: jsonb('review_policy').notNull().$type<Record<string, unknown>>(),
    vendorPolicy: jsonb('vendor_policy').notNull().$type<Record<string, unknown>>(),
    fictionalDisclosure: text('fictional_disclosure'),
    createdAt: text('created_at').notNull(),
    // Nullable in the domain (AuditMeta.updatedAt is optional) — keep
    // the column nullable to avoid forcing an "updated_at = created_at"
    // hack on insert.
    updatedAt: text('updated_at'),
  },
  (t) => ({
    // Handle is unique per tenant — a tenant can't have two personas
    // sharing the same handle, but two tenants can each have a 'mara'.
    tenantHandleUx: uniqueIndex('personas_tenant_handle_ux').on(t.tenantId, t.handle),
    tenantIdx: index('personas_tenant_idx').on(t.tenantId),
  }),
);

export const visualIdentities = pgTable(
  'visual_identities',
  {
    id: text('id').primaryKey(),
    personaId: text('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    referenceAssetIds: jsonb('reference_asset_ids').notNull().$type<string[]>(),
    referenceRoles: jsonb('reference_roles').$type<string[]>(),
    descriptors: jsonb('descriptors').notNull().$type<Record<string, unknown>>(),
  },
  (t) => ({
    // One visual identity per persona (current product rule). Drop this
    // unique constraint if the model evolves to support multiple
    // identities per persona (e.g. seasonal looks).
    personaUx: uniqueIndex('visual_identities_persona_ux').on(t.personaId),
  }),
);

export const voiceProfiles = pgTable(
  'voice_profiles',
  {
    id: text('id').primaryKey(),
    personaId: text('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    vendor: text('vendor').notNull(),
    // The vendor-specific voice identifier. For local XTTS this is the
    // speaker name (filename of the WAV in /app/speakers/). For
    // ElevenLabs it's the voice_id from their API. Opaque to us.
    vendorVoiceId: text('vendor_voice_id').notNull(),
    settings: jsonb('settings').notNull().$type<Record<string, unknown>>(),
  },
  (t) => ({
    personaUx: uniqueIndex('voice_profiles_persona_ux').on(t.personaId),
  }),
);

export const assets = pgTable(
  'assets',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    personaId: text('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    pipelineRunId: text('pipeline_run_id').notNull(),
    // 'image' | 'audio' | 'video' — kept as text to allow new types
    // without a schema migration. Validated at the domain port layer.
    type: text('type').notNull(),
    stage: text('stage').notNull(),
    status: text('status').notNull(),
    storagePath: text('storage_path').notNull(),
    mimeType: text('mime_type').notNull(),
    sha256: text('sha256'),
    sizeBytes: integer('size_bytes'),
    source: jsonb('source').notNull().$type<Record<string, unknown>>(),
    // Type-specific fields live here: ImageAsset puts {width, height,
    // identityScore}, AudioAsset puts {durationMs, sampleRate, transcript},
    // VideoAsset puts {durationMs, width, height, fps, hasSubtitles}.
    // Plus any free-form metadata callers attach.
    metadata: jsonb('metadata').notNull().$type<Record<string, unknown>>(),
    // Used for idempotent dedup: same (tenantId, deterministicKey) means
    // "same asset, don't re-create". Optional because not every asset
    // path computes one.
    deterministicKey: text('deterministic_key'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    tenantPersonaIdx: index('assets_tenant_persona_idx').on(t.tenantId, t.personaId),
    pipelineRunIdx: index('assets_pipeline_run_idx').on(t.pipelineRunId),
    deterministicKeyIdx: uniqueIndex('assets_deterministic_key_ux')
      .on(t.tenantId, t.deterministicKey)
      .where(sql`${t.deterministicKey} is not null`),
  }),
);

export const contentIdeas = pgTable(
  'content_ideas',
  {
    id: text('id').primaryKey(),
    personaId: text('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    themes: jsonb('themes').notNull().$type<string[]>(),
    sourceJobId: text('source_job_id'),
    status: text('status').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    personaCreatedIdx: index('content_ideas_persona_created_idx').on(
      t.personaId,
      t.createdAt,
    ),
  }),
);

export const scripts = pgTable(
  'scripts',
  {
    id: text('id').primaryKey(),
    ideaId: text('idea_id')
      .notNull()
      .references(() => contentIdeas.id, { onDelete: 'cascade' }),
    personaId: text('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    // {hook, beats[], cta} — kept as JSONB so adding fields (transitions,
    // CTA variants, etc.) doesn't require a migration.
    structure: jsonb('structure').notNull().$type<Record<string, unknown>>(),
    durationTargetSec: integer('duration_target_sec').notNull(),
    status: text('status').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    ideaIdx: index('scripts_idea_idx').on(t.ideaId),
    personaCreatedIdx: index('scripts_persona_created_idx').on(t.personaId, t.createdAt),
  }),
);

export const renderJobs = pgTable(
  'render_jobs',
  {
    id: text('id').primaryKey(),
    pipelineRunId: text('pipeline_run_id').notNull(),
    stage: text('stage').notNull(),
    status: text('status').notNull(),
    inputJson: jsonb('input_json').notNull().$type<Record<string, unknown>>(),
    outputAssetId: text('output_asset_id'),
    vendor: text('vendor'),
    model: text('model'),
    attempts: integer('attempts').notNull(),
    // Last error wrapped as JSONB so {message, class, attemptedAt} stays
    // structured. Null while the job has not failed.
    lastError: jsonb('last_error').$type<Record<string, unknown>>(),
    startedAt: text('started_at'),
    finishedAt: text('finished_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    pipelineRunIdx: index('render_jobs_pipeline_run_idx').on(t.pipelineRunId),
    statusStageIdx: index('render_jobs_status_stage_idx').on(t.status, t.stage),
  }),
);

// ---------------------------------------------------------------------
// Records that used to live in memory. With these tables nothing but the
// job queue is lost when the app restarts.
//
// The same conventions as above apply. Two more:
//  - A reference that is always present (the tenant of an audit entry, the
//    template of a prompt version) is a foreign key. A reference that is
//    optional context (the asset a cost belongs to) is a plain indexed
//    column, because the record may be written before the row it names.
//  - Append-only tables have a `seq` column, so that rows written in the
//    same millisecond still read back in the order they were written.
// ---------------------------------------------------------------------

export const personaVersions = pgTable(
  'persona_versions',
  {
    id: text('id').primaryKey(),
    personaId: text('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    visualIdentityId: text('visual_identity_id').notNull(),
    voiceProfileId: text('voice_profile_id').notNull(),
    toneSpec: jsonb('tone_spec').notNull().$type<Record<string, unknown>>(),
    promptDefaults: jsonb('prompt_defaults').notNull().$type<Record<string, unknown>>(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    personaIdx: index('persona_versions_persona_idx').on(t.personaId, t.version),
  }),
);

export const reviewTasks = pgTable(
  'review_tasks',
  {
    id: text('id').primaryKey(),
    assetId: text('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    stage: text('stage').notNull(),
    status: text('status').notNull(),
    assignedTo: text('assigned_to'),
    decisionAt: text('decision_at'),
    reviewerNote: text('reviewer_note'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    assetIdx: index('review_tasks_asset_idx').on(t.assetId),
    statusIdx: index('review_tasks_status_idx').on(t.status, t.createdAt),
  }),
);

export const complianceChecks = pgTable(
  'compliance_checks',
  {
    id: text('id').primaryKey(),
    assetId: text('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    checkType: text('check_type').notNull(),
    result: text('result').notNull(),
    detail: jsonb('detail').notNull().$type<Record<string, unknown>>(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    assetIdx: index('compliance_checks_asset_idx').on(t.assetId),
  }),
);

export const publishingAccounts = pgTable(
  'publishing_accounts',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    personaId: text('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    platform: text('platform').notNull(),
    accountHandle: text('account_handle').notNull(),
    // Where the credential is kept, never the credential itself.
    credentialRef: text('credential_ref').notNull(),
    status: text('status').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    tenantIdx: index('publishing_accounts_tenant_idx').on(t.tenantId),
    personaIdx: index('publishing_accounts_persona_idx').on(t.personaId),
  }),
);

export const publishingSchedules = pgTable(
  'publishing_schedules',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => publishingAccounts.id, { onDelete: 'cascade' }),
    assetId: text('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    caption: text('caption').notNull(),
    hashtags: jsonb('hashtags').notNull().$type<string[]>(),
    scheduledFor: text('scheduled_for').notNull(),
    status: text('status').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    accountIdx: index('publishing_schedules_account_idx').on(t.accountId),
    dueIdx: index('publishing_schedules_due_idx').on(t.status, t.scheduledFor),
  }),
);

export const publishedPosts = pgTable(
  'published_posts',
  {
    id: text('id').primaryKey(),
    scheduleId: text('schedule_id')
      .notNull()
      .references(() => publishingSchedules.id, { onDelete: 'cascade' }),
    platform: text('platform').notNull(),
    platformPostId: text('platform_post_id').notNull(),
    publishedAt: text('published_at').notNull(),
    permalink: text('permalink').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    scheduleIdx: index('published_posts_schedule_idx').on(t.scheduleId),
    platformIdx: index('published_posts_platform_idx').on(t.platform, t.platformPostId),
  }),
);

export const analyticsSnapshots = pgTable(
  'analytics_snapshots',
  {
    id: text('id').primaryKey(),
    postId: text('post_id')
      .notNull()
      .references(() => publishedPosts.id, { onDelete: 'cascade' }),
    capturedAt: text('captured_at').notNull(),
    metrics: jsonb('metrics').notNull().$type<Record<string, number>>(),
    raw: jsonb('raw').notNull().$type<Record<string, unknown>>(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    postIdx: index('analytics_snapshots_post_idx').on(t.postId, t.capturedAt),
  }),
);

export const costRecords = pgTable(
  'cost_records',
  {
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    personaId: text('persona_id'),
    pipelineRunId: text('pipeline_run_id'),
    assetId: text('asset_id'),
    capability: text('capability').notNull(),
    vendor: text('vendor').notNull(),
    model: text('model').notNull(),
    inputUnits: doublePrecision('input_units').notNull(),
    outputUnits: doublePrecision('output_units').notNull(),
    unitType: text('unit_type').notNull(),
    costUsd: doublePrecision('cost_usd').notNull(),
    latencyMs: integer('latency_ms').notNull(),
    errorClass: text('error_class'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    tenantCreatedIdx: index('cost_records_tenant_created_idx').on(t.tenantId, t.createdAt),
    personaCreatedIdx: index('cost_records_persona_created_idx').on(t.personaId, t.createdAt),
    assetIdx: index('cost_records_asset_idx').on(t.assetId),
    pipelineRunIdx: index('cost_records_pipeline_run_idx').on(t.pipelineRunId),
  }),
);

export const experiments = pgTable(
  'experiments',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    hypothesis: text('hypothesis').notNull(),
    dimension: text('dimension').notNull(),
    status: text('status').notNull(),
    startedAt: text('started_at'),
    endedAt: text('ended_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    tenantIdx: index('experiments_tenant_idx').on(t.tenantId),
  }),
);

export const experimentVariants = pgTable(
  'experiment_variants',
  {
    id: text('id').primaryKey(),
    experimentId: text('experiment_id')
      .notNull()
      .references(() => experiments.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    config: jsonb('config').notNull().$type<Record<string, unknown>>(),
    trafficWeight: doublePrecision('traffic_weight').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    experimentIdx: index('experiment_variants_experiment_idx').on(t.experimentId),
  }),
);

export const vendorProviders = pgTable(
  'vendor_providers',
  {
    id: text('id').primaryKey(),
    // Null for a provider that every tenant shares.
    tenantId: text('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    capability: text('capability').notNull(),
    name: text('name').notNull(),
    config: jsonb('config').notNull().$type<Record<string, unknown>>(),
    status: text('status').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    tenantIdx: index('vendor_providers_tenant_idx').on(t.tenantId),
  }),
);

export const vendorCredentials = pgTable(
  'vendor_credentials',
  {
    id: text('id').primaryKey(),
    vendorProviderId: text('vendor_provider_id')
      .notNull()
      .references(() => vendorProviders.id, { onDelete: 'cascade' }),
    // Where the secret is kept, never the secret itself.
    secretLocator: text('secret_locator').notNull(),
    label: text('label').notNull(),
    status: text('status').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    providerIdx: index('vendor_credentials_provider_idx').on(t.vendorProviderId),
  }),
);

export const auditLog = pgTable(
  'audit_log',
  {
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    // 'system', the name of an API key, or the id of an agent run.
    actorId: text('actor_id').notNull(),
    action: text('action').notNull(),
    subjectType: text('subject_type').notNull(),
    subjectId: text('subject_id').notNull(),
    detail: jsonb('detail').notNull().$type<Record<string, unknown>>(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    tenantSeqIdx: index('audit_log_tenant_seq_idx').on(t.tenantId, t.seq),
    subjectIdx: index('audit_log_subject_idx').on(t.subjectType, t.subjectId),
  }),
);

export const promptTemplates = pgTable(
  'prompt_templates',
  {
    id: text('id').primaryKey(),
    // Null for a template that every tenant shares, such as the built-in ones.
    tenantId: text('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    category: text('category').notNull(),
    description: text('description').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    nameIdx: index('prompt_templates_name_idx').on(t.name),
    // One shared template per name, and one per tenant and name.
    sharedNameUx: uniqueIndex('prompt_templates_shared_name_ux')
      .on(t.name)
      .where(sql`${t.tenantId} is null`),
    tenantNameUx: uniqueIndex('prompt_templates_tenant_name_ux')
      .on(t.tenantId, t.name)
      .where(sql`${t.tenantId} is not null`),
  }),
);

export const promptVersions = pgTable(
  'prompt_versions',
  {
    id: text('id').primaryKey(),
    templateId: text('template_id')
      .notNull()
      .references(() => promptTemplates.id, { onDelete: 'cascade' }),
    version: text('version').notNull(),
    status: text('status').notNull(),
    systemPrompt: text('system_prompt'),
    userTemplate: text('user_template').notNull(),
    variableSchema: jsonb('variable_schema').notNull().$type<Record<string, unknown>>(),
    outputSchema: jsonb('output_schema').$type<Record<string, unknown>>(),
    testCases: jsonb('test_cases').notNull().$type<unknown[]>(),
    hash: text('hash').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    templateIdx: index('prompt_versions_template_idx').on(t.templateId, t.createdAt),
    // A template has one version of each number, and one active version.
    templateVersionUx: uniqueIndex('prompt_versions_template_version_ux').on(
      t.templateId,
      t.version,
    ),
    activeUx: uniqueIndex('prompt_versions_active_ux')
      .on(t.templateId)
      .where(sql`${t.status} = 'active'`),
  }),
);

export const optimizationProposals = pgTable(
  'optimization_proposals',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    personaId: text('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    templateName: text('template_name').notNull(),
    rationale: text('rationale').notNull(),
    proposedChanges: jsonb('proposed_changes').notNull().$type<Record<string, unknown>>(),
    status: text('status').notNull(),
    evidencePostIds: jsonb('evidence_post_ids').notNull().$type<string[]>(),
    score: doublePrecision('score').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    personaIdx: index('optimization_proposals_persona_idx').on(t.personaId, t.createdAt),
  }),
);

export const modelCalls = pgTable(
  'model_calls',
  {
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    personaId: text('persona_id'),
    pipelineRunId: text('pipeline_run_id'),
    capability: text('capability').notNull(),
    vendor: text('vendor').notNull(),
    model: text('model'),
    // The method of the adapter that was called, such as "chat".
    method: text('method').notNull(),
    // What was sent and what came back, with binary data and very long
    // strings replaced by their size.
    input: jsonb('input').$type<unknown>(),
    output: jsonb('output').$type<unknown>(),
    telemetry: jsonb('telemetry').$type<Record<string, unknown>>(),
    latencyMs: integer('latency_ms').notNull(),
    error: jsonb('error').$type<{ name: string; message: string }>(),
    // The prompt template and version that produced the input, when the
    // caller rendered one.
    promptTemplateId: text('prompt_template_id'),
    promptVersion: text('prompt_version'),
    promptHash: text('prompt_hash'),
    createdAt: text('created_at').notNull(),
  },
  (t) => ({
    tenantSeqIdx: index('model_calls_tenant_seq_idx').on(t.tenantId, t.seq),
    pipelineRunIdx: index('model_calls_pipeline_run_idx').on(t.pipelineRunId, t.seq),
  }),
);

export const agentRuns = pgTable(
  'agent_runs',
  {
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    goal: text('goal').notNull(),
    status: text('status').notNull(),
    level: text('level').notNull(),
    limits: jsonb('limits').notNull().$type<Record<string, number>>(),
    stepsUsed: integer('steps_used').notNull(),
    costUsd: doublePrecision('cost_usd').notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    vendor: text('vendor'),
    model: text('model'),
    result: text('result'),
    stopDetail: text('stop_detail'),
    startedAt: text('started_at').notNull(),
    finishedAt: text('finished_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (t) => ({
    tenantSeqIdx: index('agent_runs_tenant_seq_idx').on(t.tenantId, t.seq),
    statusIdx: index('agent_runs_status_idx').on(t.status),
  }),
);

export const agentSteps = pgTable(
  'agent_steps',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id, { onDelete: 'cascade' }),
    index: integer('index').notNull(),
    // 'model' or 'tool'. The fields of each kind are in `data`.
    type: text('type').notNull(),
    data: jsonb('data').notNull().$type<Record<string, unknown>>(),
    latencyMs: integer('latency_ms').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => ({
    // A run has one step at each position.
    runIndexUx: uniqueIndex('agent_steps_run_index_ux').on(t.runId, t.index),
  }),
);

// Re-export tables under a single object — that's the convention Drizzle
// uses for `migrate()` and other introspection.
export const schema = {
  tenants,
  personas,
  visualIdentities,
  voiceProfiles,
  assets,
  contentIdeas,
  scripts,
  renderJobs,
  personaVersions,
  reviewTasks,
  complianceChecks,
  publishingAccounts,
  publishingSchedules,
  publishedPosts,
  analyticsSnapshots,
  costRecords,
  experiments,
  experimentVariants,
  vendorProviders,
  vendorCredentials,
  auditLog,
  promptTemplates,
  promptVersions,
  optimizationProposals,
  modelCalls,
  agentRuns,
  agentSteps,
};
