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

The input of `generate_image` and `import_script` is the request schema of the
API itself, so a tool accepts exactly what its route accepts. A script has the
same fields as a [spec file](../../scripts/specs/README.md).

## What the assistant cannot do

- **Publish.** There is no tool to publish, to schedule or to approve a
  review. A finished video waits in the review queue for a person, as it does
  for a video made with the scripts.
- **Administer.** The server holds the operator key only. The app refuses it
  on the audit log, the provider list and the prompt versions.
- **Create or change a persona.** Registering a face or a voice stays a
  decision of a person, made with `./scripts/create-persona.sh`.
- **Delete.** No tool removes or overwrites a file.

A request to generate is not free of cost: it uses your GPU for minutes. The
assistant decides how many images and videos to start, so read what it plans
before you approve a tool call, if your client asks.

## Settings

The server reads these from the environment the client gives it. None is
required when you use `scripts/mcp-server.sh` with the default setup.

| Var | Description |
|---|---|
| `SMF_API_URL` | Address of the app, without `/api/v1`. Default: `http://localhost:3000`. |
| `SMF_API_KEY` | Used in place of `API_KEY_OPERATOR` from `.env`. |
| `SMF_ENV_FILE` | Path of the env file the script reads the key from. Default: `.env` at the root of the repository. |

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

The code is in [services/mcp](../../services/mcp).

| File | What it holds |
|---|---|
| `src/tools.ts` | The nine tools: their descriptions, inputs and the requests they send |
| `src/job-state.ts` | The rule that tells when a job has finished |
| `src/api-client.ts` | The requests to the app and the error messages |
| `src/server.ts` | The server and the instructions it gives to the model |
| `src/main.ts` | The entry point, over standard input and output |

The tests start the real app with simulated providers and call every tool
through a real MCP client. `npm test` runs them.
