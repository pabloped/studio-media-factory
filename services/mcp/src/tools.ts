import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { generateImageRequest, importScriptRequest } from '@aivg/contracts';
import { z } from 'zod';
import { ApiError, type ApiClient } from './api-client.js';
import { summarizeJob, type JobStage, type JobSummary } from './job-state.js';

export interface ToolOptions {
  /** Time between two looks at a job in `wait_for_job`. The tests shorten it. */
  pollIntervalMs?: number;
}

/**
 * The names of the tools, in the order a client lists them. There is no tool
 * to publish, to approve a review, to create a persona or to change a
 * prompt: those stay with a person.
 */
export const TOOL_NAMES = [
  'list_personas',
  'get_persona',
  'generate_image',
  'import_script',
  'start_video',
  'get_job',
  'wait_for_job',
  'list_assets',
  'get_asset',
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

/** `wait_for_job` answers before a client gives up on the call. */
export const MAX_WAIT_SEC = 50;
const DEFAULT_WAIT_SEC = 45;

interface Persona {
  id: string;
  handle: string;
  displayName: string;
  niche?: string[];
  status?: string;
}

interface PersonaPage {
  items: Persona[];
  nextCursor?: string;
}

interface Asset {
  id: string;
  type: string;
  stage?: string;
  status?: string;
  mimeType?: string;
  storagePath?: string;
  signedUrl?: string;
  sizeBytes?: number;
  durationMs?: number;
  width?: number;
  height?: number;
  metadata?: Record<string, unknown>;
  createdAt?: string;
}

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/** Starts work on the machine. It adds files and never changes or deletes one. */
const STARTS_WORK = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

const pipelineRunId = z
  .string()
  .min(1)
  .describe('The pipelineRunId that generate_image or start_video returned.');

// The inputs reuse the request schemas of the API, so a tool accepts exactly
// what the route behind it accepts. Only the descriptions are added here.
const imageShape = generateImageRequest.shape;
const scriptShape = importScriptRequest.shape;

export function registerTools(server: McpServer, api: ApiClient, options: ToolOptions = {}): void {
  const pollIntervalMs = options.pollIntervalMs ?? 2_000;

  server.registerTool(
    'list_personas',
    {
      title: 'List personas',
      description:
        'List the personas of the studio. A persona is a character with a handle, and usually a cloned voice and reference photos of a face. Every image and every video belongs to one. Call this first to learn which handles exist.',
      annotations: READ_ONLY,
    },
    () =>
      run(async () => {
        const page = await api.get<PersonaPage>('/personas');
        return {
          personas: page.items.map(describePersona),
          ...(page.nextCursor !== undefined && {
            note: 'There are more personas than this list shows.',
          }),
        };
      }),
  );

  server.registerTool(
    'get_persona',
    {
      title: 'Check a persona',
      description:
        'Show one persona and whether it is ready: a video needs its cloned voice, and reference photos are needed only to keep its face in the images.',
      inputSchema: {
        handle: z.string().min(1).describe('The handle of the persona, for example "mara".'),
      },
      annotations: READ_ONLY,
    },
    ({ handle }) =>
      run(async () => {
        const persona = await findPersona(api, handle);
        const [voice, face] = await Promise.all([
          api.find<{ settings?: { language?: string } }>(`/personas/${persona.id}/voice-profile`),
          api.find<{ referenceAssetIds?: string[] }>(`/personas/${persona.id}/visual-identity`),
        ]);
        const referencePhotos = face?.referenceAssetIds?.length ?? 0;
        return {
          ...describePersona(persona),
          voice: {
            ready: voice !== undefined,
            ...(voice?.settings?.language !== undefined && { language: voice.settings.language }),
          },
          face: { ready: referencePhotos > 0, referencePhotos },
          canNarrateVideos: voice !== undefined,
        };
      }),
  );

  server.registerTool(
    'generate_image',
    {
      title: 'Generate images',
      description:
        'Start generating one or more images from a text prompt. Returns at once with a pipelineRunId: call wait_for_job with it, then list_assets to get the files. One image takes from one to several minutes on a home computer.',
      inputSchema: {
        personaHandle: z
          .string()
          .min(1)
          .describe('The handle of the persona the images belong to. See list_personas.'),
        prompt: imageShape.prompt.describe(
          'What the image shows, in English: subject, place, light and style.',
        ),
        negativePrompt: imageShape.negativePrompt.describe(
          'What the image must not show. It replaces the default list of the app; it is not added to it. Leave it out to keep the default.',
        ),
        aspect: imageShape.aspect.describe('Width to height. The default is 9:16, vertical.'),
        count: imageShape.count.describe('How many images to make from this prompt.'),
        seed: imageShape.seed.describe(
          'A fixed seed, to get the same image again from the same prompt and settings.',
        ),
      },
      annotations: STARTS_WORK,
    },
    ({ personaHandle, ...request }) =>
      run(async () => {
        const persona = await findPersona(api, personaHandle);
        const started = await api.post<{ pipelineRunId: string }>('/assets/image', {
          personaId: persona.id,
          ...request,
        });
        return {
          pipelineRunId: started.pipelineRunId,
          next: 'Call wait_for_job with this pipelineRunId.',
        };
      }),
  );

  server.registerTool(
    'import_script',
    {
      title: 'Save a video script',
      description: [
        'Save the script of a video that you wrote: the narration and the scenes. Nothing is generated yet. Returns a scriptId for start_video.',
        'The narration is structure.hook, then structure.beats, then structure.cta, read aloud in that order by the cloned voice of the persona. Count about 130 words for each minute.',
        'structure.shots are the scenes, one generated image each: "imagePrompt" says what the image shows, "durationSec" how long it stays, "transitionIn" may be "fade", and "motion" may be "zoom-in", "zoom-out", "pan-left" or "pan-right". Number them with "order" from 0.',
        'Make the shots last a few seconds longer in total than the narration, because the video ends when either one ends. Set structure.useIdentity to false when the persona only narrates and does not appear in the images.',
      ].join(' '),
      inputSchema: {
        personaHandle: scriptShape.personaHandle.describe(
          'The handle of the persona that narrates. It needs a cloned voice: see get_persona.',
        ),
        durationTargetSec: scriptShape.durationTargetSec.describe(
          'The length of the video in seconds.',
        ),
        ideaTitle: scriptShape.ideaTitle.describe('A short title for the video.'),
        ideaSummary: scriptShape.ideaSummary.describe('One or two sentences on the idea.'),
        ideaThemes: scriptShape.ideaThemes.describe('Topic tags, for example ["travel"].'),
        structure: scriptShape.structure.describe(
          'The narration (hook, beats, cta), the shots and the options of the video.',
        ),
      },
      annotations: STARTS_WORK,
    },
    (request) =>
      run(async () => {
        const imported = await api.post<{ scriptId: string }>('/scripts/import', request);
        return {
          scriptId: imported.scriptId,
          shots: request.structure.shots?.length ?? 0,
          next: 'Call start_video with this scriptId.',
        };
      }),
  );

  server.registerTool(
    'start_video',
    {
      title: 'Produce the video of a script',
      description:
        'Approve a saved script and start producing its video: the images, the narration, the editing and the captions. Returns at once with a pipelineRunId: call wait_for_job with it until the video is ready. A video takes several minutes, about two for each shot on a home computer. The finished video still waits for a person to review it before it can be published.',
      inputSchema: {
        scriptId: z.string().min(1).describe('The scriptId that import_script returned.'),
        seed: imageShape.seed.describe('A fixed seed for the images of this video.'),
      },
      annotations: STARTS_WORK,
    },
    ({ scriptId, seed }) =>
      run(async () => {
        const script = await api.get<{ personaId: string }>(
          `/scripts/${encodeURIComponent(scriptId)}`,
        );
        const voice = await api.find(`/personas/${script.personaId}/voice-profile`);
        if (voice === undefined) {
          throw new ApiError(
            'invalid_request',
            'The persona of this script has no cloned voice, and a video needs one. A person has to add it with ./scripts/create-persona.sh. Use get_persona to find a persona that can narrate.',
          );
        }
        await api.post(`/scripts/${encodeURIComponent(scriptId)}/approve`);
        const started = await api.post<{ pipelineRunId: string }>('/render-jobs', {
          scriptId,
          deliverables: ['short_video'],
          ...(seed !== undefined && { seed }),
        });
        return {
          pipelineRunId: started.pipelineRunId,
          next: 'Call wait_for_job with this pipelineRunId. Repeat it until the state is no longer "running".',
        };
      }),
  );

  server.registerTool(
    'get_job',
    {
      title: 'Check a job',
      description:
        'Show at once how far a run is: "running", "succeeded" or "failed", and the status of each stage. Use wait_for_job instead when you only want to know when it ends.',
      inputSchema: { pipelineRunId },
      annotations: READ_ONLY,
    },
    (args) => run(() => readJob(api, args.pipelineRunId)),
  );

  server.registerTool(
    'wait_for_job',
    {
      title: 'Wait for a job',
      description: `Wait until a run ends, for at most ${MAX_WAIT_SEC} seconds, and report its state. A long run is still "running" when the wait ends: call this again with the same pipelineRunId. That is normal for a video.`,
      inputSchema: {
        pipelineRunId,
        timeoutSec: z
          .number()
          .int()
          .min(1)
          .max(MAX_WAIT_SEC)
          .default(DEFAULT_WAIT_SEC)
          .describe('How long to wait before answering.'),
      },
      annotations: READ_ONLY,
    },
    (args) =>
      run(async () => {
        const deadline = Date.now() + args.timeoutSec * 1000;
        for (;;) {
          const job = await readJob(api, args.pipelineRunId);
          if (job.state !== 'running') return job;
          const left = deadline - Date.now();
          if (left <= 0) return job;
          await sleep(Math.min(pollIntervalMs, left));
        }
      }),
  );

  server.registerTool(
    'list_assets',
    {
      title: 'List the files of a job',
      description:
        'List what a run has produced so far: images, the narration audio and videos, each with its id and the path of the file. When a run made a video with captions and one without, the one in the "subtitle" stage is the finished video.',
      inputSchema: {
        pipelineRunId,
        type: z.enum(['image', 'audio', 'video']).optional().describe('Only this kind of file.'),
      },
      annotations: READ_ONLY,
    },
    (args) =>
      run(async () => {
        const page = await api.get<{ items: Asset[] }>('/assets', {
          pipelineRunId: args.pipelineRunId,
          type: args.type,
        });
        return { assets: page.items.map(describeAsset) };
      }),
  );

  server.registerTool(
    'get_asset',
    {
      title: 'Show one file',
      description:
        'Show one image, audio or video file: its kind, status, size and the path of the file on this computer.',
      inputSchema: {
        assetId: z.string().min(1).describe('The id of an asset, from list_assets.'),
      },
      annotations: READ_ONLY,
    },
    ({ assetId }) =>
      run(async () => {
        const asset = await api.get<Asset>(`/assets/${encodeURIComponent(assetId)}`);
        const localPath = localPathOf(asset.signedUrl);
        return {
          ...describeAsset(asset),
          ...(localPath !== undefined && { localPath }),
          ...(asset.metadata !== undefined && { metadata: asset.metadata }),
        };
      }),
  );
}

/**
 * Run a tool and turn its outcome into a tool result. An error becomes a
 * result marked `isError`, with a message the model can act on, and is not
 * thrown: a thrown error would reach the model as a protocol failure.
 */
async function run(work: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const data = await work();
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
  } catch (error: unknown) {
    const message =
      error instanceof ApiError
        ? error.message
        : `The tool failed: ${error instanceof Error ? error.message : String(error)}`;
    return { content: [{ type: 'text', text: message }], isError: true };
  }
}

async function findPersona(api: ApiClient, handle: string): Promise<Persona> {
  const page = await api.get<PersonaPage>('/personas');
  const persona = page.items.find((p) => p.handle === handle);
  if (persona) return persona;
  const known = page.items.map((p) => p.handle).join(', ');
  throw new ApiError(
    'not_found',
    `There is no persona with the handle "${handle}". ${
      known ? `The handles are: ${known}.` : 'There are no personas yet.'
    } A person creates one with ./scripts/create-persona.sh.`,
  );
}

async function readJob(api: ApiClient, id: string): Promise<JobSummary> {
  const job = await api.get<{ stages: JobStage[] }>(`/render-jobs/${encodeURIComponent(id)}`);
  return summarizeJob(id, job.stages);
}

function describePersona(persona: Persona): Record<string, unknown> {
  return {
    handle: persona.handle,
    displayName: persona.displayName,
    ...(persona.niche !== undefined && { niche: persona.niche }),
    ...(persona.status !== undefined && { status: persona.status }),
  };
}

function describeAsset(asset: Asset): Record<string, unknown> {
  const shotIndex = asset.metadata?.['shotIndex'];
  return {
    id: asset.id,
    type: asset.type,
    ...(asset.stage !== undefined && { stage: asset.stage }),
    ...(asset.status !== undefined && { status: asset.status }),
    ...(typeof shotIndex === 'number' && { shot: shotIndex }),
    ...(asset.mimeType !== undefined && { mimeType: asset.mimeType }),
    ...(asset.width !== undefined && { width: asset.width }),
    ...(asset.height !== undefined && { height: asset.height }),
    ...(asset.durationMs !== undefined && { durationMs: asset.durationMs }),
    ...(asset.sizeBytes !== undefined && { sizeBytes: asset.sizeBytes }),
    ...(asset.storagePath !== undefined && { storagePath: asset.storagePath }),
  };
}

/** With local storage the app links a file as `file:///path?ttl=…`. */
function localPathOf(signedUrl: string | undefined): string | undefined {
  if (!signedUrl?.startsWith('file://')) return undefined;
  const path = signedUrl.slice('file://'.length).split('?')[0];
  return path || undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
