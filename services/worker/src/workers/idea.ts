import { newPrefixedId, ValidationError } from '@aivg/core';
import type { ContentIdea, PersonaId, PipelineRunId, TenantId } from '@aivg/domain';
import type { LLMProvider } from '@aivg/providers';
import type { Runtime } from '@aivg/runtime';
import { z } from 'zod';
import { registerStageWorker, type BaseJobPayload } from './_helpers.js';

interface IdeaJob extends BaseJobPayload {
  tenantId: TenantId;
  personaId: PersonaId;
  pipelineRunId: PipelineRunId;
  count: number;
  themes?: string[];
}

// Shape we expect from the LLM. The prompt template asks for a JSON
// object `{ items: [...] }`, which is what generateStructured expects and
// what Ollama's JSON mode tends to produce. The parse function below also
// accepts a bare array, since 3B models flip-flop.
const ideaItemSchema = z.object({
  title: z.string().min(1),
  summary: z.string().min(1),
  themes: z.array(z.string()).default([]),
});
const ideaListSchema = z.object({
  items: z.array(ideaItemSchema).min(1).max(50),
});

type IdeaItem = z.infer<typeof ideaItemSchema>;

export function registerIdeaWorker(runtime: Runtime): void {
  registerStageWorker<IdeaJob>(runtime, 'idea-generation', async (payload, rt) => {
    const persona = await rt.persistence.personas.findById(payload.tenantId, payload.personaId);
    if (!persona) throw new Error(`persona not found: ${payload.personaId}`);

    // Pull language from the persona's voice profile so idea+script+audio
    // are all in the same language end-to-end. Default 'en'.
    const voiceProfile = await rt.persistence.voiceProfiles.findByPersona(persona.id);
    const language = voiceProfile?.settings.language ?? 'en';

    const rendered = await rt.prompts.render(
      'ideas.generate',
      {
        persona: { displayName: persona.displayName, niche: persona.niche, tone: 'casual' },
        themes: payload.themes ?? [],
        count: payload.count,
        language,
      },
      { tenantId: persona.tenantId },
    );

    // generateStructured with `format:'json'`. Ollama 3B sometimes
    // emits a bare JSON array, sometimes wraps in {items:[...]}, and
    // sometimes prepends prose. The parse function below normalizes
    // all three. Without this, the raw JSON string would land in
    // ContentIdea.summary, then the SCRIPT worker would feed that
    // JSON-as-text back to the LLM and it would enumerate 50+
    // beats trying to "complete" the list. Real bug we hit.
    const result = await rt.router.call<
      LLMProvider,
      { items: IdeaItem[] }
    >(
      {
        capability: 'llm',
        context: {
          tenantId: persona.tenantId,
          personaId: persona.id,
          pipelineRunId: payload.pipelineRunId,
          prompt: {
            templateId: rendered.templateId,
            version: rendered.templateVersion,
            hash: rendered.hash,
          },
        },
      },
      async (adapter) => {
        const out = await adapter.generateStructured({
          schemaName: 'IdeaList',
          schema: ideaListSchema,
          prompt: rendered.rendered,
          ...(rendered.systemPrompt !== undefined && { systemPrompt: rendered.systemPrompt }),
          temperature: 0.7,
          parse: (raw) => {
            const trimmed = raw.trim();
            // Strategy: locate the first '[' or '{' and parse from
            // there. Then normalize to {items: [...]} shape.
            const objStart = trimmed.indexOf('{');
            const arrStart = trimmed.indexOf('[');
            const start =
              objStart === -1 ? arrStart
              : arrStart === -1 ? objStart
              : Math.min(objStart, arrStart);
            if (start === -1) {
              throw new ValidationError(`LLM did not return JSON: ${trimmed.slice(0, 120)}`);
            }
            // Find matching close — naive but enough for the
            // expected shape. Fall back to lastIndexOf if depth
            // tracking breaks.
            const sliced = trimmed.slice(start);
            let parsed: unknown;
            try {
              parsed = JSON.parse(sliced);
            } catch {
              const lastClose = Math.max(
                sliced.lastIndexOf('}'),
                sliced.lastIndexOf(']'),
              );
              if (lastClose === -1) {
                throw new ValidationError(
                  `LLM JSON unparseable: ${sliced.slice(0, 200)}`,
                );
              }
              parsed = JSON.parse(sliced.slice(0, lastClose + 1));
            }
            const wrapped = Array.isArray(parsed) ? { items: parsed } : parsed;
            return ideaListSchema.parse(wrapped);
          },
          context: {
            tenantId: persona.tenantId,
            personaId: persona.id,
            pipelineRunId: payload.pipelineRunId,
          },
        });
        return { data: out.data.data, telemetry: out.telemetry };
      },
    );

    // Take up to `count` items from what the LLM returned. If it gave
    // fewer than asked, that's fine — the operator can re-run for more.
    const items = result.data.items.slice(0, Math.max(1, payload.count));
    for (const item of items) {
      const idea: ContentIdea = {
        id: newPrefixedId('i'),
        personaId: persona.id,
        title: item.title,
        summary: item.summary,
        themes: item.themes.length > 0 ? item.themes : payload.themes ?? [],
        status: 'proposed',
        createdAt: new Date().toISOString(),
      };
      await rt.persistence.contentIdeas.create(idea);
      await rt.pipeline.audit(
        persona.tenantId,
        'system',
        'idea.created',
        'ContentIdea',
        idea.id,
        { runId: payload.pipelineRunId },
      );
    }
  });
}
