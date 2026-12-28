# Hosted language model (Claude API)

Everything in Studio Media Factory runs on your computer by default. This
guide turns on the one exception: a language model reached through the Claude
API. It is optional and off by default.

Use it when a small local model is not enough, above all for the
[agent](agent.md), where the model has to plan several steps and call tools
without mistakes. A 3 B local model can make one simple tool call; a task of
ten steps needs more.

## What changes when you turn it on

- **The prompts leave your machine.** The text you send to the model, and the
  results of the tools it calls, go to the Claude API. Images, voices and
  videos are still generated locally and are never uploaded.
- **Each call costs money.** The adapter reads the token counts of every
  answer, estimates its cost with a price table, and records it in the cost
  ledger, so the spending caps of the app see it.
- **It is used only where you name it.** It is never a fallback: when a local
  model fails, the work does not move to the paid one by itself.

## Setup

1. Get credentials for the Claude API. Either sign in with its command-line
   tool or use an API key:

   ```bash
   ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
   ```

2. Turn the provider on in `.env`:

   ```bash
   ANTHROPIC_LLM_PROVIDER_ENABLED=true
   # ANTHROPIC_API_KEY=...   only when you did not sign in with the CLI
   ```

3. Say where it is used. For the agent only:

   ```bash
   AGENT_LLM_VENDOR=anthropic
   ```

   For ideas and scripts as well, in place of Ollama:

   ```bash
   LLM_DEFAULT_VENDOR=anthropic
   ```

4. Restart the app. As an administrator you can check that the provider
   answers:

   ```bash
   curl -s -X POST -H "Authorization: Bearer $(./scripts/api-key.sh admin)" \
     http://localhost:3000/api/v1/vendors/llm/anthropic/test
   ```

## Settings

| Var | Default | Description |
|---|---|---|
| `ANTHROPIC_LLM_PROVIDER_ENABLED` | `false` | Registers the provider. |
| `ANTHROPIC_API_KEY` | not set | The API key. Leave it out when you signed in with `ant auth login`. |
| `ANTHROPIC_MODEL` | `claude-haiku-5-5` | The model. The current Haiku is the cheapest; any model id of the Claude API works. |
| `ANTHROPIC_MAX_TOKENS` | `16000` | The most tokens one answer may have. |
| `ANTHROPIC_EFFORT` | not set | `low`, `medium`, `high`, `xhigh` or `max`: how much the model thinks and writes. Not set, the default of the model. |
| `ANTHROPIC_TIMEOUT_MS` | `600000` | How long one request may take. |

## Cost

The cost of a call is an estimate: its token counts multiplied by the prices
in [`anthropic-llm.ts`](../../packages/providers/src/hosted/anthropic-llm.ts).
The table holds the current Haiku, Sonnet, Opus and Fable. A model that is not
in it is counted at the highest price of the table, so that a spending cap
stops early and not late. Prices change: the
[price page](https://platform.claude.com/docs/en/about-claude/pricing) is the
reference, and your bill is what counts.

With the default model, a million input tokens cost $0.10 and a million output
tokens $0.50, for prompts of up to 100,000 tokens.

## How it is built

The adapter uses the official SDK, `@anthropic-ai/sdk`, and the Messages API.

- It sends the tools, the system prompt and the conversation, and marks them
  for the prompt cache, because a loop repeats them on every request.
- It returns each turn of the model unchanged on the next request, with the
  results of all the tools of that turn in a single message.
- It runs a tool call only when the model stopped in order to make it.
- It never sends sampling settings such as `temperature`: the current models
  reject them.
- It turns the errors of the SDK into the error classes of the app, so that
  the router retries a rate limit or a network failure and does not retry a
  refused key or an invalid request.

The tests replace the SDK client with a stand-in, so they send nothing and
cost nothing.
