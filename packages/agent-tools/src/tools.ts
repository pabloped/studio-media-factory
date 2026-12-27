import { readdir, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import {
  createPersonaRequest,
  createScheduleRequest,
  generateImageRequest,
  importScriptRequest,
} from '@aivg/contracts';
import { z } from 'zod';
import { ApiError, type ApiClient } from './api-client.js';
import { summarizeJob, type JobStage, type JobSummary } from './job-state.js';
import { defineTool, levelAllows, type AgentTool, type ToolLevel } from './tool.js';

export interface ToolOptions {
  /** Which tools to offer. Default: `create`. */
  level?: ToolLevel;
  /** Time between two looks at a job in `wait_for_job`. The tests shorten it. */
  pollIntervalMs?: number;
  /**
   * The longest one `wait_for_job` call may last. An MCP client gives up on a
   * call after about a minute, so the server keeps the default. The agent
   * loop of the app has no such limit and waits longer.
   */
  maxWaitSec?: number;
  /**
   * A folder of voice recordings a model may clone a voice from. Without it
   * there is no tool to give a persona a voice: a model never chooses a path
   * on the disk, only the name of a file in this folder.
   */
  voiceSamplesDir?: string;
}

/** `wait_for_job` answers before an MCP client gives up on the call. */
export const DEFAULT_MAX_WAIT_SEC = 50;

interface Persona {
  id: string;
  handle: string;
  displayName: string;
  niche?: string[];
  status?: string;
}

interface ReviewTask {
  id: string;
  assetId: string;
  stage: string;
  status: string;
  reviewerNote?: string;
  createdAt?: string;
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

const pipelineRunId = z
  .string()
  .min(1)
  .describe('The pipelineRunId that generate_image or start_video returned.');

// The inputs reuse the request schemas of the API, so a tool accepts exactly
// what the route behind it accepts. Only the descriptions are added here.
const imageShape = generateImageRequest.shape;
const scriptShape = importScriptRequest.shape;
const personaShape = createPersonaRequest.shape;
const scheduleShape = createScheduleRequest.shape;

const handle = z.string().min(1).describe('The handle of the persona, for example "mara".');

/**
 * The tools a model may call, bound to one app through `api`. Only the tools
 * that `options.level` allows are returned, in the order a client lists them.
 */
export function createTools(api: ApiClient, options: ToolOptions = {}): AgentTool[] {
  const level = options.level ?? 'create';
  const pollIntervalMs = options.pollIntervalMs ?? 2_000;
  const maxWaitSec = options.maxWaitSec ?? DEFAULT_MAX_WAIT_SEC;
  const voiceSamplesDir = options.voiceSamplesDir;

  const tools: AgentTool[] = [
    defineTool({
      name: 'list_personas',
      title: 'List personas',
      description:
        'List the personas of the studio. A persona is a character with a handle, and usually a cloned voice and reference photos of a face. Every image and every video belongs to one. Call this first to learn which handles exist.',
      level: 'create',
      readOnly: true,
      input: {},
      run: async () => {
        const page = await api.get<PersonaPage>('/personas');
        return {
          personas: page.items.map(describePersona),
          ...(page.nextCursor !== undefined && {
            note: 'There are more personas than this list shows.',
          }),
        };
      },
    }),

    defineTool({
      name: 'get_persona',
      title: 'Check a persona',
      description:
        'Show one persona and whether it is ready: a video needs its cloned voice, and reference photos are needed only to keep its face in the images.',
      level: 'create',
      readOnly: true,
      input: { handle },
      run: async (args) => {
        const persona = await findPersona(api, args.handle);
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
      },
    }),

    defineTool({
      name: 'generate_image',
      title: 'Generate images',
      description:
        'Start generating one or more images from a text prompt. Returns at once with a pipelineRunId: call wait_for_job with it, then list_assets to get the files. One image takes from one to several minutes on a home computer. An image with several faces can take much longer: when the app refines faces, each face adds about as much time as the image itself.',
      level: 'create',
      readOnly: false,
      input: {
        personaHandle: z
          .string()
          .min(1)
          .describe('The handle of the persona the images belong to. See list_personas.'),
        prompt: imageShape.prompt.describe(
          'What the image shows, in English: subject, place, light and style.',
        ),
        negativePrompt: imageShape.negativePrompt.describe(
          'What the image must not show. It replaces the default list of the app; it is not added to it. Leave it out to keep the default, which is written for a picture of one person: it keeps other people out, with words such as "multiple people". For a group, a couple or a crowd, send your own list without those words, for example "deformed, bad anatomy, extra limbs, blurry, low quality, watermark, text".',
        ),
        aspect: imageShape.aspect.describe('Width to height. The default is 9:16, vertical.'),
        count: imageShape.count.describe('How many images to make from this prompt.'),
        seed: imageShape.seed.describe(
          'A fixed seed, to get the same image again from the same prompt and settings.',
        ),
      },
      run: async ({ personaHandle, ...request }) => {
        const persona = await findPersona(api, personaHandle);
        const started = await api.post<{ pipelineRunId: string }>('/assets/image', {
          personaId: persona.id,
          ...request,
        });
        return {
          pipelineRunId: started.pipelineRunId,
          next: 'Call wait_for_job with this pipelineRunId.',
        };
      },
    }),

    defineTool({
      name: 'import_script',
      title: 'Save a video script',
      description: [
        'Save the script of a video that you wrote: the narration and the scenes. Nothing is generated yet. Returns a scriptId for start_video.',
        'The narration is structure.hook, then structure.beats, then structure.cta, read aloud in that order by the cloned voice of the persona. The voice reads from 130 to 150 words a minute, so 30 seconds is about 65 to 75 words. The exact length is known only when the voice stage ends, and it changes from one run to the next: a video a few seconds shorter or longer than what was asked for is normal, and is not a reason to make it again.',
        'structure.shots are the scenes, one generated image each: "imagePrompt" says what the image shows, "durationSec" how long it stays, "transitionIn" may be "fade", and "motion" may be "zoom-in", "zoom-out", "pan-left" or "pan-right". Number them with "order" from 0.',
        'structure.captionStyle is "classic" when you leave it out, and "none" makes a video without captions. The three "tiktok-" styles show the words one by one and need the Whisper service: the app refuses them when it is not enabled, so leave captionStyle out unless that style was asked for.',
        'Give every shot "startsAt", the part of the narration it starts with: "hook" for the first shot, then "beat:1", "beat:2" and so on, or "cta", in order. Each scene is then shown when its sentence is spoken, whatever pace the voice reads at, and "durationSec" is only an estimate.',
        'The video lasts as long as the narration. Give each shot the seconds its part of the narration takes, and make the shots last a few seconds longer in total: a narration that is longer than the shots is not cut, but every shot is then stretched in proportion. structure.useIdentity keeps the face of the persona in every image, and is on unless you set it to false. It is slow: each image then takes several minutes instead of one or two. Set it to false when the persona only narrates and does not appear in the images, and leave people out of the image prompts then.',
      ].join(' '),
      level: 'create',
      readOnly: false,
      input: {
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
      run: async (request) => {
        const imported = await api.post<{ scriptId: string }>('/scripts/import', request);
        return {
          scriptId: imported.scriptId,
          shots: request.structure.shots?.length ?? 0,
          next: 'Call start_video with this scriptId.',
        };
      },
    }),

    defineTool({
      name: 'start_video',
      title: 'Produce the video of a script',
      description:
        'Approve a saved script and start producing its video: the images, the narration, the editing and the captions. Returns at once with a pipelineRunId: call wait_for_job with it until the video is ready. A video takes several minutes, about two for each shot on a home computer. A video cannot be cancelled once it has started, and every job shares one GPU: a second video started while the first is running makes both take about twice as long. So do not start another video to correct the one that is running. Wait for it, and say what you would change. The finished video still waits for a person to review it before it can be published.',
      level: 'create',
      readOnly: false,
      input: {
        scriptId: z.string().min(1).describe('The scriptId that import_script returned.'),
        seed: imageShape.seed.describe('A fixed seed for the images of this video.'),
      },
      run: async ({ scriptId, seed }) => {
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
      },
    }),

    defineTool({
      name: 'get_job',
      title: 'Check a job',
      description:
        'Show at once how far a run is: "running", "succeeded" or "failed", the status of each stage, how long it has taken, and for a run that has not ended, the stage it is in, how many images are made so far and for how long the current job has been running. It cannot see inside one image: there is no percentage of it. Use wait_for_job instead when you only want to know when it ends.',
      level: 'create',
      readOnly: true,
      input: { pipelineRunId },
      run: (args) => readJob(api, args.pipelineRunId),
    }),

    defineTool({
      name: 'wait_for_job',
      title: 'Wait for a job',
      description: `Wait until a run ends, for at most ${maxWaitSec} seconds, and report its state. A long run is still "running" when the wait ends: the answer says which stage it is in, how many images are made so far and for how long the current job has been running. Call this again with the same pipelineRunId. That is normal for a video, and for an image with several faces. When a job has failed and the app is trying it again, the answer says so and gives the error: if the same error comes back, stop waiting and report it. A run that failed gives the error too.`,
      level: 'create',
      readOnly: true,
      input: {
        pipelineRunId,
        timeoutSec: z
          .number()
          .int()
          .min(1)
          .max(maxWaitSec)
          .default(Math.min(45, maxWaitSec))
          .describe('How long to wait before answering.'),
      },
      run: async (args) => {
        const deadline = Date.now() + args.timeoutSec * 1000;
        for (;;) {
          const job = await readJob(api, args.pipelineRunId);
          if (job.state !== 'running') return job;
          const left = deadline - Date.now();
          if (left <= 0) return job;
          await sleep(Math.min(pollIntervalMs, left));
        }
      },
    }),

    defineTool({
      name: 'list_assets',
      title: 'List the files of a job',
      description:
        'List what a run has produced so far: images, the narration audio and videos, each with its id and the path of the file. When a run made a video with captions and one without, the one in the "subtitle" stage is the finished video.',
      level: 'create',
      readOnly: true,
      input: {
        pipelineRunId,
        type: z.enum(['image', 'audio', 'video']).optional().describe('Only this kind of file.'),
      },
      run: async (args) => {
        const page = await api.get<{ items: Asset[] }>('/assets', {
          pipelineRunId: args.pipelineRunId,
          type: args.type,
        });
        return { assets: page.items.map(describeAsset) };
      },
    }),

    defineTool({
      name: 'get_asset',
      title: 'Show one file',
      description:
        'Show one image, audio or video file: its kind, status, size and the path of the file on this computer.',
      level: 'create',
      readOnly: true,
      input: {
        assetId: z.string().min(1).describe('The id of an asset, from list_assets.'),
      },
      run: async ({ assetId }) => {
        const asset = await api.get<Asset>(`/assets/${encodeURIComponent(assetId)}`);
        const localPath = localPathOf(asset.signedUrl);
        return {
          ...describeAsset(asset),
          ...(localPath !== undefined && { localPath }),
          ...(asset.metadata !== undefined && { metadata: asset.metadata }),
        };
      },
    }),

    defineTool({
      name: 'create_persona',
      title: 'Create a persona',
      description:
        'Create a new persona, a character that images and videos belong to. It starts with no face and no voice. To give it a face, generate a portrait with generate_image and pass the image to set_persona_face. Invent the character: do not base it on a real person.',
      level: 'create',
      readOnly: false,
      input: {
        handle: personaShape.handle.describe(
          'A short unique name: lowercase letters, digits and underscores.',
        ),
        displayName: personaShape.displayName.describe('The name shown to people.'),
        niche: personaShape.niche.describe('Topic tags, for example ["travel"].'),
      },
      run: async (request) => {
        const created = await api.post<Persona>('/personas', request);
        const active = await api.post<Persona>(`/personas/${created.id}/activate`);
        return {
          ...describePersona(active),
          next: 'Generate a portrait with generate_image, then call set_persona_face.',
        };
      },
    }),

    defineTool({
      name: 'set_persona_face',
      title: 'Give a persona its face',
      description:
        'Set the reference photos of a persona from images this studio generated, so that later images keep the same face. Pass the ids of one to ten image assets from list_assets. A clear portrait that looks at the camera works best. It replaces the reference photos the persona had.',
      level: 'create',
      readOnly: false,
      input: {
        handle,
        assetIds: z
          .array(z.string().min(1))
          .min(1)
          .max(10)
          .describe('Ids of generated images, from list_assets.'),
      },
      run: async (args) => {
        const persona = await findPersona(api, args.handle);
        await api.post(`/personas/${persona.id}/visual-identity`, {
          referenceAssetIds: args.assetIds,
        });
        return { handle: persona.handle, referencePhotos: args.assetIds.length };
      },
    }),
  ];

  if (voiceSamplesDir !== undefined) {
    tools.push(
      defineTool({
        name: 'set_persona_voice',
        title: 'Give a persona its voice',
        description:
          'Clone the voice of a persona from one of the recordings a person put in the voice samples folder. Pass the name of the file. When the name is wrong the answer lists the files that exist. A persona needs a voice to narrate a video.',
        level: 'create',
        readOnly: false,
        input: {
          handle,
          sample: z
            .string()
            .regex(
              /^[A-Za-z0-9][A-Za-z0-9._-]*\.wav$/,
              'must be the name of a .wav file, with no folder',
            )
            .describe('The name of a .wav file in the voice samples folder.'),
          language: z
            .string()
            .min(2)
            .max(10)
            .default('en')
            .describe('The language of the recording, as a code such as "en" or "es".'),
        },
        run: async (args) => {
          const persona = await findPersona(api, args.handle);
          const path = await resolveSample(voiceSamplesDir, args.sample);
          await api.post(`/personas/${persona.id}/voice-profile-from-path`, {
            path,
            language: args.language,
          });
          return { handle: persona.handle, voice: { ready: true, language: args.language } };
        },
      }),
    );
  }

  tools.push(
    defineTool({
      name: 'list_reviews',
      title: 'List the reviews that are waiting',
      description:
        'List the finished work that waits for a review before it can be published. Each review names the asset it is about: look at it with get_asset.',
      level: 'review',
      readOnly: true,
      input: {},
      run: async () => {
        const page = await api.get<{ items: ReviewTask[] }>('/reviews');
        return {
          reviews: page.items.map((review) => ({
            reviewId: review.id,
            assetId: review.assetId,
            stage: review.stage,
            status: review.status,
            ...(review.reviewerNote !== undefined && { note: review.reviewerNote }),
          })),
        };
      },
    }),

    defineTool({
      name: 'decide_review',
      title: 'Approve or reject a review',
      description:
        'Approve or reject a review. Approving lets the asset be published; rejecting marks the asset as rejected. Decide only on what you were asked to judge, and give the reason when you reject.',
      level: 'review',
      readOnly: false,
      input: {
        reviewId: z.string().min(1).describe('The reviewId, from list_reviews.'),
        decision: z.enum(['approve', 'reject']),
        note: z
          .string()
          .min(1)
          .max(1000)
          .optional()
          .describe('Why. Required when the decision is "reject".'),
      },
      run: async (args) => {
        const id = encodeURIComponent(args.reviewId);
        if (args.decision === 'reject') {
          if (args.note === undefined) {
            throw new ApiError('invalid_request', 'Give the reason in "note" when you reject.');
          }
          const rejected = await api.post<ReviewTask>(`/reviews/${id}/reject`, {
            reason: args.note,
          });
          return { reviewId: rejected.id, assetId: rejected.assetId, status: rejected.status };
        }
        const approved = await api.post<ReviewTask>(`/reviews/${id}/approve`, {
          ...(args.note !== undefined && { note: args.note }),
        });
        return { reviewId: approved.id, assetId: approved.assetId, status: approved.status };
      },
    }),

    defineTool({
      name: 'publish_video',
      title: 'Publish a reviewed video',
      description:
        'Publish a video whose review was approved. Publishing writes a package with the video and its caption to the export folder of the app; a person posts it from there. It fails while a review of the video is pending or rejected.',
      level: 'publish',
      readOnly: false,
      input: {
        assetId: z.string().min(1).describe('The id of the video asset, from list_assets.'),
        caption: scheduleShape.caption.describe('The text that goes with the video.'),
        hashtags: scheduleShape.hashtags.describe('Hashtags, each with its "#".'),
      },
      run: async (args) => {
        const asset = await api.get<{ id: string; personaId: string }>(
          `/assets/${encodeURIComponent(args.assetId)}`,
        );
        const persona = await api.get<Persona>(`/personas/${asset.personaId}`);
        const accounts = await api.get<{ items: Array<{ id: string; platform: string }> }>(
          '/publishing-accounts',
          { personaId: persona.id },
        );
        const account =
          accounts.items.find((a) => a.platform === 'manual') ??
          (await api.post<{ id: string }>('/publishing-accounts', {
            personaId: persona.id,
            platform: 'manual',
            accountHandle: persona.handle,
          }));
        const schedule = await api.post<{ id: string }>('/schedules', {
          accountId: account.id,
          assetId: asset.id,
          caption: args.caption,
          hashtags: args.hashtags,
          scheduledFor: new Date().toISOString(),
        });
        await api.post('/posts', { scheduleId: schedule.id });
        return {
          scheduleId: schedule.id,
          status: 'publishing',
          note: 'The package is being written to the export folder. A person posts it from there.',
        };
      },
    }),
  );

  return tools.filter((tool) => levelAllows(level, tool.level));
}

async function findPersona(api: ApiClient, handle: string): Promise<Persona> {
  const page = await api.get<PersonaPage>('/personas');
  const persona = page.items.find((p) => p.handle === handle);
  if (persona) return persona;
  const known = page.items.map((p) => p.handle).join(', ');
  throw new ApiError(
    'not_found',
    `There is no persona with the handle "${handle}". ${
      known
        ? `The handles are: ${known}. Use one of them, or make a new one with create_persona.`
        : 'There are no personas yet. Make one with create_persona.'
    }`,
  );
}

async function readJob(api: ApiClient, id: string): Promise<JobSummary> {
  const job = await api.get<{ stages: JobStage[]; imagesDone?: number }>(
    `/render-jobs/${encodeURIComponent(id)}`,
  );
  return summarizeJob(id, job.stages, undefined, job.imagesDone);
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

/**
 * The path of a voice recording, by its file name. The name was checked to
 * hold no folder, and the file has to be inside the samples folder itself
 * once links are followed.
 */
async function resolveSample(dir: string, name: string): Promise<string> {
  const root = await realpath(dir).catch(() => undefined);
  if (root === undefined) {
    throw new ApiError('invalid_request', 'The voice samples folder does not exist.');
  }
  const path = await realpath(join(root, name)).catch(() => undefined);
  if (path === undefined || !path.startsWith(`${root}${sep}`)) {
    const files = (await readdir(root)).filter((f) => f.endsWith('.wav')).sort();
    throw new ApiError(
      'not_found',
      `There is no recording named "${name}" in the voice samples folder. ${
        files.length > 0
          ? `The recordings are: ${files.join(', ')}.`
          : 'The folder has no .wav files.'
      }`,
    );
  }
  return path;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
