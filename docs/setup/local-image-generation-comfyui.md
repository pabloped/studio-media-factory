# Local Image Generation with ComfyUI

End-to-end setup guide for running ComfyUI locally and wiring it to the
platform's `LocalComfyImageProvider`. Designed for **WSL2 on Windows** with
NVIDIA GPU passthrough; native Linux works the same way (skip WSL-specific
notes).

## Two install patterns

There are two supported ways to run ComfyUI for the platform:

1. **Sandboxed via Docker** (recommended once you go beyond core).
   Everything lives under [`infra/comfyui/`](../../infra/comfyui/) — see its
   README for the quickstart. Use this when you plan to install custom nodes
   or experiment with models from less-trusted sources.
2. **Native + dedicated WSL user** (the rest of this guide).
   Lighter on resources, slightly faster (no Docker overhead), but only safe
   if you stick to the core (no custom nodes) and `.safetensors` from
   trusted authors.

The platform-side `.env` is identical for both — the suite always talks to
`http://127.0.0.1:8188`.

## Why a dedicated user

ComfyUI is an external Python project with a large surface area: third-party
custom nodes execute arbitrary Python code with the user's permissions, and
some model formats (`.ckpt`, `.pt`) execute pickle on load. Running ComfyUI
as a separate OS user (`comfy`) keeps it isolated from your development home
directory (SSH keys, cloud credentials, `.env` files, browser profiles). Cost
of this isolation is essentially zero — the GPU still works at full speed,
the only operational overhead is `sudo -i -u comfy` when you need to interact
with it.

This guide also avoids:

- Installing **ComfyUI Manager** or any custom nodes (the main attack vector).
- Downloading `.ckpt`/`.pt` models (only `.safetensors`, which is execution-safe).
- Binding ComfyUI to non-loopback interfaces.

## Prerequisites

- WSL2 with Ubuntu (`uname -a` shows `microsoft-standard-WSL2`).
- Optional: NVIDIA GPU with WSL drivers (`nvidia-smi` returns the GPU table).
  If `nvidia-smi` is missing, you can still complete the guide on CPU but
  generation will be minutes per image instead of seconds.
- ~10 GB free disk for ComfyUI + one model.

## Block 1 — Initial verification

In your normal terminal (as your own user):

```bash
uname -a               # must contain "WSL2"
sudo -v                # primes sudo (asks for your password once)
nvidia-smi             # if it prints a GPU table → GPU mode
                       # if "command not found" → CPU mode
```

Note which mode you're in; it determines which PyTorch build you install in
block 6.

## Block 2 — Create the dedicated user

```bash
sudo useradd -m -s /bin/bash comfy
sudo passwd comfy      # local password; you'll use it for sudo if comfy
                       # ever needs apt access (we keep it without sudo here)
```

Verify:

```bash
id comfy
# uid=10xx(comfy) gid=10xx(comfy) groups=10xx(comfy)
```

## Block 3 — Verify isolation before installing anything

```bash
sudo -i -u comfy bash -c \
  'ls /home/<your-user>/.ssh 2>&1; ls /home/<your-user>/.aws 2>&1; cat /home/<your-user>/.env 2>&1'
```

Expected: each line returns `Permission denied` or `No such file or
directory`. If any returns content, stop and fix the home permissions of
your developer user (`chmod 700 ~`) before proceeding.

## Block 4 — Switch to the comfy shell

```bash
sudo -i -u comfy
# prompt becomes comfy@...
whoami    # comfy
pwd       # /home/comfy
```

All subsequent commands run as `comfy` until you `exit`.

## Block 5 — System dependencies (briefly back to your dev user)

`comfy` has no sudo by design. Install the OS dependencies from your
developer user:

```bash
exit                         # back to your normal user
sudo apt update
sudo apt install -y git python3-venv python3-pip
sudo -i -u comfy             # back into comfy
```

### Common apt warning to ignore

WSL Ubuntu often prints:

```
Traceback (most recent call last):
  File "/usr/lib/cnf-update-db", line 3, in <module>
    import apt_pkg
ModuleNotFoundError: No module named 'apt_pkg'
E: Problem executing scripts APT::Update::Post-Invoke-Success ...
```

This is a cosmetic post-hook failure (`command-not-found` database update)
caused by Python version mismatch. The `apt update` itself succeeded — note
the `Reading package lists... Done` line above the traceback. Proceed
normally. To silence permanently:

```bash
sudo apt install --reinstall python3-apt
# or if you don't need command-not-found at all:
sudo apt remove command-not-found
```

## Block 6 — Clone ComfyUI and install Python deps

As `comfy`:

```bash
cd ~
git clone https://github.com/comfyanonymous/ComfyUI.git
cd ComfyUI

python3 -m venv venv
source venv/bin/activate
pip install --upgrade pip wheel
```

Then PyTorch — pick **one** of:

```bash
# GPU (NVIDIA WSL drivers present)
pip install torch torchvision torchaudio \
  --index-url https://download.pytorch.org/whl/cu121

# CPU only
pip install torch torchvision torchaudio \
  --index-url https://download.pytorch.org/whl/cpu
```

Then ComfyUI's own requirements:

```bash
pip install -r requirements.txt
```

Verify:

```bash
python -c "import torch; print(torch.__version__, 'CUDA:', torch.cuda.is_available())"
# GPU mode must print "CUDA: True"
```

### Why `cu121` even when nvidia-smi reports CUDA 13?

NVIDIA drivers are forward-compatible with older CUDA runtimes. PyTorch's
`cu121` wheels work on any driver advertising CUDA ≥ 12.1, including CUDA
13. There is no benefit to chasing a newer wheel here.

## Block 7 — Download a safetensors model

SDXL base is a good first model: ~6.9 GB, runs on 8 GB VRAM cards, and its
licence allows commercial use with some restrictions.

```bash
cd ~/ComfyUI/models/checkpoints
wget https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/resolve/main/sd_xl_base_1.0.safetensors
```

Verify:

```bash
ls -lh sd_xl_base_1.0.safetensors
# ~6.9 GB
```

If HuggingFace returns 401, log in via your browser, accept the model
license on the model's page, and retry. For other gated models you may need
`huggingface-cli login` from inside the venv.

**Rule for any model**: only `.safetensors`, only from a verifiable uploader
(Stability AI, Black Forest Labs, well-known orgs). Never `.ckpt` / `.pt`.

## Block 8 — Start ComfyUI

```bash
cd ~/ComfyUI
source venv/bin/activate
python main.py --listen 127.0.0.1 --port 8188
```

The terminal stays attached to the process. Leave it running while you use
the platform.

The `--listen 127.0.0.1` is the default but explicit; it ensures ComfyUI is
**only** reachable from the same machine. Never use `--listen 0.0.0.0` on
your dev box.

## Block 9 — Verify from your developer user

In another terminal as your normal user:

```bash
curl -s http://127.0.0.1:8188/system_stats | head -20
curl -s http://127.0.0.1:8188/object_info | head
```

Both should return JSON. The first reports GPU/CPU info; the second the
node graph schema.

## Block 10 — Wire the platform

In your developer user, in the project root:

```bash
nano .env
```

Add or change:

```bash
LOCAL_IMAGE_PROVIDER_ENABLED=true
COMFYUI_BASE_URL=http://127.0.0.1:8188
COMFYUI_MODEL=sd_xl_base_1.0.safetensors
COMFYUI_PROFILE=sdxl
LOCAL_ASSET_STORAGE_PATH=/tmp/aivg/storage
IMAGE_DEFAULT_VENDOR=local-comfy
SERVICE_NAME=all
```

Run:

```bash
nvm use
npm run dev:all
```

Test the adapter directly:

```bash
# Testing a provider needs the admin key.
T="Authorization: Bearer $(./scripts/api-key.sh admin)"
curl -s -X POST -H "$T" \
  http://localhost:3000/api/v1/vendors/image/local-comfy/test
# → { "healthy": true, "checkedAt": "..." }
```

Then drive a real generation through the persona / image endpoints (see
[/README.md](../../README.md) walkthrough) or via the `services/api/src/app.test.ts`
integration test path.

## Stopping things cleanly

- **Platform** (your user): `Ctrl+C` in the `npm run dev:all` terminal.
- **ComfyUI** (comfy user): `Ctrl+C` in the `python main.py` terminal.
  Then `exit` to leave the comfy shell.

## Troubleshooting

### `torch.cuda.is_available()` returns False but you have a GPU

- Confirm `nvidia-smi` works inside WSL (not just on Windows).
- Confirm you installed the `cu121` wheel, not `cpu`.
- Restart WSL: from Windows PowerShell as admin, `wsl --shutdown` and
  re-open the terminal.

### ComfyUI starts but responds with 500 on `/prompt`

The shipped `buildWorkflow` is a real SDXL graph (7 nodes). It assumes
the checkpoint filename `sd_xl_base_1.0.safetensors` (override via
`COMFYUI_MODEL` in `.env`). If you still hit 500:

- Confirm the checkpoint file exists at
  `~/ComfyUI/models/checkpoints/<COMFYUI_MODEL>`.
- For Turbo or Lightning models, set `COMFYUI_PROFILE=turbo` in `.env`. The
  adapter ships two profiles: `turbo` (4 steps, cfg 1; for SDXL Turbo /
  Lightning) and `sdxl` (25 steps, cfg 7; for SDXL base / fine-tunes). Using
  the wrong profile produces noisy, undersaturated images.

### Image dimensions are not what I asked for

The adapter maps API aspect ratios to **SDXL-friendly** dimensions:

| API `aspect` | ComfyUI generates |
|---|---|
| `9:16` | 768 × 1344 |
| `1:1` | 1024 × 1024 |
| `16:9` | 1344 × 768 |
| `4:5` | 832 × 1024 |

This is intentional. SDXL was trained near 1024×1024; asking it for
1080×1920 produces visible quality loss. If you need the exact 1080×1920
target, generate at 768×1344 here and add an upscaler stage outside this
adapter (a separate ComfyUI workflow with `UpscaleModelLoader`).

### Adapter returns "ComfyUI poll timeout"

- Check the ComfyUI process is still running.
- Check the model is loaded (the first call after a fresh start can take
  longer because ComfyUI lazy-loads the checkpoint).
- Increase `COMFYUI_BASE_URL` reachability — make sure no firewall sits
  between processes (in WSL2, none should).

### Out-of-memory on the GPU

- 8 GB is tight for SDXL. If it runs out, use a quantized variant or CPU
  offload nodes.
- Close other GPU consumers (browsers can hold GPU memory).

## Choosing a sampling profile

The adapter ships three profiles selected via `COMFYUI_PROFILE`:

| Profile | Steps | cfg | Sampler | Scheduler | Use for | Speed (RTX 4060) |
|---|---|---|---|---|---|---|
| `turbo` | 4 | 1.0 | euler_ancestral | normal | SDXL Turbo, SDXL Lightning | ~3 s/image |
| `sdxl` | 25 | 7.0 | dpmpp_2m | karras | SDXL base and any SDXL fine-tune | ~10–15 s/image |
| `premium` | 35 | 6.0 | dpmpp_3m_sde_gpu | karras | The same models as `sdxl`, with finer skin, hair and fabric detail | About 50% slower than `sdxl` |

To change one value of a profile, set `COMFYUI_STEPS`, `COMFYUI_CFG`,
`COMFYUI_SAMPLER` or `COMFYUI_SCHEDULER` in `.env`. See
[Image options](../technical-guide.md#image-options) in the technical guide.

The profile and the checkpoint are independent — pick the profile that
matches the **kind** of model you loaded. Common combinations:

| `COMFYUI_MODEL` | Recommended `COMFYUI_PROFILE` |
|---|---|
| `sd_xl_turbo_1.0_fp16.safetensors` | `turbo` |
| `sd_xl_base_1.0.safetensors` | `sdxl` |
| Any other SDXL fine-tune | `sdxl` |
| `Hyper-SDXL-1step.safetensors` | `turbo` (also try `COMFYUI_STEPS=1`) |

Switching profile requires only an `.env` edit and a suite restart — no
rebuild and no ComfyUI restart needed.

The `sdxl` profile is significantly better for portraits and human anatomy.
`turbo` is for when you need volume cheaply and quality variance is acceptable.

## Negative prompt

A built-in default targets the most common SDXL failure modes
(duplicate persons, deformed faces, extra limbs, watermarks). Override per
deployment via `COMFYUI_NEGATIVE_PROMPT`, or per call via
`input.negativePrompt` if you ever extend the API to accept it. The
images of a video already use that per-call value: the video pipeline
sends its own fixed negative prompt, so `COMFYUI_NEGATIVE_PROMPT` only
applies to images requested on their own.

The `turbo` profile mostly **ignores** negative prompts because cfg=1
disables classifier-free guidance. Negative prompts are effective only with
the `sdxl` profile.

## Maintenance

- Keep ComfyUI updated periodically with `git pull` from the repo root, then
  `pip install -r requirements.txt` again. Review the diff first if you
  care about supply-chain risk.
- Models can be swapped freely — drop new `.safetensors` files into
  `~/ComfyUI/models/checkpoints/`. Update `COMFYUI_MODEL` in `.env`
  for clarity (it's currently a label only).
- If you decide to install custom nodes later, **migrate ComfyUI to Docker
  first**. The native + dedicated-user pattern in this guide assumes core only.

## Where this lives in code

- Adapter: [`packages/providers/src/local/comfyui-image.ts`](../../packages/providers/src/local/comfyui-image.ts)
- Storage: [`packages/providers/src/local/local-storage.ts`](../../packages/providers/src/local/local-storage.ts)
- Wiring: [`packages/runtime/src/bootstrap.ts`](../../packages/runtime/src/bootstrap.ts)
  (`registerProviders`, `configureRouting`)
- Env schema: [`packages/core/src/config/schema.ts`](../../packages/core/src/config/schema.ts)
