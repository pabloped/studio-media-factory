/**
 * Drizzle schema — MVP slice. Covers the entities required for the
 * "Mara generates an asset" loop (tenants → personas → identity → assets).
 * The other ~17 entities still live in-memory; we port them as the
 * pipeline reaches the points where they need to survive restarts.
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
};
