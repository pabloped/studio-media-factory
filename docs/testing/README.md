# Tests

How to run the tests and what they cover today. The plan they grew from is in
[Testing Strategy](testing-strategy.md).

```bash
npm test                # every test, a few seconds
npm run test:coverage   # the same, with a coverage report
npm run check:scripts   # the shell scripts
npm run check:mcp       # the built MCP server, over stdio and over HTTP
npm run lint
npm run build
```

Nothing here needs Docker, a GPU or a model. CI runs all of it on every push,
on Node.js 24. Use Node.js 22.13 or later locally.

## Everything, against the real models

The tests above use simulated providers. One script runs every way of using
the project against the real models, one after the other:

```bash
./scripts/e2e.sh            # every step, about an hour on a laptop GPU of 8 GB
./scripts/e2e.sh --quick    # without the three slowest steps
./scripts/e2e.sh --list     # the steps, and what each one does
```

It needs the containers and the app running, as in the README, and a persona
with a cloned voice (`PERSONA=nova ./scripts/e2e.sh`; the default is `mara`).
The steps are the code checks, the services, one image, a short video with
and without the persona on screen, a long video, the example of the README,
the agent with a question and with a video, the MCP server over HTTP, and a
batch of two videos.

It can be left alone. A step that fails does not stop the others, each step
writes to its own log in `tmp/e2e/<date and time>/`, and the summary at the
end is saved there as `summary.txt`. A video counts as made when its file
exists and does not end before its own narration. Whether an image looks
right and a voice sounds right is still for a person to judge.

## What is tested, and how

| Kind | What it checks | Where |
|---|---|---|
| Logic | One piece at a time, with nothing around it: the agent loop, the job state rule, the tools, prompts and their versions, the queue with its retries and dead letters, retry, circuit breaker and spending caps, the router, the orchestrator, error classes | `packages/*/src/**/*.test.ts` |
| Adapters | A provider against a stand-in for its service that answers in the documented shape: the ComfyUI workflow for each option, tool calling for Ollama and for the Claude API, the music library, the manual export | `packages/providers/src/**/*.test.ts` |
| Repositories | The same cases against both ways of keeping records, in memory and in Postgres | `packages/persistence/src/contract.test.ts` |
| API | The real app with simulated providers: access to every route, what each route refuses, and the whole flow from a persona to a published post | `services/api/src/*.test.ts` |
| Agent and MCP | The whole path with a scripted model in place of a real one: the model reads what its tools return and decides the next call, against the real routes | `services/api/src/agent.test.ts`, `services/mcp/src/server.test.ts` |
| MCP over HTTP | The real HTTP server with a real client: the key, what is refused without it, the `Host` check, the methods it answers | `services/mcp/src/http.test.ts` |
| Postgres | The app on a real database: it creates its tables on an empty one, updates one from an earlier version, and keeps every record across a restart | `services/api/src/postgres.test.ts`, `packages/persistence/src/postgres/migrate.test.ts` |
| Scripts | The shell scripts with stand-ins for `curl` and `node`: the API keys, the spec check, the agent script, the MCP launcher | `scripts/tests/*.test.sh` |

A simulated provider returns at once with a fixed answer, so these tests show
that the pieces fit and that the rules hold. They do not show that an image
looks right or that a voice sounds right.

## Tests against Postgres

Some tests need a Postgres server. Without one they are skipped, and the rest
still runs:

```bash
TEST_DATABASE_URL=postgres://aivg:aivg-dev-password@localhost:5433/postgres npm test
```

Each test file creates its own database on that server, named
`smf_scratch_<random>`, and drops it at the end. The database of the app is
never touched. CI always sets the variable and fails if it is missing.

## Coverage

`npm run test:coverage` prints a summary and writes the report to
`tmp/coverage`. CI requires 80% of the lines and of the branches and 85% of
the functions, measured with the Postgres tests included.

The code that the tests do not reach is in the adapters that run a real
program or service: FFmpeg editing and captions, XTTS, whisper.cpp and
Wav2Lip, and the parts of the workers that only run with them. That code is
exercised by generating real images and videos, not by the tests.

## Writing a test

- Put it next to the code, as `<name>.test.ts`.
- Test the rule, not the implementation: say in the name of the test what
  must hold, and check it from the outside.
- A new repository goes into the contract tests, so that both versions are
  checked with the same cases.
- A new route is checked for access by itself: `access.test.ts` reads the
  list of routes the app registers. Add the route to `ADMIN_ONLY` there when
  only an administrator may call it.
- When a test passes at the first try, break the code on purpose and see it
  fail. A test that cannot fail checks nothing.
