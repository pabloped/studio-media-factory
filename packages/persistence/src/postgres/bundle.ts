/**
 * Hybrid persistence bundle: Postgres for the entities that need to
 * survive worker/api restarts (tenants, personas, visual identities,
 * voice profiles, assets, content ideas, scripts, render jobs);
 * in-memory for everything else. As we port more repos to Postgres,
 * the in-memory fallbacks here get swapped one by one — no single
 * big-bang migration.
 *
 * Why hybrid: review tasks, analytics snapshots, optimization proposals,
 * audit log entries currently have no flow that breaks across restarts
 * during a single render run, so persisting them adds churn without
 * benefit yet. Port them as they need to survive.
 */
import { createInMemoryPersistence, type PersistenceBundle } from '../in-memory/bundle.js';
import type { Db } from './connection.js';
import { createPostgresMvpRepos } from './repos/index.js';

export function createPostgresPersistence(db: Db): PersistenceBundle {
  const inMemoryFallback = createInMemoryPersistence();
  const pgMvp = createPostgresMvpRepos(db);
  return {
    ...inMemoryFallback,
    // MVP slice (originally 5 — added contentIdeas/scripts/renderJobs
    // so an in-flight pipeline survives worker/api restarts; without
    // this, generated ideas were silently lost between commands).
    tenants: pgMvp.tenants,
    personas: pgMvp.personas,
    visualIdentities: pgMvp.visualIdentities,
    voiceProfiles: pgMvp.voiceProfiles,
    assets: pgMvp.assets,
    contentIdeas: pgMvp.contentIdeas,
    scripts: pgMvp.scripts,
    renderJobs: pgMvp.renderJobs,
  };
}
