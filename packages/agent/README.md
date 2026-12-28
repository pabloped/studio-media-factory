# @aivg/agent

The agent loop: a language model works on a goal by calling tools, until it
answers or a limit stops it.

```ts
import { runAgentLoop } from '@aivg/agent';

const result = await runAgentLoop({
  systemPrompt,
  goal: 'make a 30-second video about walking every day, narrated by mara',
  tools, // from @aivg/agent-tools
  limits: { maxSteps: 30, maxCostUSD: 0.5, maxDurationSec: 1800 },
  chat, // asks the model for its next turn
  onStep, // called after each model turn and each tool call
  signal, // aborting it stops the run before its next step
});
```

## How it works

1. Check the limits and the cancel signal.
2. Ask the model for its next turn, with the conversation so far and the
   tools it may call.
3. If it answers, the run ends: the answer is the report.
4. If it asks for tools, run each one, give all the results back in one
   message, and go to 1.

The whole loop is one file, `src/loop.ts`, with no framework. It knows
nothing about a provider, a database or HTTP: the caller gives it `chat`,
which decides which model answers, and `onStep`, which stores the trace.
That is what lets the tests run it with a scripted model.

## What it guarantees

- **The conversation only grows.** A turn of the model goes back exactly as
  it came. Nothing it has seen is changed or removed.
- **Every tool call gets a result**, also a call to a tool that does not
  exist and a call made just before a cancel.
- **A tool that fails does not end the run.** Its error is the result, and
  the model decides what to do.
- **It never throws for something the model did.** A run ends with a status:
  `succeeded`, `stopped_steps`, `stopped_cost`, `stopped_time`, `cancelled`,
  `refused` or `failed`, and a sentence that says why.
- **The limits are checked before each turn.** The cost of a call is known
  when it returns, so the cost limit can be passed by one call.

## Where it is used

`services/api/src/agent/service.ts` runs it inside the app: the model is
reached through the router, each step is stored in Postgres, and the tools
call the routes of the app itself.

## Tests

```bash
npx vitest run packages/agent
```

More: [the agent guide](../../docs/setup/agent.md).
