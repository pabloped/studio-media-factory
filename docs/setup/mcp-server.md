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
your client and its model  ──MCP over stdio──▶  MCP server  ──HTTP──▶  the app  ──▶  ComfyUI, XTTS, FFmpeg
```

## Before you start

- The [local setup](../../README.md#setup) is done and the app runs with
  `npm run dev:all`.
- The API keys exist. `./scripts/setup-api-keys.sh` creates them.
- At least one persona exists. For videos it needs a cloned voice. See
  [Run a video](../../README.md#run-a-video).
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

When the client runs on Windows and the repository is inside WSL, the command
is `wsl.exe` and the script is its argument:

```json
{
  "mcpServers": {
    "studio-media-factory": {
      "command": "wsl.exe",
      "args": ["-e", "/home/you/studio-media-factory/scripts/mcp-server.sh"]
    }
  }
}
```

The script needs `node` on the `PATH` of the client. Node.js 18 or later is
enough for the server.

To check the server without a client:

```bash
npm run check:mcp
```

It starts the built server the way a client does, lists the tools and calls
one. It does not need the app, Docker or a GPU.

## What to ask

Once the client is connected, ask in plain words. For example:

> Make a 30-second video about the benefits of walking every day, narrated by
> mara, with four scenes and fades between them.

> Generate three images of a lighthouse at dusk for the persona scenery, in
> 16:9.

The assistant writes the narration and the image prompt of each scene itself.
A video takes several minutes, so the assistant calls `wait_for_job` several
times before it answers. That is normal.

## The tools

These are offered by default.

| Tool | What it does | Route of the API |
|---|---|---|
| `list_personas` | Lists the personas by handle | `GET /personas` |
| `get_persona` | Shows whether a persona has a voice and reference photos | `GET /personas`, `/personas/:id/voice-profile`, `/personas/:id/visual-identity` |
| `generate_image` | Starts one or more images from a prompt | `POST /assets/image` |
| `import_script` | Saves the script of a video: narration and scenes | `POST /scripts/import` |
| `start_video` | Approves a saved script and starts producing its video | `POST /scripts/:id/approve`, `POST /render-jobs` |
| `get_job` | Says whether a job is running, succeeded or failed | `GET /render-jobs/:id` |
| `wait_for_job` | Waits up to 50 seconds for a job to end | `GET /render-jobs/:id` |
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

## Troubleshooting

**The client shows no tools, or says the server stopped.** Run the script in
a terminal. It prints the reason and stops: there is no key, or the project
is not built.

```bash
./scripts/mcp-server.sh
```

When it starts well it prints `Studio Media Factory MCP server ready` and
waits. Stop it with `Ctrl+C`.

**A tool answers "The app is not running".** Start the app with
`npm run dev:all`. The server does not need a restart.

**A tool answers "The app refused the API key".** The app reads the keys when
it starts. Restart the app after you change `.env`, then restart the client
so that it starts the server again with the current key.

**`wait_for_job` keeps answering "running".** Look at the terminal of the app
and at the queue of ComfyUI on `http://localhost:8188`. A video with six
scenes takes 7 to 10 minutes on a laptop with 8 GB of VRAM.

## How it is built

The tools are in [packages/agent-tools](../../packages/agent-tools). They do
not depend on MCP: [the agent](agent.md) of the app uses the same list.

| File | What it holds |
|---|---|
| `packages/agent-tools/src/tools.ts` | The tools: their descriptions, inputs, levels and the requests they send |
| `packages/agent-tools/src/job-state.ts` | The rule that tells when a job has finished |
| `packages/agent-tools/src/api-client.ts` | The requests to the app and the error messages |
| `services/mcp/src/server.ts` | The MCP server and the instructions it gives to the model |
| `services/mcp/src/main.ts` | The entry point, over standard input and output |

The tests start the real app with simulated providers and call every tool
through a real MCP client. `npm test` runs them.
