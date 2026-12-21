import { appendFile, mkdir, readFile, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';

/**
 * Per-shot governance log specific to the image worker. Captures things the
 * adapter doesn't see: the operator's original `scene`, the narration window
 * for this shot, and the style preference. The router's generic call log
 * (tmp/model-calls.jsonl) captures the rest.
 *
 *   tail -f tmp/image-prompts.jsonl | jq
 *
 * Disable with PROMPT_LOG_DIR=/dev/null. Override the dir with PROMPT_LOG_DIR.
 * Default: <repo-root>/tmp/image-prompts.jsonl, regardless of which service's
 * cwd the worker runs in.
 */
const LOG_FILENAME = 'image-prompts.jsonl';

let cachedRoot: string | null | undefined;

async function findRepoRoot(): Promise<string | null> {
  if (cachedRoot !== undefined) return cachedRoot;
  let dir = process.cwd();
  for (let i = 0; i < 8; i++) {
    const candidate = join(dir, 'package.json');
    try {
      const s = await stat(candidate);
      if (s.isFile()) {
        const json = JSON.parse(await readFile(candidate, 'utf8')) as { workspaces?: unknown };
        if (json.workspaces) {
          cachedRoot = dir;
          return dir;
        }
      }
    } catch {
      // ignore, walk up
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  cachedRoot = null;
  return null;
}

async function resolveLogPath(): Promise<string | null> {
  const override = process.env['PROMPT_LOG_DIR'];
  if (override === '/dev/null') return null;
  if (override) {
    const dir = isAbsolute(override) ? override : resolve(process.cwd(), override);
    return join(dir, LOG_FILENAME);
  }
  const root = await findRepoRoot();
  if (root) return join(root, 'tmp', LOG_FILENAME);
  return resolve(process.cwd(), 'tmp', LOG_FILENAME);
}

export interface ImagePromptLogEntry {
  pipelineRunId: string;
  scriptId?: string;
  shotIndex?: number;
  shotCount?: number;
  durationSec?: number;
  motion?: string;
  aspect: string;
  useIdentity: boolean;
  elaboratePrompts: boolean;
  refine: boolean;
  /** Operator-written short scene description (the input). */
  scene: string;
  /** Slice of narration spoken while this shot is on screen. */
  narrationContext: string;
  /** Cross-video aesthetic the operator asked for. */
  stylePreference: string;
  /** What the LLM expanded `scene` into. Equal to `scene` when
   *  elaboratePrompts is off or the LLM call failed. */
  elaboratedPrompt: string;
  /** Exact positive prompt sent to SDXL (elaborated + framing/quality). */
  finalPrompt: string;
  /** Exact negative prompt sent to SDXL. */
  negativePrompt: string;
}

export async function logImagePrompt(entry: ImagePromptLogEntry): Promise<void> {
  const path = await resolveLogPath();
  if (!path) return;
  const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n';
  try {
    await mkdir(dirname(path), { recursive: true });
    await appendFile(path, line, 'utf8');
  } catch {
    // Logging must never break a render. Swallow.
  }
}
