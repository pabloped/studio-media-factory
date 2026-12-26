import { z } from 'zod';
import { ApiError } from './api-client.js';

/**
 * How much a set of tools may do. Each level includes the ones before it.
 *
 * - `create`: read, generate, and set up personas.
 * - `review`: also approve or reject the reviews of finished work.
 * - `publish`: also publish what a review has approved.
 */
export const TOOL_LEVELS = ['create', 'review', 'publish'] as const;
export type ToolLevel = (typeof TOOL_LEVELS)[number];

/** True when a tool of level `needed` is allowed at level `granted`. */
export function levelAllows(granted: ToolLevel, needed: ToolLevel): boolean {
  return TOOL_LEVELS.indexOf(needed) <= TOOL_LEVELS.indexOf(granted);
}

/** What a tool call produced: data for the model, or a message it can act on. */
export type ToolOutcome = { ok: true; data: unknown } | { ok: false; error: string };

/**
 * A tool that a model can call. It does not depend on how the model is
 * reached: the MCP server and the agent loop of the app use the same list.
 */
export interface AgentTool {
  name: string;
  title: string;
  /** Written for the model: what the tool does and when to call it. */
  description: string;
  /** The lowest level that may use the tool. */
  level: ToolLevel;
  /** True when the tool starts nothing and changes nothing. */
  readOnly: boolean;
  /** The input fields, as zod types with their descriptions. */
  shape: z.ZodRawShape;
  /** The same input as a JSON Schema, the form the model APIs take. */
  inputJsonSchema(): Record<string, unknown>;
  /**
   * Check the input and run the tool. It never throws: a wrong input or a
   * failed request comes back as `{ ok: false }` with a message for the model.
   */
  execute(input: unknown): Promise<ToolOutcome>;
}

export interface ToolSpec<Shape extends z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  level: ToolLevel;
  readOnly: boolean;
  input: Shape;
  run(args: z.infer<z.ZodObject<Shape>>): Promise<unknown>;
}

/** Build an `AgentTool` from its typed definition. */
export function defineTool<Shape extends z.ZodRawShape>(spec: ToolSpec<Shape>): AgentTool {
  const schema = z.object(spec.input);
  return {
    name: spec.name,
    title: spec.title,
    description: spec.description,
    level: spec.level,
    readOnly: spec.readOnly,
    shape: spec.input,
    inputJsonSchema() {
      // The schema of what the tool takes in: a field with a default is
      // optional for the model. Draft 7 is the dialect the model APIs read.
      const jsonSchema = z.toJSONSchema(schema, {
        target: 'draft-7',
        io: 'input',
      }) as Record<string, unknown>;
      // The model APIs want the schema itself, without the dialect marker.
      delete jsonSchema['$schema'];
      // A tool takes the fields it declares and no others.
      jsonSchema['additionalProperties'] = false;
      return jsonSchema;
    },
    async execute(input: unknown): Promise<ToolOutcome> {
      const parsed = schema.safeParse(input ?? {});
      if (!parsed.success) {
        return {
          ok: false,
          error: `Invalid input for ${spec.name}: ${describeIssues(parsed.error)}`,
        };
      }
      try {
        return { ok: true, data: await spec.run(parsed.data) };
      } catch (error: unknown) {
        const message =
          error instanceof ApiError
            ? error.message
            : `The tool failed: ${error instanceof Error ? error.message : String(error)}`;
        return { ok: false, error: message };
      }
    },
  };
}

function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) =>
      issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message,
    )
    .join('; ');
}
