/**
 * Postgres repositories for the records that used to live in memory:
 * reviews, publishing, analytics, costs, experiments, providers, the audit
 * log, prompts, optimization proposals, persona versions and model calls.
 *
 * Each one behaves as its in-memory counterpart does. The same contract
 * tests run against both.
 *
 * Mapping convention, as in `index.ts`: a domain object becomes a row with
 * one column for each field, nested objects go to JSONB columns, and a field
 * that is optional in the domain is a nullable column that is left out of
 * the object when it is null.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { InferSelectModel } from 'drizzle-orm';
import type {
  AgentRun,
  AgentRunRepository,
  AgentStep,
  AgentStepRepository,
  AnalyticsSnapshot,
  AnalyticsSnapshotRepository,
  AuditLogEntry,
  AuditLogRepository,
  ComplianceCheck,
  ComplianceCheckRepository,
  CostLedger,
  CostRecord,
  Experiment,
  ExperimentRepository,
  ExperimentVariant,
  ExperimentVariantRepository,
  ModelCall,
  ModelCallRepository,
  OptimizationProposal,
  OptimizationProposalRepository,
  Page,
  PageQuery,
  PersonaVersion,
  PersonaVersionRepository,
  PromptTemplate,
  PromptTemplateRepository,
  PromptVersion,
  PromptVersionRepository,
  PublishedPost,
  PublishedPostRepository,
  PublishingAccount,
  PublishingAccountRepository,
  PublishingSchedule,
  PublishingScheduleRepository,
  ReviewTask,
  ReviewTaskRepository,
  VendorCredentialReference,
  VendorCredentialRepository,
  VendorProvider,
  VendorProviderRepository,
} from '@aivg/domain';
import { paginate } from '../../pagination.js';
import type { Db } from '../connection.js';
import {
  agentRuns,
  agentSteps,
  analyticsSnapshots,
  auditLog,
  complianceChecks,
  costRecords,
  experimentVariants,
  experiments,
  modelCalls,
  optimizationProposals,
  personaVersions,
  promptTemplates,
  promptVersions,
  publishedPosts,
  publishingAccounts,
  publishingSchedules,
  reviewTasks,
  vendorCredentials,
  vendorProviders,
} from '../schema/index.js';

/** `{ key: value }` when the column holds a value, nothing when it is null. */
function optional<K extends string, V>(key: K, value: V | null): { [P in K]?: V } {
  return value === null ? {} : ({ [key]: value } as { [P in K]?: V });
}

/** The row with this id changed, or the same error the in-memory repo throws. */
function mustExist<T>(rows: T[], what: string): void {
  if (rows.length === 0) throw new Error(`${what} not found`);
}

// ---------- Persona versions ----------

class PostgresPersonaVersionRepo implements PersonaVersionRepository {
  constructor(private readonly db: Db) {}
  async create(v: PersonaVersion): Promise<PersonaVersion> {
    await this.db.insert(personaVersions).values({
      id: v.id,
      personaId: v.personaId,
      version: v.version,
      visualIdentityId: v.visualIdentityId,
      voiceProfileId: v.voiceProfileId,
      toneSpec: v.toneSpec,
      promptDefaults: v.promptDefaults,
      createdAt: v.createdAt,
      updatedAt: v.updatedAt ?? null,
    });
    return v;
  }
  async findById(id: string): Promise<PersonaVersion | null> {
    const rows = await this.db.select().from(personaVersions).where(eq(personaVersions.id, id));
    return rows[0] ? rowToPersonaVersion(rows[0]) : null;
  }
  async listByPersona(personaId: string): Promise<PersonaVersion[]> {
    const rows = await this.db
      .select()
      .from(personaVersions)
      .where(eq(personaVersions.personaId, personaId))
      .orderBy(asc(personaVersions.version), asc(personaVersions.createdAt));
    return rows.map(rowToPersonaVersion);
  }
}

function rowToPersonaVersion(r: InferSelectModel<typeof personaVersions>): PersonaVersion {
  return {
    id: r.id as PersonaVersion['id'],
    personaId: r.personaId as PersonaVersion['personaId'],
    version: r.version,
    visualIdentityId: r.visualIdentityId,
    voiceProfileId: r.voiceProfileId,
    toneSpec: r.toneSpec,
    promptDefaults: r.promptDefaults,
    createdAt: r.createdAt,
    ...optional('updatedAt', r.updatedAt),
  };
}

// ---------- Review tasks ----------

class PostgresReviewTaskRepo implements ReviewTaskRepository {
  constructor(private readonly db: Db) {}
  async create(t: ReviewTask): Promise<ReviewTask> {
    await this.db.insert(reviewTasks).values(reviewTaskToRow(t));
    return t;
  }
  async findById(id: string): Promise<ReviewTask | null> {
    const rows = await this.db.select().from(reviewTasks).where(eq(reviewTasks.id, id));
    return rows[0] ? rowToReviewTask(rows[0]) : null;
  }
  async listPending(query?: PageQuery): Promise<Page<ReviewTask>> {
    const rows = await this.db
      .select()
      .from(reviewTasks)
      .where(eq(reviewTasks.status, 'pending'))
      .orderBy(asc(reviewTasks.createdAt), asc(reviewTasks.id));
    return paginate(rows.map(rowToReviewTask), query);
  }
  async listByAsset(assetId: string): Promise<ReviewTask[]> {
    const rows = await this.db
      .select()
      .from(reviewTasks)
      .where(eq(reviewTasks.assetId, assetId))
      .orderBy(asc(reviewTasks.createdAt), asc(reviewTasks.id));
    return rows.map(rowToReviewTask);
  }
  async update(t: ReviewTask): Promise<ReviewTask> {
    const rows = await this.db
      .update(reviewTasks)
      .set(reviewTaskToRow(t))
      .where(eq(reviewTasks.id, t.id))
      .returning({ id: reviewTasks.id });
    mustExist(rows, 'review task');
    return t;
  }
}

function reviewTaskToRow(t: ReviewTask): typeof reviewTasks.$inferInsert {
  return {
    id: t.id,
    assetId: t.assetId,
    stage: t.stage,
    status: t.status,
    assignedTo: t.assignedTo ?? null,
    decisionAt: t.decisionAt ?? null,
    reviewerNote: t.reviewerNote ?? null,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt ?? null,
  };
}

function rowToReviewTask(r: InferSelectModel<typeof reviewTasks>): ReviewTask {
  return {
    id: r.id as ReviewTask['id'],
    assetId: r.assetId as ReviewTask['assetId'],
    stage: r.stage as ReviewTask['stage'],
    status: r.status as ReviewTask['status'],
    ...optional('assignedTo', r.assignedTo),
    ...optional('decisionAt', r.decisionAt),
    ...optional('reviewerNote', r.reviewerNote),
    createdAt: r.createdAt,
    ...optional('updatedAt', r.updatedAt),
  };
}

// ---------- Compliance checks ----------

class PostgresComplianceRepo implements ComplianceCheckRepository {
  constructor(private readonly db: Db) {}
  async create(c: ComplianceCheck): Promise<ComplianceCheck> {
    await this.db.insert(complianceChecks).values({
      id: c.id,
      assetId: c.assetId,
      checkType: c.checkType,
      result: c.result,
      detail: c.detail,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt ?? null,
    });
    return c;
  }
  async listByAsset(assetId: string): Promise<ComplianceCheck[]> {
    const rows = await this.db
      .select()
      .from(complianceChecks)
      .where(eq(complianceChecks.assetId, assetId))
      .orderBy(asc(complianceChecks.createdAt), asc(complianceChecks.id));
    return rows.map((r) => ({
      id: r.id,
      assetId: r.assetId as ComplianceCheck['assetId'],
      checkType: r.checkType as ComplianceCheck['checkType'],
      result: r.result as ComplianceCheck['result'],
      detail: r.detail,
      createdAt: r.createdAt,
      ...optional('updatedAt', r.updatedAt),
    }));
  }
}

// ---------- Publishing accounts ----------

class PostgresPublishingAccountRepo implements PublishingAccountRepository {
  constructor(private readonly db: Db) {}
  async create(a: PublishingAccount): Promise<PublishingAccount> {
    await this.db.insert(publishingAccounts).values(accountToRow(a));
    return a;
  }
  async findById(id: string): Promise<PublishingAccount | null> {
    const rows = await this.db
      .select()
      .from(publishingAccounts)
      .where(eq(publishingAccounts.id, id));
    return rows[0] ? rowToAccount(rows[0]) : null;
  }
  async listByPersona(personaId: string): Promise<PublishingAccount[]> {
    const rows = await this.db
      .select()
      .from(publishingAccounts)
      .where(eq(publishingAccounts.personaId, personaId))
      .orderBy(asc(publishingAccounts.createdAt), asc(publishingAccounts.id));
    return rows.map(rowToAccount);
  }
  async listByTenant(tenantId: string): Promise<PublishingAccount[]> {
    const rows = await this.db
      .select()
      .from(publishingAccounts)
      .where(eq(publishingAccounts.tenantId, tenantId))
      .orderBy(asc(publishingAccounts.createdAt), asc(publishingAccounts.id));
    return rows.map(rowToAccount);
  }
  async update(a: PublishingAccount): Promise<PublishingAccount> {
    const row = accountToRow(a);
    await this.db
      .insert(publishingAccounts)
      .values(row)
      .onConflictDoUpdate({ target: publishingAccounts.id, set: row });
    return a;
  }
}

function accountToRow(a: PublishingAccount): typeof publishingAccounts.$inferInsert {
  return {
    id: a.id,
    tenantId: a.tenantId,
    personaId: a.personaId,
    platform: a.platform,
    accountHandle: a.accountHandle,
    credentialRef: a.credentialRef,
    status: a.status,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt ?? null,
  };
}

function rowToAccount(r: InferSelectModel<typeof publishingAccounts>): PublishingAccount {
  return {
    id: r.id as PublishingAccount['id'],
    tenantId: r.tenantId as PublishingAccount['tenantId'],
    personaId: r.personaId as PublishingAccount['personaId'],
    platform: r.platform,
    accountHandle: r.accountHandle,
    credentialRef: r.credentialRef,
    status: r.status as PublishingAccount['status'],
    createdAt: r.createdAt,
    ...optional('updatedAt', r.updatedAt),
  };
}

// ---------- Publishing schedules ----------

class PostgresPublishingScheduleRepo implements PublishingScheduleRepository {
  constructor(private readonly db: Db) {}
  async create(s: PublishingSchedule): Promise<PublishingSchedule> {
    await this.db.insert(publishingSchedules).values(scheduleToRow(s));
    return s;
  }
  async findById(id: string): Promise<PublishingSchedule | null> {
    const rows = await this.db
      .select()
      .from(publishingSchedules)
      .where(eq(publishingSchedules.id, id));
    return rows[0] ? rowToSchedule(rows[0]) : null;
  }
  async listDue(now: Date, limit: number): Promise<PublishingSchedule[]> {
    // `scheduledFor` is an ISO string in UTC, so it compares as text.
    const rows = await this.db
      .select()
      .from(publishingSchedules)
      .where(
        and(
          eq(publishingSchedules.status, 'pending'),
          lte(publishingSchedules.scheduledFor, now.toISOString()),
        ),
      )
      .orderBy(asc(publishingSchedules.createdAt), asc(publishingSchedules.id))
      .limit(Math.max(0, limit));
    return rows.map(rowToSchedule);
  }
  async listByTenant(tenantId: string, query?: PageQuery): Promise<Page<PublishingSchedule>> {
    const accounts = await this.db
      .select({ id: publishingAccounts.id })
      .from(publishingAccounts)
      .where(eq(publishingAccounts.tenantId, tenantId));
    if (accounts.length === 0) return { items: [] };
    const rows = await this.db
      .select()
      .from(publishingSchedules)
      .where(
        inArray(
          publishingSchedules.accountId,
          accounts.map((a) => a.id),
        ),
      )
      .orderBy(asc(publishingSchedules.createdAt), asc(publishingSchedules.id));
    return paginate(rows.map(rowToSchedule), query);
  }
  async update(s: PublishingSchedule): Promise<PublishingSchedule> {
    const row = scheduleToRow(s);
    await this.db
      .insert(publishingSchedules)
      .values(row)
      .onConflictDoUpdate({ target: publishingSchedules.id, set: row });
    return s;
  }
}

function scheduleToRow(s: PublishingSchedule): typeof publishingSchedules.$inferInsert {
  return {
    id: s.id,
    accountId: s.accountId,
    assetId: s.assetId,
    caption: s.caption,
    hashtags: s.hashtags,
    scheduledFor: s.scheduledFor,
    status: s.status,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt ?? null,
  };
}

function rowToSchedule(r: InferSelectModel<typeof publishingSchedules>): PublishingSchedule {
  return {
    id: r.id as PublishingSchedule['id'],
    accountId: r.accountId as PublishingSchedule['accountId'],
    assetId: r.assetId as PublishingSchedule['assetId'],
    caption: r.caption,
    hashtags: r.hashtags,
    scheduledFor: r.scheduledFor,
    status: r.status as PublishingSchedule['status'],
    createdAt: r.createdAt,
    ...optional('updatedAt', r.updatedAt),
  };
}

// ---------- Published posts ----------

class PostgresPublishedPostRepo implements PublishedPostRepository {
  constructor(private readonly db: Db) {}
  async create(p: PublishedPost): Promise<PublishedPost> {
    await this.db.insert(publishedPosts).values({
      id: p.id,
      scheduleId: p.scheduleId,
      platform: p.platform,
      platformPostId: p.platformPostId,
      publishedAt: p.publishedAt,
      permalink: p.permalink,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt ?? null,
    });
    return p;
  }
  async findById(id: string): Promise<PublishedPost | null> {
    const rows = await this.db.select().from(publishedPosts).where(eq(publishedPosts.id, id));
    return rows[0] ? rowToPost(rows[0]) : null;
  }
  async findByPlatformId(platform: string, platformPostId: string): Promise<PublishedPost | null> {
    const rows = await this.db
      .select()
      .from(publishedPosts)
      .where(
        and(
          eq(publishedPosts.platform, platform),
          eq(publishedPosts.platformPostId, platformPostId),
        ),
      )
      .orderBy(asc(publishedPosts.createdAt), asc(publishedPosts.id))
      .limit(1);
    return rows[0] ? rowToPost(rows[0]) : null;
  }
  async listByAccount(accountId: string, query?: PageQuery): Promise<Page<PublishedPost>> {
    const rows = await this.db
      .select({ post: publishedPosts })
      .from(publishedPosts)
      .innerJoin(publishingSchedules, eq(publishedPosts.scheduleId, publishingSchedules.id))
      .where(eq(publishingSchedules.accountId, accountId))
      .orderBy(asc(publishedPosts.createdAt), asc(publishedPosts.id));
    return paginate(
      rows.map((r) => rowToPost(r.post)),
      query,
    );
  }
}

function rowToPost(r: InferSelectModel<typeof publishedPosts>): PublishedPost {
  return {
    id: r.id as PublishedPost['id'],
    scheduleId: r.scheduleId as PublishedPost['scheduleId'],
    platform: r.platform,
    platformPostId: r.platformPostId,
    publishedAt: r.publishedAt,
    permalink: r.permalink,
    createdAt: r.createdAt,
    ...optional('updatedAt', r.updatedAt),
  };
}

// ---------- Analytics snapshots ----------

class PostgresAnalyticsSnapshotRepo implements AnalyticsSnapshotRepository {
  constructor(private readonly db: Db) {}
  async create(s: AnalyticsSnapshot): Promise<AnalyticsSnapshot> {
    await this.db.insert(analyticsSnapshots).values({
      id: s.id,
      postId: s.postId,
      capturedAt: s.capturedAt,
      metrics: s.metrics as unknown as Record<string, number>,
      raw: s.raw,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt ?? null,
    });
    return s;
  }
  async findById(id: string): Promise<AnalyticsSnapshot | null> {
    const rows = await this.db
      .select()
      .from(analyticsSnapshots)
      .where(eq(analyticsSnapshots.id, id));
    return rows[0] ? rowToSnapshot(rows[0]) : null;
  }
  async listByPost(postId: string): Promise<AnalyticsSnapshot[]> {
    const rows = await this.db
      .select()
      .from(analyticsSnapshots)
      .where(eq(analyticsSnapshots.postId, postId))
      .orderBy(asc(analyticsSnapshots.createdAt), asc(analyticsSnapshots.id));
    return rows.map(rowToSnapshot);
  }
  async exists(postId: string, capturedAt: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: analyticsSnapshots.id })
      .from(analyticsSnapshots)
      .where(
        and(eq(analyticsSnapshots.postId, postId), eq(analyticsSnapshots.capturedAt, capturedAt)),
      )
      .limit(1);
    return rows.length > 0;
  }
}

function rowToSnapshot(r: InferSelectModel<typeof analyticsSnapshots>): AnalyticsSnapshot {
  return {
    id: r.id as AnalyticsSnapshot['id'],
    postId: r.postId as AnalyticsSnapshot['postId'],
    capturedAt: r.capturedAt,
    metrics: r.metrics as unknown as AnalyticsSnapshot['metrics'],
    raw: r.raw,
    createdAt: r.createdAt,
    ...optional('updatedAt', r.updatedAt),
  };
}

// ---------- Cost ledger ----------

class PostgresCostLedger implements CostLedger {
  constructor(private readonly db: Db) {}
  async record(e: CostRecord): Promise<CostRecord> {
    await this.db.insert(costRecords).values({
      id: e.id,
      tenantId: e.tenantId,
      personaId: e.personaId ?? null,
      pipelineRunId: e.pipelineRunId ?? null,
      assetId: e.assetId ?? null,
      capability: e.capability,
      vendor: e.vendor,
      model: e.model,
      inputUnits: e.inputUnits,
      outputUnits: e.outputUnits,
      unitType: e.unitType,
      costUsd: e.costUSD,
      latencyMs: Math.round(e.latencyMs),
      errorClass: e.errorClass ?? null,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt ?? null,
    });
    return e;
  }
  async sumByPersona(personaId: string, fromIso: string, toIso: string): Promise<number> {
    return this.sum(
      and(
        eq(costRecords.personaId, personaId),
        gte(costRecords.createdAt, fromIso),
        lte(costRecords.createdAt, toIso),
      ),
    );
  }
  async sumByTenant(tenantId: string, fromIso: string, toIso: string): Promise<number> {
    return this.sum(
      and(
        eq(costRecords.tenantId, tenantId),
        gte(costRecords.createdAt, fromIso),
        lte(costRecords.createdAt, toIso),
      ),
    );
  }
  async sumByAsset(assetId: string): Promise<number> {
    return this.sum(eq(costRecords.assetId, assetId));
  }
  async listByTenant(tenantId: string, query?: PageQuery): Promise<Page<CostRecord>> {
    const rows = await this.db
      .select()
      .from(costRecords)
      .where(eq(costRecords.tenantId, tenantId))
      .orderBy(asc(costRecords.seq));
    return paginate(rows.map(rowToCostRecord), query);
  }
  private async sum(where: ReturnType<typeof and>): Promise<number> {
    const rows = await this.db
      .select({ total: sql<number | null>`sum(${costRecords.costUsd})` })
      .from(costRecords)
      .where(where);
    return Number(rows[0]?.total ?? 0);
  }
}

function rowToCostRecord(r: InferSelectModel<typeof costRecords>): CostRecord {
  return {
    id: r.id as CostRecord['id'],
    tenantId: r.tenantId as CostRecord['tenantId'],
    ...optional('personaId', r.personaId as NonNullable<CostRecord['personaId']> | null),
    ...optional(
      'pipelineRunId',
      r.pipelineRunId as NonNullable<CostRecord['pipelineRunId']> | null,
    ),
    ...optional('assetId', r.assetId as NonNullable<CostRecord['assetId']> | null),
    capability: r.capability as CostRecord['capability'],
    vendor: r.vendor,
    model: r.model,
    inputUnits: r.inputUnits,
    outputUnits: r.outputUnits,
    unitType: r.unitType as CostRecord['unitType'],
    costUSD: r.costUsd,
    latencyMs: r.latencyMs,
    ...optional('errorClass', r.errorClass as NonNullable<CostRecord['errorClass']> | null),
    createdAt: r.createdAt,
    ...optional('updatedAt', r.updatedAt),
  };
}

// ---------- Experiments ----------

class PostgresExperimentRepo implements ExperimentRepository {
  constructor(private readonly db: Db) {}
  async create(e: Experiment): Promise<Experiment> {
    await this.db.insert(experiments).values(experimentToRow(e));
    return e;
  }
  async findById(id: string): Promise<Experiment | null> {
    const rows = await this.db.select().from(experiments).where(eq(experiments.id, id));
    return rows[0] ? rowToExperiment(rows[0]) : null;
  }
  async listByTenant(tenantId: string): Promise<Experiment[]> {
    const rows = await this.db
      .select()
      .from(experiments)
      .where(eq(experiments.tenantId, tenantId))
      .orderBy(asc(experiments.createdAt), asc(experiments.id));
    return rows.map(rowToExperiment);
  }
  async update(e: Experiment): Promise<Experiment> {
    const row = experimentToRow(e);
    await this.db
      .insert(experiments)
      .values(row)
      .onConflictDoUpdate({ target: experiments.id, set: row });
    return e;
  }
}

function experimentToRow(e: Experiment): typeof experiments.$inferInsert {
  return {
    id: e.id,
    tenantId: e.tenantId,
    name: e.name,
    hypothesis: e.hypothesis,
    dimension: e.dimension,
    status: e.status,
    startedAt: e.startedAt ?? null,
    endedAt: e.endedAt ?? null,
    createdAt: e.createdAt,
    updatedAt: e.updatedAt ?? null,
  };
}

function rowToExperiment(r: InferSelectModel<typeof experiments>): Experiment {
  return {
    id: r.id,
    tenantId: r.tenantId,
    name: r.name,
    hypothesis: r.hypothesis,
    dimension: r.dimension as Experiment['dimension'],
    status: r.status as Experiment['status'],
    ...optional('startedAt', r.startedAt),
    ...optional('endedAt', r.endedAt),
    createdAt: r.createdAt,
    ...optional('updatedAt', r.updatedAt),
  };
}

class PostgresExperimentVariantRepo implements ExperimentVariantRepository {
  constructor(private readonly db: Db) {}
  async create(v: ExperimentVariant): Promise<ExperimentVariant> {
    await this.db.insert(experimentVariants).values({
      id: v.id,
      experimentId: v.experimentId,
      label: v.label,
      config: v.config,
      trafficWeight: v.trafficWeight,
      createdAt: v.createdAt,
      updatedAt: v.updatedAt ?? null,
    });
    return v;
  }
  async listByExperiment(experimentId: string): Promise<ExperimentVariant[]> {
    const rows = await this.db
      .select()
      .from(experimentVariants)
      .where(eq(experimentVariants.experimentId, experimentId))
      .orderBy(asc(experimentVariants.createdAt), asc(experimentVariants.id));
    return rows.map((r) => ({
      id: r.id,
      experimentId: r.experimentId,
      label: r.label,
      config: r.config,
      trafficWeight: r.trafficWeight,
      createdAt: r.createdAt,
      ...optional('updatedAt', r.updatedAt),
    }));
  }
}

// ---------- Vendor providers and credentials ----------

class PostgresVendorProviderRepo implements VendorProviderRepository {
  constructor(private readonly db: Db) {}
  async create(v: VendorProvider): Promise<VendorProvider> {
    await this.db.insert(vendorProviders).values(vendorProviderToRow(v));
    return v;
  }
  async findById(id: string): Promise<VendorProvider | null> {
    const rows = await this.db.select().from(vendorProviders).where(eq(vendorProviders.id, id));
    return rows[0] ? rowToVendorProvider(rows[0]) : null;
  }
  async list(tenantId: string | null): Promise<VendorProvider[]> {
    const rows = await this.db
      .select()
      .from(vendorProviders)
      .where(
        tenantId === null
          ? isNull(vendorProviders.tenantId)
          : eq(vendorProviders.tenantId, tenantId),
      )
      .orderBy(asc(vendorProviders.createdAt), asc(vendorProviders.id));
    return rows.map(rowToVendorProvider);
  }
  async update(v: VendorProvider): Promise<VendorProvider> {
    const row = vendorProviderToRow(v);
    await this.db
      .insert(vendorProviders)
      .values(row)
      .onConflictDoUpdate({ target: vendorProviders.id, set: row });
    return v;
  }
}

function vendorProviderToRow(v: VendorProvider): typeof vendorProviders.$inferInsert {
  return {
    id: v.id,
    tenantId: v.tenantId,
    capability: v.capability,
    name: v.name,
    config: v.config,
    status: v.status,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt ?? null,
  };
}

function rowToVendorProvider(r: InferSelectModel<typeof vendorProviders>): VendorProvider {
  return {
    id: r.id,
    tenantId: r.tenantId,
    capability: r.capability as VendorProvider['capability'],
    name: r.name,
    config: r.config,
    status: r.status as VendorProvider['status'],
    createdAt: r.createdAt,
    ...optional('updatedAt', r.updatedAt),
  };
}

class PostgresVendorCredentialRepo implements VendorCredentialRepository {
  constructor(private readonly db: Db) {}
  async create(c: VendorCredentialReference): Promise<VendorCredentialReference> {
    await this.db.insert(vendorCredentials).values({
      id: c.id,
      vendorProviderId: c.vendorProviderId,
      secretLocator: c.secretLocator,
      label: c.label,
      status: c.status,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt ?? null,
    });
    return c;
  }
  async findByProvider(vendorProviderId: string): Promise<VendorCredentialReference[]> {
    const rows = await this.db
      .select()
      .from(vendorCredentials)
      .where(eq(vendorCredentials.vendorProviderId, vendorProviderId))
      .orderBy(asc(vendorCredentials.createdAt), asc(vendorCredentials.id));
    return rows.map((r) => ({
      id: r.id,
      vendorProviderId: r.vendorProviderId,
      secretLocator: r.secretLocator,
      label: r.label,
      status: r.status as VendorCredentialReference['status'],
      createdAt: r.createdAt,
      ...optional('updatedAt', r.updatedAt),
    }));
  }
}

// ---------- Audit log ----------

class PostgresAuditLogRepo implements AuditLogRepository {
  constructor(private readonly db: Db) {}
  async append(e: AuditLogEntry): Promise<AuditLogEntry> {
    await this.db.insert(auditLog).values({
      id: e.id,
      tenantId: e.tenantId,
      actorId: e.actorId,
      action: e.action,
      subjectType: e.subjectType,
      subjectId: e.subjectId,
      detail: e.detail,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt ?? null,
    });
    return e;
  }
  async listByTenant(tenantId: string, query?: PageQuery): Promise<Page<AuditLogEntry>> {
    const rows = await this.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.tenantId, tenantId))
      .orderBy(asc(auditLog.seq));
    return paginate(rows.map(rowToAuditEntry), query);
  }
  async listBySubject(subjectType: string, subjectId: string): Promise<AuditLogEntry[]> {
    const rows = await this.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.subjectType, subjectType), eq(auditLog.subjectId, subjectId)))
      .orderBy(asc(auditLog.seq));
    return rows.map(rowToAuditEntry);
  }
}

function rowToAuditEntry(r: InferSelectModel<typeof auditLog>): AuditLogEntry {
  return {
    id: r.id,
    tenantId: r.tenantId,
    actorId: r.actorId,
    action: r.action as AuditLogEntry['action'],
    subjectType: r.subjectType,
    subjectId: r.subjectId,
    detail: r.detail,
    createdAt: r.createdAt,
    ...optional('updatedAt', r.updatedAt),
  };
}

// ---------- Prompt templates and versions ----------

class PostgresPromptTemplateRepo implements PromptTemplateRepository {
  constructor(private readonly db: Db) {}
  async create(t: PromptTemplate): Promise<PromptTemplate> {
    await this.db.insert(promptTemplates).values({
      id: t.id,
      tenantId: t.tenantId,
      name: t.name,
      category: t.category,
      description: t.description,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt ?? null,
    });
    return t;
  }
  async findById(id: string): Promise<PromptTemplate | null> {
    const rows = await this.db.select().from(promptTemplates).where(eq(promptTemplates.id, id));
    return rows[0] ? rowToTemplate(rows[0]) : null;
  }
  /** The template of the tenant, or the shared one of the same name. */
  async findByName(tenantId: string | null, name: string): Promise<PromptTemplate | null> {
    const rows = await this.db
      .select()
      .from(promptTemplates)
      .where(and(eq(promptTemplates.name, name), ownOrShared(tenantId)))
      .orderBy(asc(promptTemplates.createdAt), asc(promptTemplates.id))
      .limit(1);
    return rows[0] ? rowToTemplate(rows[0]) : null;
  }
  async list(tenantId: string | null): Promise<PromptTemplate[]> {
    const rows = await this.db
      .select()
      .from(promptTemplates)
      .where(ownOrShared(tenantId))
      .orderBy(asc(promptTemplates.createdAt), asc(promptTemplates.id));
    return rows.map(rowToTemplate);
  }
}

function ownOrShared(tenantId: string | null): ReturnType<typeof or> {
  return tenantId === null
    ? isNull(promptTemplates.tenantId)
    : or(eq(promptTemplates.tenantId, tenantId), isNull(promptTemplates.tenantId));
}

function rowToTemplate(r: InferSelectModel<typeof promptTemplates>): PromptTemplate {
  return {
    id: r.id,
    tenantId: r.tenantId,
    name: r.name,
    category: r.category as PromptTemplate['category'],
    description: r.description,
    createdAt: r.createdAt,
    ...optional('updatedAt', r.updatedAt),
  };
}

class PostgresPromptVersionRepo implements PromptVersionRepository {
  constructor(private readonly db: Db) {}
  async create(v: PromptVersion): Promise<PromptVersion> {
    await this.db.insert(promptVersions).values(versionToRow(v));
    return v;
  }
  async findById(id: string): Promise<PromptVersion | null> {
    const rows = await this.db.select().from(promptVersions).where(eq(promptVersions.id, id));
    return rows[0] ? rowToVersion(rows[0]) : null;
  }
  async listByTemplate(templateId: string): Promise<PromptVersion[]> {
    const rows = await this.db
      .select()
      .from(promptVersions)
      .where(eq(promptVersions.templateId, templateId))
      .orderBy(asc(promptVersions.createdAt), asc(promptVersions.id));
    return rows.map(rowToVersion);
  }
  async findActive(templateId: string): Promise<PromptVersion | null> {
    const rows = await this.db
      .select()
      .from(promptVersions)
      .where(and(eq(promptVersions.templateId, templateId), eq(promptVersions.status, 'active')))
      .limit(1);
    return rows[0] ? rowToVersion(rows[0]) : null;
  }
  async update(v: PromptVersion): Promise<PromptVersion> {
    const row = versionToRow(v);
    await this.db
      .insert(promptVersions)
      .values(row)
      .onConflictDoUpdate({ target: promptVersions.id, set: row });
    return v;
  }
}

function versionToRow(v: PromptVersion): typeof promptVersions.$inferInsert {
  return {
    id: v.id,
    templateId: v.templateId,
    version: v.version,
    status: v.status,
    systemPrompt: v.systemPrompt ?? null,
    userTemplate: v.userTemplate,
    variableSchema: v.variableSchema,
    outputSchema: v.outputSchema ?? null,
    testCases: v.testCases,
    hash: v.hash,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt ?? null,
  };
}

function rowToVersion(r: InferSelectModel<typeof promptVersions>): PromptVersion {
  return {
    id: r.id,
    templateId: r.templateId,
    version: r.version,
    status: r.status as PromptVersion['status'],
    ...optional('systemPrompt', r.systemPrompt),
    userTemplate: r.userTemplate,
    variableSchema: r.variableSchema,
    ...optional('outputSchema', r.outputSchema),
    testCases: r.testCases as PromptVersion['testCases'],
    hash: r.hash,
    createdAt: r.createdAt,
    ...optional('updatedAt', r.updatedAt),
  };
}

// ---------- Optimization proposals ----------

class PostgresOptimizationProposalRepo implements OptimizationProposalRepository {
  constructor(private readonly db: Db) {}
  async create(p: OptimizationProposal): Promise<OptimizationProposal> {
    await this.db.insert(optimizationProposals).values(proposalToRow(p));
    return p;
  }
  async findById(id: string): Promise<OptimizationProposal | null> {
    const rows = await this.db
      .select()
      .from(optimizationProposals)
      .where(eq(optimizationProposals.id, id));
    return rows[0] ? rowToProposal(rows[0]) : null;
  }
  async listByPersona(personaId: string): Promise<OptimizationProposal[]> {
    const rows = await this.db
      .select()
      .from(optimizationProposals)
      .where(eq(optimizationProposals.personaId, personaId))
      .orderBy(asc(optimizationProposals.createdAt), asc(optimizationProposals.id));
    return rows.map(rowToProposal);
  }
  async update(p: OptimizationProposal): Promise<OptimizationProposal> {
    const row = proposalToRow(p);
    await this.db
      .insert(optimizationProposals)
      .values(row)
      .onConflictDoUpdate({ target: optimizationProposals.id, set: row });
    return p;
  }
}

function proposalToRow(p: OptimizationProposal): typeof optimizationProposals.$inferInsert {
  return {
    id: p.id,
    tenantId: p.tenantId,
    personaId: p.personaId,
    templateName: p.templateName,
    rationale: p.rationale,
    proposedChanges: p.proposedChanges,
    status: p.status,
    evidencePostIds: p.evidencePostIds,
    score: p.score,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt ?? null,
  };
}

function rowToProposal(r: InferSelectModel<typeof optimizationProposals>): OptimizationProposal {
  return {
    id: r.id,
    tenantId: r.tenantId,
    personaId: r.personaId,
    templateName: r.templateName,
    rationale: r.rationale,
    proposedChanges: r.proposedChanges,
    status: r.status as OptimizationProposal['status'],
    evidencePostIds: r.evidencePostIds,
    score: r.score,
    createdAt: r.createdAt,
    ...optional('updatedAt', r.updatedAt),
  };
}

// ---------- Model calls ----------

class PostgresModelCallRepo implements ModelCallRepository {
  constructor(private readonly db: Db) {}
  async append(c: ModelCall): Promise<ModelCall> {
    await this.db.insert(modelCalls).values({
      id: c.id,
      tenantId: c.tenantId,
      personaId: c.personaId ?? null,
      pipelineRunId: c.pipelineRunId ?? null,
      capability: c.capability,
      vendor: c.vendor,
      model: c.model ?? null,
      method: c.method,
      input: c.input ?? null,
      output: c.output ?? null,
      telemetry: c.telemetry ?? null,
      latencyMs: Math.round(c.latencyMs),
      error: c.error ?? null,
      promptTemplateId: c.prompt?.templateId ?? null,
      promptVersion: c.prompt?.version ?? null,
      promptHash: c.prompt?.hash ?? null,
      createdAt: c.createdAt,
    });
    return c;
  }
  async listByPipelineRun(runId: string): Promise<ModelCall[]> {
    const rows = await this.db
      .select()
      .from(modelCalls)
      .where(eq(modelCalls.pipelineRunId, runId))
      .orderBy(asc(modelCalls.seq));
    return rows.map(rowToModelCall);
  }
  async listByTenant(tenantId: string, query?: PageQuery): Promise<Page<ModelCall>> {
    const rows = await this.db
      .select()
      .from(modelCalls)
      .where(eq(modelCalls.tenantId, tenantId))
      .orderBy(desc(modelCalls.seq));
    return paginate(rows.map(rowToModelCall), query);
  }
}

function rowToModelCall(r: InferSelectModel<typeof modelCalls>): ModelCall {
  return {
    id: r.id,
    tenantId: r.tenantId as ModelCall['tenantId'],
    ...optional('personaId', r.personaId as NonNullable<ModelCall['personaId']> | null),
    ...optional('pipelineRunId', r.pipelineRunId as NonNullable<ModelCall['pipelineRunId']> | null),
    capability: r.capability as ModelCall['capability'],
    vendor: r.vendor,
    ...optional('model', r.model),
    method: r.method,
    ...(r.input !== null && { input: r.input }),
    ...(r.output !== null && { output: r.output }),
    ...optional('telemetry', r.telemetry),
    latencyMs: r.latencyMs,
    ...optional('error', r.error),
    ...(r.promptTemplateId !== null &&
      r.promptVersion !== null &&
      r.promptHash !== null && {
        prompt: { templateId: r.promptTemplateId, version: r.promptVersion, hash: r.promptHash },
      }),
    createdAt: r.createdAt,
  };
}

// ---------- Agent runs and their trace ----------

class PostgresAgentRunRepo implements AgentRunRepository {
  constructor(private readonly db: Db) {}
  async create(run: AgentRun): Promise<AgentRun> {
    await this.db.insert(agentRuns).values(agentRunToRow(run));
    return run;
  }
  async findById(tenantId: string, id: string): Promise<AgentRun | null> {
    const rows = await this.db
      .select()
      .from(agentRuns)
      .where(and(eq(agentRuns.id, id), eq(agentRuns.tenantId, tenantId)));
    return rows[0] ? rowToAgentRun(rows[0]) : null;
  }
  async listByTenant(tenantId: string, query?: PageQuery): Promise<Page<AgentRun>> {
    const rows = await this.db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.tenantId, tenantId))
      .orderBy(desc(agentRuns.seq));
    return paginate(rows.map(rowToAgentRun), query);
  }
  async listRunning(): Promise<AgentRun[]> {
    const rows = await this.db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.status, 'running'))
      .orderBy(asc(agentRuns.seq));
    return rows.map(rowToAgentRun);
  }
  async update(run: AgentRun): Promise<AgentRun> {
    const rows = await this.db
      .update(agentRuns)
      .set(agentRunToRow(run))
      .where(eq(agentRuns.id, run.id))
      .returning({ id: agentRuns.id });
    mustExist(rows, 'agent run');
    return run;
  }
}

function agentRunToRow(run: AgentRun): typeof agentRuns.$inferInsert {
  return {
    id: run.id,
    tenantId: run.tenantId,
    goal: run.goal,
    status: run.status,
    level: run.level,
    limits: { ...run.limits },
    stepsUsed: run.stepsUsed,
    costUsd: run.costUSD,
    inputTokens: run.inputTokens,
    outputTokens: run.outputTokens,
    vendor: run.vendor ?? null,
    model: run.model ?? null,
    result: run.result ?? null,
    stopDetail: run.stopDetail ?? null,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt ?? null,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt ?? null,
  };
}

function rowToAgentRun(r: InferSelectModel<typeof agentRuns>): AgentRun {
  return {
    id: r.id,
    tenantId: r.tenantId,
    goal: r.goal,
    status: r.status as AgentRun['status'],
    level: r.level,
    limits: r.limits as unknown as AgentRun['limits'],
    stepsUsed: r.stepsUsed,
    costUSD: r.costUsd,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    ...optional('vendor', r.vendor),
    ...optional('model', r.model),
    ...optional('result', r.result),
    ...optional('stopDetail', r.stopDetail),
    startedAt: r.startedAt,
    ...optional('finishedAt', r.finishedAt),
    createdAt: r.createdAt,
    ...optional('updatedAt', r.updatedAt),
  };
}

class PostgresAgentStepRepo implements AgentStepRepository {
  constructor(private readonly db: Db) {}
  async append(step: AgentStep): Promise<AgentStep> {
    const { id, runId, index, type, latencyMs, createdAt, ...data } = step;
    await this.db.insert(agentSteps).values({
      id,
      runId,
      index,
      type,
      data,
      latencyMs: Math.round(latencyMs),
      createdAt,
    });
    return step;
  }
  async listByRun(runId: string): Promise<AgentStep[]> {
    const rows = await this.db
      .select()
      .from(agentSteps)
      .where(eq(agentSteps.runId, runId))
      .orderBy(asc(agentSteps.index));
    return rows.map(
      (r) =>
        ({
          ...r.data,
          id: r.id,
          runId: r.runId,
          index: r.index,
          type: r.type,
          latencyMs: r.latencyMs,
          createdAt: r.createdAt,
        }) as AgentStep,
    );
  }
}

// ---------- Bundle ----------

export interface PostgresRecordRepos {
  personaVersions: PersonaVersionRepository;
  reviewTasks: ReviewTaskRepository;
  complianceChecks: ComplianceCheckRepository;
  publishingAccounts: PublishingAccountRepository;
  publishingSchedules: PublishingScheduleRepository;
  publishedPosts: PublishedPostRepository;
  analyticsSnapshots: AnalyticsSnapshotRepository;
  costLedger: CostLedger;
  experiments: ExperimentRepository;
  experimentVariants: ExperimentVariantRepository;
  vendorProviders: VendorProviderRepository;
  vendorCredentials: VendorCredentialRepository;
  auditLog: AuditLogRepository;
  promptTemplates: PromptTemplateRepository;
  promptVersions: PromptVersionRepository;
  optimizationProposals: OptimizationProposalRepository;
  modelCalls: ModelCallRepository;
  agentRuns: AgentRunRepository;
  agentSteps: AgentStepRepository;
}

export function createPostgresRecordRepos(db: Db): PostgresRecordRepos {
  return {
    personaVersions: new PostgresPersonaVersionRepo(db),
    reviewTasks: new PostgresReviewTaskRepo(db),
    complianceChecks: new PostgresComplianceRepo(db),
    publishingAccounts: new PostgresPublishingAccountRepo(db),
    publishingSchedules: new PostgresPublishingScheduleRepo(db),
    publishedPosts: new PostgresPublishedPostRepo(db),
    analyticsSnapshots: new PostgresAnalyticsSnapshotRepo(db),
    costLedger: new PostgresCostLedger(db),
    experiments: new PostgresExperimentRepo(db),
    experimentVariants: new PostgresExperimentVariantRepo(db),
    vendorProviders: new PostgresVendorProviderRepo(db),
    vendorCredentials: new PostgresVendorCredentialRepo(db),
    auditLog: new PostgresAuditLogRepo(db),
    promptTemplates: new PostgresPromptTemplateRepo(db),
    promptVersions: new PostgresPromptVersionRepo(db),
    optimizationProposals: new PostgresOptimizationProposalRepo(db),
    modelCalls: new PostgresModelCallRepo(db),
    agentRuns: new PostgresAgentRunRepo(db),
    agentSteps: new PostgresAgentStepRepo(db),
  };
}
