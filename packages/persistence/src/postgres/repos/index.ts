/**
 * Postgres repository implementations for the MVP slice. Five entities:
 * Tenant, Persona, VisualIdentity, VoiceProfile, Asset.
 *
 * Mapping convention:
 *  - Domain object → row: split known columns, dump rest into JSONB
 *    columns. The `metadata`/`source`/`descriptors` JSONB columns are
 *    Drizzle-typed as `Record<string, unknown>` and we round-trip them
 *    untouched.
 *  - Row → domain object: re-assemble. Type-specific fields (width,
 *    height, durationMs, etc. for assets) are stored in `metadata` and
 *    spread back onto the returned object.
 *
 * Indexed lookups use Drizzle's `where(eq(...))`. Listing functions use
 * the same `paginate()` helper as in-memory.
 */
import {
  and,
  desc,
  eq,
  type InferSelectModel,
} from 'drizzle-orm';
import type {
  Asset,
  AssetRepository,
  AudioAsset,
  ContentIdea,
  ContentIdeaId,
  ContentIdeaRepository,
  ImageAsset,
  Page,
  PageQuery,
  Persona,
  PersonaId,
  PersonaRepository,
  PipelineRunId,
  RenderJob,
  RenderJobId,
  RenderJobRepository,
  Script,
  ScriptId,
  ScriptRepository,
  Tenant,
  TenantRepository,
  VideoAsset,
  VisualIdentity,
  VisualIdentityRepository,
  VoiceProfile,
  VoiceProfileRepository,
} from '@aivg/domain';
import type { Db } from '../connection.js';
import {
  assets as assetsTable,
  contentIdeas as contentIdeasTable,
  personas as personasTable,
  renderJobs as renderJobsTable,
  scripts as scriptsTable,
  tenants as tenantsTable,
  visualIdentities as visualIdentitiesTable,
  voiceProfiles as voiceProfilesTable,
} from '../schema/index.js';

// ---------- Pagination helper (same semantics as in-memory) ----------

function paginate<T>(items: T[], query?: PageQuery): Page<T> {
  const limit = Math.max(1, Math.min(100, query?.limit ?? 20));
  const offset = parseCursor(query?.cursor);
  const slice = items.slice(offset, offset + limit);
  const next = offset + slice.length < items.length ? String(offset + slice.length) : undefined;
  return next === undefined ? { items: slice } : { items: slice, nextCursor: next };
}

function parseCursor(cursor?: string): number {
  const n = cursor ? Number(cursor) : 0;
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

// ---------- Tenants ----------

class PostgresTenantRepo implements TenantRepository {
  constructor(private readonly db: Db) {}
  async create(t: Tenant): Promise<Tenant> {
    await this.db.insert(tenantsTable).values({
      id: t.id,
      name: t.name,
      status: t.status,
      createdAt: t.createdAt,
    });
    return t;
  }
  async findById(id: string): Promise<Tenant | null> {
    const rows = await this.db.select().from(tenantsTable).where(eq(tenantsTable.id, id));
    return rows[0] ? rowToTenant(rows[0]) : null;
  }
  async findByName(name: string): Promise<Tenant | null> {
    const rows = await this.db.select().from(tenantsTable).where(eq(tenantsTable.name, name));
    return rows[0] ? rowToTenant(rows[0]) : null;
  }
  async list(): Promise<Tenant[]> {
    const rows = await this.db.select().from(tenantsTable).orderBy(desc(tenantsTable.createdAt));
    return rows.map(rowToTenant);
  }
}

function rowToTenant(r: InferSelectModel<typeof tenantsTable>): Tenant {
  return {
    id: r.id,
    name: r.name,
    status: r.status as Tenant['status'],
    createdAt: r.createdAt,
  };
}

// ---------- Personas ----------

class PostgresPersonaRepo implements PersonaRepository {
  constructor(private readonly db: Db) {}
  async create(p: Persona): Promise<Persona> {
    await this.db.insert(personasTable).values({
      id: p.id,
      tenantId: p.tenantId,
      handle: p.handle,
      displayName: p.displayName,
      niche: p.niche,
      status: p.status,
      activeVersionId: p.activeVersionId,
      reviewPolicy: p.reviewPolicy as unknown as Record<string, unknown>,
      vendorPolicy: p.vendorPolicy as unknown as Record<string, unknown>,
      fictionalDisclosure: p.fictionalDisclosure ?? null,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt ?? null,
    });
    return p;
  }
  async findById(tenantId: string, id: string): Promise<Persona | null> {
    const rows = await this.db
      .select()
      .from(personasTable)
      .where(and(eq(personasTable.tenantId, tenantId), eq(personasTable.id, id)));
    return rows[0] ? rowToPersona(rows[0]) : null;
  }
  async findByHandle(tenantId: string, handle: string): Promise<Persona | null> {
    const rows = await this.db
      .select()
      .from(personasTable)
      .where(and(eq(personasTable.tenantId, tenantId), eq(personasTable.handle, handle)));
    return rows[0] ? rowToPersona(rows[0]) : null;
  }
  async list(tenantId: string, query?: PageQuery): Promise<Page<Persona>> {
    const rows = await this.db
      .select()
      .from(personasTable)
      .where(eq(personasTable.tenantId, tenantId))
      .orderBy(desc(personasTable.createdAt));
    return paginate(rows.map(rowToPersona), query);
  }
  async update(p: Persona): Promise<Persona> {
    const result = await this.db
      .update(personasTable)
      .set({
        handle: p.handle,
        displayName: p.displayName,
        niche: p.niche,
        status: p.status,
        activeVersionId: p.activeVersionId,
        reviewPolicy: p.reviewPolicy as unknown as Record<string, unknown>,
        vendorPolicy: p.vendorPolicy as unknown as Record<string, unknown>,
        fictionalDisclosure: p.fictionalDisclosure ?? null,
        updatedAt: p.updatedAt ?? null,
      })
      .where(and(eq(personasTable.tenantId, p.tenantId), eq(personasTable.id, p.id)))
      .returning();
    if (result.length === 0) throw new Error('persona not found');
    return p;
  }
}

function rowToPersona(r: InferSelectModel<typeof personasTable>): Persona {
  const out: Persona = {
    id: r.id,
    tenantId: r.tenantId,
    handle: r.handle,
    displayName: r.displayName,
    niche: r.niche,
    status: r.status as Persona['status'],
    activeVersionId: r.activeVersionId as Persona['activeVersionId'],
    reviewPolicy: r.reviewPolicy as Persona['reviewPolicy'],
    vendorPolicy: r.vendorPolicy as Persona['vendorPolicy'],
    createdAt: r.createdAt,
  };
  if (r.updatedAt !== null) out.updatedAt = r.updatedAt;
  if (r.fictionalDisclosure !== null) out.fictionalDisclosure = r.fictionalDisclosure;
  return out;
}

// ---------- Visual Identities ----------

class PostgresVisualIdentityRepo implements VisualIdentityRepository {
  constructor(private readonly db: Db) {}
  async create(v: VisualIdentity): Promise<VisualIdentity> {
    await this.db.insert(visualIdentitiesTable).values({
      id: v.id,
      personaId: v.personaId,
      referenceAssetIds: v.referenceAssetIds,
      referenceRoles: v.referenceRoles ?? null,
      descriptors: v.descriptors,
    });
    return v;
  }
  async findById(id: string): Promise<VisualIdentity | null> {
    const rows = await this.db
      .select()
      .from(visualIdentitiesTable)
      .where(eq(visualIdentitiesTable.id, id));
    return rows[0] ? rowToVisualIdentity(rows[0]) : null;
  }
  async findByPersona(personaId: string): Promise<VisualIdentity | null> {
    const rows = await this.db
      .select()
      .from(visualIdentitiesTable)
      .where(eq(visualIdentitiesTable.personaId, personaId));
    return rows[0] ? rowToVisualIdentity(rows[0]) : null;
  }
  async update(v: VisualIdentity): Promise<VisualIdentity> {
    const result = await this.db
      .update(visualIdentitiesTable)
      .set({
        referenceAssetIds: v.referenceAssetIds,
        referenceRoles: v.referenceRoles ?? null,
        descriptors: v.descriptors,
      })
      .where(eq(visualIdentitiesTable.id, v.id))
      .returning();
    if (result.length === 0) throw new Error('visual identity not found');
    return v;
  }
}

function rowToVisualIdentity(
  r: InferSelectModel<typeof visualIdentitiesTable>,
): VisualIdentity {
  const out: VisualIdentity = {
    id: r.id,
    personaId: r.personaId,
    referenceAssetIds: r.referenceAssetIds,
    descriptors: r.descriptors,
  };
  if (r.referenceRoles !== null && r.referenceRoles !== undefined) {
    out.referenceRoles = r.referenceRoles as NonNullable<VisualIdentity['referenceRoles']>;
  }
  return out;
}

// ---------- Voice Profiles ----------

class PostgresVoiceProfileRepo implements VoiceProfileRepository {
  constructor(private readonly db: Db) {}
  async create(v: VoiceProfile): Promise<VoiceProfile> {
    await this.db.insert(voiceProfilesTable).values({
      id: v.id,
      personaId: v.personaId,
      vendor: v.vendor,
      vendorVoiceId: v.vendorVoiceId,
      settings: v.settings as Record<string, unknown>,
    });
    return v;
  }
  async findById(id: string): Promise<VoiceProfile | null> {
    const rows = await this.db
      .select()
      .from(voiceProfilesTable)
      .where(eq(voiceProfilesTable.id, id));
    return rows[0] ? rowToVoiceProfile(rows[0]) : null;
  }
  async findByPersona(personaId: string): Promise<VoiceProfile | null> {
    const rows = await this.db
      .select()
      .from(voiceProfilesTable)
      .where(eq(voiceProfilesTable.personaId, personaId));
    return rows[0] ? rowToVoiceProfile(rows[0]) : null;
  }
  async update(v: VoiceProfile): Promise<VoiceProfile> {
    const result = await this.db
      .update(voiceProfilesTable)
      .set({
        vendor: v.vendor,
        vendorVoiceId: v.vendorVoiceId,
        settings: v.settings as Record<string, unknown>,
      })
      .where(eq(voiceProfilesTable.id, v.id))
      .returning();
    if (result.length === 0) throw new Error('voice profile not found');
    return v;
  }
}

function rowToVoiceProfile(
  r: InferSelectModel<typeof voiceProfilesTable>,
): VoiceProfile {
  return {
    id: r.id,
    personaId: r.personaId,
    vendor: r.vendor,
    vendorVoiceId: r.vendorVoiceId,
    settings: r.settings as VoiceProfile['settings'],
  };
}

// ---------- Assets ----------

class PostgresAssetRepo implements AssetRepository {
  constructor(private readonly db: Db) {}
  async create(a: Asset): Promise<Asset> {
    // Type-specific columns (width/height/durationMs/etc) live in
    // metadata. Pull them out so updates don't blow them away.
    const subtypeFields = extractSubtypeFields(a);
    await this.db.insert(assetsTable).values({
      id: a.id,
      tenantId: a.tenantId,
      personaId: a.personaId,
      pipelineRunId: a.pipelineRunId,
      type: a.type,
      stage: a.stage,
      status: a.status,
      storagePath: a.storagePath,
      mimeType: a.mimeType,
      sha256: a.sha256 ?? null,
      sizeBytes: a.sizeBytes ?? null,
      source: a.source as unknown as Record<string, unknown>,
      metadata: { ...a.metadata, ...subtypeFields },
      // Use storagePath as the dedup key — matches the in-memory
      // findByDeterministicKey(storagePath) semantic.
      deterministicKey: a.storagePath,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt ?? null,
    });
    return a;
  }
  async findById(id: string): Promise<Asset | null> {
    const rows = await this.db.select().from(assetsTable).where(eq(assetsTable.id, id));
    return rows[0] ? rowToAsset(rows[0]) : null;
  }
  async findByDeterministicKey(storagePath: string): Promise<Asset | null> {
    const rows = await this.db
      .select()
      .from(assetsTable)
      .where(eq(assetsTable.deterministicKey, storagePath));
    return rows[0] ? rowToAsset(rows[0]) : null;
  }
  async listByPipelineRun(runId: string): Promise<Asset[]> {
    const rows = await this.db
      .select()
      .from(assetsTable)
      .where(eq(assetsTable.pipelineRunId, runId));
    return rows.map(rowToAsset);
  }
  async update(a: Asset): Promise<Asset> {
    const subtypeFields = extractSubtypeFields(a);
    const result = await this.db
      .update(assetsTable)
      .set({
        status: a.status,
        stage: a.stage,
        storagePath: a.storagePath,
        mimeType: a.mimeType,
        sha256: a.sha256 ?? null,
        sizeBytes: a.sizeBytes ?? null,
        source: a.source as unknown as Record<string, unknown>,
        metadata: { ...a.metadata, ...subtypeFields },
        updatedAt: a.updatedAt ?? null,
      })
      .where(eq(assetsTable.id, a.id))
      .returning();
    if (result.length === 0) throw new Error('asset not found');
    return a;
  }
}

function extractSubtypeFields(a: Asset): Record<string, unknown> {
  // Different asset subtypes have different extra columns; we squirrel
  // them into metadata so the table stays a single shape.
  switch (a.type) {
    case 'image': {
      const img = a as ImageAsset;
      const out: Record<string, unknown> = { width: img.width, height: img.height };
      if (img.identityScore !== undefined) out['identityScore'] = img.identityScore;
      return out;
    }
    case 'audio': {
      const aud = a as AudioAsset;
      const out: Record<string, unknown> = {
        durationMs: aud.durationMs,
        sampleRate: aud.sampleRate,
      };
      if (aud.transcript !== undefined) out['transcript'] = aud.transcript;
      return out;
    }
    case 'video': {
      const vid = a as VideoAsset;
      return {
        durationMs: vid.durationMs,
        width: vid.width,
        height: vid.height,
        fps: vid.fps,
        hasSubtitles: vid.hasSubtitles,
      };
    }
    default:
      return {};
  }
}

function rowToAsset(r: InferSelectModel<typeof assetsTable>): Asset {
  // The metadata column carries both user metadata AND subtype fields —
  // the runtime consumer reads what it expects from the merged blob.
  // Returning the raw metadata is fine because every consumer of an
  // Asset narrows to its specific subtype before reading subtype fields.
  const base: Asset = {
    id: r.id,
    tenantId: r.tenantId,
    personaId: r.personaId,
    pipelineRunId: r.pipelineRunId,
    type: r.type as Asset['type'],
    stage: r.stage as Asset['stage'],
    status: r.status as Asset['status'],
    storagePath: r.storagePath,
    mimeType: r.mimeType,
    source: r.source as unknown as Asset['source'],
    metadata: r.metadata,
    createdAt: r.createdAt,
  };
  if (r.updatedAt !== null) base.updatedAt = r.updatedAt;
  if (r.sha256 !== null) base.sha256 = r.sha256;
  if (r.sizeBytes !== null) base.sizeBytes = r.sizeBytes;
  // Spread subtype fields back onto the object so the consumer can cast
  // to ImageAsset / AudioAsset / VideoAsset and read width/height/etc
  // directly.
  return Object.assign(base, r.metadata);
}

// ---------- Content Ideas ----------

class PostgresContentIdeaRepo implements ContentIdeaRepository {
  constructor(private readonly db: Db) {}
  async create(idea: ContentIdea): Promise<ContentIdea> {
    await this.db.insert(contentIdeasTable).values({
      id: idea.id,
      personaId: idea.personaId,
      title: idea.title,
      summary: idea.summary,
      themes: idea.themes,
      sourceJobId: idea.sourceJobId ?? null,
      status: idea.status,
      createdAt: idea.createdAt,
      updatedAt: idea.updatedAt ?? null,
    });
    return idea;
  }
  async findById(id: ContentIdeaId): Promise<ContentIdea | null> {
    const rows = await this.db
      .select()
      .from(contentIdeasTable)
      .where(eq(contentIdeasTable.id, id));
    return rows[0] ? rowToContentIdea(rows[0]) : null;
  }
  async listByPersona(
    personaId: PersonaId,
    query?: PageQuery,
  ): Promise<Page<ContentIdea>> {
    const rows = await this.db
      .select()
      .from(contentIdeasTable)
      .where(eq(contentIdeasTable.personaId, personaId))
      .orderBy(desc(contentIdeasTable.createdAt));
    return paginate(rows.map(rowToContentIdea), query);
  }
  async update(idea: ContentIdea): Promise<ContentIdea> {
    const result = await this.db
      .update(contentIdeasTable)
      .set({
        title: idea.title,
        summary: idea.summary,
        themes: idea.themes,
        sourceJobId: idea.sourceJobId ?? null,
        status: idea.status,
        updatedAt: idea.updatedAt ?? null,
      })
      .where(eq(contentIdeasTable.id, idea.id))
      .returning();
    if (result.length === 0) throw new Error('content idea not found');
    return idea;
  }
}

function rowToContentIdea(
  r: InferSelectModel<typeof contentIdeasTable>,
): ContentIdea {
  const out: ContentIdea = {
    id: r.id as ContentIdeaId,
    personaId: r.personaId as PersonaId,
    title: r.title,
    summary: r.summary,
    themes: r.themes,
    status: r.status as ContentIdea['status'],
    createdAt: r.createdAt,
  };
  if (r.updatedAt !== null) out.updatedAt = r.updatedAt;
  if (r.sourceJobId !== null) out.sourceJobId = r.sourceJobId;
  return out;
}

// ---------- Scripts ----------

class PostgresScriptRepo implements ScriptRepository {
  constructor(private readonly db: Db) {}
  async create(script: Script): Promise<Script> {
    await this.db.insert(scriptsTable).values({
      id: script.id,
      ideaId: script.ideaId,
      personaId: script.personaId,
      version: script.version,
      structure: script.structure as unknown as Record<string, unknown>,
      durationTargetSec: script.durationTargetSec,
      status: script.status,
      createdAt: script.createdAt,
      updatedAt: script.updatedAt ?? null,
    });
    return script;
  }
  async findById(id: ScriptId): Promise<Script | null> {
    const rows = await this.db
      .select()
      .from(scriptsTable)
      .where(eq(scriptsTable.id, id));
    return rows[0] ? rowToScript(rows[0]) : null;
  }
  async listByIdea(ideaId: ContentIdeaId): Promise<Script[]> {
    const rows = await this.db
      .select()
      .from(scriptsTable)
      .where(eq(scriptsTable.ideaId, ideaId))
      .orderBy(scriptsTable.version);
    return rows.map(rowToScript);
  }
  async listByPersona(
    personaId: PersonaId,
    query?: PageQuery,
  ): Promise<Page<Script>> {
    const rows = await this.db
      .select()
      .from(scriptsTable)
      .where(eq(scriptsTable.personaId, personaId))
      .orderBy(desc(scriptsTable.createdAt));
    return paginate(rows.map(rowToScript), query);
  }
  async update(script: Script): Promise<Script> {
    const result = await this.db
      .update(scriptsTable)
      .set({
        structure: script.structure as unknown as Record<string, unknown>,
        durationTargetSec: script.durationTargetSec,
        status: script.status,
        updatedAt: script.updatedAt ?? null,
      })
      .where(eq(scriptsTable.id, script.id))
      .returning();
    if (result.length === 0) throw new Error('script not found');
    return script;
  }
}

function rowToScript(r: InferSelectModel<typeof scriptsTable>): Script {
  const out: Script = {
    id: r.id as ScriptId,
    ideaId: r.ideaId as ContentIdeaId,
    personaId: r.personaId as PersonaId,
    version: r.version,
    structure: r.structure as unknown as Script['structure'],
    durationTargetSec: r.durationTargetSec,
    status: r.status as Script['status'],
    createdAt: r.createdAt,
  };
  if (r.updatedAt !== null) out.updatedAt = r.updatedAt;
  return out;
}

// ---------- Render Jobs ----------

class PostgresRenderJobRepo implements RenderJobRepository {
  constructor(private readonly db: Db) {}
  async create(job: RenderJob): Promise<RenderJob> {
    await this.db.insert(renderJobsTable).values({
      id: job.id,
      pipelineRunId: job.pipelineRunId,
      stage: job.stage,
      status: job.status,
      inputJson: job.inputJson,
      outputAssetId: job.outputAssetId ?? null,
      vendor: job.vendor ?? null,
      model: job.model ?? null,
      attempts: job.attempts,
      lastError: (job.lastError as unknown as Record<string, unknown>) ?? null,
      startedAt: job.startedAt ?? null,
      finishedAt: job.finishedAt ?? null,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt ?? null,
    });
    return job;
  }
  async findById(id: RenderJobId): Promise<RenderJob | null> {
    const rows = await this.db
      .select()
      .from(renderJobsTable)
      .where(eq(renderJobsTable.id, id));
    return rows[0] ? rowToRenderJob(rows[0]) : null;
  }
  async listByPipelineRun(runId: PipelineRunId): Promise<RenderJob[]> {
    const rows = await this.db
      .select()
      .from(renderJobsTable)
      .where(eq(renderJobsTable.pipelineRunId, runId))
      .orderBy(renderJobsTable.createdAt);
    return rows.map(rowToRenderJob);
  }
  async update(job: RenderJob): Promise<RenderJob> {
    const result = await this.db
      .update(renderJobsTable)
      .set({
        status: job.status,
        outputAssetId: job.outputAssetId ?? null,
        vendor: job.vendor ?? null,
        model: job.model ?? null,
        attempts: job.attempts,
        lastError: (job.lastError as unknown as Record<string, unknown>) ?? null,
        startedAt: job.startedAt ?? null,
        finishedAt: job.finishedAt ?? null,
        updatedAt: job.updatedAt ?? null,
      })
      .where(eq(renderJobsTable.id, job.id))
      .returning();
    if (result.length === 0) throw new Error('render job not found');
    return job;
  }
}

function rowToRenderJob(r: InferSelectModel<typeof renderJobsTable>): RenderJob {
  const out: RenderJob = {
    id: r.id as RenderJobId,
    pipelineRunId: r.pipelineRunId as PipelineRunId,
    stage: r.stage as RenderJob['stage'],
    status: r.status as RenderJob['status'],
    inputJson: r.inputJson,
    attempts: r.attempts,
    createdAt: r.createdAt,
  };
  if (r.updatedAt !== null) out.updatedAt = r.updatedAt;
  if (r.outputAssetId !== null) {
    out.outputAssetId = r.outputAssetId as NonNullable<RenderJob['outputAssetId']>;
  }
  if (r.vendor !== null) out.vendor = r.vendor;
  if (r.model !== null) out.model = r.model;
  if (r.lastError !== null) {
    out.lastError = r.lastError as unknown as NonNullable<RenderJob['lastError']>;
  }
  if (r.startedAt !== null) out.startedAt = r.startedAt;
  if (r.finishedAt !== null) out.finishedAt = r.finishedAt;
  return out;
}

// ---------- Bundle factory ----------

export interface PostgresMvpRepos {
  tenants: TenantRepository;
  personas: PersonaRepository;
  visualIdentities: VisualIdentityRepository;
  voiceProfiles: VoiceProfileRepository;
  assets: AssetRepository;
  contentIdeas: ContentIdeaRepository;
  scripts: ScriptRepository;
  renderJobs: RenderJobRepository;
}

export function createPostgresMvpRepos(db: Db): PostgresMvpRepos {
  return {
    tenants: new PostgresTenantRepo(db),
    personas: new PostgresPersonaRepo(db),
    visualIdentities: new PostgresVisualIdentityRepo(db),
    voiceProfiles: new PostgresVoiceProfileRepo(db),
    assets: new PostgresAssetRepo(db),
    contentIdeas: new PostgresContentIdeaRepo(db),
    scripts: new PostgresScriptRepo(db),
    renderJobs: new PostgresRenderJobRepo(db),
  };
}
