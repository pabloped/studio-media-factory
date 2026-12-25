/** The part of a logger this needs. The logger of the app has it. */
export interface CallLogger {
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
  isLevelEnabled(level: string): boolean;
}

/** One tool call, when it has ended. */
export interface ToolCallRecord {
  tool: string;
  /** What the model sent, before it was checked. */
  input: unknown;
  /** False when the tool answered with an error for the model. */
  ok: boolean;
  durationMs: number;
  /** What went back to the model. */
  output: string;
}

export type ToolCallListener = (record: ToolCallRecord) => void;

/** A text longer than this is cut in the log, unless the level is `debug`. */
export const LOG_TEXT_LIMIT = 500;

/**
 * Writes one line for each tool call: the tool, its input, whether it worked,
 * how long it took and what it answered. A long text is cut, so that a script
 * or a list of files does not fill the log. At the level `debug` nothing is
 * cut.
 *
 * Neither key of the server is ever part of a tool's input or output, so
 * neither reaches the log.
 */
export function logToolCalls(logger: CallLogger): ToolCallListener {
  return (record) => {
    const limit = logger.isLevelEnabled('debug') ? Infinity : LOG_TEXT_LIMIT;
    const fields = {
      tool: record.tool,
      input: shorten(record.input, limit),
      ok: record.ok,
      durationMs: Math.round(record.durationMs),
      output: shorten(record.output, limit),
    };
    // A tool that answers with an error did not fail: the model reads the
    // error and decides. It is a warning so that it stands out.
    if (record.ok) logger.info(fields, 'tool call');
    else logger.warn(fields, 'tool call');
  };
}

/** A copy of `value` in which every text longer than `limit` is cut. */
export function shorten(value: unknown, limit: number): unknown {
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
