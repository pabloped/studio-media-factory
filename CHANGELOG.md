# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The step-by-step history from before the first public version is in the
[development log](docs/development-log.md).

## [Unreleased]

## [0.1.0] - 2026-12-28

First public version, prepared from a private repository.

### Added

- `./scripts/e2e.sh` runs every way of using the project against the real
  models, one after the other, and reports which ones worked: the code
  checks, the services, an image, four kinds of video, the agent, the MCP
  server over HTTP and a batch. It can be left alone for the hour it takes.
- A shot can say where in the narration it starts, with `startsAt`: `hook`,
  `beat:2`, `cta`. Each scene is then shown when its sentence is spoken. The
  cloned voice reads up to a fifth faster or slower from one run to the next,
  and with fixed durations the scenes fell a sentence behind.
- `FACE=off` in front of `generate-video.sh`, `generate-longform.sh` or
  `batch-videos.sh` makes a video where the persona only narrates: the images
  are scenes with no person in them. It is `useIdentity: false` in the request
  for a script, which before could only be set in a spec file.
- API keys. Every request to `/api/v1` sends `API_KEY_OPERATOR` or `API_KEY_ADMIN`,
  and the roles come from the key. `./scripts/setup-api-keys.sh` creates both in
  `.env`, and the app does not start without them. This replaces the placeholder
  login, where a request declared its own roles.
- Tests for the access to every route, and `npm run check:scripts`, which CI
  runs: it checks the shell scripts and that no API key is in the repository.
- An MCP server, in `services/mcp`, that gives an AI assistant tools over the
  API: personas, images, scripts, videos, jobs and files. It holds the operator
  key only. `SMF_MCP_LEVEL` sets how much it may do: `create` by default,
  `review` to approve or reject reviews, `publish` to publish approved videos. `scripts/mcp-server.sh` starts
  it, and `npm run check:mcp`, which CI runs, checks the built server over
  standard input and output.
- The MCP server over Streamable HTTP as well, for a client that connects to
  an address: `./scripts/mcp-server.sh --http`. A client sends `MCP_HTTP_KEY`,
  a key of the MCP server only, which `./scripts/setup-api-keys.sh` creates.
  The server listens on this computer only, checks the `Host` header and keeps
  nothing between requests.
- A job that has not ended says how far it is: the stage, how many images
  are made so far and for how long the current job has been running.
  `GET /api/v1/render-jobs/:id` returns when each job was queued, taken and
  ended, and the `get_job` and `wait_for_job` tools tell the model.
- `./scripts/check-containers.sh` says whether each container sees the
  folders of the repository. Under WSL, a container started before those
  folders are available gets empty ones: no persona, no models. The scripts
  point to it when a persona is missing.
- `GET /readyz` says whether the records are in Postgres or in memory, and
  whether Postgres answers. It always said in memory.
- The app writes each step of an agent run on its standard output as it
  happens: the start, each turn of the model, each tool call with its input
  and result, and the end. `FULL=1 ./scripts/agent.sh` prints every step
  whole.
- The MCP server writes a line for each tool call, with its input, its result
  and its time, and over HTTP for each request, in the format of the log of
  the app. `SMF_MCP_LOG_LEVEL` sets how much.
- Tool calling in the language model interface: a `chat` call in which the
  model may ask for tools. The Ollama adapter implements it through `/api/chat`.
- An optional hosted language model, the Claude API through its official SDK,
  with tool calling and the cost of each call recorded. It is off by default,
  used only where it is named, and never a fallback for a local model.
- Every record is stored in Postgres when `DATABASE_URL` is set: reviews,
  schedules and posts, the audit log, the cost records, the prompt templates
  and versions, and the rest of what was kept in memory. Only the job queue is
  still in memory.
- Model calls are recorded in the database, with the prompt version that
  produced each one. `GET /api/v1/model-calls` reads them, for administrators.
- The app creates and updates its tables when it starts. `DATABASE_AUTO_MIGRATE`
  turns that off.
- The repository tests run against a real Postgres as well as in memory, in CI
  and locally with `TEST_DATABASE_URL`.
- An agent: a language model that works on a goal in plain words by calling
  the tools of the app. A run has limits of steps, cost and time, can be
  cancelled, and stores a trace of every step. `./scripts/agent.sh` starts one
  and follows it; `AGENT_LEVEL` sets how much it may do.
- Tests for the logic of every package, for the ComfyUI workflow, and for what
  each route refuses. CI measures coverage and requires a minimum. See
  `docs/testing/README.md`.
- License (Apache-2.0), `NOTICE` and a new README.
- A container for the application, in `infra/app`, with ffmpeg included, the port
  on loopback only, no Linux capabilities and no root. Not tested yet. It replaces
  the Docker files from the first phase, which no longer matched the code.
- Fades turn into hard cuts when ffmpeg is older than 4.3, instead of failing.

### Changed

- The dependencies that `npm audit` reported are upgraded, and it now finds
  no vulnerabilities: Fastify 4 to 5, Zod 3 to 4, Drizzle 0.36 to 0.45,
  Vitest 1 to 5 and typescript-eslint 7 to 8. ESLint goes from 8, which is no
  longer supported, to 10. A refused request words its reasons as Zod 4 does.
- The coverage that CI enforces is measured by Vitest 5, which counts only
  the lines that can run. The minimum is set to what the same tests give
  under it: 78 % of lines, where the older count gave 82 %.
- SDXL base is the default image model instead of SDXL Turbo, because of its
  license. The `turbo` profile is still available for compatible models.
- Node.js 22 or later is required. CI and the Docker images use Node.js 24.
- The API listens on `127.0.0.1` by default instead of on every network
  interface. Set `HOST` to change it. The app container sets its own value.
- When Postgres cannot be reached at startup, the app stops with a message that
  names the address and the command to start the database, instead of a raw
  network error.
- Scripts and their messages are in English, and `create-persona.sh` expects an
  English voice sample by default. Set `LANG_CODE` for another language.

### Fixed

- Diagrams in the documentation that failed to render.
- `./scripts/agent.sh` printed the cost of a run with a long tail of digits,
  `cost=$0.0009060499999999999`. It prints six decimals at most.
- A video made without the persona's face (`useIdentity: false`) ran the face
  check on every image, with nothing to compare. It has no `identity` stage
  now. `GET /render-jobs/{id}` says how many images are stored, `imagesDone`.
- The length stored for a video was the sum of its scenes, and 8 seconds
  for a video of one image, whatever the file was. A video ends with its
  narration, so the API and the tools reported 31 seconds for a file of 26.
  The length is now measured on the file once it is edited.
- A script with a word-by-word caption style was accepted when the Whisper
  service was off, and its video lost the captions at the last stage, after
  the images and the voice were made. The app now refuses it when the script
  is saved and when the video is started, and says that `classic` works. The
  tool an agent saves a script with says which styles need Whisper, and a
  run whose captions failed gives the error.
- A video whose scenes mixed cuts and fades was never finished: FFmpeg
  refused a fade that came after a cut, and a fade between a still image and
  one with motion, and the editing stage retried without end. Every scene now
  reaches the join with the same frame rate and timebase. Tests run the real
  FFmpeg over every combination, in CI too.
- A job whose attempts ran out stayed `running` for ever, so a run that
  could not be finished never ended and whoever followed it kept waiting. It
  is now `failed`. While the app tries a job again it is `retrying` and
  keeps the error, the API returns it as `lastError`, and `wait_for_job`
  tells the model how many times the job failed and why.
- The one image of a short video was always a close portrait: its prompt
  was a fixed portrait framing plus the first sentence of the narration,
  which describes nothing to draw. The local model now writes a scene for
  it, as it does for each shot of a long video, and both prompts say whether
  the persona is in the scene. A small model often leaves the scene out of
  the script: it is then asked for the scene alone, in a second request.
- A script could come out a third longer than the length asked for, because
  a small model keeps to the number of sentences and not to their length. A
  narration more than 15 % over its budget of words now loses sentences from
  the end.
- A video with several shots cut the narration where the shots ended: a
  long script written by the local model for 60 seconds had 129 seconds of
  narration, and the video stopped at 60, in the middle of a sentence. The
  video now lasts as long as the narration: the shots are lengthened in
  proportion when the narration is longer, and shortened when the last shot
  would not have appeared. The prompt of the long script is also told how
  many beats and words fit in the length asked for.
- The prompt of the short script counted 180 words a minute, and the voice
  reads 140: a video asked for at 30 seconds had 41 of narration. It is
  given the same budget of beats and words as the long one. The budget asks
  for beats of 11 words, the length the local model writes: asked for fewer
  and longer beats, it kept the number and wrote them short.
- `generate-longform.sh` waited 30 minutes whatever the number of shots,
  which a video of 180 seconds does not fit in. It waits 10 minutes plus 5
  for each shot, `WAIT_MIN` sets another limit, and when the wait ends first
  it says that the app goes on and how to follow the job.
- `generate-longform.sh` took the newest idea of the persona without
  waiting for its own, and the first script of that idea. For a persona that
  already had ideas it made the video of an older script, and the script it
  had asked for was written after the video was done. It waits for the new
  idea and for the new script.
- `create-persona.sh` said "Done" when both of its steps had failed. It sent
  the paths as they were typed, and the app looks for a relative path in its
  own folder. The persona was left without a face and a voice, and the script
  could not be run again for it. It now sends absolute paths, stops at the
  step that fails with the reason the app gives, and completes a persona that
  already exists. It also showed 0 photos saved when they had been saved.
- Two scripts printed the API key inside a command to copy:
  `generate-video.sh`, when the persona has no voice, and `run-batch.sh`.
  The messages name `./scripts/api-key.sh` instead, and
  `npm run check:scripts` fails when a script prints a key.
- Shots with motion had the wrong length: three 1-second shots produced a
  75-second video.
- The camera motion of a shot was dropped when a script was imported, so a
  video made from a spec file had fades but no pans or zooms.
- A request with an invalid body got a 500 from seven routes. Every route now
  answers 400, and the answer names each field that is wrong.
- `ideaSummary` is required in a spec, as the API already demanded. The guide
  called it optional, and `run-from-spec.sh` now names it when it is missing.

### Removed

- Face swapping. A persona's face now comes only from IP-Adapter or InstantID,
  while the image is generated.
- The unused setting for adult content.
- Planning documents for features that were never built.
