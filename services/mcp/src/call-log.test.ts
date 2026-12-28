import { describe, expect, it } from 'vitest';
import { LOG_TEXT_LIMIT, logToolCalls, shorten, type CallLogger } from './call-log.js';

interface Line {
  level: 'info' | 'warn';
  fields: Record<string, unknown>;
  message: string;
}

/** A logger that keeps its lines. */
function fakeLogger(debug = false): { logger: CallLogger; lines: Line[] } {
  const lines: Line[] = [];
  return {
    lines,
    logger: {
      info: (fields, message) => lines.push({ level: 'info', fields, message }),
      warn: (fields, message) => lines.push({ level: 'warn', fields, message }),
      isLevelEnabled: (level) => debug && level === 'debug',
    },
  };
}

describe('logToolCalls', () => {
  it('writes one line for a call, with its input, its result and its time', () => {
    const { logger, lines } = fakeLogger();
    logToolCalls(logger)({
      tool: 'get_persona',
      input: { handle: 'mara' },
      ok: true,
      durationMs: 12.6,
      output: '{"handle":"mara"}',
    });
    expect(lines).toEqual([
      {
        level: 'info',
        message: 'tool call',
        fields: {
          tool: 'get_persona',
          input: { handle: 'mara' },
          ok: true,
          durationMs: 13,
          output: '{"handle":"mara"}',
        },
      },
    ]);
  });

  it('writes a call that answered with an error as a warning', () => {
    const { logger, lines } = fakeLogger();
    logToolCalls(logger)({
      tool: 'get_persona',
      input: { handle: 'nobody' },
      ok: false,
      durationMs: 3,
      output: 'Persona not found: nobody',
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'warn',
      message: 'tool call',
      fields: { ok: false, output: 'Persona not found: nobody' },
    });
  });

  it('cuts a long result and a long text of the input', () => {
    const { logger, lines } = fakeLogger();
    const long = 'x'.repeat(LOG_TEXT_LIMIT + 40);
    logToolCalls(logger)({
      tool: 'import_script',
      input: { structure: { hook: long, beats: ['short', long] } },
      ok: true,
      durationMs: 1,
      output: long,
    });
    const fields = lines[0]?.fields as {
      input: { structure: { hook: string; beats: string[] } };
      output: string;
    };
    expect(fields.output).toBe(`${'x'.repeat(LOG_TEXT_LIMIT)}… (40 more characters)`);
    expect(fields.input.structure.hook).toHaveLength(fields.output.length);
    expect(fields.input.structure.beats[0]).toBe('short');
    expect(fields.input.structure.beats[1]).toContain('40 more characters');
  });

  it('cuts nothing at the level debug', () => {
    const { logger, lines } = fakeLogger(true);
    const long = 'x'.repeat(LOG_TEXT_LIMIT * 3);
    logToolCalls(logger)({
      tool: 'list_assets',
      input: { note: long },
      ok: true,
      durationMs: 1,
      output: long,
    });
    expect(lines[0]?.fields.output).toBe(long);
    expect(lines[0]?.fields.input).toEqual({ note: long });
  });
});

describe('shorten', () => {
  it('leaves what is not a long text as it is', () => {
    const value = { n: 1, b: true, nothing: null, list: [1, 'a'], text: 'short' };
    expect(shorten(value, 10)).toEqual(value);
    expect(shorten(undefined, 10)).toBeUndefined();
    expect(shorten(42, 1)).toBe(42);
  });

  it('does not change the value it was given', () => {
    const value = { text: 'a long text here', list: ['another long text'] };
    const copy = structuredClone(value);
    shorten(value, 4);
    expect(value).toEqual(copy);
  });

  it('keeps a text of exactly the limit', () => {
    expect(shorten('12345', 5)).toBe('12345');
    expect(shorten('123456', 5)).toBe('12345… (1 more characters)');
  });
});
