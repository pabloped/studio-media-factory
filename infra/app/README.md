# The application in a container

> **New and not yet tested.** This setup was written for the first public
> version and has not been built or run yet. The tested way to start the
> application is `npm run dev:all`, as described in the root README.

With this setup nothing runs directly on your machine: the application (API
and workers) gets its own container, next to the model containers.

## What it does

- Builds one image with Node.js 24 and ffmpeg (`infra/docker/Dockerfile`).
- Publishes the API on `127.0.0.1:3000` only.
- Drops every Linux capability, blocks privilege escalation and runs as your
  own user, not as root.
- Reaches the other containers by name over a shared Docker network called
  `aivg`.

## Start

1. Fill in `.env` as the root README describes. `POSTGRES_PASSWORD` and the two
   API keys are required: create the keys with `./scripts/setup-api-keys.sh`.
   The addresses of the services and the storage folder are set by this setup,
   so their values in `.env` are ignored.
2. Start the model containers you use:

   ```bash
   infra/postgres/scripts/start.sh
   infra/ollama/scripts/start.sh
   infra/comfyui/scripts/start.sh
   infra/xtts/scripts/start.sh
   ```

3. Start the application:

   ```bash
   infra/app/scripts/start.sh
   ```

The script creates the network, connects the running model containers to it,
builds the image, applies the database migrations and starts the container.
Run it again after you recreate a model container, because a new container is
not on the shared network.

## Files

Folders are mounted at the same path inside the container as on your machine,
so the scripts in `scripts/` work without changes.

| Folder | Use |
| --- | --- |
| `data/inputs/` | Put face photos and voice samples here. The container cannot read files from anywhere else. |
| `data/storage/` | Images, audio and finished videos. |
| `data/exports/` | Packages ready to publish by hand. |
| `data/logs/` | Log of the prompts sent to the models. |

Example, from the root of the repository:

```bash
export LOCAL_ASSET_STORAGE_PATH="$PWD/data/storage"
LANG_CODE=en ./scripts/create-persona.sh mara "Mara" "$PWD/data/inputs/face.jpg" "$PWD/data/inputs/voice.wav" "technology"
./scripts/generate-video.sh "why small AI models matter" mara
```

The `export` tells the scripts where the containerized app saves its files.
Without it they look in the folder set as `LOCAL_ASSET_STORAGE_PATH` in the
root `.env`, which can be a different one.

To use background music, set `MUSIC_LIBRARY_DIR` in `.env` to the absolute
path of `infra/music/library`.

## Day to day

| Command | What it does |
| --- | --- |
| `infra/app/scripts/start.sh` | Build, migrate and start |
| `infra/app/scripts/stop.sh` | Stop the container |
| `infra/app/scripts/logs.sh` | Follow the logs |

## Known gaps

- Not tested yet, as said above.
- The Ollama, Wav2Lip and Whisper containers do not drop capabilities yet.
- The job queue is in memory, so pending jobs are lost when the container stops.
