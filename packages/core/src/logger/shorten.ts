/** A text longer than this is cut in a log line, unless the level is `debug`. */
export const LOG_TEXT_LIMIT = 500;

/**
 * A copy of `value` in which every text longer than `limit` is cut, with a
 * note of how much was left out. For a log line: the full value is kept
 * where it is stored.
 */
export function shorten(value: unknown, limit: number = LOG_TEXT_LIMIT): unknown {
  if (typeof value === 'string') {
    return value.length > limit
      ? `${value.slice(0, limit)}… (${value.length - limit} more characters)`
      : value;
  }
  if (Array.isArray(value)) return value.map((item) => shorten(item, limit));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, shorten(item, limit)]),
    );
  }
  return value;
}
