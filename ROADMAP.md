# Roadmap

What is planned for Studio Media Factory, in the order I intend to work on it.
What works today is in [the README](README.md#features-and-tools) and in
[Current state](docs/current-state.md); what is known to be missing is in
[Known limits](README.md#known-limits).

This is a personal project, so there are no dates. The sizes are rough
estimates: **S** is up to a day, **M** is a few days, **L** is a week or more.

## Next

The agent and the MCP server are the newest parts. The next steps make them
measurable and safer to leave running.

| What | Why | Size |
|---|---|---|
| **Evaluations of the agent in CI** | A set of goals with the result each one should reach, run on every change: did the agent pick the right tools, did it finish, how many steps and how much did it cost. Today the tests check the loop; nothing measures how well a model uses it. | M |
| **Spending caps that act** | The cost of every call is recorded, and the check against a cap per asset, per persona and per month exists, but no call asks for it yet. Each paid call should be checked before it is made. | S |
| **The audit log on every route that changes something** | About half of those routes write to the audit log. Each one should, with the route and the actor. | S |
| **Cancel a job** | A video or an image that was started runs to its end, also when the assistant or the agent no longer wants it. A route and a tool to cancel a run, and its work on the GPU with it. | M |
| **A cap on what an MCP client can start** | The agent has limits of steps, cost and time. A client of the MCP server has none on this side: it decides how many images and videos to start. | S |
| **Progress inside a job** | A waiting job says its stage and for how long it has been running. It cannot say "step 18 of 30" or "face 4 of 7", which ComfyUI knows. | M |
| **Agent runs that survive a restart** | A run that is working when the app stops is closed as interrupted. Its trace is stored, so it could resume from its last step. | M |
| **Local models that can drive the agent** | The default local model is too small to call tools for many steps. Test the larger ones that fit in ordinary RAM, and document which work. | S |
| **A demo of the agent** | A recording of one run, step by step, and a page with the design decisions behind the loop and the tools. | S |

## Later

### Platform

| What | Why | Size |
|---|---|---|
| **A durable job queue** | The queue lives in memory: jobs that are waiting are lost on a restart, and the API and the workers have to run in one process. A queue on Redis (BullMQ) behind the existing interface fixes both. | M |
| **The MCP server over a network** | Over HTTP the server asks for a key and listens on this computer only. An assistant that runs in the cloud cannot reach it. That needs HTTPS and OAuth 2.1, as the MCP specification asks for a remote server. | L |
| **A real check that a face matches its persona** | The check is a placeholder that always passes. Compare the face in each image with the reference photos of the persona. | M |
| **Automatic content checks** | Nothing checks a script or an image before the review. A person reviews every video. | M |
| **User accounts** | Access is two API keys. Accounts, a rate limit and an encrypted connection are needed before the API can be exposed. | L |
| **Storage and container** | The S3-compatible storage and the container for the app exist and are not tested. | M |

### Architecture

| What | Why | Size |
|---|---|---|
| **A module for each provider** | The code that starts the app names every provider and maps each of its settings: about 180 lines that grow with every provider added. Each provider should come with a module that builds it from the configuration, or says that it is turned off. Starting the app is then a loop over the modules, and a new provider is one new file. The table that says which provider is the default and which are its fallbacks stays in one place. | S |

### Images, voice and video

| What | Why | Size |
|---|---|---|
| **A voice model that allows commercial use** | XTTS-v2 does not. | M |
| **Lip-sync that works reliably** | The current model fails often on a CPU. | M |
| **Generated footage** | Scenes are still images with camera motion. An image-to-video model on a rented GPU would add real movement, behind the video interface that already exists. | L |
| **A trained look for a persona** | A LoRA trained on the reference photos of a persona, for a face that stays the same without the cost of the identity pass. | M |
| **Automatic camera motion for videos made from a topic** | A script written by hand can set pans and zooms. A video made from a topic has none. | S |
| **Scenes timed to the narration** | A scene lasts what the script says. It should last what its sentence takes to be spoken. | M |
| **Configurable transitions** | Fades between scenes are set per scene. A default for the whole video is missing. | S |
| **Music for every kind of video** | Music is matched to a mood in long videos and in videos made from a script. The short command that starts from a topic has none. | S |
| **Captions aligned to speech** | Better timing of each caption against the audio. | M |
| **Real publishing** | Publishing exports a file for a person to upload. Post to a platform through its API. | M |

### Interface

| What | Why | Size |
|---|---|---|
| **A web interface** | Everything is done with scripts, the API, an AI assistant or the agent. A web page for the personas, the script of a video, the progress of a job, the review queue and the trace of an agent run. | L |

## The project

- A `v0.1.0` tag and release.
- Guidelines for contributors, when pull requests open. For now, bug reports
  and ideas are welcome as issues.

## Done recently

For context, what the last round of work added. The full list is in the
[changelog](CHANGELOG.md).

- An agent that works on a goal by calling the tools of the app, with limits,
  cancellation and a stored trace.
- An MCP server with the same tools, over stdio and over Streamable HTTP,
  with three levels of autonomy.
- Tool calling for local models through Ollama, and an optional hosted model.
- Every record in Postgres, with the model calls and the prompt version of
  each.
- API keys in place of the placeholder login.
