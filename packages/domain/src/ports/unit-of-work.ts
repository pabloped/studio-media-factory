/**
 * Transactional boundary used by application services. Implementations may map
 * to a database transaction, a saga, or a no-op for in-memory adapters.
 */
export interface UnitOfWork {
  run<T>(work: () => Promise<T>): Promise<T>;
}
