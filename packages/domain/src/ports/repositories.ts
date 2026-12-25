import type { AgentRun, AgentStep } from '../agent/index.js';
import type { AnalyticsSnapshot } from '../analytics/index.js';
import type { Asset } from '../asset/index.js';
import type { AuditLogEntry } from '../audit/index.js';
import type { ContentIdea, Script } from '../content/index.js';
import type { CostRecord } from '../cost/index.js';
import type { ModelCall } from '../model-call/index.js';
import type { Experiment, ExperimentVariant } from '../experiment/index.js';
import type { Persona, PersonaVersion, VisualIdentity, VoiceProfile } from '../persona/index.js';
import type {
  OptimizationProposal,
  PromptTemplate,
  PromptVersion,
} from '../prompt/index.js';
import type {
  PublishedPost,
  PublishingAccount,
  PublishingSchedule,
} from '../publishing/index.js';
import type { RenderJob } from '../render-job/index.js';
import type { ComplianceCheck, ReviewTask } from '../review/index.js';
import type {
  AnalyticsSnapshotId,
  AssetId,
  ContentIdeaId,
  PersonaId,
  PersonaVersionId,
  PipelineRunId,
  PublishedPostId,
  PublishingAccountId,
  PublishingScheduleId,
  RenderJobId,
  ReviewTaskId,
  ScriptId,
  TenantId,
} from '../shared/index.js';
import type { Tenant } from '../tenant/index.js';
import type {
  VendorCredentialReference,
  VendorProvider,
} from '../vendor-provider/index.js';

export interface Page<T> {
  items: T[];
  nextCursor?: string;
}

export interface PageQuery {
  cursor?: string;
  limit?: number;
}

export interface TenantRepository {
  create(tenant: Tenant): Promise<Tenant>;
  findById(id: TenantId): Promise<Tenant | null>;
  findByName(name: string): Promise<Tenant | null>;
  list(): Promise<Tenant[]>;
}

export interface PersonaRepository {
  create(persona: Persona): Promise<Persona>;
  findById(tenantId: TenantId, id: PersonaId): Promise<Persona | null>;
  findByHandle(tenantId: TenantId, handle: string): Promise<Persona | null>;
  list(tenantId: TenantId, query?: PageQuery): Promise<Page<Persona>>;
  update(persona: Persona): Promise<Persona>;
}

export interface PersonaVersionRepository {
  create(version: PersonaVersion): Promise<PersonaVersion>;
  findById(id: PersonaVersionId): Promise<PersonaVersion | null>;
  listByPersona(personaId: PersonaId): Promise<PersonaVersion[]>;
}

export interface VisualIdentityRepository {
  create(identity: VisualIdentity): Promise<VisualIdentity>;
  findById(id: string): Promise<VisualIdentity | null>;
  findByPersona(personaId: PersonaId): Promise<VisualIdentity | null>;
  update(identity: VisualIdentity): Promise<VisualIdentity>;
}

export interface VoiceProfileRepository {
  create(profile: VoiceProfile): Promise<VoiceProfile>;
  findById(id: string): Promise<VoiceProfile | null>;
  findByPersona(personaId: PersonaId): Promise<VoiceProfile | null>;
  update(profile: VoiceProfile): Promise<VoiceProfile>;
}

export interface ContentIdeaRepository {
  create(idea: ContentIdea): Promise<ContentIdea>;
  findById(id: ContentIdeaId): Promise<ContentIdea | null>;
  listByPersona(personaId: PersonaId, query?: PageQuery): Promise<Page<ContentIdea>>;
  update(idea: ContentIdea): Promise<ContentIdea>;
}

export interface ScriptRepository {
  create(script: Script): Promise<Script>;
  findById(id: ScriptId): Promise<Script | null>;
  listByIdea(ideaId: ContentIdeaId): Promise<Script[]>;
  listByPersona(personaId: PersonaId, query?: PageQuery): Promise<Page<Script>>;
  update(script: Script): Promise<Script>;
}

export interface AssetRepository {
  create(asset: Asset): Promise<Asset>;
  findById(id: AssetId): Promise<Asset | null>;
  findByDeterministicKey(storagePath: string): Promise<Asset | null>;
  listByPipelineRun(runId: PipelineRunId): Promise<Asset[]>;
  update(asset: Asset): Promise<Asset>;
}

export interface RenderJobRepository {
  create(job: RenderJob): Promise<RenderJob>;
  findById(id: RenderJobId): Promise<RenderJob | null>;
  listByPipelineRun(runId: PipelineRunId): Promise<RenderJob[]>;
  update(job: RenderJob): Promise<RenderJob>;
}

export interface ReviewTaskRepository {
  create(task: ReviewTask): Promise<ReviewTask>;
  findById(id: ReviewTaskId): Promise<ReviewTask | null>;
  listPending(query?: PageQuery): Promise<Page<ReviewTask>>;
  listByAsset(assetId: AssetId): Promise<ReviewTask[]>;
  update(task: ReviewTask): Promise<ReviewTask>;
}

export interface ComplianceCheckRepository {
  create(check: ComplianceCheck): Promise<ComplianceCheck>;
  listByAsset(assetId: AssetId): Promise<ComplianceCheck[]>;
}

export interface PublishingAccountRepository {
  create(account: PublishingAccount): Promise<PublishingAccount>;
  findById(id: PublishingAccountId): Promise<PublishingAccount | null>;
  listByPersona(personaId: PersonaId): Promise<PublishingAccount[]>;
  listByTenant(tenantId: TenantId): Promise<PublishingAccount[]>;
  update(account: PublishingAccount): Promise<PublishingAccount>;
}

export interface PublishingScheduleRepository {
  create(schedule: PublishingSchedule): Promise<PublishingSchedule>;
  findById(id: PublishingScheduleId): Promise<PublishingSchedule | null>;
  listDue(now: Date, limit: number): Promise<PublishingSchedule[]>;
  listByTenant(tenantId: TenantId, query?: PageQuery): Promise<Page<PublishingSchedule>>;
  update(schedule: PublishingSchedule): Promise<PublishingSchedule>;
}

export interface PublishedPostRepository {
  create(post: PublishedPost): Promise<PublishedPost>;
  findById(id: PublishedPostId): Promise<PublishedPost | null>;
  findByPlatformId(platform: string, platformPostId: string): Promise<PublishedPost | null>;
  listByAccount(accountId: PublishingAccountId, query?: PageQuery): Promise<Page<PublishedPost>>;
}

export interface AnalyticsSnapshotRepository {
  create(snapshot: AnalyticsSnapshot): Promise<AnalyticsSnapshot>;
  findById(id: AnalyticsSnapshotId): Promise<AnalyticsSnapshot | null>;
  listByPost(postId: PublishedPostId): Promise<AnalyticsSnapshot[]>;
  /**
   * Returns true if a snapshot with the same (postId, capturedAt) already exists,
   * used to make ingest idempotent.
   */
  exists(postId: PublishedPostId, capturedAt: string): Promise<boolean>;
}

export interface CostLedger {
  record(entry: CostRecord): Promise<CostRecord>;
  sumByPersona(personaId: PersonaId, fromIso: string, toIso: string): Promise<number>;
  sumByTenant(tenantId: TenantId, fromIso: string, toIso: string): Promise<number>;
  sumByAsset(assetId: AssetId): Promise<number>;
  listByTenant(tenantId: TenantId, query?: PageQuery): Promise<Page<CostRecord>>;
}

export interface ExperimentRepository {
  create(experiment: Experiment): Promise<Experiment>;
  findById(id: string): Promise<Experiment | null>;
  listByTenant(tenantId: TenantId): Promise<Experiment[]>;
  update(experiment: Experiment): Promise<Experiment>;
}

export interface ExperimentVariantRepository {
  create(variant: ExperimentVariant): Promise<ExperimentVariant>;
  listByExperiment(experimentId: string): Promise<ExperimentVariant[]>;
}

export interface VendorProviderRepository {
  create(vp: VendorProvider): Promise<VendorProvider>;
  findById(id: string): Promise<VendorProvider | null>;
  list(tenantId: TenantId | null): Promise<VendorProvider[]>;
  update(vp: VendorProvider): Promise<VendorProvider>;
}

export interface VendorCredentialRepository {
  create(ref: VendorCredentialReference): Promise<VendorCredentialReference>;
  findByProvider(vendorProviderId: string): Promise<VendorCredentialReference[]>;
}

export interface AuditLogRepository {
  append(entry: AuditLogEntry): Promise<AuditLogEntry>;
  listByTenant(tenantId: TenantId, query?: PageQuery): Promise<Page<AuditLogEntry>>;
  listBySubject(subjectType: string, subjectId: string): Promise<AuditLogEntry[]>;
}

export interface AgentRunRepository {
  create(run: AgentRun): Promise<AgentRun>;
  findById(tenantId: TenantId, id: string): Promise<AgentRun | null>;
  /** The runs of a tenant, the most recent first. */
  listByTenant(tenantId: TenantId, query?: PageQuery): Promise<Page<AgentRun>>;
  /** Every run still marked as running, of any tenant. */
  listRunning(): Promise<AgentRun[]>;
  update(run: AgentRun): Promise<AgentRun>;
}

/** Append-only: a step is written once and never changed. */
export interface AgentStepRepository {
  append(step: AgentStep): Promise<AgentStep>;
  /** The trace of a run, in order. */
  listByRun(runId: string): Promise<AgentStep[]>;
}

/** Append-only: a call is written once and never changed. */
export interface ModelCallRepository {
  append(call: ModelCall): Promise<ModelCall>;
  /** The calls of one run, in the order they were made. */
  listByPipelineRun(runId: PipelineRunId): Promise<ModelCall[]>;
  /** The calls of a tenant, the most recent first. */
  listByTenant(tenantId: TenantId, query?: PageQuery): Promise<Page<ModelCall>>;
}

export interface PromptTemplateRepository {
  create(template: PromptTemplate): Promise<PromptTemplate>;
  findById(id: string): Promise<PromptTemplate | null>;
  findByName(tenantId: TenantId | null, name: string): Promise<PromptTemplate | null>;
  list(tenantId: TenantId | null): Promise<PromptTemplate[]>;
}

export interface PromptVersionRepository {
  create(version: PromptVersion): Promise<PromptVersion>;
  findById(id: string): Promise<PromptVersion | null>;
  listByTemplate(templateId: string): Promise<PromptVersion[]>;
  findActive(templateId: string): Promise<PromptVersion | null>;
  update(version: PromptVersion): Promise<PromptVersion>;
}

export interface OptimizationProposalRepository {
  create(proposal: OptimizationProposal): Promise<OptimizationProposal>;
  findById(id: string): Promise<OptimizationProposal | null>;
  listByPersona(personaId: PersonaId): Promise<OptimizationProposal[]>;
  update(proposal: OptimizationProposal): Promise<OptimizationProposal>;
}
