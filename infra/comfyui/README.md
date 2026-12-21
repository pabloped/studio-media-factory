# Sandboxed ComfyUI

ComfyUI running as a Docker container with NVIDIA GPU passthrough, isolated
from your developer environment. The platform's Node suite continues to
talk to `http://127.0.0.1:8188` — only what answers on that port changes.

> **Full guide**: see
> [`/docs/setup/sandboxed-comfyui-with-docker.md`](../../docs/setup/sandboxed-comfyui-with-docker.md)
> for prerequisites, hardening rationale and troubleshooting. This README is
> the operational quick reference.

## Quickstart

```bash
cd infra/comfyui
./scripts/start.sh        # builds image + clones custom nodes + starts
./scripts/sync-models.sh  # downloads checkpoints / IPAdapter / InstantID
```

First run of `start.sh`: ~5–10 minutes (downloads PyTorch + InsightFace,
builds the image, clones custom nodes from
[`manifest/custom-nodes.txt`](manifest/custom-nodes.txt)). Subsequent
runs: ~30 seconds.

`sync-models.sh` reads [`manifest/models.tsv`](manifest/models.tsv) and
downloads anything missing into `models/`. It only fetches files that
don't exist locally — safe to re-run any time. To add another
SDXL-compatible model, use `scripts/download-model.sh <url>`, which only
accepts `.safetensors` files.

When ready you'll see `[start] ComfyUI ready: http://127.0.0.1:8188`.

## Reproducible-from-scratch flow

After cloning the repo on a new machine:

```bash
cd infra/comfyui
./scripts/start.sh        # build + custom nodes + container
./scripts/sync-models.sh  # download all manifested models (~5–15 GB)
docker compose restart    # so ComfyUI picks up the freshly cloned nodes
```

What lives where for reproducibility:

| Concern               | Where it's pinned                              |
|-----------------------|------------------------------------------------|
| Python deps + CUDA    | [`Dockerfile`](Dockerfile) — built into the image |
| InsightFace runtime   | [`Dockerfile`](Dockerfile) — `pip install insightface onnxruntime-gpu` |
| Custom nodes          | [`manifest/custom-nodes.txt`](manifest/custom-nodes.txt) — synced into bind mount |
| Model files           | [`manifest/models.tsv`](manifest/models.tsv) — downloaded into bind mount |
| Container hardening   | [`docker-compose.yml`](docker-compose.yml) — caps, network, GPU |
| Per-run knobs         | project root `.env` — `COMFYUI_*` vars |

## Day-to-day

| Command | What it does |
|---|---|
| `./scripts/start.sh` | Build (if needed) + start + wait until ready |
| `./scripts/stop.sh` | Stop the container, keep all state |
| `./scripts/logs.sh` | Tail logs (Ctrl+C detaches; container keeps running) |
| `./scripts/status.sh` | Container state + GPU usage + HTTP health |
| `./scripts/shell.sh` | Bash inside the container |
| `./scripts/download-model.sh <url> [type]` | One-off `.safetensors` download |
| `./scripts/sync-custom-nodes.sh` | Clone every node listed in the manifest |
| `./scripts/sync-models.sh [--dry-run]` | Download every model listed in the manifest |

## Add a model

```bash
./scripts/download-model.sh \
  https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/resolve/main/sd_xl_base_1.0.safetensors
```

The helper refuses anything that isn't `.safetensors`, drops the file in
`models/checkpoints/`, prints the SHA256, and reminds you to set
`COMFYUI_MODEL` and `COMFYUI_PROFILE` in the project's root `.env`.

Other types: `loras`, `vae`, `clip`, `upscale_models` (pass as second
argument).

After the download, change the project root `.env`:

```bash
COMFYUI_MODEL=<exact filename>
COMFYUI_PROFILE=sdxl    # or 'turbo' for SDXL Turbo / Lightning checkpoints
```

Restart the suite. ComfyUI itself does not need a restart.

## Add a custom node

The reproducible way: add the URL to
[`manifest/custom-nodes.txt`](manifest/custom-nodes.txt) and run
`./scripts/sync-custom-nodes.sh`. That makes the install idempotent and
trackable in git.

For a quick experiment, you can still clone manually:

```bash
cd custom_nodes/
git clone https://github.com/<owner>/<some-node>.git
cd ..
docker compose restart
```

If the node has a `requirements.txt`:

```bash
./scripts/shell.sh
cd custom_nodes/<some-node>
pip install --user -r requirements.txt
exit
docker compose restart
```

Heads up: pip installs done inside a running container live only in that
container's writable layer. They survive `restart` but **not** rebuild
(`down --rmi`, `build`). If a custom node needs persistent Python deps,
add the `pip install` line to [`Dockerfile`](Dockerfile) — that's how
InsightFace is wired in for InstantID.

Custom nodes are third-party Python that runs inside the container.
Stick to well-known authors (`cubiq/ComfyUI_IPAdapter_plus`,
`cubiq/ComfyUI_InstantID`, `ltdrdata/ComfyUI-Impact-Pack`, …) and review
the code before adding to the manifest.

## Reset / cleanup

```bash
docker compose down               # remove only the container
docker compose down -v --rmi all  # also remove the image
# Models, custom_nodes, output always survive — they're bind mounts.
# To wipe those too:  rm -rf models/* custom_nodes/* output/*
```

## Folder layout

```
infra/comfyui/
├── Dockerfile
├── docker-compose.yml
├── .gitignore                  # excludes everything heavy
├── README.md                   # this file
├── scripts/                    # operational helpers
├── models/                     # *.safetensors live here (NOT in git)
├── custom_nodes/               # ComfyUI extensions (NOT in git)
├── output/                     # generated images (NOT in git)
├── input/                      # operator-uploaded inputs (NOT in git)
└── user/                       # UI configuration (NOT in git)
```

## Hardening defaults

- Network: `127.0.0.1:8188` only.
- User: non-root inside the container, UID 1000 (matches typical WSL host).
- Capabilities: all dropped (`cap_drop: ALL`).
- `no-new-privileges:true` blocks privilege escalation inside the container.
- Model downloads enforced as `.safetensors` only via the helper.
