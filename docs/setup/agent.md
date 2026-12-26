# The agent

The agent turns a goal in plain words into finished work. You write what you
want; a language model plans it and does it by calling the tools of the app:
it picks a persona, writes the script, starts the video, waits for it and
reports the file.

```bash
./scripts/agent.sh "make a 30-second video about the benefits of walking every day, narrated by mara, with four scenes"
```

It is the same work the scripts do, with one difference. A script follows
fixed steps. The agent decides its steps from what each tool returns, so it
can check that a persona has a voice before it starts, read an error and try
another way, or stop and say what is missing.

The loop runs inside the app. If you already use an AI assistant that speaks
MCP, the [MCP server](mcp-server.md) gives it the same tools instead.

## How it works

```mermaid
flowchart TD
    G["Goal, in plain words"] --> L{"A limit reached, or cancelled?"}
    L -- yes --> S["Stop and say why"]
    L -- no --> M["Ask the model for its next turn"]
    M -- "it answers" --> D["Done: the answer is the report"]
    M -- "it asks for tools" --> T["Run each tool through the API"]
    T --> R["Give the results back to the model"]
    R --> L
```

1. The app sends the model the goal, the instructions of the agent and the
   list of tools it may call.
2. The model either answers, which ends the run, or asks for one or more
   tools.
3. The app runs each tool. A tool is a request to the API of the app itself,
   with the role of an operator, so every rule of the API applies: the input
   is validated, the action is audited, and a video still waits for a review.
4. The results go back to the model, and the loop repeats.

A tool that fails does not end the run. Its error goes back to the model as
the result, and the model decides what to do next.

## Limits

A run stops when it reaches a limit, and says which one.

| Limit | Default | What it counts |
|---|---|---|
| `AGENT_MAX_STEPS` | 30 | How many times the model is asked |
| `AGENT_MAX_COST_USD` | 0.50 | What the model calls cost in total |
| `AGENT_MAX_DURATION_SEC` | 1800 | How long the run lasts |

The limits are checked before each turn of the model. The cost of a call is
known only when it returns, so the cost limit can be passed by one call.

A request can lower a limit for one run, and never raise it above what the
app is configured to allow:

```bash
MAX_STEPS=10 MAX_COST_USD=0.05 ./scripts/agent.sh "..."
```

The limits bound what the model spends. They do not bound the GPU time of
the jobs it starts: a video the agent started keeps rendering after the run
stops.

`Ctrl+C` in `agent.sh` cancels the run before its next step.

## Levels

`AGENT_LEVEL` decides which tools the agent gets. They are the same
[levels](mcp-server.md#levels-how-much-the-assistant-may-do) as in the MCP
server.

| Level | The agent can |
|---|---|
| `create` (default) | Read, generate images and videos, and create personas |
| `review` | Also approve or reject the reviews of finished work |
| `publish` | Also publish what a review approved |

At the default level the agent produces a video and cannot approve it: the
review is yours. A request can ask for a lower level than the configured one,
and never for a higher one.

## Which model

The agent needs a model that can call tools well for many steps in a row.

| Model | Setting | Notes |
|---|---|---|
| Hosted, through the Claude API | `AGENT_LLM_VENDOR=anthropic` | The reliable choice. The default model is the cheapest one. Each call costs money and sends the conversation to the API. See [the guide](hosted-llm-claude.md) |
| Local, through Ollama | `AGENT_LLM_VENDOR=local-ollama` | Free and private. The model must support tool calling. The default `llama3.2:3b` is too small for this: it calls a tool or two and then makes up the rest, and one turn takes minutes on a CPU. Use a larger model |
| None | not set | The default language model of the app. With the placeholder provider the agent answers one line and calls no tool, which is enough to try the routes |

`AGENT_MODEL` names a model other than the default of the provider.

When `AGENT_LLM_VENDOR` is set, only that provider answers. A run fails
when it cannot be reached; it does not move to another one.

## Follow a run

`agent.sh` prints each step as it happens: what the model said, each tool it
called and what came back.

```text
==> Goal: which personas exist?
    run=ar_5f0c…  level=create  limits={"maxSteps":30,"maxCostUSD":0.5,"maxDurationSec":1800}
[0] model: (calls list_personas)
[1] list_personas({}) → {"personas":[{"handle":"mara","displayName":"Mara"}]}
[2] model: There is one persona, mara.

==> succeeded: The model finished.
    model calls=2  tokens in=2901 out=118  cost=$0  model=local-ollama/llama3.2:3b
```

A step is cut to 160 characters, to keep the terminal readable. `FULL=1`
prints every step whole:

```bash
FULL=1 ./scripts/agent.sh "which personas exist?"
```

The app writes the same steps on its own standard output, the terminal of
`npm run dev:all`, as each one happens. They are JSON lines, like the rest of
its log:

```text
{"level":"info","service":"api","runId":"ar_5f0c…","startedBy":"operator","goal":"which personas exist?","toolLevel":"create","limits":{"maxSteps":30,"maxCostUSD":0.5,"maxDurationSec":1800},"msg":"agent run started"}
{"level":"info","service":"api","runId":"ar_5f0c…","step":0,"text":"","toolCalls":[{"name":"list_personas","input":{}}],"stopReason":"tool_calls","vendor":"local-ollama","model":"llama3.2:3b","inputTokens":1450,"outputTokens":21,"costUSD":0,"durationMs":8120,"msg":"agent model turn"}
{"level":"info","service":"api","method":"GET","url":"/api/v1/personas","status":200,"durationMs":4,"msg":"request"}
{"level":"info","service":"api","runId":"ar_5f0c…","step":1,"tool":"list_personas","input":{},"ok":true,"durationMs":6,"output":"{\"personas\":[{\"handle\":\"mara\"}]}","msg":"agent tool call"}
{"level":"info","service":"api","runId":"ar_5f0c…","step":2,"text":"There is one persona, mara.","toolCalls":[],"stopReason":"end","msg":"agent model turn"}
{"level":"info","service":"api","runId":"ar_5f0c…","status":"succeeded","stopDetail":"The model finished.","modelCalls":2,"inputTokens":2901,"outputTokens":118,"costUSD":0,"msg":"agent run ended"}
```

- Each turn of the model has what it said, the tools it asked for with their
  inputs, the tokens and the cost. Each tool call has its input, its result
  and its time, and between the two is the request the tool sent to the API.
- A tool that answered with an error, and a run that did not end as
  `succeeded`, are written as warnings.
- A text longer than 500 characters is cut in the log, with a note of how
  much was left out. `LOG_LEVEL=debug` writes everything.
- No key is ever written.

To keep the log of the app in a file as well as on the screen:

```bash
npm run dev:all 2>&1 | tee -a tmp/app.log
```

The log shows a run as it happens. What is kept is the trace, in the API and
in Postgres, where nothing is cut:

```bash
T="Authorization: Bearer $(./scripts/api-key.sh)"
API=http://localhost:3000/api/v1

# Start a run. The answer comes at once, with the id of the run.
curl -s -X POST -H "$T" -H 'content-type: application/json' $API/agent/runs \
  -d '{"goal":"Make three images of a lighthouse at dusk for the persona scenery."}'

curl -s -H "$T" $API/agent/runs                    # the runs, newest first
curl -s -H "$T" $API/agent/runs/<runId>            # one run and its steps
curl -s -X POST -H "$T" $API/agent/runs/<runId>/cancel
```

What is recorded for each run:

| Record | Where |
|---|---|
| The goal, the status, the limits, the tokens and the cost | `GET /agent/runs/<runId>` |
| Every step, whole: each turn of the model and each tool call with its input and output | The `steps` of the same answer |
| Every model call: the whole conversation that was sent, what came back, and the version of the agent's prompt. A single text of more than 8,192 characters is cut here; the step above keeps it whole | `GET /model-calls?pipelineRunId=<runId>`, as an administrator, and `tmp/model-calls.jsonl` |
| That a run was started, by whom, and how it ended | The audit log: `agent.run_started`, `agent.run_finished`, `agent.run_cancelled` |
| What the agent did through the API | The audit log, under the actor `agent` |
| What the model calls cost | The cost records, under the id of the run |

A run ends in one of these states: `succeeded`, `failed`, `refused`,
`stopped_steps`, `stopped_cost`, `stopped_time`, `cancelled`, or
`interrupted` when the app restarted while it was working.

## Settings

| Var | Default | Description |
|---|---|---|
| `AGENT_LLM_VENDOR` | not set | The provider that answers: `anthropic`, `local-ollama` or `mock`. Not set: the default language model and its fallbacks. |
| `AGENT_MODEL` | not set | A model other than the default of the provider. |
| `AGENT_LEVEL` | `create` | `create`, `review` or `publish`. |
| `AGENT_MAX_STEPS` | `30` | Model calls in one run. |
| `AGENT_MAX_COST_USD` | `0.5` | Cost of the model calls of one run. |
| `AGENT_MAX_DURATION_SEC` | `1800` | Length of one run. |
| `AGENT_MAX_WAIT_SEC` | `600` | The longest the agent waits for a job in one tool call. |
| `AGENT_VOICE_SAMPLES_DIR` | not set | Absolute path of a folder of `.wav` recordings. When set, the agent can clone the voice of a persona from a file in it. |

## What the agent cannot do

- **More than an operator.** Its requests carry a key with the role of an
  operator. It cannot read the audit log, list providers or change prompts.
- **Approve or publish**, unless you raise the level.
- **Cancel a job it started.** Cancelling a run stops the agent, not the
  image or the video it had already started.
- **Use a file of your disk as a face or a voice.** A face comes only from
  images the studio generated, and a voice only from the samples folder.
- **Ask you something.** A run does not pause for questions. When something
  is open the agent chooses, and says what it chose in its answer.
- **Survive a restart.** A run that is working when the app stops is closed
  as `interrupted`. Start it again.

## Standards

What the agent follows, and where each choice is in the code.

| What | Standard | Where |
|---|---|---|
| How a model asks for a tool | Tool calling, as the API of each provider defines it: the Messages API of Claude through its official SDK, and `/api/chat` of Ollama. Both sit behind one `chat` call | `packages/providers/src/capabilities/llm.ts` and the adapters |
| The loop | The plain agent loop the providers document: ask the model, run the tools it asked for, give the results back, repeat until it answers. No framework | `packages/agent/src/loop.ts` |
| The input of a tool | JSON Schema, generated from the [zod](https://zod.dev) schemas that check the requests of the API | `packages/agent-tools/src/tool.ts` |
| The conversation | It only grows. A turn of the model goes back exactly as it came, the results of all its tools go back in one message, and every tool call gets a result | `packages/agent/src/loop.ts` |
| Stopping a run | `AbortSignal`, the cancellation of the platform | `services/api/src/agent/service.ts` |
| The instructions | A prompt template with versions, `agent.run`. Each model call is stored with the version and the hash of the prompt that produced it | `packages/prompts/src/seed.ts` |
| The record of a run | Tables in Postgres: the run, each step of its trace, each model call and its cost | `packages/persistence/src/postgres` |

The tools are the ones the [MCP server](mcp-server.md#standards) offers, so
the two share what is said there about them.

## Security

**The model never sees a key.** When the app starts it makes a random key
for the agent, 32 bytes, kept in memory only. It is not in `.env` and it
never leaves the process. The tools add it to the requests they send to the
routes of the app itself. The model sees the tools and their results, never
the key.

What limits the agent:

- **The role of an operator.** That key cannot read the audit log, list
  providers or change prompts.
- **The API is the only door.** A tool is a request to the API, sent without
  the network but through every check: the key, the role, the validation of
  the input and the audit log, where the actor is `agent`.
- **Limits of steps, cost and time**, checked before each turn of the model.
  A request can lower them and never raise them.
- **A level**, `create` by default: the agent cannot approve or publish.
- **No tool deletes or overwrites.**
- **A trace.** Every turn of the model and every tool call is stored as it
  happens, with its input and its result, so a run can be read afterwards.
- **Who can start one.** A run is started with the operator or the admin
  key, like any other work.

What this does not cover:

- **Approval of each step.** A run does not pause for a person. It works
  until it finishes or a limit stops it; `Ctrl+C` or the cancel route stops
  it before its next step.
- **The GPU time of what it started.** The limits bound what the model
  spends. A video the agent started keeps rendering after the run stops.
- **One call over the cost limit.** The cost of a call is known when it
  returns.
- **What a hosted model receives.** With `AGENT_LLM_VENDOR=anthropic` the
  goal and the results of the tools, with the names of your personas and the
  paths of your files, are sent to that API. With a local model nothing
  leaves your computer.

## How it is built

| What | Where |
|---|---|
| The loop: ask the model, run its tools, check the limits, stop | [`packages/agent/src/loop.ts`](../../packages/agent/src/loop.ts) |
| The tools, shared with the MCP server | [`packages/agent-tools/src/tools.ts`](../../packages/agent-tools/src/tools.ts) |
| Running the loop inside the app: the model through the router, the trace, the audit | [`services/api/src/agent/service.ts`](../../services/api/src/agent/service.ts) |
| The routes | [`services/api/src/http/routes/agent.ts`](../../services/api/src/http/routes/agent.ts) |
| The instructions of the agent, a versioned prompt named `agent.run` | [`packages/prompts/src/seed.ts`](../../packages/prompts/src/seed.ts) |
| Tool calling for each provider | [`packages/providers/src`](../../packages/providers/src) |

Three choices worth knowing:

- **The tools call the API, not the database.** The agent has no way around
  validation, roles or the audit log, because it uses the same door as
  everything else.
- **The conversation only grows.** Nothing the model has seen is changed or
  removed, and each turn goes back to the provider exactly as it came.
- **The model calls go through the router.** They are retried and recorded
  like any other call, and what they cost goes to the cost ledger.

The tests run the whole path with a scripted model in place of a real one:
the model reads what its tools return and decides the next call, against the
real routes and simulated providers. `npm test` runs them.
