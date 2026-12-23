# Sandboxed ComfyUI with Docker

How to run ComfyUI as a Docker container with GPU passthrough so the platform
talks to it via `http://127.0.0.1:8188` exactly like the native install — but
with the file system, network namespace and processes fully isolated from
your developer environment. Use this when you plan to install custom nodes
or experiment with models from less-trusted sources.

Everything for this lives under [`infra/comfyui/`](../../infra/comfyui/).

## Prerequisites

- Docker Desktop on Windows with WSL2 backend enabled
  (Settings → General → "Use the WSL 2 based engine").
- WSL Integration enabled for your Ubuntu distro
  (Settings → Resources → WSL Integration).
- NVIDIA GPU + WSL drivers installed on the Windows host (`nvidia-smi` works
  from inside WSL).

Sanity check:

```bash
docker --version
# Docker version 28.x.x

docker run --rm --gpus all nvidia/cuda:12.1.1-base-ubuntu22.04 nvidia-smi
```

The second command must print your GPU table. If it doesn't, fix Docker
Desktop or the NVIDIA Container Toolkit before continuing.

## Quickstart

```bash
cd infra/comfyui
./scripts/start.sh
```

First run takes ~5–10 minutes (downloads PyTorch and other dependencies as
part of the image build). Subsequent runs take ~30 seconds.

When ready you'll see:

```
[start] ComfyUI ready: http://127.0.0.1:8188
```

The platform stays unchanged — it points at `127.0.0.1:8188`; what answers
on that port is now the container instead of a native process.

## Day-to-day operation

| Command | What it does |
|---|---|
| `./scripts/start.sh` | Build (if needed) + start + wait until ready |
| `./scripts/stop.sh` | Stop the container, keep all state |
| `./scripts/logs.sh` | Tail logs (Ctrl+C detaches; container keeps running) |
| `./scripts/status.sh` | Container state + GPU usage + HTTP health check |
| `./scripts/shell.sh` | Bash inside the container (debugging) |
| `./scripts/download-model.sh <url> [type]` | Download a `.safetensors` model |

To wipe everything and start fresh:

```bash
cd infra/comfyui
docker compose down               # remove only the container
docker compose down -v --rmi all  # also remove the image (loses the build)
# Models, custom_nodes, output always survive — they're bind mounts.
# To wipe those too: rm -rf models/* custom_nodes/* output/*
```

## Add a new model

### Recommended: use the helper

```bash
cd infra/comfyui

# SDXL base
./scripts/download-model.sh \
  https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/resolve/main/sd_xl_base_1.0.safetensors

# A separate VAE (improves color fidelity for some models)
./scripts/download-model.sh \
  https://huggingface.co/madebyollin/sdxl-vae-fp16-fix/resolve/main/sdxl_vae.safetensors \
  vae
```

The script:

- **Refuses** any file that isn't `.safetensors`. `.ckpt` and `.pt` execute
  pickle on load and can run arbitrary code; the helper makes that mistake
  impossible.
- Stores the file in the right subfolder (`checkpoints/` by default; pass
  the type as second argument otherwise).
- Prints the SHA256 so you can verify against HuggingFace if you want.
- Prints the `.env` settings to use.

Supported types: `checkpoints` (default), `loras`, `vae`, `clip`,
`upscale_models`.

### Manual alternative

Drop the `.safetensors` into the right subfolder of
`infra/comfyui/models/`:

```bash
mv ~/Downloads/<some_model>.safetensors infra/comfyui/models/checkpoints/
```

ComfyUI inside the container detects new files on the next API call — no
container restart needed.

### Tell the suite to use the new model

Edit the project's root `.env` (not the one inside `infra/comfyui/`):

```bash
COMFYUI_MODEL=<filename exact, e.g. sd_xl_base_1.0.safetensors>
COMFYUI_PROFILE=sdxl    # or 'turbo' for SDXL Turbo / Lightning checkpoints
```

Restart the suite (`Ctrl+C` and `npm run dev:all`).

## Add a custom node

```bash
cd infra/comfyui/custom_nodes
git clone https://github.com/<owner>/<some-node>.git
cd ..
docker compose restart    # ComfyUI loads custom nodes at startup
```

If the custom node ships a `requirements.txt`:

```bash
./scripts/shell.sh
# inside the container:
cd custom_nodes/<some-node>
pip install --user -r requirements.txt
exit
docker compose restart
```

If something breaks:

```bash
rm -rf custom_nodes/<some-node>
docker compose restart
```

> **Supply chain warning**: any custom node is third-party Python that runs
> with the container's privileges. The default install is empty for that
> reason. Stick to well-known authors (e.g. `cubiq/ComfyUI_IPAdapter_plus`,
> `ltdrdata/ComfyUI-Impact-Pack`) and review before installing.

## Folder layout

```
infra/comfyui/
├── Dockerfile
├── docker-compose.yml
├── .gitignore                  # excludes everything heavy
├── README.md
├── scripts/                    # operational helpers
├── models/                     # *.safetensors live here (NOT in git)
│   ├── checkpoints/
│   ├── loras/
│   ├── vae/
│   ├── clip/
│   └── upscale_models/
├── custom_nodes/               # ComfyUI extensions (NOT in git)
├── output/                     # generated images (NOT in git)
├── input/                      # operator-uploaded inputs (NOT in git)
└── user/                       # UI configuration (NOT in git)
```

## Security hardening applied by default

- **Network**: port 8188 binds only to `127.0.0.1` on the host. Not
  reachable from the LAN or the internet.
- **User**: container runs as a non-root user (`uid=1000`) matching the
  typical WSL host UID, so bind-mount file ownership is yours, not root.
- **Capabilities**: every Linux capability is dropped (`cap_drop: ALL`).
- **No new privileges**: `no-new-privileges:true` prevents privilege
  escalation inside the container.
- **Helper-enforced**: only `.safetensors` models can be installed via
  `download-model.sh`.

## Pin a specific ComfyUI version

ComfyUI and PyTorch are pinned to a pair that was tested together:

- the ComfyUI commit, in `COMFYUI_REF` in `infra/comfyui/docker-compose.yml`
- the PyTorch version, in `infra/comfyui/Dockerfile`

Update both together. A new ComfyUI with an old PyTorch fails at start.

To try another ComfyUI revision without editing the files:

```bash
cd infra/comfyui
docker compose build --build-arg COMFYUI_REF=<tag or commit>
docker compose up -d --force-recreate
```

`--build-arg COMFYUI_REF=master` follows upstream HEAD. It can break the
build at any time.

## Troubleshooting

### `could not select device driver "" with capabilities: [[gpu]]`

NVIDIA Container Toolkit isn't active. Fully restart Docker Desktop. If it
persists, follow https://docs.docker.com/desktop/features/gpu/ for Windows.

### Container starts but `./scripts/status.sh` reports DOWN

Inspect logs: `./scripts/logs.sh`. Common causes:

- **`OutOfMemoryError`**: GPU has too little free VRAM. Close other GPU
  consumers (browsers can hold significant VRAM). Or add `--lowvram` to the
  `CMD` in the Dockerfile and rebuild.
- **Python import errors**: a custom node is broken. Remove it from
  `custom_nodes/` and restart.

### Generation slower than the native install

Expected: ~3–5% overhead from the Docker runtime + NVIDIA layer. If that
matters, use the native install (covered in
[local-image-generation-comfyui.md](local-image-generation-comfyui.md)) and
reserve the container for sessions where you want isolation for
custom-node experiments.

### SHA256 doesn't match the one published on HuggingFace

Stop. Delete the file. Retry the download. If it still doesn't match, do
not use it — assume the source or the transit was compromised.

## Where this lives in code

- Dockerfile + compose + scripts: [`infra/comfyui/`](../../infra/comfyui/)
- Adapter the suite uses: [`packages/providers/src/local/comfyui-image.ts`](../../packages/providers/src/local/comfyui-image.ts)
- Wiring: [`packages/runtime/src/bootstrap.ts`](../../packages/runtime/src/bootstrap.ts)
- Env schema: [`packages/core/src/config/schema.ts`](../../packages/core/src/config/schema.ts)
