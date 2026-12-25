import type {
  AgentRun,
  AgentRunRepository,
  AgentStep,
  AgentStepRepository,
  AnalyticsSnapshot,
  AnalyticsSnapshotRepository,
  Asset,
  AssetRepository,
  AuditLogEntry,
  AuditLogRepository,
  ComplianceCheck,
  ComplianceCheckRepository,
  ContentIdea,
  ContentIdeaRepository,
  ModelCall,
  ModelCallRepository,
  CostLedger,
  CostRecord,
  Experiment,
  ExperimentRepository,
  ExperimentVariant,
  ExperimentVariantRepository,
  OptimizationProposal,
  OptimizationProposalRepository,
  Page,
  PageQuery,
  Persona,
  PersonaRepository,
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
  RenderJob,
  RenderJobRepository,
  ReviewTask,
  ReviewTaskRepository,
  Script,
  ScriptRepository,
  Tenant,
  TenantRepository,
  VendorCredentialReference,
  VendorCredentialRepository,
  VendorProvider,
  VendorProviderRepository,
  VisualIdentity,
  VisualIdentityRepository,
  VoiceProfile,
  VoiceProfileRepository,
} from '@aivg/domain';
import { paginate } from '../pagination.js';

class Map2<K1, K2, V> {
  private readonly inner = new Map<string, V>();
  private static key<K1, K2>(a: K1, b: K2): string {
    return `${String(a)}::${String(b)}`;
  }
  set(a: K1, b: K2, v: V): void {
    this.inner.set(Map2.key(a, b), v);
  }
  get(a: K1, b: K2): V | undefined {
    return this.inner.get(Map2.key(a, b));
  }
  has(a: K1, b: K2): boolean {
    return this.inner.has(Map2.key(a, b));
  }
}

class InMemoryTenantRepo implements TenantRepository {
  private readonly byId = new Map<string, Tenant>();
  async create(t: Tenant): Promise<Tenant> {
    this.byId.set(t.id, t);
    return t;
  }
  async findById(id: string): Promise<Tenant | null> {
    return this.byId.get(id) ?? null;
  }
  async findByName(name: string): Promise<Tenant | null> {
    for (const t of this.byId.values()) if (t.name === name) return t;
    return null;
  }
  async list(): Promise<Tenant[]> {
    return [...this.byId.values()];
  }
}

class InMemoryPersonaRepo implements PersonaRepository {
  private readonly byId = new Map2<string, string, Persona>();
  private readonly byHandle = new Map2<string, string, Persona>();
  async create(p: Persona): Promise<Persona> {
    this.byId.set(p.tenantId, p.id, p);
    this.byHandle.set(p.tenantId, p.handle, p);
    return p;
  }
  async findById(tenantId: string, id: string): Promise<Persona | null> {
    return this.byId.get(tenantId, id) ?? null;
  }
  async findByHandle(tenantId: string, handle: string): Promise<Persona | null> {
    return this.byHandle.get(tenantId, handle) ?? null;
  }
  async list(tenantId: string, query?: PageQuery): Promise<Page<Persona>> {
    const items: Persona[] = [];
    // Map2 doesn't expose iteration; track in a separate list per tenant.
    for (const persona of this.all()) if (persona.tenantId === tenantId) items.push(persona);
    return paginate(items, query);
  }
  async update(p: Persona): Promise<Persona> {
    if (!this.byId.has(p.tenantId, p.id)) throw new Error('persona not found');
    this.byId.set(p.tenantId, p.id, p);
    this.byHandle.set(p.tenantId, p.handle, p);
    return p;
  }
  private all(): Persona[] {
    // Iterate via a private cache because Map2 hides its inner map.
    const out: Persona[] = [];
    for (const p of (this.byId as unknown as { inner: Map<string, Persona> }).inner.values()) {
      out.push(p);
    }
    return out;
  }
}

class InMemoryPersonaVersionRepo implements PersonaVersionRepository {
  private readonly byId = new Map<string, PersonaVersion>();
  async create(v: PersonaVersion): Promise<PersonaVersion> {
    this.byId.set(v.id, v);
    return v;
  }
  async findById(id: string): Promise<PersonaVersion | null> {
    return this.byId.get(id) ?? null;
  }
  async listByPersona(personaId: string): Promise<PersonaVersion[]> {
    return [...this.byId.values()]
      .filter((v) => v.personaId === personaId)
      .sort((a, b) => a.version - b.version);
  }
}

class InMemoryVisualIdentityRepo implements VisualIdentityRepository {
  private readonly byId = new Map<string, VisualIdentity>();
  private readonly byPersona = new Map<string, string>();
  async create(v: VisualIdentity): Promise<VisualIdentity> {
    this.byId.set(v.id, v);
    this.byPersona.set(v.personaId, v.id);
    return v;
  }
  async findById(id: string): Promise<VisualIdentity | null> {
    return this.byId.get(id) ?? null;
  }
  async findByPersona(personaId: string): Promise<VisualIdentity | null> {
    const id = this.byPersona.get(personaId);
    return id ? (this.byId.get(id) ?? null) : null;
  }
  async update(v: VisualIdentity): Promise<VisualIdentity> {
    this.byId.set(v.id, v);
    this.byPersona.set(v.personaId, v.id);
    return v;
  }
}

class InMemoryVoiceProfileRepo implements VoiceProfileRepository {
  private readonly byId = new Map<string, VoiceProfile>();
  private readonly byPersona = new Map<string, string>();
  async create(v: VoiceProfile): Promise<VoiceProfile> {
    this.byId.set(v.id, v);
    this.byPersona.set(v.personaId, v.id);
    return v;
  }
  async findById(id: string): Promise<VoiceProfile | null> {
    return this.byId.get(id) ?? null;
  }
  async findByPersona(personaId: string): Promise<VoiceProfile | null> {
    const id = this.byPersona.get(personaId);
    return id ? (this.byId.get(id) ?? null) : null;
  }
  async update(v: VoiceProfile): Promise<VoiceProfile> {
    this.byId.set(v.id, v);
    this.byPersona.set(v.personaId, v.id);
    return v;
  }
}

class InMemoryContentIdeaRepo implements ContentIdeaRepository {
  private readonly byId = new Map<string, ContentIdea>();
  async create(i: ContentIdea): Promise<ContentIdea> {
    this.byId.set(i.id, i);
    return i;
  }
  async findById(id: string): Promise<ContentIdea | null> {
    return this.byId.get(id) ?? null;
  }
  async listByPersona(personaId: string, query?: PageQuery): Promise<Page<ContentIdea>> {
    const items = [...this.byId.values()].filter((i) => i.personaId === personaId);
    return paginate(items, query);
  }
  async update(i: ContentIdea): Promise<ContentIdea> {
    if (!this.byId.has(i.id)) throw new Error('idea not found');
    this.byId.set(i.id, i);
    return i;
  }
}

class InMemoryScriptRepo implements ScriptRepository {
  private readonly byId = new Map<string, Script>();
  async create(s: Script): Promise<Script> {
    this.byId.set(s.id, s);
    return s;
  }
  async findById(id: string): Promise<Script | null> {
    return this.byId.get(id) ?? null;
  }
  async listByIdea(ideaId: string): Promise<Script[]> {
    return [...this.byId.values()].filter((s) => s.ideaId === ideaId);
  }
  async listByPersona(personaId: string, query?: PageQuery): Promise<Page<Script>> {
    return paginate([...this.byId.values()].filter((s) => s.personaId === personaId), query);
  }
  async update(s: Script): Promise<Script> {
    if (!this.byId.has(s.id)) throw new Error('script not found');
    this.byId.set(s.id, s);
    return s;
  }
}

class InMemoryAssetRepo implements AssetRepository {
  private readonly byId = new Map<string, Asset>();
  async create(a: Asset): Promise<Asset> {
    this.byId.set(a.id, a);
    return a;
  }
  async findById(id: string): Promise<Asset | null> {
    return this.byId.get(id) ?? null;
  }
  async findByDeterministicKey(storagePath: string): Promise<Asset | null> {
    for (const a of this.byId.values()) if (a.storagePath === storagePath) return a;
    return null;
  }
  async listByPipelineRun(runId: string): Promise<Asset[]> {
    return [...this.byId.values()].filter((a) => a.pipelineRunId === runId);
  }
  async update(a: Asset): Promise<Asset> {
    if (!this.byId.has(a.id)) throw new Error('asset not found');
    this.byId.set(a.id, a);
    return a;
  }
}

class InMemoryRenderJobRepo implements RenderJobRepository {
  private readonly byId = new Map<string, RenderJob>();
  async create(j: RenderJob): Promise<RenderJob> {
    this.byId.set(j.id, j);
    return j;
  }
  async findById(id: string): Promise<RenderJob | null> {
    return this.byId.get(id) ?? null;
  }
  async listByPipelineRun(runId: string): Promise<RenderJob[]> {
    return [...this.byId.values()].filter((j) => j.pipelineRunId === runId);
  }
  async update(j: RenderJob): Promise<RenderJob> {
    if (!this.byId.has(j.id)) throw new Error('render job not found');
    this.byId.set(j.id, j);
    return j;
  }
}

class InMemoryReviewTaskRepo implements ReviewTaskRepository {
  private readonly byId = new Map<string, ReviewTask>();
  async create(t: ReviewTask): Promise<ReviewTask> {
    this.byId.set(t.id, t);
    return t;
  }
  async findById(id: string): Promise<ReviewTask | null> {
    return this.byId.get(id) ?? null;
  }
  async listPending(query?: PageQuery): Promise<Page<ReviewTask>> {
    return paginate([...this.byId.values()].filter((t) => t.status === 'pending'), query);
  }
  async listByAsset(assetId: string): Promise<ReviewTask[]> {
    return [...this.byId.values()].filter((t) => t.assetId === assetId);
  }
  async update(t: ReviewTask): Promise<ReviewTask> {
    if (!this.byId.has(t.id)) throw new Error('review task not found');
    this.byId.set(t.id, t);
    return t;
  }
}

class InMemoryComplianceRepo implements ComplianceCheckRepository {
  private readonly all: ComplianceCheck[] = [];
  async create(c: ComplianceCheck): Promise<ComplianceCheck> {
    this.all.push(c);
    return c;
  }
  async listByAsset(assetId: string): Promise<ComplianceCheck[]> {
    return this.all.filter((c) => c.assetId === assetId);
  }
}

class InMemoryPublishingAccountRepo implements PublishingAccountRepository {
  private readonly byId = new Map<string, PublishingAccount>();
  async create(a: PublishingAccount): Promise<PublishingAccount> {
    this.byId.set(a.id, a);
    return a;
  }
  async findById(id: string): Promise<PublishingAccount | null> {
    return this.byId.get(id) ?? null;
  }
  async listByPersona(personaId: string): Promise<PublishingAccount[]> {
    return [...this.byId.values()].filter((a) => a.personaId === personaId);
  }
  async listByTenant(tenantId: string): Promise<PublishingAccount[]> {
    return [...this.byId.values()].filter((a) => a.tenantId === tenantId);
  }
  async update(a: PublishingAccount): Promise<PublishingAccount> {
    this.byId.set(a.id, a);
    return a;
  }
}

class InMemoryPublishingScheduleRepo implements PublishingScheduleRepository {
  private readonly byId = new Map<string, PublishingSchedule>();
  constructor(private readonly accounts: PublishingAccountRepository) {}
  async create(s: PublishingSchedule): Promise<PublishingSchedule> {
    this.byId.set(s.id, s);
    return s;
  }
  async findById(id: string): Promise<PublishingSchedule | null> {
    return this.byId.get(id) ?? null;
  }
  async listDue(now: Date, limit: number): Promise<PublishingSchedule[]> {
    return [...this.byId.values()]
      .filter((s) => s.status === 'pending' && new Date(s.scheduledFor) <= now)
      .slice(0, limit);
  }
  async listByTenant(tenantId: string, query?: PageQuery): Promise<Page<PublishingSchedule>> {
    const ids = (await this.accounts.listByTenant(tenantId)).map((a) => a.id);
    const items = [...this.byId.values()].filter((s) => ids.includes(s.accountId));
    return paginate(items, query);
  }
  async update(s: PublishingSchedule): Promise<PublishingSchedule> {
    this.byId.set(s.id, s);
    return s;
  }
}

class InMemoryPublishedPostRepo implements PublishedPostRepository {
  private readonly byId = new Map<string, PublishedPost>();
  constructor(private readonly schedules: PublishingScheduleRepository) {}
  async create(p: PublishedPost): Promise<PublishedPost> {
    this.byId.set(p.id, p);
    return p;
  }
  async findById(id: string): Promise<PublishedPost | null> {
    return this.byId.get(id) ?? null;
  }
  async findByPlatformId(platform: string, platformPostId: string): Promise<PublishedPost | null> {
    for (const p of this.byId.values()) {
      if (p.platform === platform && p.platformPostId === platformPostId) return p;
    }
    return null;
  }
  async listByAccount(accountId: string, query?: PageQuery): Promise<Page<PublishedPost>> {
    const items: PublishedPost[] = [];
    for (const post of this.byId.values()) {
      const sched = await this.schedules.findById(post.scheduleId);
      if (sched?.accountId === accountId) items.push(post);
    }
    return paginate(items, query);
  }
}

class InMemoryAnalyticsSnapshotRepo implements AnalyticsSnapshotRepository {
  private readonly byId = new Map<string, AnalyticsSnapshot>();
  async create(s: AnalyticsSnapshot): Promise<AnalyticsSnapshot> {
    this.byId.set(s.id, s);
    return s;
  }
  async findById(id: string): Promise<AnalyticsSnapshot | null> {
    return this.byId.get(id) ?? null;
  }
  async listByPost(postId: string): Promise<AnalyticsSnapshot[]> {
    return [...this.byId.values()].filter((s) => s.postId === postId);
  }
  async exists(postId: string, capturedAt: string): Promise<boolean> {
    for (const s of this.byId.values()) {
      if (s.postId === postId && s.capturedAt === capturedAt) return true;
    }
    return false;
  }
}

class InMemoryCostLedger implements CostLedger {
  private readonly entries: CostRecord[] = [];
  async record(entry: CostRecord): Promise<CostRecord> {
    this.entries.push(entry);
    return entry;
  }
  async sumByPersona(personaId: string, fromIso: string, toIso: string): Promise<number> {
    return this.entries
      .filter(
        (e) =>
          e.personaId === personaId && e.createdAt >= fromIso && e.createdAt <= toIso,
      )
      .reduce((s, e) => s + e.costUSD, 0);
  }
  async sumByTenant(tenantId: string, fromIso: string, toIso: string): Promise<number> {
    return this.entries
      .filter(
        (e) =>
          e.tenantId === tenantId && e.createdAt >= fromIso && e.createdAt <= toIso,
      )
      .reduce((s, e) => s + e.costUSD, 0);
  }
  async sumByAsset(assetId: string): Promise<number> {
    return this.entries
      .filter((e) => e.assetId === assetId)
      .reduce((s, e) => s + e.costUSD, 0);
  }
  async listByTenant(tenantId: string, query?: PageQuery): Promise<Page<CostRecord>> {
    return paginate(this.entries.filter((e) => e.tenantId === tenantId), query);
  }
}

class InMemoryExperimentRepo implements ExperimentRepository {
  private readonly byId = new Map<string, Experiment>();
  async create(e: Experiment): Promise<Experiment> {
    this.byId.set(e.id, e);
    return e;
  }
  async findById(id: string): Promise<Experiment | null> {
    return this.byId.get(id) ?? null;
  }
  async listByTenant(tenantId: string): Promise<Experiment[]> {
    return [...this.byId.values()].filter((e) => e.tenantId === tenantId);
  }
  async update(e: Experiment): Promise<Experiment> {
    this.byId.set(e.id, e);
    return e;
  }
}

class InMemoryExperimentVariantRepo implements ExperimentVariantRepository {
  private readonly byId = new Map<string, ExperimentVariant>();
  async create(v: ExperimentVariant): Promise<ExperimentVariant> {
    this.byId.set(v.id, v);
    return v;
  }
  async listByExperiment(experimentId: string): Promise<ExperimentVariant[]> {
    return [...this.byId.values()].filter((v) => v.experimentId === experimentId);
  }
}

class InMemoryVendorProviderRepo implements VendorProviderRepository {
  private readonly byId = new Map<string, VendorProvider>();
  async create(v: VendorProvider): Promise<VendorProvider> {
    this.byId.set(v.id, v);
    return v;
  }
  async findById(id: string): Promise<VendorProvider | null> {
    return this.byId.get(id) ?? null;
  }
  async list(tenantId: string | null): Promise<VendorProvider[]> {
    return [...this.byId.values()].filter((v) => v.tenantId === tenantId);
  }
  async update(v: VendorProvider): Promise<VendorProvider> {
    this.byId.set(v.id, v);
    return v;
  }
}

class InMemoryVendorCredentialRepo implements VendorCredentialRepository {
  private readonly byId = new Map<string, VendorCredentialReference>();
  async create(r: VendorCredentialReference): Promise<VendorCredentialReference> {
    this.byId.set(r.id, r);
    return r;
  }
  async findByProvider(vendorProviderId: string): Promise<VendorCredentialReference[]> {
    return [...this.byId.values()].filter((r) => r.vendorProviderId === vendorProviderId);
  }
}

class InMemoryAuditLogRepo implements AuditLogRepository {
  private readonly entries: AuditLogEntry[] = [];
  async append(e: AuditLogEntry): Promise<AuditLogEntry> {
    this.entries.push(e);
    return e;
  }
  async listByTenant(tenantId: string, query?: PageQuery): Promise<Page<AuditLogEntry>> {
    return paginate(this.entries.filter((e) => e.tenantId === tenantId), query);
  }
  async listBySubject(subjectType: string, subjectId: string): Promise<AuditLogEntry[]> {
    return this.entries.filter((e) => e.subjectType === subjectType && e.subjectId === subjectId);
  }
}

class InMemoryAgentRunRepo implements AgentRunRepository {
  private readonly runs: AgentRun[] = [];
  async create(run: AgentRun): Promise<AgentRun> {
    this.runs.push(run);
    return run;
  }
  async findById(tenantId: string, id: string): Promise<AgentRun | null> {
    return this.runs.find((r) => r.id === id && r.tenantId === tenantId) ?? null;
  }
  async listByTenant(tenantId: string, query?: PageQuery): Promise<Page<AgentRun>> {
    return paginate(this.runs.filter((r) => r.tenantId === tenantId).reverse(), query);
  }
  async listRunning(): Promise<AgentRun[]> {
    return this.runs.filter((r) => r.status === 'running');
  }
  async update(run: AgentRun): Promise<AgentRun> {
    const index = this.runs.findIndex((r) => r.id === run.id);
    if (index === -1) throw new Error('agent run not found');
    this.runs[index] = run;
    return run;
  }
}

class InMemoryAgentStepRepo implements AgentStepRepository {
  private readonly steps: AgentStep[] = [];
  async append(step: AgentStep): Promise<AgentStep> {
    this.steps.push(step);
    return step;
  }
  async listByRun(runId: string): Promise<AgentStep[]> {
    return this.steps.filter((s) => s.runId === runId).sort((a, b) => a.index - b.index);
  }
}

class InMemoryModelCallRepo implements ModelCallRepository {
  private readonly entries: ModelCall[] = [];
  async append(call: ModelCall): Promise<ModelCall> {
    this.entries.push(call);
    return call;
  }
  async listByPipelineRun(runId: string): Promise<ModelCall[]> {
    return this.entries.filter((c) => c.pipelineRunId === runId);
  }
  async listByTenant(tenantId: string, query?: PageQuery): Promise<Page<ModelCall>> {
    return paginate(this.entries.filter((c) => c.tenantId === tenantId).reverse(), query);
  }
}

class InMemoryPromptTemplateRepo implements PromptTemplateRepository {
  private readonly byId = new Map<string, PromptTemplate>();
  async create(t: PromptTemplate): Promise<PromptTemplate> {
    this.byId.set(t.id, t);
    return t;
  }
  async findById(id: string): Promise<PromptTemplate | null> {
    return this.byId.get(id) ?? null;
  }
  async findByName(tenantId: string | null, name: string): Promise<PromptTemplate | null> {
    for (const t of this.byId.values()) {
      if (t.name === name && (t.tenantId === tenantId || t.tenantId === null)) return t;
    }
    return null;
  }
  async list(tenantId: string | null): Promise<PromptTemplate[]> {
    return [...this.byId.values()].filter((t) => t.tenantId === tenantId || t.tenantId === null);
  }
}

class InMemoryPromptVersionRepo implements PromptVersionRepository {
  private readonly byId = new Map<string, PromptVersion>();
  async create(v: PromptVersion): Promise<PromptVersion> {
    this.byId.set(v.id, v);
    return v;
  }
  async findById(id: string): Promise<PromptVersion | null> {
    return this.byId.get(id) ?? null;
  }
  async listByTemplate(templateId: string): Promise<PromptVersion[]> {
    return [...this.byId.values()].filter((v) => v.templateId === templateId);
  }
  async findActive(templateId: string): Promise<PromptVersion | null> {
    for (const v of this.byId.values()) {
      if (v.templateId === templateId && v.status === 'active') return v;
    }
    return null;
  }
  async update(v: PromptVersion): Promise<PromptVersion> {
    this.byId.set(v.id, v);
    return v;
  }
}

class InMemoryOptimizationProposalRepo implements OptimizationProposalRepository {
  private readonly byId = new Map<string, OptimizationProposal>();
  async create(p: OptimizationProposal): Promise<OptimizationProposal> {
    this.byId.set(p.id, p);
    return p;
  }
  async findById(id: string): Promise<OptimizationProposal | null> {
    return this.byId.get(id) ?? null;
  }
  async listByPersona(personaId: string): Promise<OptimizationProposal[]> {
    return [...this.byId.values()].filter((p) => p.personaId === personaId);
  }
  async update(p: OptimizationProposal): Promise<OptimizationProposal> {
    this.byId.set(p.id, p);
    return p;
  }
}

export interface PersistenceBundle {
  agentRuns: AgentRunRepository;
  agentSteps: AgentStepRepository;
  modelCalls: ModelCallRepository;
  tenants: TenantRepository;
  personas: PersonaRepository;
  personaVersions: PersonaVersionRepository;
  visualIdentities: VisualIdentityRepository;
  voiceProfiles: VoiceProfileRepository;
  contentIdeas: ContentIdeaRepository;
  scripts: ScriptRepository;
  assets: AssetRepository;
  renderJobs: RenderJobRepository;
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
}

export function createInMemoryPersistence(): PersistenceBundle {
  const accounts = new InMemoryPublishingAccountRepo();
  const schedules = new InMemoryPublishingScheduleRepo(accounts);
  return {
    agentRuns: new InMemoryAgentRunRepo(),
    agentSteps: new InMemoryAgentStepRepo(),
    modelCalls: new InMemoryModelCallRepo(),
    tenants: new InMemoryTenantRepo(),
    personas: new InMemoryPersonaRepo(),
    personaVersions: new InMemoryPersonaVersionRepo(),
    visualIdentities: new InMemoryVisualIdentityRepo(),
    voiceProfiles: new InMemoryVoiceProfileRepo(),
    contentIdeas: new InMemoryContentIdeaRepo(),
    scripts: new InMemoryScriptRepo(),
    assets: new InMemoryAssetRepo(),
    renderJobs: new InMemoryRenderJobRepo(),
    reviewTasks: new InMemoryReviewTaskRepo(),
    complianceChecks: new InMemoryComplianceRepo(),
    publishingAccounts: accounts,
    publishingSchedules: schedules,
    publishedPosts: new InMemoryPublishedPostRepo(schedules),
    analyticsSnapshots: new InMemoryAnalyticsSnapshotRepo(),
    costLedger: new InMemoryCostLedger(),
    experiments: new InMemoryExperimentRepo(),
    experimentVariants: new InMemoryExperimentVariantRepo(),
    vendorProviders: new InMemoryVendorProviderRepo(),
    vendorCredentials: new InMemoryVendorCredentialRepo(),
    auditLog: new InMemoryAuditLogRepo(),
    promptTemplates: new InMemoryPromptTemplateRepo(),
    promptVersions: new InMemoryPromptVersionRepo(),
    optimizationProposals: new InMemoryOptimizationProposalRepo(),
  };
}
