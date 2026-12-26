# @aivg/agent-tools

The tools a language model can call to use Studio Media Factory: list and
create personas, generate images, save a script, produce its video, follow
the job, get the files, and at a higher level review and publish.

Each tool is one request to the API of the app. The tools do not depend on
how the model is reached, so two things share this one list:

- the [MCP server](../../services/mcp), for an AI assistant outside the app;
- the [agent](../agent) that runs inside the app.

## What is in it

| File | What it holds |
|---|---|
| `src/tool.ts` | What a tool is, the three levels (`create`, `review`, `publish`), and `defineTool`, which builds a tool from its typed definition |
| `src/tools.ts` | The 15 tools: their descriptions for the model, their inputs and the requests they send |
| `src/api-client.ts` | The only place that talks to the app. It adds the key and turns every failure into a message the model can act on |
| `src/job-state.ts` | The rule that tells whether a run is running, succeeded or failed, and how far it is |
| `src/guide.ts` | The text that tells the model how the tools work together. It names only the tools in the set |

## How a tool is defined

One of them, with its body shortened:

```ts
defineTool({
  name: 'get_persona',
  title: 'Check a persona',
  // Written for the model: what the tool does and when to call it.
  description:
    'Show one persona and whether it is ready: a video needs its cloned voice, and reference photos are needed only to keep its face in the images.',
  level: 'create',
  readOnly: true,
  input: { handle: z.string().min(1).describe('The handle of the persona, for example "mara".') },
  run: async (args) => {
    const persona = await findPersona(api, args.handle);
    // ...reads its voice and its face, and returns what the model needs.
  },
});
```

The input is a set of [zod](https://zod.dev) types, taken from the schemas
of the API in `@aivg/contracts` where one exists. From that one definition
come the check of the input when the tool runs, the TypeScript types, and
the JSON Schema that is sent to the model.

`execute` never throws. A wrong input or a failed request comes back as
`{ ok: false, error }`, with a message for the model.

## Use

```ts
import { ApiClient, createTools, describeTools } from '@aivg/agent-tools';

const api = new ApiClient({ apiUrl: 'http://localhost:3000', apiKey });
const tools = createTools(api, { level: 'create' });
const guide = describeTools(tools);
```

## Tests

```bash
npx vitest run packages/agent-tools
```

The tools against the real app are tested through the MCP server, in
`services/mcp/src/server.test.ts`.

More: [the MCP guide](../../docs/setup/mcp-server.md) and
[the agent guide](../../docs/setup/agent.md).
