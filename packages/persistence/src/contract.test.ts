import { randomUUID } from 'node:crypto';
import type {
  AgentRun,
  AgentStep,
  AnalyticsSnapshot,
  AuditLogEntry,
  ContentIdea,
  CostRecord,
  ImageAsset,
  ModelCall,
  Persona,
  PromptTemplate,
  PromptVersion,
  PublishedPost,
  PublishingAccount,
  PublishingSchedule,
  RenderJob,
  ReviewTask,
  Script,
  Tenant,
} from '@aivg/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInMemoryPersistence, type PersistenceBundle } from './in-memory/bundle.js';
import { createPostgresPersistence } from './postgres/bundle.js';
import { createDb } from './postgres/connection.js';
import { createScratchDatabase } from './postgres/scratch-database.js';

// The same tests run against both ways of keeping the records: in memory and
// in Postgres. Whatever the app does with one must work with the other.
//
// The Postgres half needs a server. Point TEST_DATABASE_URL at one:
//   TEST_DATABASE_URL=postgres://user:pass@localhost:5432/postgres npm test
// Each run creates its own database there and drops it at the end. Without
// the variable only the in-memory half runs. CI always sets it.
const TEST_DATABASE_URL = process.env['TEST_DATABASE_URL'];

interface Backend {
  bundle: PersistenceBundle;
  close(): Promise<void>;
}

const backends: Array<[string, () => Promise<Backend>]> = [
  ['in memory', async () => ({ bundle: createInMemoryPersistence(), close: async () => {} })],
];
if (TEST_DATABASE_URL) {
  backends.push([
    'Postgres',
    async () => {
      const scratch = await createScratchDatabase(TEST_DATABASE_URL);
      const handle = createDb({ databaseUrl: scratch.url, poolMax: 4 });
      return {
        bundle: createPostgresPersistence(handle.db),
        close: async () => {
          await handle.close();
          await scratch.drop();
        },
      };
    },
  ]);
}

it('runs the Postgres half in CI', () => {
  if (process.env['CI']) {
    expect(TEST_DATABASE_URL, 'CI must set TEST_DATABASE_URL').toBeTruthy();
  }
});

// ---- Records for the tests. Each call makes a new one with its own id. ----

let clock = Date.parse('2026-01-01T00:00:00.000Z');
/** A time later than every time given before, so that order is defined. */
function now(): string {
  clock += 1_000;
  return new Date(clock).toISOString();
}
const id = (prefix: string): string => `${prefix}_${randomUUID().replace(/-/g, '')}`;

function tenant(overrides: Partial<Tenant> = {}): Tenant {
  return { id: id('t'), name: id('tenant'), status: 'active', createdAt: now(), ...overrides };
}

function persona(tenantId: string, overrides: Partial<Persona> = {}): Persona {
  return {
    id: id('p'),
    tenantId,
    handle: id('handle'),
    displayName: 'Mara',
    niche: ['travel'],
    status: 'active',
    activeVersionId: null,
    reviewPolicy: { composite: 'manual' },
    vendorPolicy: {},
    createdAt: now(),
    ...overrides,
  };
}

function image(p: Persona, overrides: Partial<ImageAsset> = {}): ImageAsset {
  const assetId = id('a');
  return {
    id: assetId,
    tenantId: p.tenantId,
    personaId: p.id,
    pipelineRunId: id('r'),
    type: 'image',
    stage: 'image',
    status: 'generated',
    storagePath: `tenants/${p.tenantId}/${assetId}.png`,
    mimeType: 'image/png',
    source: { vendor: 'mock', model: 'mock-image', prompt: 'a lighthouse' },
    metadata: { shotIndex: 0 },
    width: 832,
    height: 1216,
    createdAt: now(),
    ...overrides,
  };
}

describe.each(backends)('persistence contract: %s', (_name, open) => {
  let db: PersistenceBundle;
  let close: () => Promise<void>;
  let t: Tenant;
  let p: Persona;

  beforeAll(async () => {
    const backend = await open();
    db = backend.bundle;
    close = backend.close;
    t = await db.tenants.create(tenant());
    p = await db.personas.create(persona(t.id));
  }, 60_000);

  afterAll(async () => {
    await close();
  });

  describe('tenants and personas', () => {
    it('finds a tenant by id and by name', async () => {
      expect(await db.tenants.findById(t.id)).toEqual(t);
      expect(await db.tenants.findByName(t.name)).toEqual(t);
      expect(await db.tenants.findById('t_missing')).toBeNull();
      expect((await db.tenants.list()).map((x) => x.id)).toContain(t.id);
    });

    it('finds a persona only inside its tenant', async () => {
      const other = await db.tenants.create(tenant());
      expect(await db.personas.findById(t.id, p.id)).toEqual(p);
      expect(await db.personas.findByHandle(t.id, p.handle)).toEqual(p);
      expect(await db.personas.findById(other.id, p.id)).toBeNull();
      expect(await db.personas.findByHandle(other.id, p.handle)).toBeNull();
    });

    it('updates a persona and keeps its optional fields optional', async () => {
      const created = await db.personas.create(persona(t.id));
      expect(created).not.toHaveProperty('fictionalDisclosure');
      const updated = await db.personas.update({
        ...created,
        status: 'paused',
        fictionalDisclosure: 'An invented character.',
        updatedAt: now(),
      });
      expect(await db.personas.findById(t.id, created.id)).toEqual(updated);
    });

    it('pages a long list the same way: 50 by default, 200 at most', async () => {
      const big = await db.tenants.create(tenant());
      for (let i = 0; i < 55; i += 1) await db.personas.create(persona(big.id));

      const first = await db.personas.list(big.id);
      expect(first.items).toHaveLength(50);
      expect(first.nextCursor).toBe('50');
      const second = await db.personas.list(big.id, { cursor: first.nextCursor! });
      expect(second.items).toHaveLength(5);
      expect(second).not.toHaveProperty('nextCursor');

      expect((await db.personas.list(big.id, { limit: 10 })).items).toHaveLength(10);
      expect((await db.personas.list(big.id, { limit: 1_000 })).items).toHaveLength(55);
      const ids = new Set([...first.items, ...second.items].map((x) => x.id));
      expect(ids.size).toBe(55);
    });

    it('keeps the face and the voice of a persona', async () => {
      const owner = await db.personas.create(persona(t.id));
      const face = await db.visualIdentities.create({
        id: id('vi'),
        personaId: owner.id,
        referenceAssetIds: ['a_1', 'a_2'],
        referenceRoles: ['face', 'body'],
        descriptors: { hair: 'dark' },
      });
      expect(await db.visualIdentities.findByPersona(owner.id)).toEqual(face);
      const changed = await db.visualIdentities.update({ ...face, referenceAssetIds: ['a_3'] });
      expect(await db.visualIdentities.findById(face.id)).toEqual(changed);

      const voice = await db.voiceProfiles.create({
        id: id('vp'),
        personaId: owner.id,
        vendor: 'mock',
        vendorVoiceId: 'mock-voice',
        settings: { language: 'en', speed: 1.1 },
      });
      expect(await db.voiceProfiles.findByPersona(owner.id)).toEqual(voice);
      expect(await db.voiceProfiles.findByPersona('p_missing')).toBeNull();
    });
  });

  describe('ideas, scripts, assets and jobs', () => {
    it('stores a script with its scenes exactly as given', async () => {
      const idea: ContentIdea = await db.contentIdeas.create({
        id: id('i'),
        personaId: p.id,
        title: 'Walking',
        summary: 'Why to walk.',
        themes: ['health'],
        status: 'approved',
        createdAt: now(),
      });
      const script: Script = await db.scripts.create({
        id: id('s'),
        ideaId: idea.id,
        personaId: p.id,
        version: 1,
        structure: {
          hook: 'A walk a day.',
          beats: ['It clears your head.'],
          cta: 'Start today.',
          aspect: '16:9',
          useIdentity: false,
          shots: [
            { order: 0, imagePrompt: 'a park', durationSec: 6, motion: 'zoom-in' },
            { order: 1, imagePrompt: 'shoes', durationSec: 6, transitionIn: 'fade' },
          ],
        },
        durationTargetSec: 12,
        status: 'draft',
        createdAt: now(),
      });
      expect(await db.scripts.findById(script.id)).toEqual(script);
      expect(await db.scripts.listByIdea(idea.id)).toEqual([script]);
      expect((await db.scripts.listByPersona(p.id)).items.map((s) => s.id)).toContain(script.id);

      const approved = await db.scripts.update({ ...script, status: 'approved' });
      expect((await db.scripts.findById(script.id))?.status).toBe('approved');
      expect(approved.structure.shots?.[0]?.motion).toBe('zoom-in');
      expect((await db.contentIdeas.listByPersona(p.id)).items.map((i) => i.id)).toContain(idea.id);
    });

    it('lists the assets of a run and keeps the fields of each kind', async () => {
      const first = image(p);
      const second = image(p, { pipelineRunId: first.pipelineRunId, identityScore: 0.9 });
      await db.assets.create(first);
      await db.assets.create(second);

      const listed = await db.assets.listByPipelineRun(first.pipelineRunId);
      expect(listed.map((a) => a.id).sort()).toEqual([first.id, second.id].sort());
      const found = (await db.assets.findById(second.id)) as ImageAsset;
      expect(found).toMatchObject({
        type: 'image',
        width: 832,
        height: 1216,
        identityScore: 0.9,
        metadata: { shotIndex: 0 },
        source: { vendor: 'mock', prompt: 'a lighthouse' },
      });

      await db.assets.update({ ...found, status: 'validated' });
      expect((await db.assets.findById(second.id))?.status).toBe('validated');
      expect(await db.assets.findById('a_missing')).toBeNull();
    });

    it('follows a job from queued to failed, with its error', async () => {
      const job: RenderJob = await db.renderJobs.create({
        id: id('j'),
        pipelineRunId: id('r'),
        stage: 'image',
        status: 'queued',
        inputJson: { prompt: 'x' },
        attempts: 0,
        createdAt: now(),
      });
      expect(await db.renderJobs.findById(job.id)).toEqual(job);
      const failed = await db.renderJobs.update({
        ...job,
        status: 'dead_letter',
        attempts: 3,
        lastError: { message: 'boom', class: 'Fatal', attemptedAt: now() },
        finishedAt: now(),
      });
      expect(await db.renderJobs.listByPipelineRun(job.pipelineRunId)).toEqual([failed]);
    });
  });

  describe('reviews', () => {
    it('lists the pending ones, oldest first, and the ones of an asset', async () => {
      const asset = await db.assets.create(image(p));
      const make = (overrides: Partial<ReviewTask> = {}): ReviewTask => ({
        id: id('rv'),
        assetId: asset.id,
        stage: 'composite',
        status: 'pending',
        createdAt: now(),
        ...overrides,
      });
      const first = await db.reviewTasks.create(make());
      const second = await db.reviewTasks.create(make());
      const decided = await db.reviewTasks.create(make({ status: 'approved' }));

      const pending = (await db.reviewTasks.listPending({ limit: 200 })).items.filter(
        (r) => r.assetId === asset.id,
      );
      expect(pending.map((r) => r.id)).toEqual([first.id, second.id]);
      expect((await db.reviewTasks.listByAsset(asset.id)).map((r) => r.id)).toEqual([
        first.id,
        second.id,
        decided.id,
      ]);
    });

    it('records a decision and refuses to update a review that does not exist', async () => {
      const asset = await db.assets.create(image(p));
      const review = await db.reviewTasks.create({
        id: id('rv'),
        assetId: asset.id,
        stage: 'composite',
        status: 'pending',
        createdAt: now(),
      });
      expect(review).not.toHaveProperty('reviewerNote');
      const decided = await db.reviewTasks.update({
        ...review,
        status: 'rejected',
        assignedTo: 'operator',
        decisionAt: now(),
        reviewerNote: 'The second scene is wrong.',
      });
      expect(await db.reviewTasks.findById(review.id)).toEqual(decided);
      await expect(db.reviewTasks.update({ ...review, id: 'rv_missing' })).rejects.toThrow(
        'review task not found',
      );
    });

    it('keeps the checks made on an asset', async () => {
      const asset = await db.assets.create(image(p));
      const check = await db.complianceChecks.create({
        id: id('cc'),
        assetId: asset.id,
        checkType: 'disclosure',
        result: 'pass',
        detail: { rule: 'fictional-persona' },
        createdAt: now(),
      });
      expect(await db.complianceChecks.listByAsset(asset.id)).toEqual([check]);
      expect(await db.complianceChecks.listByAsset('a_missing')).toEqual([]);
    });
  });

  describe('publishing', () => {
    async function scheduled(): Promise<{
      account: PublishingAccount;
      schedule: PublishingSchedule;
    }> {
      const asset = await db.assets.create(image(p));
      const account = await db.publishingAccounts.create({
        id: id('pa'),
        tenantId: t.id,
        personaId: p.id,
        platform: 'manual',
        accountHandle: 'mara',
        credentialRef: 'manual',
        status: 'active',
        createdAt: now(),
      });
      const schedule = await db.publishingSchedules.create({
        id: id('sch'),
        accountId: account.id,
        assetId: asset.id,
        caption: 'A walk a day',
        hashtags: ['#walking'],
        scheduledFor: '2026-01-15T12:00:00.000Z',
        status: 'pending',
        createdAt: now(),
      });
      return { account, schedule };
    }

    it('finds the accounts of a persona and of a tenant', async () => {
      const { account } = await scheduled();
      expect(await db.publishingAccounts.findById(account.id)).toEqual(account);
      expect((await db.publishingAccounts.listByPersona(p.id)).map((a) => a.id)).toContain(
        account.id,
      );
      expect((await db.publishingAccounts.listByTenant(t.id)).map((a) => a.id)).toContain(
        account.id,
      );
      expect(await db.publishingAccounts.listByPersona('p_missing')).toEqual([]);
      await db.publishingAccounts.update({ ...account, status: 'disabled' });
      expect((await db.publishingAccounts.findById(account.id))?.status).toBe('disabled');
    });

    it('lists as due only the pending schedules whose time has come', async () => {
      const { schedule } = await scheduled();
      const due = async (at: string): Promise<string[]> =>
        (await db.publishingSchedules.listDue(new Date(at), 1_000)).map((s) => s.id);

      expect(await due('2026-01-15T11:59:59.000Z')).not.toContain(schedule.id);
      expect(await due('2026-01-15T12:00:00.000Z')).toContain(schedule.id);
      expect(await due('2026-02-01T00:00:00.000Z')).toContain(schedule.id);

      await db.publishingSchedules.update({ ...schedule, status: 'published' });
      expect(await due('2026-02-01T00:00:00.000Z')).not.toContain(schedule.id);
      expect(await db.publishingSchedules.listDue(new Date('2027-01-01'), 0)).toEqual([]);
    });

    it('lists the schedules of a tenant through its accounts', async () => {
      const { schedule } = await scheduled();
      const mine = (await db.publishingSchedules.listByTenant(t.id, { limit: 200 })).items;
      expect(mine.map((s) => s.id)).toContain(schedule.id);
      const empty = await db.tenants.create(tenant());
      expect((await db.publishingSchedules.listByTenant(empty.id)).items).toEqual([]);
    });

    it('finds a post by its platform id and lists the posts of an account', async () => {
      const { account, schedule } = await scheduled();
      const post: PublishedPost = await db.publishedPosts.create({
        id: id('pp'),
        scheduleId: schedule.id,
        platform: 'manual',
        platformPostId: id('export'),
        publishedAt: now(),
        permalink: 'file:///exports/post-1',
        createdAt: now(),
      });
      expect(await db.publishedPosts.findById(post.id)).toEqual(post);
      expect(await db.publishedPosts.findByPlatformId('manual', post.platformPostId)).toEqual(post);
      expect(await db.publishedPosts.findByPlatformId('other', post.platformPostId)).toBeNull();
      expect((await db.publishedPosts.listByAccount(account.id)).items).toEqual([post]);
      expect((await db.publishedPosts.listByAccount('pa_missing')).items).toEqual([]);

      const snapshot: AnalyticsSnapshot = await db.analyticsSnapshots.create({
        id: id('as'),
        postId: post.id,
        capturedAt: '2026-01-16T00:00:00.000Z',
        metrics: {
          impressions: 1000,
          views: 500,
          watchTimeSec: 1500.5,
          likes: 40,
          comments: 3,
          shares: 2,
          saves: 1,
          follows: 0,
          conversions: 0,
        },
        raw: { source: 'manual' },
        createdAt: now(),
      });
      expect(await db.analyticsSnapshots.findById(snapshot.id)).toEqual(snapshot);
      expect(await db.analyticsSnapshots.listByPost(post.id)).toEqual([snapshot]);
      expect(await db.analyticsSnapshots.exists(post.id, snapshot.capturedAt)).toBe(true);
      expect(await db.analyticsSnapshots.exists(post.id, '2026-01-17T00:00:00.000Z')).toBe(false);
    });
  });

  describe('the cost ledger', () => {
    function cost(overrides: Partial<CostRecord> = {}): CostRecord {
      return {
        id: id('cr'),
        tenantId: t.id,
        capability: 'llm',
        vendor: 'anthropic',
        model: 'claude-haiku-5-5',
        inputUnits: 1200,
        outputUnits: 300,
        unitType: 'tokens',
        costUSD: 0.00027,
        latencyMs: 840,
        createdAt: now(),
        ...overrides,
      };
    }

    it('sums what a persona and a tenant spent inside a window', async () => {
      const spender = await db.tenants.create(tenant());
      const who = await db.personas.create(persona(spender.id));
      const at = (day: string): string => `2026-03-${day}T12:00:00.000Z`;
      await db.costLedger.record(
        cost({ tenantId: spender.id, personaId: who.id, costUSD: 0.5, createdAt: at('01') }),
      );
      await db.costLedger.record(
        cost({ tenantId: spender.id, personaId: who.id, costUSD: 0.25, createdAt: at('02') }),
      );
      await db.costLedger.record(cost({ tenantId: spender.id, costUSD: 1, createdAt: at('02') }));
      await db.costLedger.record(
        cost({ tenantId: spender.id, personaId: who.id, costUSD: 8, createdAt: at('20') }),
      );

      const window: [string, string] = ['2026-03-01T00:00:00.000Z', '2026-03-05T00:00:00.000Z'];
      expect(await db.costLedger.sumByPersona(who.id, ...window)).toBeCloseTo(0.75, 10);
      expect(await db.costLedger.sumByTenant(spender.id, ...window)).toBeCloseTo(1.75, 10);
      // The ends of the window count.
      expect(await db.costLedger.sumByTenant(spender.id, at('20'), at('20'))).toBeCloseTo(8, 10);
      expect(await db.costLedger.sumByPersona('p_missing', ...window)).toBe(0);
      expect(await db.costLedger.sumByTenant(spender.id, '2027-01-01', '2027-12-31')).toBe(0);
    });

    it('sums what an asset cost, and keeps small amounts exact', async () => {
      const assetId = id('a');
      for (const costUSD of [0.000001, 0.000002, 0.1]) {
        await db.costLedger.record(cost({ assetId, costUSD }));
      }
      expect(await db.costLedger.sumByAsset(assetId)).toBeCloseTo(0.100003, 12);
      expect(await db.costLedger.sumByAsset('a_missing')).toBe(0);
    });

    it('lists the records of a tenant in the order they were written', async () => {
      const owner = await db.tenants.create(tenant());
      const same = now();
      const written: CostRecord[] = [];
      for (let i = 0; i < 5; i += 1) {
        written.push(
          await db.costLedger.record(
            cost({
              tenantId: owner.id,
              createdAt: same,
              pipelineRunId: 'r_1',
              errorClass: 'Transient',
            }),
          ),
        );
      }
      expect((await db.costLedger.listByTenant(owner.id)).items).toEqual(written);
    });
  });

  describe('the audit log', () => {
    it('keeps the entries of a tenant in order, and finds the ones about a subject', async () => {
      const owner = await db.tenants.create(tenant());
      const same = now();
      const entry = (overrides: Partial<AuditLogEntry> = {}): AuditLogEntry => ({
        id: id('au'),
        tenantId: owner.id,
        actorId: 'operator',
        action: 'script.imported',
        subjectType: 'Script',
        subjectId: 's_1',
        detail: { shotCount: 2, aspect: '16:9' },
        createdAt: same,
        ...overrides,
      });
      const a = await db.auditLog.append(entry());
      const b = await db.auditLog.append(entry({ action: 'script.approved', actorId: 'admin' }));
      const c = await db.auditLog.append(
        entry({
          action: 'asset.generated',
          actorId: 'system',
          subjectType: 'Asset',
          subjectId: 'a_1',
        }),
      );

      expect((await db.auditLog.listByTenant(owner.id)).items).toEqual([a, b, c]);
      const aboutScript = await db.auditLog.listBySubject('Script', 's_1');
      expect(aboutScript.filter((e) => e.tenantId === owner.id)).toEqual([a, b]);
      expect(await db.auditLog.listBySubject('Script', 's_missing')).toEqual([]);
      const other = await db.tenants.create(tenant());
      expect((await db.auditLog.listByTenant(other.id)).items).toEqual([]);
    });
  });

  describe('prompt templates and versions', () => {
    function template(overrides: Partial<PromptTemplate> = {}): PromptTemplate {
      return {
        id: id('pt'),
        tenantId: null,
        name: id('script.short'),
        category: 'scripts',
        description: 'Writes a short script.',
        createdAt: now(),
        ...overrides,
      };
    }
    function version(templateId: string, overrides: Partial<PromptVersion> = {}): PromptVersion {
      return {
        id: id('pv'),
        templateId,
        version: '1.0.0',
        status: 'active',
        systemPrompt: 'You write scripts.',
        userTemplate: 'Write about {{topic}}.',
        variableSchema: { topic: { type: 'string' } },
        testCases: [{ name: 'basic', variables: { topic: 'walking' } }],
        hash: 'abc123',
        createdAt: now(),
        ...overrides,
      };
    }

    it('gives a tenant its own template or the shared one of that name', async () => {
      const shared = await db.promptTemplates.create(template());
      const own = await db.promptTemplates.create(template({ tenantId: t.id }));

      expect(await db.promptTemplates.findById(shared.id)).toEqual(shared);
      expect(await db.promptTemplates.findByName(null, shared.name)).toEqual(shared);
      expect(await db.promptTemplates.findByName(t.id, shared.name)).toEqual(shared);
      expect(await db.promptTemplates.findByName(t.id, own.name)).toEqual(own);
      expect(await db.promptTemplates.findByName(null, own.name)).toBeNull();
      expect(await db.promptTemplates.findByName(t.id, 'no.such.template')).toBeNull();

      const forTenant = (await db.promptTemplates.list(t.id)).map((x) => x.id);
      expect(forTenant).toEqual(expect.arrayContaining([shared.id, own.id]));
      expect((await db.promptTemplates.list(null)).map((x) => x.id)).not.toContain(own.id);
    });

    it('keeps every version of a template and knows which one is active', async () => {
      const tpl = await db.promptTemplates.create(template());
      const first = await db.promptVersions.create(version(tpl.id));
      expect(await db.promptVersions.findActive(tpl.id)).toEqual(first);

      // A new version takes over: the old one is deprecated first.
      await db.promptVersions.update({ ...first, status: 'deprecated' });
      const second = await db.promptVersions.create(
        version(tpl.id, { version: '1.1.0', hash: 'def456', outputSchema: { type: 'object' } }),
      );
      expect(await db.promptVersions.findActive(tpl.id)).toEqual(second);
      expect(
        (await db.promptVersions.listByTemplate(tpl.id)).map((v) => [v.version, v.status]),
      ).toEqual([
        ['1.0.0', 'deprecated'],
        ['1.1.0', 'active'],
      ]);
      expect(await db.promptVersions.findById(first.id)).toMatchObject({
        status: 'deprecated',
        testCases: [{ name: 'basic', variables: { topic: 'walking' } }],
      });
      expect(await db.promptVersions.findActive('pt_missing')).toBeNull();
    });

    it('stores a version without the optional parts', async () => {
      const tpl = await db.promptTemplates.create(template());
      const bare = version(tpl.id);
      delete bare.systemPrompt;
      const stored = await db.promptVersions.create(bare);
      const found = await db.promptVersions.findById(stored.id);
      expect(found).toEqual(bare);
      expect(found).not.toHaveProperty('systemPrompt');
      expect(found).not.toHaveProperty('outputSchema');
    });

    it('keeps the proposals to change a prompt', async () => {
      const proposal = await db.optimizationProposals.create({
        id: id('op'),
        tenantId: t.id,
        personaId: p.id,
        templateName: 'script.short',
        rationale: 'Hooks with a question hold viewers longer.',
        proposedChanges: { hook: 'ask a question' },
        status: 'draft',
        evidencePostIds: ['pp_1', 'pp_2'],
        score: 0.82,
        createdAt: now(),
      });
      expect(await db.optimizationProposals.findById(proposal.id)).toEqual(proposal);
      await db.optimizationProposals.update({ ...proposal, status: 'activated' });
      const listed = await db.optimizationProposals.listByPersona(p.id);
      expect(listed.find((x) => x.id === proposal.id)?.status).toBe('activated');
    });
  });

  describe('model calls', () => {
    function call(overrides: Partial<ModelCall> = {}): ModelCall {
      return {
        id: id('mc'),
        tenantId: t.id,
        capability: 'llm',
        vendor: 'local-ollama',
        model: 'llama3.2:3b',
        method: 'chat',
        input: { messages: [{ role: 'user', content: 'Which personas exist?' }] },
        output: { message: { role: 'assistant', content: 'mara' }, stopReason: 'end' },
        telemetry: { costUSD: 0, inputUnits: 160, outputUnits: 31 },
        latencyMs: 9400,
        createdAt: now(),
        ...overrides,
      };
    }

    it('keeps the calls of a run in the order they were made', async () => {
      const pipelineRunId = id('r');
      const same = now();
      const made: ModelCall[] = [];
      for (let i = 0; i < 4; i += 1) {
        made.push(
          await db.modelCalls.append(call({ pipelineRunId, createdAt: same, personaId: p.id })),
        );
      }
      expect(await db.modelCalls.listByPipelineRun(pipelineRunId)).toEqual(made);
      expect(await db.modelCalls.listByPipelineRun('r_missing')).toEqual([]);
    });

    it('lists the calls of a tenant, the most recent first', async () => {
      const owner = await db.tenants.create(tenant());
      const first = await db.modelCalls.append(call({ tenantId: owner.id }));
      const second = await db.modelCalls.append(call({ tenantId: owner.id }));
      expect((await db.modelCalls.listByTenant(owner.id)).items.map((c) => c.id)).toEqual([
        second.id,
        first.id,
      ]);
    });

    it('keeps a failed call with its error, and the prompt version of a call', async () => {
      const failed = await db.modelCalls.append(
        call({
          pipelineRunId: id('r'),
          error: { name: 'TransientError', message: 'Ollama HTTP error' },
          prompt: { templateId: 'pt_1', version: '1.1.0', hash: 'def456' },
        }),
      );
      delete failed.output;
      const bare = await db.modelCalls.append(call({ pipelineRunId: failed.pipelineRunId! }));
      const [a, b] = await db.modelCalls.listByPipelineRun(failed.pipelineRunId!);
      expect(a).toMatchObject({
        error: { name: 'TransientError', message: 'Ollama HTTP error' },
        prompt: { templateId: 'pt_1', version: '1.1.0', hash: 'def456' },
      });
      expect(b).toEqual(bare);
      expect(b).not.toHaveProperty('error');
      expect(b).not.toHaveProperty('prompt');
    });
  });

  describe('agent runs and their trace', () => {
    function agentRun(overrides: Partial<AgentRun> = {}): AgentRun {
      const at = now();
      return {
        id: id('ar'),
        tenantId: t.id,
        goal: 'Make a short video about walking.',
        status: 'running',
        level: 'create',
        limits: { maxSteps: 30, maxCostUSD: 0.5, maxDurationSec: 1800 },
        stepsUsed: 0,
        costUSD: 0,
        inputTokens: 0,
        outputTokens: 0,
        startedAt: at,
        createdAt: at,
        ...overrides,
      };
    }

    it('follows a run from its start to its end', async () => {
      const run = await db.agentRuns.create(agentRun());
      expect(await db.agentRuns.findById(t.id, run.id)).toEqual(run);
      expect(run).not.toHaveProperty('result');

      const finished = await db.agentRuns.update({
        ...run,
        status: 'succeeded',
        stepsUsed: 7,
        costUSD: 0.0123,
        inputTokens: 41_000,
        outputTokens: 900,
        vendor: 'anthropic',
        model: 'claude-haiku-5-5',
        result: 'The video is ready.',
        stopDetail: 'The model finished.',
        finishedAt: now(),
        updatedAt: now(),
      });
      expect(await db.agentRuns.findById(t.id, run.id)).toEqual(finished);
    });

    it('shows a run only to its tenant, and refuses to update one that does not exist', async () => {
      const run = await db.agentRuns.create(agentRun());
      const other = await db.tenants.create(tenant());
      expect(await db.agentRuns.findById(other.id, run.id)).toBeNull();
      expect(await db.agentRuns.findById(t.id, 'ar_missing')).toBeNull();
      await expect(db.agentRuns.update(agentRun({ id: 'ar_missing' }))).rejects.toThrow(
        'agent run not found',
      );
    });

    it('lists the runs of a tenant, the most recent first, and the ones still running', async () => {
      const owner = await db.tenants.create(tenant());
      const first = await db.agentRuns.create(agentRun({ tenantId: owner.id }));
      const second = await db.agentRuns.create(
        agentRun({ tenantId: owner.id, status: 'succeeded' }),
      );
      const third = await db.agentRuns.create(agentRun({ tenantId: owner.id }));

      expect((await db.agentRuns.listByTenant(owner.id)).items.map((r) => r.id)).toEqual([
        third.id,
        second.id,
        first.id,
      ]);
      const running = (await db.agentRuns.listRunning()).filter((r) => r.tenantId === owner.id);
      expect(running.map((r) => r.id)).toEqual([first.id, third.id]);
    });

    it('keeps the trace of a run in order, with the fields of each kind of step', async () => {
      const run = await db.agentRuns.create(agentRun());
      const same = now();
      const model: AgentStep = {
        id: id('as'),
        runId: run.id,
        index: 0,
        type: 'model',
        text: 'Looking at the personas.',
        toolCalls: [{ id: 'call_1', name: 'list_personas', input: {} }],
        stopReason: 'tool_calls',
        vendor: 'anthropic',
        model: 'claude-haiku-5-5',
        inputTokens: 1200,
        outputTokens: 40,
        costUSD: 0.00014,
        latencyMs: 840,
        createdAt: same,
      };
      const tool: AgentStep = {
        id: id('as'),
        runId: run.id,
        index: 1,
        type: 'tool',
        toolCallId: 'call_1',
        toolName: 'list_personas',
        input: {},
        output: '{"personas":[{"handle":"mara"}]}',
        isError: false,
        latencyMs: 12,
        createdAt: same,
      };
      // Written out of order on purpose: the index decides.
      await db.agentSteps.append(tool);
      await db.agentSteps.append(model);

      expect(await db.agentSteps.listByRun(run.id)).toEqual([model, tool]);
      expect(await db.agentSteps.listByRun('ar_missing')).toEqual([]);
    });
  });

  describe('experiments, providers and persona versions', () => {
    it('keeps an experiment with its variants', async () => {
      const experiment = await db.experiments.create({
        id: id('ex'),
        tenantId: t.id,
        name: 'Hook style',
        hypothesis: 'A question beats a statement.',
        dimension: 'hook',
        status: 'draft',
        createdAt: now(),
      });
      const variant = await db.experimentVariants.create({
        id: id('ev'),
        experimentId: experiment.id,
        label: 'question',
        config: { style: 'question' },
        trafficWeight: 0.5,
        createdAt: now(),
      });
      const running = await db.experiments.update({
        ...experiment,
        status: 'running',
        startedAt: now(),
      });
      expect(await db.experiments.findById(experiment.id)).toEqual(running);
      expect((await db.experiments.listByTenant(t.id)).map((e) => e.id)).toContain(experiment.id);
      expect(await db.experimentVariants.listByExperiment(experiment.id)).toEqual([variant]);
    });

    it('keeps the providers of a tenant apart from the shared ones', async () => {
      const shared = await db.vendorProviders.create({
        id: id('vd'),
        tenantId: null,
        capability: 'image',
        name: 'local-comfy',
        config: { baseUrl: 'http://localhost:8188' },
        status: 'enabled',
        createdAt: now(),
      });
      const own = await db.vendorProviders.create({ ...shared, id: id('vd'), tenantId: t.id });
      expect((await db.vendorProviders.list(null)).map((v) => v.id)).toContain(shared.id);
      expect((await db.vendorProviders.list(null)).map((v) => v.id)).not.toContain(own.id);
      expect((await db.vendorProviders.list(t.id)).map((v) => v.id)).toEqual([own.id]);
      await db.vendorProviders.update({ ...own, status: 'degraded' });
      expect((await db.vendorProviders.findById(own.id))?.status).toBe('degraded');

      const credential = await db.vendorCredentials.create({
        id: id('vc'),
        vendorProviderId: own.id,
        secretLocator: 'env:SOME_KEY',
        label: 'main',
        status: 'active',
        createdAt: now(),
      });
      expect(await db.vendorCredentials.findByProvider(own.id)).toEqual([credential]);
    });

    it('lists the versions of a persona in order', async () => {
      const owner = await db.personas.create(persona(t.id));
      const make = (n: number) => ({
        id: id('pvn'),
        personaId: owner.id,
        version: n,
        visualIdentityId: 'vi_1',
        voiceProfileId: 'vp_1',
        toneSpec: { voice: 'warm' },
        promptDefaults: {},
        createdAt: now(),
      });
      const v1 = await db.personaVersions.create(make(1));
      const v2 = await db.personaVersions.create(make(2));
      expect(await db.personaVersions.findById(v1.id)).toEqual(v1);
      expect(await db.personaVersions.listByPersona(owner.id)).toEqual([v1, v2]);
    });
  });
});
