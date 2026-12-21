# Improving Image Generation Quality

A reference for operators who already have the Docker-sandboxed ComfyUI
setup running with a base SDXL model and want to push quality further —
sharper skin, better faces, more photorealistic results.

The options below are independent: pick what you need, in the order that
matches your priorities. Don't enable everything at once — debugging which
change improved what becomes impossible.

## At a glance

| # | Option | Improves | Speed cost | Disk | Code change | How to install |
|---|---|---|---|---|---|---|
| 1 | Better prompt suffix (skin pores, 85mm lens, etc.) | Overall realism | 0 | 0 | No | Edit `localworks/prompts.txt`. No restart needed. |
| 2 | Stronger negative prompt | Less plastic skin, fewer duplicate persons | 0 | 0 | No | Set `COMFYUI_NEGATIVE_PROMPT="..."` in `.env`. Restart suite. |
| 3 | Switch model (an SDXL fine-tune) | Face/skin photorealism | 0 | 6.6 GB | No | Download to `infra/comfyui/models/checkpoints/`, change `COMFYUI_MODEL`. |
| 4 | Alternative VAE (sdxl-vae-fp16-fix) | Color, gradients, soft tones | 0 | 335 MB | Yes (~20 min) | Download to `models/vae/`, set `COMFYUI_VAE`. |
| 5 | Premium sampling profile (dpmpp_3m_sde_gpu, 35 steps) **✓ implemented** | Fine skin/texture detail | +50% | 0 | Done | Set `COMFYUI_PROFILE=premium` in `.env`, restart suite. |
| 6 | Refiner pass (SDXL official refiner) **✓ implemented** | Skin, eyes, final polish — biggest single jump | +30% | 6 GB | Done | Download `sd_xl_refiner_1.0.safetensors` to `infra/comfyui/models/checkpoints/`, set `COMFYUI_REFINER_MODEL` in `.env`. |
| 7 | Detail Tweaker XL LoRA (or any other) **✓ implemented** | Texture detail (skin, hair, fabric) | +5% | 150 MB | Done | Download a `.safetensors` LoRA to `infra/comfyui/models/loras/`. Set `COMFYUI_LORA` and (optional) `COMFYUI_LORA_STRENGTH` in `.env`. |
| 8 | FaceDetailer (Impact Pack custom node) | Broken faces → regenerated faces | +50–100% | ~500 MB | Yes (~1.5 h) | Clone Impact Pack into `custom_nodes/`. Restart container + suite. |
| 9 | Hi-res fix (low-res then upscale with denoise) | True 1080×1920 with extra detail | +80% | 0 | Yes (~30 min) | No download. Workflow change only. |
| 10 | ControlNet (pose, depth, etc.) | Composition + pose control | +20–40% | 1.5–3 GB per ControlNet model | Yes (~1 h) | Download to `models/controlnet/`. Optional preprocessor custom node. |
| 11 | IPAdapter (consistent identity across images) **✓ implemented** | "Mara" looks like the same person every time | +20% | ~5 GB (CLIP Vision + IPAdapter weights) | Done | Install `ComfyUI_IPAdapter_plus` custom node, download CLIP Vision + IPAdapter weights, set 3 env vars, configure persona's `VisualIdentity` via `POST /personas/:id/visual-identity`. |
| 12 | InstantID (state-of-the-art identity for real photos) **✓ implemented** | Even higher fidelity than IPAdapter, especially for real-photo refs | +30% | ~1.5 GB (InstantID weights + ControlNet + InsightFace antelopev2) | Done | Install `cubiq/ComfyUI_InstantID` custom node (InsightFace runtime is baked into the Docker image), download 2 models, set 4 env vars. Mutually exclusive with IPAdapter on a per-call basis (InstantID wins). |

Speed cost is relative to the current `sdxl` profile baseline (~12s per
image on RTX 4060).

## When to use which

### Tier 1 — Free, do now

#### #1 — Better prompt suffix

Append to every prompt in `localworks/prompts.txt`:

```
..., skin pores, skin texture, subsurface scattering, natural skin imperfections,
catchlight in eyes, sharp focus on eyes, depth of field, 85mm lens, f/1.8,
shot on Sony A7R V, cinematic lighting, hyperrealistic, magazine quality,
professional photography, color graded
```

The most impactful keywords for realism: `skin pores`, `subsurface scattering`,
`catchlight in eyes`. They flip the model into "photo" mode.

#### #2 — Stronger negative prompt

In the project root `.env`:

```bash
COMFYUI_NEGATIVE_PROMPT="smooth skin, airbrushed, plastic skin, doll-like, perfect skin, waxy, cgi, 3d render, illustration, painting, anime, cartoon, deformed, distorted, bad anatomy, extra limbs, multiple people, twins, duplicate, blurry, low quality, jpeg artifacts, watermark, signature, text, cropped, worst quality, smooth, fake, oversaturated"
```

Restart the suite. With the `sdxl` profile (cfg 7) the negative prompt
actually obeys, so this matters significantly.

#### #3 — Switch the model

Drop a different `.safetensors` into `infra/comfyui/models/checkpoints/`,
then update `.env`:

```bash
COMFYUI_MODEL=<your-model>.safetensors
COMFYUI_PROFILE=sdxl
```

Any SDXL-compatible fine-tune works. Check its license before you use it.
Restart the suite. ComfyUI doesn't need a restart.

### Tier 2 — Small code changes, high ROI

#### #4 — Alternative VAE

The VAE handles the conversion between the model's internal latent
representation and the final pixel image. The VAE bundled with most
checkpoints is fine but the community has produced a better one:
`sdxl-vae-fp16-fix` from `madebyollin`.

Download (~335 MB):

```bash
cd infra/comfyui
./scripts/download-model.sh \
  https://huggingface.co/madebyollin/sdxl-vae-fp16-fix/resolve/main/sdxl_vae.safetensors \
  vae
```

Add to `.env`:

```bash
COMFYUI_VAE=sdxl_vae.safetensors
```

Improvement: more vibrant colors, less banding in soft gradients (skin,
sky), slightly more detail in shadows.

#### #5 — Premium sampling profile  *(implemented)*

Adds a third profile next to `turbo` and `sdxl`:

| Profile | Steps | cfg | Sampler | Scheduler |
|---|---|---|---|---|
| turbo | 4 | 1.0 | euler_ancestral | normal |
| sdxl | 25 | 7.0 | dpmpp_2m | karras |
| **premium** | 35 | 6.0 | **dpmpp_3m_sde_gpu** | karras |

`dpmpp_3m_sde_gpu` uses 3-step memory + stochastic differential equations on
GPU. Produces finer detail (skin, hair, fabric) than `dpmpp_2m` at the cost
of needing more steps to converge. Lower cfg (6 vs 7) avoids oversharpen
that can appear with this sampler at higher cfg values.

To activate:

```bash
COMFYUI_PROFILE=premium
```

Then `npm run build && npm run dev:all` (rebuild because the `.ts` files in
`packages/core` and `packages/providers` changed). ComfyUI itself does not
need a restart.

The profile chooses sampling parameters only — it doesn't change the model.
Use `premium` together with SDXL base or any SDXL fine-tune. Don't use it with Turbo / Lightning checkpoints, those
are designed for cfg 1 and few steps.

#### #6 — Refiner pass  *(implemented)*

SDXL was designed as a two-stage pipeline: a base model that decides
composition and content, plus a refiner model that polishes the final ~20%
of the diffusion process. The refiner is especially good at skin, eyes and
fine textures.

**Step 1 — Download the refiner** (~6 GB):

```bash
cd infra/comfyui
./scripts/download-model.sh \
  https://huggingface.co/stabilityai/stable-diffusion-xl-refiner-1.0/resolve/main/sd_xl_refiner_1.0.safetensors
```

**Step 2 — Activate via env**:

```bash
COMFYUI_REFINER_MODEL=sd_xl_refiner_1.0.safetensors
COMFYUI_REFINER_RATIO=0.2     # optional; default 0.2 = 20% of steps for refiner
```

**Step 3 — Rebuild + restart suite**:

```bash
npm run build
npm run dev:all
```

ComfyUI itself doesn't need a restart.

**How it works**: when refiner is configured AND the profile is not `turbo`,
the adapter generates an 11-node workflow instead of the standard 7-node one.
The base model runs steps 0..baseEnd with `KSamplerAdvanced` and
`return_with_leftover_noise=enable`; the refiner picks up the latent at
`start_at_step=baseEnd` and finishes the remaining steps. The VAE used at
decode is the base model's VAE (better color consistency in practice).

**Constraints**:

- **Refiner is skipped if profile=`turbo`**: Turbo is designed for cfg=1 and
  few steps; the refiner pass assumes standard SDXL sampling. The adapter
  logs a warning and falls back to the basic workflow.
- **Ratio is clamped to [0.05, 0.5]**: below 0.05 the refiner barely fires;
  above 0.5 the base model can't establish composition.
- **Both checkpoints must be present** in `infra/comfyui/models/checkpoints/`.

**Combine with**: any non-Turbo profile (`sdxl` or `premium`). For absolute
maximum quality on portraits, `premium` profile + refiner pass.

The biggest single quality jump for skin and faces.

### Tier 3 — Bigger but specific

#### #7 — LoRA support  *(implemented — single LoRA at a time)*

Small fine-tuning models (~50–300 MB each) loaded on top of any SDXL
checkpoint. Two common categories:

| Category | What it does | Examples |
|---|---|---|
| Detail / quality | Lifts texture detail across the board | A detail-enhancing SDXL LoRA |
| Character / style | Specific person, style, concept | A trained character LoRA |

The adapter supports a single LoRA at a time via two env vars.

**Step 1 — Get the LoRA file**

Download any SDXL-compatible `.safetensors` LoRA. Common sources:
HuggingFace is preferred (verifiable hashes, official publishers). Verify
the SHA256 against the model page.

```bash
cd infra/comfyui

# example: a generic detail LoRA
./scripts/download-model.sh \
  https://huggingface.co/<owner>/<repo>/resolve/main/<lora>.safetensors \
  loras
```

The helper refuses anything that isn't `.safetensors`, drops it in
`models/loras/`, and prints the SHA256.

**Step 2 — Activate via env**

```bash
COMFYUI_LORA=<exact filename>.safetensors
COMFYUI_LORA_STRENGTH=0.8     # optional; default 0.8; range -2.0 to 2.0
```

Common strengths:

- `0.5–0.8` for detail / quality LoRAs (Detail Tweaker XL is sensitive — too
  high oversharpens).
- `0.8–1.0` for character LoRAs (need higher to actually capture identity).
- `Negative` (e.g. `-0.5`) inverts the LoRA effect (occasionally useful).

**Step 3 — Rebuild + restart suite**

```bash
npm run build
npm run dev:all
```

ComfyUI itself does not need a restart.

**How it works**: when `COMFYUI_LORA` is set, the adapter inserts a
`LoraLoader` node (id `'12'`) between the `CheckpointLoaderSimple` and the
encoders/sampler. Both `strength_model` and `strength_clip` are set to the
configured strength.

**With refiner**: the LoRA applies only to the base stage. The refiner
CLIP/UNet stay clean. This is the standard recipe — applying a LoRA to the
refiner usually degrades quality.

**Compatible with**: any profile (`turbo`, `sdxl`, `premium`) and the
refiner pass.

**Multi-LoRA**: not supported in this iteration. Stacking character + detail
+ style LoRAs at once is a natural extension (the `LoraLoader` pattern
chains) but requires changing the env from a single string to a structured
list. Open a follow-up if you need it.

#### #8 — FaceDetailer (Impact Pack)

A custom node that automatically detects faces in the generated image,
re-renders them at higher resolution, and pastes them back in. Solves the
"the picture is great but the face is broken" case.

Install the custom node:

```bash
cd infra/comfyui/custom_nodes
git clone https://github.com/ltdrdata/ComfyUI-Impact-Pack
cd ..
docker compose restart
```

Impact Pack is well-audited, widely used, but it's still third-party Python
running inside the container. The Docker sandbox keeps the blast radius
limited; review the project before installing.

#### #9 — Hi-res fix

Generate at native resolution (768×1344), then upscale + re-render with a
denoise factor in the 0.3–0.5 range. The re-render step adds detail that
plain upscaling cannot. Result: true 1080×1920 with extra detail injected
during the second pass.

No downloads required — workflow change only.

#### #10 — ControlNet

Lets you condition generation on additional inputs: a pose skeleton, depth
map, edge map, etc. Very useful when you want a specific composition or
pose ("woman standing with hands on hips, facing the camera").

Each ControlNet has its own model (`controlnet-canny`, `controlnet-pose`,
`controlnet-depth`, …). Download into `infra/comfyui/models/controlnet/`.

### Tier 4 — Product-defining

#### #11 — IPAdapter (consistent identity)  *(implemented)*

Without IPAdapter, every generation of "Mara" produces a different person.
With IPAdapter, you supply 1–3 reference images of "Mara" once, and every
subsequent generation matches that face.

This is the single feature that makes the platform's "AI persona" concept
viable — without it, there is no consistent persona across content pieces.

**Step 1 — Install the custom node** (in your ComfyUI sandbox):

```bash
cd infra/comfyui/custom_nodes
git clone https://github.com/cubiq/ComfyUI_IPAdapter_plus
docker compose -f ../docker-compose.yml restart
```

**Step 2 — Download the IPAdapter weights** (~700 MB) into
`infra/comfyui/models/ipadapter/`:

```bash
mkdir -p infra/comfyui/models/ipadapter
cd infra/comfyui
./scripts/download-model.sh \
  https://huggingface.co/h94/IP-Adapter/resolve/main/sdxl_models/ip-adapter-plus_sdxl_vit-h.safetensors \
  ipadapter
```

(If `download-model.sh` doesn't accept `ipadapter` as a type, drop it
manually into `infra/comfyui/models/ipadapter/` — same result.)

**Step 3 — Download the CLIP Vision encoder** (~3.9 GB) into
`infra/comfyui/models/clip_vision/`:

```bash
mkdir -p infra/comfyui/models/clip_vision
./scripts/download-model.sh \
  https://huggingface.co/h94/IP-Adapter/resolve/main/models/image_encoder/model.safetensors \
  clip_vision
# rename to a clearer name:
mv infra/comfyui/models/clip_vision/model.safetensors \
   infra/comfyui/models/clip_vision/CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors
```

**Step 4 — Configure the suite via `.env`**:

```bash
COMFYUI_IPADAPTER_MODEL=ip-adapter-plus_sdxl_vit-h.safetensors
COMFYUI_CLIP_VISION_MODEL=CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors
COMFYUI_IPADAPTER_WEIGHT=0.7
```

**Step 5 — Rebuild + restart suite**:

```bash
npm run build
npm run dev:all
```

**Step 6 — Configure the persona's identity**:

Generate 2–3 "good" images of the persona with the existing pipeline (random
seeds, pick the ones you like best). They become assets in the suite. Then
register them as the persona's visual identity:

```bash
T='Authorization: Bearer default:admin,operator'
H='content-type: application/json'
API=http://localhost:3000/api/v1

curl -s -X POST -H "$T" -H "$H" \
  $API/personas/<personaId>/visual-identity \
  -d '{
    "referenceAssetIds": ["a_xxx", "a_yyy", "a_zzz"]
  }'
```

From now on, every `POST /api/v1/assets/image` for that persona
automatically uses IPAdapter conditioned on those references.

**Verify it activated**: in the ComfyUI logs you should see additional
nodes loading (`IPAdapterModelLoader`, `CLIPVisionLoader`) on the next
generation. The `/history` endpoint will show node IDs `13`, `14`, `15`,
`16` in the workflow JSON.

**Constraints**:

- IPAdapter applies only to the **base model** in the refiner workflow.
  The refiner stage stays clean (canonical recipe).
- Multi-image IPAdapter: only the first reference image is used in this
  iteration. Multi-reference is a follow-up.
- Weight clamped to `[0, 1.5]`. Sweet spot: 0.5–0.85.
- If the IPAdapter / CLIP Vision env vars are not set, the workflow falls
  back to text-only (logged warning).

#### #12 — InstantID  *(implemented)*

InstantID is a more recent and higher-fidelity identity-transfer technique
than IPAdapter. Pipeline: InsightFace detects + extracts a face embedding
from the reference image; that embedding feeds an `IP-Adapter` variant
specifically trained on face features; in parallel a `ControlNet` uses
extracted face landmarks to guide the generation toward the same facial
geometry. The result is significantly higher face fidelity than
IPAdapter, especially for real-photo references.

**Step 1 — Install the custom node**:

```bash
cd infra/comfyui/custom_nodes
git clone https://github.com/cubiq/ComfyUI_InstantID
cd ..
docker compose restart
```

**Step 2 — InsightFace runtime**:

`insightface` and `onnxruntime-gpu` are baked into the Docker image (see
[`infra/comfyui/Dockerfile`](../../infra/comfyui/Dockerfile)). Nothing to
install — if you've never built the image, just run
`./scripts/start.sh` and the build picks them up. If you already have an
older image, rebuild:

```bash
cd infra/comfyui
docker compose build
docker compose up -d
```

(If you don't have an NVIDIA GPU, replace `onnxruntime-gpu` with
`onnxruntime` in the Dockerfile and rebuild.)

**Step 3 — Download the InstantID models** (~1.5 GB):

```bash
mkdir -p infra/comfyui/models/instantid
mkdir -p infra/comfyui/models/controlnet

# InstantID adapter (~700 MB)
wget -O infra/comfyui/models/instantid/ip-adapter.bin \
  https://huggingface.co/InstantX/InstantID/resolve/main/ip-adapter.bin

# InstantID ControlNet (~800 MB)
wget -O infra/comfyui/models/controlnet/instantid_diffusion_pytorch_model.safetensors \
  https://huggingface.co/InstantX/InstantID/resolve/main/ControlNetModel/diffusion_pytorch_model.safetensors
```

The antelopev2 InsightFace model (~280 MB) downloads automatically on first
use to `models/insightface/`.

> **Gotcha — flatten antelopev2 after the first download.** The zip extracts
> with an extra nested `antelopev2/` subdirectory, so the `.onnx` files end
> up at `models/insightface/models/antelopev2/antelopev2/*.onnx` while
> InsightFace looks for them one level up. Symptom: the first InstantID
> generation fails with `AssertionError: assert 'detection' in self.models`.
> Fix once, after the auto-download completes:
>
> ```bash
> cd infra/comfyui/models/insightface/models/antelopev2
> mv antelopev2/*.onnx .
> rmdir antelopev2
> ```
>
> After flattening, the next generation finds the 5 expected files
> (`1k3d68.onnx`, `2d106det.onnx`, `genderage.onnx`, `glintr100.onnx`,
> `scrfd_10g_bnkps.onnx`) and InstantID loads cleanly. See the development log entry
> "Gotcha: antelopev2 auto-extracts into a nested subdir".

**Step 4 — Configure the suite via `.env`**:

```bash
COMFYUI_INSTANTID_MODEL=ip-adapter.bin
COMFYUI_INSTANTID_CONTROLNET=instantid_diffusion_pytorch_model.safetensors
COMFYUI_INSTANTID_WEIGHT=0.8
COMFYUI_INSTANTID_CN_STRENGTH=0.65
```

**Step 5 — Rebuild + restart**:

```bash
npm run build
npm run dev:all
```

When InstantID is configured AND a persona has a `VisualIdentity` registered,
generations of that persona use InstantID automatically. **IPAdapter is
skipped on those calls** — they're mutually exclusive (combining them
would make them fight each other for the same conditioning slot).

**Verify it activated**: in the ComfyUI logs you'll see
`Loading InsightFace model`, `Loading InstantID adapter`,
`Loading ControlNet`. The workflow's last `prompt[2]` will include node
ids `40`, `41`, `42`, `43`, `44`.

**Constraints**:

- **Single reference image only** in this iteration. Multi-image InstantID
  requires chained ApplyInstantID nodes — deferred.
- **InstantID applies only to the base** in the refiner workflow. Refiner
  stage stays clean (canonical recipe).
- **First call after restart is slow**: InsightFace downloads antelopev2
  (~280 MB) the first time. After that it's cached.
- **CUDA recommended**: `provider: 'CUDA'` in InstantIDFaceAnalysis. If you
  don't have an NVIDIA GPU, edit the adapter to use `'CPU'` (~5x slower).

**Tuning**:

| Want | Try |
|---|---|
| Stronger face match | `COMFYUI_INSTANTID_WEIGHT=1.0` |
| Looser pose, prompt more in control | `COMFYUI_INSTANTID_CN_STRENGTH=0.45` |
| Stricter pose follow-through | `COMFYUI_INSTANTID_CN_STRENGTH=0.85` |

## Suggested order

| Stage | Change | Goal |
|---|---|---|
| Now | #1 + #2 | Free quality boost from prompt engineering |
| Next code session | #4 + #5 + #6 | Bundled "quality pack": better VAE, premium sampling, refiner |
| Product-critical | #11 | Identity consistency — without this the project doesn't have personas |
| When faces break | #8 | FaceDetailer for selective regeneration |
| When you need true 1080×1920 | #9 | Hi-res fix |
| When you need pose control | #10 | ControlNet |

## Combinations to avoid

- **Everything at once**: enabling #4 + #5 + #6 + #7 + #8 + #9 + #10 + #11
  simultaneously inflates per-image latency to 60–90 s and makes it
  impossible to attribute quality changes to a specific option. Add one at
  a time and compare against the previous baseline.
- **Premium profile + refiner with a Turbo checkpoint**: Turbo checkpoints
  are designed for cfg 1 and 4 steps; combining them with the slow
  high-cfg path produces noisy, oversaturated outputs.
- **FaceDetailer with no faces in frame**: it adds latency for nothing.
  Only worth enabling for portrait or close-up shots.

## Where this lives in code

When the code changes from #4–#11 are implemented, they'll be wired through:

- Adapter: [`packages/providers/src/local/comfyui-image.ts`](../../packages/providers/src/local/comfyui-image.ts)
- Bootstrap (env → adapter options): [`packages/runtime/src/bootstrap.ts`](../../packages/runtime/src/bootstrap.ts)
- Env schema: [`packages/core/src/config/schema.ts`](../../packages/core/src/config/schema.ts)
- Container side (custom nodes, extra models): [`infra/comfyui/`](../../infra/comfyui/)
