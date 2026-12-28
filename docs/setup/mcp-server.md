# Use Studio Media Factory from an AI assistant (MCP)

The MCP server lets an AI assistant make images and videos with Studio Media
Factory. You describe what you want in a chat, and the assistant calls the
tools: it picks a persona, writes the script, starts the video, waits for it
and tells you where the file is.

[MCP](https://modelcontextprotocol.io), the Model Context Protocol, is a
standard way to give tools to an assistant. Any client that speaks it can use
this server. The assistant and its language model belong to the client. This
server only translates a tool call into a request to the API of the app, so
everything is still generated on your computer.

```
your client and its model  ──MCP──▶  MCP server  ──HTTP──▶  the app  ──▶  ComfyUI, XTTS, FFmpeg
```

The server speaks both transports of the protocol:

| Transport | How the client reaches it | Use it when |
|---|---|---|
| stdio | The client starts the server as a process | The client runs on this computer and can run a command. See [Connect a client](#connect-a-client). |
| Streamable HTTP | The client connects to an address | The client takes an address and not a command. See [Connect over HTTP](#connect-over-http). |

The tools, the levels and the limits are the same over both.

## Before you start

- The [local setup](../technical-guide.md#setup) is done and the app runs with
  `npm run dev:all`.
- The API keys exist. `./scripts/setup-api-keys.sh` creates them.
- At least one persona exists. For videos it needs a cloned voice. See
  [Run a video](../technical-guide.md#run-a-video).
- The project is built: `npm run build`. Build again after you update the
  repository.

## Connect a client

The client starts the server itself. It needs one thing: the command to run.

```
/absolute/path/to/studio-media-factory/scripts/mcp-server.sh
```

Most clients read a JSON block like this one. Where it goes depends on the
client; its documentation says where.

```json
{
  "mcpServers": {
    "studio-media-factory": {
      "command": "/absolute/path/to/studio-media-factory/scripts/mcp-server.sh"
    }
  }
}
```

The script needs Node.js 20 or later, and it finds `node` on the `PATH` the
client gives it. That is not always the `PATH` of your terminal: a version
manager such as nvm sets its own only in a terminal, so the client may find
an older Node.js of the system. The script checks the version and says so.
When that happens, give the client the folder of your Node.js. Find it with
`dirname "$(command -v node)"` in a terminal where `node --version` is right.

When the client runs on Windows and the repository is inside WSL, the command
is `wsl.exe` and the script is its argument. `env` sets the `PATH` first:

```json
{
  "mcpServers": {
    "studio-media-factory": {
      "command": "wsl.exe",
      "args": [
        "-e",
        "env",
        "PATH=/home/you/.nvm/versions/node/v22.24.0/bin:/usr/bin:/bin",
        "/home/you/studio-media-factory/scripts/mcp-server.sh"
      ]
    }
  }
}
```

Leave the `env` and `PATH=…` lines out when the Node.js of the system is 20
or later.

To check the server without a client:

```bash
npm run check:mcp
```

It starts the built server the way a client does, over stdio and over HTTP,
lists the tools and calls one. It does not need the app, Docker or a GPU.

## Connect over HTTP

Over HTTP you start the server yourself and leave it running. The client
connects to its address and sends a key with every request.

**1. Create the key.** It is `MCP_HTTP_KEY` in `.env`. The script that creates
the API keys creates it too, and leaves the keys you already have as they are:

```bash
./scripts/setup-api-keys.sh
```

**2. Start the server**, in a terminal of its own:

```bash
./scripts/mcp-server.sh --http
```

It says where it listens when it is ready:

```
{"level":"info","time":"…","service":"mcp","transport":"http","url":"http://127.0.0.1:3333/mcp","app":"http://localhost:3000","toolLevel":"create","msg":"Studio Media Factory MCP server ready at http://127.0.0.1:3333/mcp"}
```

**3. Give the client the address and the key.** A client needs the address
and one header, `Authorization: Bearer <key>`. Many clients read a block like
this one; the names of the fields change from one client to another.

```json
{
  "mcpServers": {
    "studio-media-factory": {
      "type": "http",
      "url": "http://127.0.0.1:3333/mcp",
      "headers": { "Authorization": "Bearer <the value of MCP_HTTP_KEY>" }
    }
  }
}
```

Read the key from `.env` to paste it into the client:

```bash
grep '^MCP_HTTP_KEY=' .env
```

To check that the server is up without a client, send it a request with no
key. `401` means it is running and asks for the key:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:3333/mcp
```

### What protects it

- **A key of its own.** The client never gets a key of the app. With the
  operator key a client could call the API directly, and go around the
  [level](#levels-how-much-the-assistant-may-do). With `MCP_HTTP_KEY` it can
  only call the tools. The server refuses to start without this key, with one
  shorter than 32 characters, or with one equal to the key of the app.
- **This computer only.** It listens on `127.0.0.1` by default, so no other
  machine can connect.
- **The `Host` header is checked.** A request that names another machine is
  refused with `403`. That stops a web page from reaching the server through
  a name that points at `127.0.0.1`.
- **Nothing is kept between requests.** There are no sessions to steal: every
  request is checked on its own.

This is for a client on your own computer. The server speaks plain HTTP, so
on a network the key would travel unencrypted. The MCP specification asks for
OAuth 2.1 and HTTPS when a server is reached over a network; this server does
not have them yet. `SMF_MCP_HOST` can make it listen on another address, and
it prints a warning when you do. Put HTTPS in front of it first.

## What to ask

Once the client is connected, ask in plain words. For example:

> Make a 30-second video about the benefits of walking every day, narrated by
> mara, with four scenes and fades between them.

> Generate three images of a lighthouse at dusk for the persona scenery, in
> 16:9.

The assistant writes the narration and the image prompt of each scene itself.
A video takes several minutes, so the assistant calls `wait_for_job` several
times before it answers. That is normal.

## See what the assistant does

The server writes one line for each tool call when it ends: the tool, what
the assistant sent, whether it worked, how long it took and what went back.
The lines are JSON, in the format of the log of the app.

```
{"level":"info","time":"…","service":"mcp","tool":"get_persona","input":{"handle":"mara"},"ok":true,"durationMs":14,"output":"{\"handle\":\"mara\",\"voice\":{\"ready\":true}}","msg":"tool call"}
{"level":"warn","time":"…","service":"mcp","tool":"get_persona","input":{"handle":"nobody"},"ok":false,"durationMs":9,"output":"Persona not found: nobody","msg":"tool call"}
```

A call that answered with an error is a warning. It is not a failure of the
server: the assistant reads the error and decides what to do.

Over HTTP the server also writes each request it answers, and the ones it
refuses, with the name of the protocol request:

```
{"level":"info","time":"…","service":"mcp","method":"POST","path":"/mcp","status":200,"durationMs":21,"rpc":"tools/call","msg":"request"}
{"level":"info","time":"…","service":"mcp","method":"POST","path":"/mcp","status":401,"durationMs":1,"msg":"request"}
```

Where the lines go:

- **Over HTTP**, to the terminal where you started the server.
- **Over stdio**, to standard error, because standard output carries the
  protocol. The client that started the server keeps them in a log file of
  its own; its documentation says where.

A text longer than 500 characters is cut, so that a script or a list of files
does not fill the log. `SMF_MCP_LOG_LEVEL=debug` writes everything, and
`SMF_MCP_LOG_LEVEL=error` writes no call at all. No key is ever written: a
key is not part of what a tool takes or answers, and a request is logged
without its headers and without what follows a `?` in its address.

## The tools

These are offered by default.

| Tool | What it does | Route of the API |
|---|---|---|
| `list_personas` | Lists the personas by handle | `GET /personas` |
| `get_persona` | Shows whether a persona has a voice and reference photos | `GET /personas`, `/personas/:id/voice-profile`, `/personas/:id/visual-identity` |
| `generate_image` | Starts one or more images from a prompt | `POST /assets/image` |
| `import_script` | Saves the script of a video: narration and scenes | `POST /scripts/import` |
| `start_video` | Approves a saved script and starts producing its video | `POST /scripts/:id/approve`, `POST /render-jobs` |
| `get_job` | Says whether a job is running, succeeded or failed, how long it has taken and how far it is: the stage and the images made so far | `GET /render-jobs/:id` |
| `wait_for_job` | Waits up to 50 seconds for a job to end, then says the same | `GET /render-jobs/:id` |
| `list_assets` | Lists the files a job produced | `GET /assets` |
| `get_asset` | Shows one file and its path on this computer | `GET /assets/:id` |
| `create_persona` | Creates a new character, with no face and no voice yet | `POST /personas`, `POST /personas/:id/activate` |
| `set_persona_face` | Sets the reference photos of a persona from images the studio generated | `POST /personas/:id/visual-identity` |

The input of a tool is the request schema of the API itself, so a tool
accepts exactly what its route accepts. A script has the same fields as a
[spec file](../../scripts/specs/README.md).

## Levels: how much the assistant may do

`SMF_MCP_LEVEL` decides which tools the client is offered. Each level adds
tools to the one before it. A tool of a higher level is not listed and cannot
be called.

| Level | Adds | Use it when |
|---|---|---|
| `create` (default) | The eleven tools above | You review and publish yourself |
| `review` | `list_reviews`, `decide_review` | The assistant may approve or reject finished work |
| `publish` | `publish_video` | The assistant may also publish what a review approved |

Every finished video waits in the review queue. At the default level that
review is yours: the assistant can produce a video and cannot approve it. At
the `review` level the assistant that made a video can also approve it, so the
review no longer checks its work. Choose that on purpose.

Publishing writes a package with the video and its caption to the export
folder of the app, and a person posts it from there. `publish_video` fails
while a review of the video is pending or rejected.

### The voice of a persona

Cloning a voice needs a recording, and a model never chooses a path on your
disk. Set `SMF_VOICE_SAMPLES_DIR` to a folder that holds the recordings you
allow, and the server adds one tool:

| Tool | What it does | Route of the API |
|---|---|---|
| `set_persona_voice` | Clones the voice of a persona from a `.wav` file in that folder, by its name | `POST /personas/:id/voice-profile-from-path` |

Only put there recordings of voices you have the right to clone. See
[Intended use](../../README.md#intended-use).

## What the assistant cannot do

- **Publish or approve a review**, unless you raise the level.
- **Administer.** The server holds the operator key only. The app refuses it
  on the audit log, the provider list and the prompt versions.
- **Use a file of your disk as a face or a voice.** A face comes only from
  images the studio generated, and a voice only from the samples folder.
- **Delete.** No tool removes or overwrites a file.
- **Cancel a job.** A video or an image that was started runs to its end.
  The tools tell the assistant so, and to start one job at a time: every job
  shares one GPU, and two videos at once take about twice as long.

A request to generate is not free of cost: it uses your GPU for minutes. The
assistant decides how many images and videos to start, so read what it plans
before you approve a tool call, if your client asks.

## Settings

The server reads these from the environment the client gives it. None is
required when you use `scripts/mcp-server.sh` with the default setup. In the
JSON block of the client they go in an `"env"` object next to `"command"`.

| Var | Description |
|---|---|
| `SMF_API_URL` | Address of the app, without `/api/v1`. Default: `http://localhost:3000`. |
| `SMF_API_KEY` | Used in place of `API_KEY_OPERATOR` from `.env`. |
| `SMF_ENV_FILE` | Path of the env file the script reads the key from. Default: `.env` at the root of the repository. |
| `SMF_MCP_LEVEL` | `create`, `review` or `publish`. Default: `create`. See [Levels](#levels-how-much-the-assistant-may-do). |
| `SMF_VOICE_SAMPLES_DIR` | Absolute path of a folder of `.wav` recordings a voice may be cloned from. Not set by default. |
| `SMF_MCP_LOG_LEVEL` | `trace`, `debug`, `info`, `warn`, `error` or `fatal`. Default: `info`, one line for each tool call. See [See what the assistant does](#see-what-the-assistant-does). |

Only with `--http`:

| Var | Description |
|---|---|
| `MCP_HTTP_KEY` | In `.env`. The key a client sends to the server. At least 32 characters, and different from the operator key. `./scripts/setup-api-keys.sh` creates it. |
| `SMF_MCP_HTTP_KEY` | Used in place of `MCP_HTTP_KEY` from `.env`. |
| `SMF_MCP_PORT` | Port to listen on. Default: `3333`. |
| `SMF_MCP_HOST` | Address to listen on. Default: `127.0.0.1`, this computer only. |

## Troubleshooting

**The client shows no tools, or says the server stopped.** Run the script in
a terminal. It prints the reason and stops: there is no key, or the project
is not built.

```bash
./scripts/mcp-server.sh
```

When it starts well it prints `Studio Media Factory MCP server ready` and
waits. Stop it with `Ctrl+C`.

**Over HTTP, the client gets `401`.** It did not send the key, or sent
another one. The header is `Authorization: Bearer <key>`, and the key is
`MCP_HTTP_KEY` in `.env`, not an API key. After you change the key, restart
the server.

**Over HTTP, the server says the port is already in use.** Another program
listens on it, or the server is already running. Choose another port:
`SMF_MCP_PORT=3400 ./scripts/mcp-server.sh --http`.

**The script says it needs Node.js 20 or later.** The client found an older
Node.js than your terminal does. Give it the right folder on its `PATH`, as
in [Connect a client](#connect-a-client).

**A tool answers "The app is not running".** Start the app with
`npm run dev:all`. The server does not need a restart.

**A tool answers "The app refused the API key".** The app reads the keys when
it starts. Restart the app after you change `.env`, then restart the client
so that it starts the server again with the current key.

**`wait_for_job` keeps answering "running".** The answer says where the run
is: the stage, how many images are made so far, and for how long the current
job has been running.

```
Working on the image stage: 2 images done so far. It has been running for 9 min 5 s. Not finished yet: call wait_for_job again.
```

That is all the app knows. It cannot see inside one image, so there is no
percentage of it; the queue of ComfyUI on `http://localhost:8188` shows
that. A video with six scenes takes 7 to 10 minutes on a laptop with
8 GB of VRAM. An image of several people takes much longer when the face
detail pass is on: each face is refined on its own, and adds about as much
time as the image itself.

## Standards

What the server follows, and where each choice is in the code.

| What | Standard | Where |
|---|---|---|
| The protocol | [MCP](https://modelcontextprotocol.io/specification), whose messages are JSON-RPC 2.0, through the official SDK for TypeScript, `@modelcontextprotocol/sdk` | `services/mcp/src/server.ts` |
| The transports | The two the protocol defines: stdio and Streamable HTTP | `services/mcp/src/main.ts`, `http.ts` |
| The input of a tool | JSON Schema, the form the protocol asks for. It is generated from the same [zod](https://zod.dev) schemas that check the requests of the API, so a tool and its route cannot disagree | `packages/agent-tools/src/tool.ts` |
| What a tool says about itself | The tool annotations of the protocol: whether it only reads, and that none deletes | `services/mcp/src/tools.ts` |
| A tool that fails | A result marked `isError`, with a message the model can act on. The protocol keeps its own errors for the protocol | `services/mcp/src/tools.ts` |
| Guidance for the model | The `instructions` field of the server, sent when a client connects | `packages/agent-tools/src/guide.ts` |
| Credentials over stdio | Taken from the environment of the process, as the [authorization part](https://modelcontextprotocol.io/specification/draft/basic/authorization) of the specification says for this transport | `scripts/mcp-server.sh` |
| Credentials over HTTP | A Bearer key in the `Authorization` header. The specification asks for OAuth 2.1 here, which this server does not have: see [What protects it](#what-protects-it) | `services/mcp/src/http.ts` |

## Security

**The model never sees a key.** A model sees the names of the tools, their
descriptions, what it sends to them and what they answer. The key of the app
lives in the process of the server: the launcher reads it from `.env`, and
the server adds it to each request it sends to the app. It is not part of
any tool input, result or error message, and the tests check that.

What limits the assistant:

- **The operator key only.** The launcher removes the admin key before it
  starts the server, so the tools cannot reach the routes of an administrator.
- **A level.** `create` by default: the assistant cannot approve a review or
  publish. See [Levels](#levels-how-much-the-assistant-may-do).
- **The API is the only door.** A tool is a request to the API. The input is
  validated again there, the role is checked, and the action is recorded.
  The requests are recorded as the operator, like those of the scripts.
- **No tool deletes or overwrites.** A face comes only from an image the
  studio generated, and a voice only from one folder you name.
- **A finished video waits for a person**, as with the scripts.

What this does not cover:

- **The other tools of your client.** These limits apply to what the
  assistant does through this server. An assistant that can also run
  commands or read files on your computer can read `.env` and its keys. That
  is a permission of the client, not of this server.
- **A model misled by a text it reads.** It cannot get a key that way, but
  it can call the tools it has. The level bounds what that can do.
- **How much it generates.** Nothing here caps how many images or videos the
  assistant starts, and each one uses your GPU for minutes. The
  [agent](agent.md) of the app has limits of steps, cost and time; a client
  of this server has the ones the client gives it.
- **A network.** Over HTTP the server speaks plain HTTP and has no OAuth. It
  is for a client on your own computer.

## How it is built

The tools are in [packages/agent-tools](../../packages/agent-tools). They do
not depend on MCP: [the agent](agent.md) of the app uses the same list.

| File | What it holds |
|---|---|
| `packages/agent-tools/src/tools.ts` | The tools: their descriptions, inputs, levels and the requests they send |
| `packages/agent-tools/src/job-state.ts` | The rule that tells when a job has finished |
| `packages/agent-tools/src/api-client.ts` | The requests to the app and the error messages |
| `services/mcp/src/server.ts` | The MCP server and the instructions it gives to the model |
| `services/mcp/src/http.ts` | The HTTP transport: the key, the `Host` check and one server for each request |
| `services/mcp/src/call-log.ts` | The line written for each tool call |
| `services/mcp/src/main.ts` | The entry point: stdio by default, HTTP with `--http` |

Both transports come from the official MCP SDK for TypeScript. The HTTP one
is stateless, as in the example of the SDK: a request gets a server of its
own, and nothing is kept when it ends.

The tests start the real app with simulated providers and call every tool
through a real MCP client. `npm test` runs them.
