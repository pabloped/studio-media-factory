/**
 * The Postgres persistence bundle: every repository reads and writes the
 * database, so nothing it holds is lost when the app restarts.
 */
import type { PersistenceBundle } from '../in-memory/bundle.js';
import type { Db } from './connection.js';
import { createPostgresMvpRepos } from './repos/index.js';
import { createPostgresRecordRepos } from './repos/records.js';

export function createPostgresPersistence(db: Db): PersistenceBundle {
  return { ...createPostgresMvpRepos(db), ...createPostgresRecordRepos(db) };
}
