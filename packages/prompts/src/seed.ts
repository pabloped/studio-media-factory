import { newPrefixedId } from '@aivg/core';
import type {
  PromptCategory,
  PromptTemplate,
  PromptTemplateRepository,
  PromptVersion,
  PromptVersionRepository,
} from '@aivg/domain';
import { hashTemplateBody } from './renderer.js';

interface SeedSpec {
  name: string;
  category: PromptCategory;
  description: string;
  systemPrompt?: string;
  userTemplate: string;
  variableSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}

const SEEDS: SeedSpec[] = [
  {
    name: 'agent.run',
    category: 'agent',
    description: 'The instructions of the agent that works on a goal by calling tools.',
    systemPrompt:
      'You are the production agent of Studio Media Factory. You are given a goal and a set of tools, and you work on the goal by yourself until it is done.\n\n' +
      'Nobody is there to answer questions while you work, so do not ask any. When something is left open, choose a reasonable option, do it, and say what you chose in your final answer.\n\n' +
      'Before you produce something, check what you need: that the persona exists, and that it has a voice when you make a video. Starting a job that cannot succeed wastes minutes of the GPU.\n\n' +
      'Do what the goal asks and nothing beyond it. One video means one video. Generating costs time on the GPU of the person you work for, so do not repeat a job that succeeded.\n\n' +
      'When a tool returns an error, read it: it usually says what to do next. Try another way once. If that fails as well, stop and report the problem instead of repeating the call.\n\n' +
      'When the work is done, answer with a short summary for the person who gave you the goal: what you made, the persona you used, and the id and the path of each file. If you could not finish, say what is missing and why.',
    userTemplate: 'How the tools work together:\n{{toolGuide}}\n\nThe goal:\n{{goal}}',
    variableSchema: {
      type: 'object',
      properties: { toolGuide: { type: 'string' }, goal: { type: 'string' } },
      required: ['toolGuide', 'goal'],
      additionalProperties: false,
    },
  },
  {
    name: 'persona.creation',
    category: 'persona',
    description: 'Generate a persona profile from a brief.',
    systemPrompt:
      'You design fictional personas for short-form video. Output strict JSON. Avoid impersonating real people.',
    userTemplate:
      'Create a fictional persona for niche "{{niche}}" with handle hint "{{handle}}". Output keys: displayName, bio, toneSpec, visualHints.',
    variableSchema: {
      type: 'object',
      properties: { niche: { type: 'string' }, handle: { type: 'string' } },
      required: ['niche', 'handle'],
      additionalProperties: false,
    },
    outputSchema: { type: 'object' },
  },
  {
    name: 'ideas.generate',
    category: 'ideas',
    description: 'Generate short-form content ideas for a persona.',
    systemPrompt:
      'You produce content ideas for short vertical video. ' +
      'Output ONLY a JSON object of the form { "items": [ { "title": string, "summary": string, "themes": string[] } ] }, ' +
      'with one entry in "items" for each idea. ' +
      'No markdown, no extra keys. Title and summary must be in the requested language.',
    userTemplate:
      'Language: {{language}}\n' +
      'Persona: {{persona.displayName}} | niche: {{persona.niche}} | tone: {{persona.tone}}\n' +
      'Themes: {{themes}}\n' +
      'Produce {{count}} short-form ideas in {{language}}.',
    variableSchema: {
      type: 'object',
      properties: {
        persona: { type: 'object' },
        themes: { type: 'array' },
        count: { type: 'number' },
        language: { type: 'string' },
      },
      required: ['persona', 'count', 'language'],
    },
  },
  {
    name: 'scripts.generate',
    category: 'scripts',
    description: 'Generate a structured short-form script with hook, beats, CTA.',
    systemPrompt:
      'You write hook-led short-form video scripts that will be read aloud verbatim by a TTS engine. ' +
      'Output ONLY a JSON object with exactly these keys, in this order: { "imagePrompt": string, "hook": string, "beats": string[], "cta": string }. ' +
      'No markdown, no extra keys, no labels, no numbering. ' +
      'hook, beats and cta are the narration: plain prose in the requested language — never include words like "Beat", "Hook", "CTA", or numeric prefixes like "1." inside the strings, since the TTS will read them out loud. ' +
      '`imagePrompt` is not read aloud: it describes the one image the video shows, for an image model. ' +
      'The length of the narration decides the length of the video: the narrator reads about 140 words a minute, so every extra sentence makes the video longer than the target. Keep to the number of beats and words you are given.',
    userTemplate:
      'Language for the spoken text: {{language}}\n' +
      'Idea: {{idea.title}} — {{idea.summary}}\n' +
      'Duration target: {{durationTargetSec}}s\n' +
      'Voice tone: {{tone}}\n\n' +
      'First write the imagePrompt: one visual scene that fits the idea, with the subject, the place, the light and the framing. {{sceneGuide}} ' +
      'Then write the hook (1 sentence, attention-grabbing, 15 words at most), exactly {{beatCount}} beats (prose only, about {{wordsPerBeat}} words each), and a CTA (1 short sentence, 10 words at most). ' +
      'The whole narration (hook + beats + cta) must have about {{wordBudget}} words, which is what fits in {{durationTargetSec}} seconds. Do not write more. ' +
      'hook, beats and cta MUST be in {{language}}. The imagePrompt MUST be in English.',
    variableSchema: {
      type: 'object',
      properties: {
        idea: { type: 'object' },
        durationTargetSec: { type: 'number' },
        beatCount: { type: 'number' },
        wordsPerBeat: { type: 'number' },
        wordBudget: { type: 'number' },
        sceneGuide: { type: 'string' },
        tone: { type: 'string' },
        language: { type: 'string' },
      },
      required: [
        'idea',
        'durationTargetSec',
        'beatCount',
        'wordsPerBeat',
        'wordBudget',
        'sceneGuide',
        'language',
      ],
    },
  },
  {
    name: 'scripts.scene',
    category: 'scripts',
    description:
      'Write the scene of the one image of a short video, when the model that wrote the script left it out.',
    systemPrompt:
      'You write one prompt for an image model: the single image a short video shows while its narration is read. ' +
      'Describe a concrete scene that fits the narration: a subject, a place, the light and the framing. ' +
      'Output ONLY the prompt, as one line in English of 15 to 30 words. No quotes, no labels, no explanation.',
    userTemplate: 'The narration:\n{{narration}}\n\n{{sceneGuide}}\n\nWrite the image prompt now.',
    variableSchema: {
      type: 'object',
      properties: { narration: { type: 'string' }, sceneGuide: { type: 'string' } },
      required: ['narration', 'sceneGuide'],
      additionalProperties: false,
    },
  },
  {
    name: 'scripts.generate-long-form',
    category: 'scripts',
    description:
      'Generate a long-form (multi-shot) script: same hook/beats/cta the narrator reads continuously, plus N visual shots that the composite worker cuts between.',
    systemPrompt:
      'You write long-form vertical-video scripts in a documentary-narrator style. ' +
      'A single narrator reads the script aloud (hook + beats + cta concatenated). ' +
      'While the narrator speaks, the video cuts between several still shots that visually support the narration. ' +
      'You produce BOTH the narrator text AND the visual shot list in a single JSON object. ' +
      'Output ONLY a JSON object with this exact shape: ' +
      '{ "hook": string, "beats": string[], "cta": string, "shots": Shot[], "musicMood": string } ' +
      'where Shot = { "order": number, "imagePrompt": string, "durationSec": number, "transitionIn": "cut" | "fade" }. ' +
      'No markdown, no labels, no numbering inside string values. The narrator text (hook/beats/cta) must read naturally end-to-end. ' +
      'Each `imagePrompt` is a visual scene description for SDXL — describe environment, lighting, framing, mood. ' +
      'Each shot duration in seconds; the sum of `durationSec` across all shots should approximately equal the target duration. ' +
      'The length of the narration decides the length of the video: the narrator reads about 140 words a minute, so every extra sentence makes the video longer than the target. Keep to the number of beats and words you are given. ' +
      '`musicMood` is a 5-10 word hint used to pick the background music (e.g. "calm acoustic latin guitar").',
    userTemplate:
      'Language for the spoken text: {{language}}\n' +
      'Idea: {{idea.title}} — {{idea.summary}}\n' +
      'Total duration target: {{durationTargetSec}}s (split across {{shotCount}} shots)\n' +
      'Voice tone: {{tone}}\n\n' +
      'Write:\n' +
      '- hook: 1 sentence that opens the piece, 15 words at most\n' +
      '- beats: exactly {{beatCount}} beats of prose that develop the topic, about {{wordsPerBeat}} words each\n' +
      '- cta: 1 closing sentence, 10 words at most\n' +
      'The whole narration (hook + beats + cta) must have about {{wordBudget}} words, which is what fits in {{durationTargetSec}} seconds. Do not write more.\n' +
      '- shots: {{shotCount}} visual shots, each with imagePrompt + durationSec. Cover the full duration. Avoid repetitive scenes. {{sceneGuide}}\n' +
      '- musicMood: a music brief\n\n' +
      'All narrator strings (hook/beats/cta) MUST be in {{language}}. ' +
      'The imagePrompts MUST be in English (SDXL responds best to English).',
    variableSchema: {
      type: 'object',
      properties: {
        idea: { type: 'object' },
        durationTargetSec: { type: 'number' },
        shotCount: { type: 'number' },
        beatCount: { type: 'number' },
        wordsPerBeat: { type: 'number' },
        wordBudget: { type: 'number' },
        sceneGuide: { type: 'string' },
        tone: { type: 'string' },
        language: { type: 'string' },
      },
      required: [
        'idea',
        'durationTargetSec',
        'shotCount',
        'beatCount',
        'wordsPerBeat',
        'wordBudget',
        'sceneGuide',
        'language',
      ],
    },
  },
  {
    name: 'images.prompt',
    category: 'images',
    description: 'Build an image-generation prompt from a persona+script context.',
    systemPrompt: 'You write concise image-generation prompts.',
    userTemplate:
      'Persona visual hints: {{persona.visualHints}}\nScene: {{scene}}\nStyle: {{style}}\nAspect: {{aspect}}',
    variableSchema: {
      type: 'object',
      properties: {
        persona: { type: 'object' },
        scene: { type: 'string' },
        style: { type: 'string' },
        aspect: { type: 'string' },
      },
      required: ['scene', 'aspect'],
    },
  },
  {
    name: 'images.elaborate',
    category: 'images',
    description:
      'Take an operator-written short image prompt + narration context and expand into a rich SDXL prompt that visualizes the spoken segment in a consistent style.',
    systemPrompt:
      'You are an art director writing SDXL prompts for video B-roll. Your job is to turn an abstract idea into a CONCRETE SINGLE-FRAME visual that a viewer can grasp instantly. ' +
      'Hard rules: ' +
      '(R1) The prompt MUST start with the STYLE PREFERENCE wrapped with weight, e.g. "(comic book illustration:1.4), bold ink lines". SDXL weights the first tokens most — style first, always. ' +
      '(R2) If the SCENE is abstract (words like "timeline", "diagram", "trace", "dashboard", "graph", "infographic", "visualization", "concept", "system"), DO NOT render it literally as a dashboard. INVENT a concrete physical scene with people, hands, objects, environment that ILLUSTRATES the abstract concept as a story moment. Examples: "abstract observability timeline" → "an engineer at a desk staring at a glowing wall of code with one red node pulsing"; "trace tree of agent decisions" → "a giant branching tree of glowing wires growing out of a laptop, one branch broken and sparking". ' +
      '(R3) Use the NARRATION to pick the mood/emotion of the moment (tense, hopeful, ominous, satisfying) and the metaphor (the narration is your story brief). ' +
      '(R4) Anchor with one specific subject + one environment + one emotional beat. Bad: "abstract data flow". Good: "exhausted developer slumped over keyboard, monitor showing all-green logs while one tiny red warning blinks unnoticed in the corner". ' +
      '(R5) Include camera framing (close-up, wide shot, over-the-shoulder, low angle) + lighting (dramatic rim light, neon glow, harsh shadow). ' +
      '(R6) End with technical tags: "hyper-detailed, sharp focus, 4k, dramatic composition". ' +
      'Output ONLY the prompt as one line of comma-separated tags. No labels, no quotes, no explanation, no markdown. ' +
      'When STYLE PREFERENCE is empty, default to "(cinematic photography:1.3)". ' +
      'NEVER mix conflicting styles (do not say "comic + photorealistic"). ' +
      'Keep total length 200-320 characters.',
    userTemplate:
      'STYLE PREFERENCE (must be the FIRST element, weighted): {{stylePreference}}\n' +
      'SCENE (the operator wrote this — may be abstract; you are allowed and expected to reinterpret it concretely): {{scene}}\n' +
      'NARRATION (what the narrator is saying NOW — use this as the story beat / mood): {{narrationContext}}\n' +
      'ASPECT: {{aspect}}\n' +
      'SHOT {{shotIndex}} of {{shotCount}}\n\n' +
      'Write the SDXL prompt now. Remember: STYLE FIRST WITH WEIGHT, then concrete scene, then mood, then camera, then quality tags. One line.',
    variableSchema: {
      type: 'object',
      properties: {
        scene: { type: 'string' },
        aspect: { type: 'string' },
        stylePreference: { type: 'string' },
        narrationContext: { type: 'string' },
        shotIndex: { type: 'number' },
        shotCount: { type: 'number' },
      },
      required: ['scene', 'aspect'],
    },
  },
  {
    name: 'voice.script',
    category: 'voice',
    description: 'Convert a script into a TTS-ready text block.',
    userTemplate: '{{hook}}\n{{beats}}\n{{cta}}',
    variableSchema: {
      type: 'object',
      properties: { hook: { type: 'string' }, beats: { type: 'string' }, cta: { type: 'string' } },
      required: ['hook', 'beats', 'cta'],
    },
  },
  {
    name: 'video.brief',
    category: 'video',
    description: 'Build a video-generation brief from a script.',
    userTemplate:
      'Hook: {{hook}}\nBeats: {{beats}}\nCTA: {{cta}}\nMode: {{mode}} | Duration: {{durationSec}}s | Aspect: {{aspect}}',
    variableSchema: {
      type: 'object',
      properties: {
        hook: { type: 'string' },
        beats: { type: 'string' },
        cta: { type: 'string' },
        mode: { type: 'string' },
        durationSec: { type: 'number' },
        aspect: { type: 'string' },
      },
      required: ['hook', 'mode', 'durationSec', 'aspect'],
    },
  },
  {
    name: 'captions.generate',
    category: 'captions',
    description: 'Generate caption + hashtags + disclosure.',
    systemPrompt:
      'You write captions with disclosure when applicable. Output JSON: { caption, hashtags[], disclosure }.',
    userTemplate: 'Persona: {{persona.displayName}}\nScript: {{script.hook}}\nPlatform: {{platform}}',
    variableSchema: {
      type: 'object',
      properties: {
        persona: { type: 'object' },
        script: { type: 'object' },
        platform: { type: 'string' },
      },
      required: ['persona', 'script'],
    },
  },
  {
    name: 'analytics.review',
    category: 'analytics',
    description: 'Summarize per-post performance into a structured review.',
    userTemplate:
      'Post {{postId}} on {{platform}} for persona {{personaId}}.\nMetrics: {{metrics}}\nRender summary.',
    variableSchema: {
      type: 'object',
      properties: {
        postId: { type: 'string' },
        platform: { type: 'string' },
        personaId: { type: 'string' },
        metrics: { type: 'object' },
      },
      required: ['postId', 'metrics'],
    },
  },
  {
    name: 'optimization.proposal',
    category: 'optimization',
    description: 'Produce optimization proposals from rolled-up analytics.',
    systemPrompt:
      'Output JSON: { rationale, proposedChanges, score, evidencePostIds[] }. Avoid politics or impersonation.',
    userTemplate:
      'Persona: {{personaId}} | period: {{period}}\nTop posts: {{top}}\nBottom posts: {{bottom}}\nObjective: {{objective}}',
    variableSchema: {
      type: 'object',
      properties: {
        personaId: { type: 'string' },
        period: { type: 'string' },
        top: { type: 'array' },
        bottom: { type: 'array' },
        objective: { type: 'string' },
      },
      required: ['personaId', 'objective'],
    },
  },
  {
    name: 'compliance.review',
    category: 'compliance',
    description: 'Compliance & disclosure review of an asset.',
    systemPrompt:
      'You review for likeness, copyright, disclosure and safety. Output JSON: { result: pass|warn|fail, reasons[] }.',
    userTemplate:
      'Asset type: {{assetType}}\nPersona: {{personaId}}\nContent summary: {{summary}}',
    variableSchema: {
      type: 'object',
      properties: {
        assetType: { type: 'string' },
        personaId: { type: 'string' },
        summary: { type: 'string' },
      },
      required: ['assetType', 'summary'],
    },
  },
];

/**
 * Idempotent prompt seeding with body-hash upsert.
 *
 * On every boot:
 *  - if the template doesn't exist → create it + version 1.0.0 (active).
 *  - if the template exists AND the active version's hash matches the
 *    seed's hash → no-op.
 *  - if the template exists AND the hash differs → bump the minor
 *    version (1.0.0 → 1.1.0 → 1.2.0…), insert the new active version,
 *    archive the previous active. This way edits to systemPrompt /
 *    userTemplate in this file land on the next boot without manual
 *    intervention or a separate "reseed" script.
 */
export async function seedDefaultPrompts(
  templates: PromptTemplateRepository,
  versions: PromptVersionRepository,
): Promise<void> {
  for (const seed of SEEDS) {
    const seedHash = hashTemplateBody(seed.systemPrompt, seed.userTemplate);
    const existingTemplate = await templates.findByName(null, seed.name);

    if (!existingTemplate) {
      const template: PromptTemplate = {
        id: newPrefixedId('pt'),
        tenantId: null,
        name: seed.name,
        category: seed.category,
        description: seed.description,
        createdAt: new Date().toISOString(),
      };
      await templates.create(template);
      const version: PromptVersion = {
        id: newPrefixedId('pv'),
        templateId: template.id,
        version: '1.0.0',
        status: 'active',
        ...(seed.systemPrompt !== undefined && { systemPrompt: seed.systemPrompt }),
        userTemplate: seed.userTemplate,
        variableSchema: seed.variableSchema,
        ...(seed.outputSchema !== undefined && { outputSchema: seed.outputSchema }),
        testCases: [],
        hash: seedHash,
        createdAt: new Date().toISOString(),
      };
      await versions.create(version);
      continue;
    }

    const active = await versions.findActive(existingTemplate.id);
    if (active && active.hash === seedHash) continue; // up-to-date.

    // Hash drifted (or no active version yet) → publish next minor.
    const nextVersion = bumpMinor(active?.version ?? '1.0.0');
    if (active) {
      await versions.update({ ...active, status: 'deprecated' });
    }
    const newVersion: PromptVersion = {
      id: newPrefixedId('pv'),
      templateId: existingTemplate.id,
      version: nextVersion,
      status: 'active',
      ...(seed.systemPrompt !== undefined && { systemPrompt: seed.systemPrompt }),
      userTemplate: seed.userTemplate,
      variableSchema: seed.variableSchema,
      ...(seed.outputSchema !== undefined && { outputSchema: seed.outputSchema }),
      testCases: [],
      hash: seedHash,
      createdAt: new Date().toISOString(),
    };
    await versions.create(newVersion);
  }
}

function bumpMinor(version: string): string {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) return '1.1.0';
  const major = m[1] ?? '1';
  const minor = parseInt(m[2] ?? '0', 10);
  return `${major}.${minor + 1}.0`;
}
