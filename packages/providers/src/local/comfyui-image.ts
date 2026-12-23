import { TransientError, type Logger } from '@aivg/core';
import type { ProviderCapabilities, ProviderHealth, ProviderResult } from '../common.js';
import type {
  IdentityRef,
  ImageGenerationInput,
  ImageGenerationOutput,
  ImageProvider,
} from '../capabilities/image.js';

export type ComfyProfile = 'turbo' | 'sdxl' | 'premium';

export interface LocalComfyImageProviderOptions {
  baseUrl: string;
  model?: string;
  /**
   * Sampling profile. `turbo` is tuned for SDXL Turbo / Lightning checkpoints
   * (4 steps, cfg 1, euler ancestral) — fast but limited quality. `sdxl` is
   * tuned for SDXL base / fine-tunes (25 steps, cfg 7, dpmpp_2m karras) —
   * balanced quality. `premium` adds finer skin/texture detail at the cost
   * of speed (35 steps, cfg 6, dpmpp_3m_sde_gpu karras). Default `sdxl`.
   */
  profile?: ComfyProfile;
  /**
   * Sampling values that replace the ones of the profile, each one on its
   * own. Use them for what the author of a model recommends. `sampler` and
   * `scheduler` are ComfyUI names (for example `dpmpp_2m_sde` and `karras`);
   * ComfyUI rejects the image when it does not know the name.
   */
  steps?: number;
  cfg?: number;
  sampler?: string;
  scheduler?: string;
  /**
   * Default negative prompt applied when the caller doesn't pass one. Designed
   * to suppress the most common SDXL failure modes: extra limbs, multiple
   * people, mangled faces, low quality.
   */
  defaultNegativePrompt?: string;
  /**
   * Optional refiner checkpoint filename. When set AND the profile is not
   * `turbo`, the workflow runs a two-stage refiner pass: base model handles
   * the first `(1 - refinerRatio)` fraction of steps, refiner handles the
   * rest. Designed for SDXL's official refiner (`sd_xl_refiner_1.0.safetensors`).
   * Adds ~30% latency, significantly improves skin / eyes / fine textures.
   */
  refinerModel?: string;
  /**
   * Fraction of steps the refiner takes. Default 0.2 (20% of steps for
   * refiner, 80% for base) — the canonical split SDXL was designed for.
   */
  refinerRatio?: number;
  /**
   * Optional LoRA filename (in `models/loras/`). When set, a `LoraLoader`
   * node is inserted between the checkpoint and the rest of the graph,
   * affecting both the model (UNet) and the CLIP text encoder. The LoRA
   * applies only to the base model in the refiner workflow — refiner is
   * not modified. Compatible with all profiles.
   */
  lora?: string;
  /**
   * LoRA strength applied to both `strength_model` and `strength_clip` in
   * the LoraLoader node. Practical range −2 to 2; 0.5–1.0 is most common.
   * Default 0.8.
   */
  loraStrength?: number;
  /**
   * IPAdapter weights filename (in `models/ipadapter/`). When set together
   * with `clipVisionModel`, `generateImageWithIdentity` activates the
   * IPAdapter branch of the workflow. Requires the
   * `cubiq/ComfyUI_IPAdapter_plus` custom node installed in the ComfyUI
   * container.
   */
  ipadapterModel?: string;
  /**
   * CLIP Vision encoder filename (in `models/clip_vision/`). Encodes the
   * reference image into the embedding the IPAdapter consumes.
   */
  clipVisionModel?: string;
  /**
   * IPAdapter influence on the final image. 0.5–0.85 is the practical sweet
   * spot for SDXL — too low and identity drifts, too high and the model
   * over-locks and ignores the prompt. Default 0.7.
   */
  ipadapterWeight?: number;
  /**
   * InstantID IP-adapter weights filename (in `models/instantid/`). When set
   * together with `instantidControlNet` AND identity references are passed,
   * the workflow uses InstantID instead of IPAdapter. State-of-the-art for
   * face identity transfer from real photos. Requires the
   * `cubiq/ComfyUI_InstantID` custom node + InsightFace lib.
   */
  instantidModel?: string;
  /**
   * InstantID ControlNet filename (in `models/controlnet/`). The ControlNet
   * uses extracted face landmarks to guide the generation toward the
   * reference face geometry.
   */
  instantidControlNet?: string;
  /**
   * InstantID adapter weight. 0.6–1.0 typical. Default 0.8.
   */
  instantidWeight?: number;
  /**
   * InstantID ControlNet strength. 0.5–0.8 typical. Default 0.65.
   * Controls how strictly the face landmarks are obeyed.
   *
   * In FaceDetailer mode: lowering this (0.3–0.5) "releases" the body
   * composition from being forced to match the reference's face
   * proportions/framing. Identity is preserved via `weight` (the
   * embedding adapter); cn only controls geometric strictness.
   */
  instantidCnStrength?: number;
  /**
   * InstantID `end_at` — the fraction of sampling steps over which the
   * adapter+CN are active. Default 1.0 (full duration). Lowering to
   * 0.4–0.5 releases the model from InstantID guidance for the second
   * half of sampling, letting the body composition follow the prompt
   * freely. Recommended for FaceDetailer mode (the face is refined
   * later anyway).
   */
  instantidEndAt?: number;
  /**
   * Enable the FaceDetailer two-pass workflow. Requires InstantID configured
   * AND identity passed. Pass 1 generates the full image with prompt-only
   * composition (plus IPAdapter if configured); pass 2 detects the face
   * region and inpaints it with InstantID at the configured weight/cn. This
   * decouples body composition (free, prompt-controlled) from face identity
   * (locked via InstantID inpaint). Requires the `ltdrdata/ComfyUI-Impact-Pack`
   * + `ltdrdata/ComfyUI-Impact-Subpack` custom nodes and a YOLO bbox model
   * for face detection.
   */
  facedetailerEnabled?: boolean;
  /**
   * YOLO bbox model name (path under `models/ultralytics/`). Default
   * `bbox/face_yolov8m.pt`. Can swap for `bbox/face_yolov8n.pt` (lighter)
   * or `bbox/face_yolov8s.pt` (smaller).
   */
  facedetailerBboxModel?: string;
  /**
   * SAM (Segment Anything) model used to refine the bbox into a
   * face-shaped mask. The canonical InstantID + FaceDetailer workflow
   * uses SAM — without it, the inpaint mask is rectangular and the
   * boundary against the body shows visible "paint cutout" edges.
   * Default `sam_vit_h_4b8939.pth` (~2.4 GB, best quality).
   */
  facedetailerSamModel?: string;
  /**
   * Enable Hi-res Fix: after pass 1 (and refiner if active), the image
   * is upscaled by `hiresfixScale` and re-sampled with `hiresfixDenoise`.
   * The InstantID-modified MODEL+POSITIVE+NEGATIVE are reused (identity
   * preserved). This produces an image with ~2× more pixels in the face
   * area, giving FaceDetailer (or just the final SaveImage) much more
   * facial detail to express identity. Combine with FaceDetailer for
   * the best identity-on-small-faces results.
   */
  hiresfixEnabled?: boolean;
  /**
   * Hi-res upscale factor. 1.5 (default) doubles pixel count; 2.0
   * quadruples it. 8 GB cards may OOM at 2.0 with SDXL+InstantID
   * loaded — try 1.25-1.5 first.
   */
  hiresfixScale?: number;
  /**
   * Hi-res re-sample denoise. 0.3-0.5 typical. 0.4 (default) adds real
   * detail without changing the composition. Higher = more "new"
   * generation (risks identity drift); lower = mostly upscale (no
   * benefit over a plain upscaler).
   */
  hiresfixDenoise?: number;
  /**
   * Denoise strength for the FaceDetailer inpaint pass. **Critical knob**
   * for identity transfer:
   *  - 0.5 keeps half of the pass-1 face pixels — the InstantID patch
   *    only nudges identity, the original "prompt face" dominates.
   *  - 0.85 regenerates almost the entire face region — the patch has
   *    full freedom to lock the persona's identity.
   *  - 1.0 fully regenerates — risks visible boundary against the body.
   * Default 0.85 (chosen for visible identity transfer).
   */
  facedetailerDenoise?: number;
  /**
   * Wildcard prompt that REPLACES the positive prompt for the face
   * inpaint pass only. The full body/scene prompt stays in effect for
   * pass 1. Default is a face-focused prompt that lets InstantID's
   * identity dominate the inpaint without scene-context bleed.
   * Empty string falls back to the full positive prompt (legacy behavior).
   */
  facedetailerWildcard?: string;
  /**
   * HTTP + poll timeout for ComfyUI calls (in ms). MUST exceed the
   * longest generation latency you expect — when this fires the call
   * raises a Transient error and the router retries it, which queues
   * a DUPLICATE workflow on ComfyUI's queue (the original is still
   * running). Default 300_000 (5 min) to comfortably cover
   * InstantID + Refiner + Hi-res + FaceDetailer (~100 s end-to-end)
   * plus queue + warmup overhead.
   */
  timeoutMs?: number;
  logger?: Logger;
}

interface LoraSpec {
  name: string;
  strength: number;
}

interface IPAdapterSpec {
  ipadapterModel: string;
  clipVisionModel: string;
  weight: number;
  /** N filenames already uploaded to ComfyUI's `input/` folder. The
   *  workflow stitches them with `ImageBatch` before passing to IPAdapter. */
  referenceFilenames: string[];
}

interface InstantIDSpec {
  instantidModel: string;
  controlnetModel: string;
  weight: number;
  cnStrength: number;
  /** Fraction of sampling steps over which InstantID is active. 1.0 =
   *  full duration; lower releases the body from InstantID's framing
   *  influence in late steps. */
  endAt: number;
  /** Single reference image filename uploaded to ComfyUI input/.
   *  Multi-image InstantID requires more workflow surgery; deferred. */
  referenceFilename: string;
}

interface FaceDetailerSpec {
  bboxModel: string;
  samModel: string;
  denoise: number;
  wildcard: string;
}

interface HiResFixSpec {
  scale: number;
  denoise: number;
  steps: number;
}

interface ProfileSettings {
  steps: number;
  cfg: number;
  samplerName: string;
  scheduler: string;
}

const PROFILES: Record<ComfyProfile, ProfileSettings> = {
  turbo: { steps: 4, cfg: 1.0, samplerName: 'euler_ancestral', scheduler: 'normal' },
  sdxl: { steps: 25, cfg: 7.0, samplerName: 'dpmpp_2m', scheduler: 'karras' },
  // dpmpp_3m_sde_gpu uses 3-step memory + stochastic differential equations on
  // GPU. Produces finer skin/hair/fabric texture than dpmpp_2m. Needs more
  // steps to converge (35 vs 25) and slightly lower cfg to avoid oversharpen.
  premium: { steps: 35, cfg: 6.0, samplerName: 'dpmpp_3m_sde_gpu', scheduler: 'karras' },
};

/** Checkpoint used when COMFYUI_MODEL is not set. */
const DEFAULT_CHECKPOINT = 'sd_xl_base_1.0.safetensors';

const DEFAULT_NEGATIVE =
  'deformed, distorted, bad anatomy, extra limbs, multiple people, two people, ' +
  'twins, duplicate, mutation, asymmetric face, extra eyes, malformed nose, ' +
  'blurry, low quality, jpeg artifacts, watermark, signature, text, cropped, worst quality';

/**
 * HTTP adapter for a locally-running ComfyUI instance. Phase 6 ships this as
 * the canonical "local provider" — it covers the practical case of operators
 * running their own image generation on a workstation/GPU box without burning
 * cloud credits. Falls back transparently to the mock adapter when ComfyUI is
 * unreachable (handled by the router's fallback chain).
 *
 * The minimal API surface is intentional: we POST a workflow JSON and poll for
 * the result. The full ComfyUI workflow graph belongs in a per-tenant config,
 * not in this adapter.
 */
export class LocalComfyImageProvider implements ImageProvider {
  readonly capability = 'image' as const;
  readonly vendor = 'local-comfy';
  private readonly options: Required<Pick<LocalComfyImageProviderOptions, 'baseUrl' | 'timeoutMs'>> &
    LocalComfyImageProviderOptions;

  constructor(options: LocalComfyImageProviderOptions) {
    this.options = {
      timeoutMs: 300_000,
      ...options,
    };
  }

  capabilities(): ProviderCapabilities {
    const profile = this.options.profile ?? 'sdxl';
    return {
      capability: this.capability,
      vendor: this.vendor,
      models: [this.options.model ?? 'comfyui-default'],
      supportsIdentity: true,
      maxConcurrent: 1,
      notes: `Local ComfyUI HTTP adapter (profile=${profile}). Falls back to mock when unreachable.`,
    };
  }

  /**
   * The image settings this provider was started with, for the startup log
   * line. `instantid` and `ipadapter` say whether each one is configured;
   * whether an image uses them also depends on the persona's references.
   */
  settingsSummary(): Record<string, string | number | boolean> {
    const profile = this.options.profile ?? 'sdxl';
    const sampling = this.sampling();
    return {
      model: this.options.model ?? DEFAULT_CHECKPOINT,
      profile,
      steps: sampling.steps,
      cfg: sampling.cfg,
      sampler: sampling.samplerName,
      scheduler: sampling.scheduler,
      refiner:
        this.options.refinerModel !== undefined && profile !== 'turbo'
          ? this.options.refinerModel
          : 'off',
      lora: this.options.lora ?? 'off',
      instantid: Boolean(this.options.instantidModel && this.options.instantidControlNet),
      ipadapter: Boolean(this.options.ipadapterModel && this.options.clipVisionModel),
      hiresfix: this.options.hiresfixEnabled ?? false,
      facedetailer: this.options.facedetailerEnabled ?? false,
    };
  }

  /**
   * The sampling values in use: the ones of the profile, each one replaced
   * by its own setting (`steps`, `cfg`, `sampler`, `scheduler`) when set.
   */
  private sampling(): ProfileSettings {
    const base = PROFILES[this.options.profile ?? 'sdxl'];
    const sampler = this.options.sampler?.trim();
    const scheduler = this.options.scheduler?.trim();
    const { steps, cfg } = this.options;
    return {
      steps: steps === undefined ? base.steps : clampSteps(steps, base.steps),
      cfg: cfg === undefined ? base.cfg : clampCfg(cfg, base.cfg),
      samplerName: sampler ? sampler : base.samplerName,
      scheduler: scheduler ? scheduler : base.scheduler,
    };
  }

  async healthCheck(): Promise<ProviderHealth> {
    try {
      const res = await this.fetch('/system_stats', { method: 'GET' });
      return { healthy: res.ok, checkedAt: new Date().toISOString() };
    } catch (error: unknown) {
      return {
        healthy: false,
        checkedAt: new Date().toISOString(),
        detail: error instanceof Error ? error.message : 'unknown',
      };
    }
  }

  async generateImage(
    input: ImageGenerationInput,
  ): Promise<ProviderResult<ImageGenerationOutput>> {
    return this.invoke(input, undefined);
  }

  async generateImageWithIdentity(
    input: ImageGenerationInput,
    identity: IdentityRef,
  ): Promise<ProviderResult<ImageGenerationOutput>> {
    return this.invoke(input, identity);
  }

  private async invoke(
    input: ImageGenerationInput,
    identity: IdentityRef | undefined,
  ): Promise<ProviderResult<ImageGenerationOutput>> {
    const startedAt = Date.now();
    // Identity stack:
    //   - InstantID alone (no FaceDetailer): mutex with IPAdapter (legacy).
    //   - InstantID + FaceDetailer two-pass: IPAdapter is allowed in pass 1
    //     (body/style consistency), InstantID runs only in the face inpaint.
    //   - No InstantID: IPAdapter handles everything as before.
    const instantid = await this.resolveInstantID(identity);
    const facedetailer = this.resolveFaceDetailer();
    // Per-call `refine: true` (from script.structure.refineImages) forces
    // the hi-res-fix pass on regardless of the env default.
    const hiresfix = this.resolveHiResFix(input.refine);
    const ipadapter =
      instantid && !facedetailer ? undefined : await this.resolveIPAdapter(identity);
    const workflow = this.buildWorkflow(
      input,
      identity,
      ipadapter,
      instantid,
      facedetailer,
      hiresfix,
    );
    let promptId: string;
    try {
      const res = await this.fetch('/prompt', {
        method: 'POST',
        body: JSON.stringify({ prompt: workflow }),
        headers: { 'content-type': 'application/json' },
      });
      if (!res.ok) {
        throw new TransientError(`ComfyUI submit failed (${res.status})`);
      }
      const body = (await res.json()) as { prompt_id?: string };
      if (!body.prompt_id) throw new TransientError('ComfyUI did not return prompt_id');
      promptId = body.prompt_id;
    } catch (error: unknown) {
      throw error instanceof Error
        ? new TransientError(`ComfyUI submit error: ${error.message}`, { cause: error })
        : new TransientError('ComfyUI submit error');
    }

    const images = await this.poll(promptId, input);
    const [width, height] = sdxlDims(input.aspect);
    return {
      data: {
        images: images.map((path, i) => ({
          storagePath: path,
          width,
          height,
          seed: input.seed ?? i,
          model: this.options.model ?? DEFAULT_CHECKPOINT,
        })),
      },
      telemetry: {
        vendor: this.vendor,
        model: this.options.model ?? 'comfyui-default',
        latencyMs: Date.now() - startedAt,
        costUSD: 0,
        inputUnits: 1,
        outputUnits: images.length,
        unitType: 'calls',
      },
    };
  }

  private async poll(promptId: string, input: ImageGenerationInput): Promise<string[]> {
    const deadline = Date.now() + this.options.timeoutMs;
    let backoff = 500;
    while (Date.now() < deadline) {
      const res = await this.fetch(`/history/${promptId}`, { method: 'GET' });
      if (res.ok) {
        const body = (await res.json()) as Record<string, { outputs?: Record<string, { images?: { filename: string; subfolder?: string; type?: string }[] }> }>;
        const entry = body[promptId];
        if (entry?.outputs) {
          const out: string[] = [];
          for (const node of Object.values(entry.outputs)) {
            for (const img of node.images ?? []) {
              const sub = img.subfolder ? `${img.subfolder}/` : '';
              out.push(`${this.options.baseUrl.replace(/\/$/, '')}/view?filename=${encodeURIComponent(img.filename)}&subfolder=${encodeURIComponent(sub)}&type=${img.type ?? 'output'}`);
            }
          }
          if (out.length > 0) return out.slice(0, input.count);
        }
      }
      await new Promise((r) => setTimeout(r, backoff));
      backoff = Math.min(4_000, backoff * 1.5);
    }
    throw new TransientError(`ComfyUI poll timeout after ${this.options.timeoutMs}ms`);
  }

  /**
   * Build the IPAdapter spec when the operator has configured all the
   * required pieces AND an identity with at least one reference image was
   * passed. Uploads the first reference image to ComfyUI's `input/` folder
   * so the workflow's `LoadImage` node can read it. Returns `undefined`
   * (silent fall-through to text-only generation) when anything is missing,
   * with a logged warning so operators can debug.
   */
  private async resolveIPAdapter(
    identity: IdentityRef | undefined,
  ): Promise<IPAdapterSpec | undefined> {
    if (!identity?.referenceImages?.length) return undefined;
    if (!this.options.ipadapterModel || !this.options.clipVisionModel) {
      this.options.logger?.warn(
        { hasIpadapter: !!this.options.ipadapterModel, hasClipVision: !!this.options.clipVisionModel },
        'identity passed but IPAdapter/CLIP-vision models not configured; ignoring identity',
      );
      return undefined;
    }
    // IPAdapter is for body / clothing / overall style — only consume refs
    // tagged 'body' or 'any'. A 'face'-tagged tight portrait used here would
    // bias the composition toward close-up faces (the very bug that drove
    // the role split). When NO ref has a 'body'/'any' role (all are 'face'),
    // skip IPAdapter entirely — the operator clearly only wants InstantID.
    const eligible: { buf: Buffer; idx: number }[] = [];
    for (let i = 0; i < identity.referenceImages.length; i++) {
      const buf = identity.referenceImages[i];
      if (!buf) continue;
      const role = identity.referenceRoles?.[i] ?? 'any';
      if (role === 'body' || role === 'any') {
        eligible.push({ buf, idx: i });
      }
    }
    if (eligible.length === 0) {
      this.options.logger?.info(
        { totalRefs: identity.referenceImages.length },
        'IPAdapter: no body/any-tagged refs; skipping IPAdapter pass',
      );
      return undefined;
    }
    // Upload eligible reference images. ComfyUI sometimes sanitizes filenames,
    // so we use whatever it returns (not what we sent).
    const ts = Date.now();
    const filenames: string[] = [];
    for (const { buf, idx } of eligible) {
      const name = `aivg_ref_${identity.personaId}_${ts}_${idx}.png`;
      const uploaded = await this.uploadImage(buf, name);
      filenames.push(uploaded);
    }
    this.options.logger?.info(
      { count: filenames.length, totalRefs: identity.referenceImages.length },
      'IPAdapter: uploaded body/any-tagged reference images',
    );
    return {
      ipadapterModel: this.options.ipadapterModel,
      clipVisionModel: this.options.clipVisionModel,
      weight: clampIPAdapterWeight(this.options.ipadapterWeight ?? 0.7),
      referenceFilenames: filenames,
    };
  }

  /**
   * Resolve an InstantID spec when (a) identity references are passed AND
   * (b) the operator configured both `instantidModel` and
   * `instantidControlNet`. Uploads the first reference image (multi-image
   * InstantID is non-trivial; deferred). Returns undefined when not
   * configured — the caller falls back to IPAdapter or text-only.
   */
  private async resolveInstantID(
    identity: IdentityRef | undefined,
  ): Promise<InstantIDSpec | undefined> {
    if (!identity?.referenceImages?.length) return undefined;
    if (!this.options.instantidModel || !this.options.instantidControlNet) {
      return undefined;
    }
    // InstantID is face-only — prefer refs explicitly tagged 'face'. Falls
    // back to 'any'-tagged refs (covers untagged legacy identities) if no
    // 'face' ref exists. A 'body'-only ref set means the operator hasn't
    // provided a face reference — skip InstantID rather than mis-apply it
    // (the cara extracted from a full-body shot is too small for clean
    // landmarks and the resulting identity is weak).
    let chosenIdx = -1;
    for (let i = 0; i < identity.referenceImages.length; i++) {
      const role = identity.referenceRoles?.[i] ?? 'any';
      if (role === 'face') {
        chosenIdx = i;
        break;
      }
    }
    if (chosenIdx === -1) {
      for (let i = 0; i < identity.referenceImages.length; i++) {
        const role = identity.referenceRoles?.[i] ?? 'any';
        if (role === 'any') {
          chosenIdx = i;
          break;
        }
      }
    }
    if (chosenIdx === -1) {
      this.options.logger?.info(
        { totalRefs: identity.referenceImages.length },
        'InstantID: no face/any-tagged refs available; skipping',
      );
      return undefined;
    }
    const buf = identity.referenceImages[chosenIdx];
    if (!buf) return undefined;
    const filename = `aivg_iid_${identity.personaId}_${Date.now()}.png`;
    const uploaded = await this.uploadImage(buf, filename);
    const faceCount = (identity.referenceRoles ?? []).filter((r) => r === 'face').length;
    if (faceCount > 1) {
      this.options.logger?.info(
        { provided: faceCount },
        'InstantID: multiple face refs provided; using only the first (multi-image InstantID deferred)',
      );
    }
    this.options.logger?.info(
      { weight: this.options.instantidWeight, cnStrength: this.options.instantidCnStrength },
      'InstantID: configured, will be used instead of IPAdapter',
    );
    return {
      instantidModel: this.options.instantidModel,
      controlnetModel: this.options.instantidControlNet,
      weight: clampInstantIDWeight(this.options.instantidWeight ?? 0.8),
      cnStrength: clampCnStrength(this.options.instantidCnStrength ?? 0.65),
      endAt: clampEndAt(this.options.instantidEndAt ?? 1.0),
      referenceFilename: uploaded,
    };
  }

  /**
   * Hi-res fix spec. When the operator enables it, the workflow appends
   * a re-sampling stage (upscale + VAEEncode + KSampler + VAEDecode)
   * after the base/refiner pipeline. Reuses the same model+conditioning
   * so InstantID identity persists through the high-res pass.
   */
  private resolveHiResFix(refineOverride?: boolean): HiResFixSpec | undefined {
    // Per-call override wins over the env default. Used by the
    // `refineImages` script flag to enable a quality pass per video
    // without changing global env config.
    const enabled = refineOverride ?? this.options.hiresfixEnabled ?? false;
    if (!enabled) return undefined;
    const profile = this.sampling();
    return {
      scale: clampHiresfixScale(this.options.hiresfixScale ?? 1.5),
      denoise: clampDenoise(this.options.hiresfixDenoise ?? 0.4),
      // ~60% of base steps for the re-sample. Partial denoise +
      // proportionally fewer steps keeps latency overhead bounded.
      steps: Math.max(8, Math.round(profile.steps * 0.6)),
    };
  }

  /**
   * Build a FaceDetailer spec when the operator enabled it. It does not
   * depend on InstantID:
   *   - with InstantID, the face is made again with the InstantID-modified
   *     model and conditioning, so the identity of the persona is kept;
   *   - without it, the face is made again with the checkpoint (or LoRA)
   *     model and the conditioning of the prompt, so the same face gets
   *     more detail.
   * An image with no face is returned as it is: the detector finds nothing.
   */
  private resolveFaceDetailer(): FaceDetailerSpec | undefined {
    if (!this.options.facedetailerEnabled) return undefined;
    return {
      bboxModel: this.options.facedetailerBboxModel ?? 'bbox/face_yolov8m.pt',
      samModel: this.options.facedetailerSamModel ?? 'sam_vit_b_01ec64.pth',
      // 0.5 is the canonical Impact-Pack default. With InstantID applied
      // upstream (in pass 1), the face area in the body image already
      // carries the persona's identity at low fidelity. FaceDetailer's
      // job here is just to refine that area at native resolution —
      // half-denoise is enough to clean it up without overriding identity.
      denoise: clampDenoise(this.options.facedetailerDenoise ?? 0.5),
      // Empty wildcard is the canonical setting. The InstantID-modified
      // POSITIVE/NEGATIVE conditioning already carries the identity
      // hint; reusing it (vs replacing with a face-focused wildcard) is
      // what keeps the inpaint coherent with the body image.
      wildcard: this.options.facedetailerWildcard ?? '',
    };
  }

  /**
   * Returns the FaceDetailer two-pass nodes that get appended after a
   * standard SDXL workflow:
   *   50  UltralyticsDetectorProvider (loads YOLO bbox face detector)
   *   40-44  InstantID **attention-patch** block (note: NOT the full
   *          ApplyInstantID — see why below)
   *   51  FaceDetailer (detects face via 50, inpaints the cropped face
   *          region with the identity-patched model)
   *
   * Canonical pattern (community workflows, cubiq):
   * InstantID is applied ONCE upstream of the body KSampler (already
   * done by `buildBasicWorkflow` / `buildRefinerWorkflow` when
   * InstantID is configured). FaceDetailer reuses the SAME
   * InstantID-modified MODEL + POSITIVE + NEGATIVE outputs — no second
   * InstantID call. SAM converts the rectangular bbox into a
   * face-shaped mask, which is what eliminates the "paint cutout"
   * boundary that pure-bbox masking produces.
   *
   * Two-stage flow:
   *   pass 1 (already built):
   *     ApplyInstantID → MODEL + POSITIVE + NEGATIVE (with face kps
   *     baked in at the body-image's coordinate system)
   *     KSampler uses these → body image with persona's identity at
   *     low fidelity, body composition driven by prompt (use low
   *     cn_strength + early end_at to release framing).
   *   pass 2 (this fragment):
   *     SAMLoader (45) + UltralyticsDetectorProvider (50) → face mask
   *     FaceDetailer (51) re-samples just the face region using the
   *     SAME InstantID-modified MODEL/POSITIVE/NEGATIVE — identity is
   *     preserved + sharpened at the face area's native resolution.
   *
   * The caller still owns the SaveImage node — after appending these,
   * SaveImage's `images` input must be rewritten to `['51', 0]`.
   */
  private faceDetailerNodes(args: {
    facedetailer: FaceDetailerSpec;
    imageInput: [string, number];
    modelInput: [string, number];
    clipInput: [string, number];
    vaeInput: [string, number];
    positiveInput: [string, number];
    negativeInput: [string, number];
    seed: number;
    profile: ProfileSettings;
  }): Record<string, unknown> {
    const {
      facedetailer,
      imageInput,
      modelInput,
      clipInput,
      vaeInput,
      positiveInput,
      negativeInput,
      seed,
      profile,
    } = args;
    return {
      '45': {
        class_type: 'SAMLoader',
        inputs: {
          model_name: facedetailer.samModel,
          // CPU mode: SAM runs on CPU, zero VRAM impact. SAM ViT-H's
          // image encoder needs ~2.4 GB of VRAM and OOMs on 8 GB cards
          // (RTX 4060 Laptop, etc.) when SDXL + Refiner + InstantID +
          // ControlNet are already loaded. CPU latency is ~500 ms-1.5 s
          // per face — small vs the KSampler cost.
          device_mode: 'CPU',
        },
      },
      '50': {
        class_type: 'UltralyticsDetectorProvider',
        inputs: { model_name: facedetailer.bboxModel },
      },
      '51': {
        class_type: 'FaceDetailer',
        inputs: {
          image: imageInput,
          // Same model and conditioning as pass 1. With InstantID these
          // are its modified outputs, so identity is preserved without
          // re-applying it; without InstantID they are the checkpoint
          // (or LoRA) model and the encoded prompt.
          model: modelInput,
          clip: clipInput,
          vae: vaeInput,
          positive: positiveInput,
          negative: negativeInput,
          bbox_detector: ['50', 0],
          sam_model_opt: ['45', 0],
          // guide_size determines the resolution at which the face
          // crop is re-sampled. Bumped from the usual 384 → 512
          // because at 384, small faces in full-body shots (~80x100 px
          // in a 768x1344 frame) lose too much detail through the
          // upscale-then-downscale pipeline — InstantID can't transfer
          // identity through a low-resolution inpaint. 512 gives the
          // inpaint enough pixels to express the persona's features.
          guide_size: 512,
          guide_size_for: true,
          max_size: 1024,
          seed: (seed + 1) % 2 ** 31,
          steps: profile.steps,
          cfg: profile.cfg,
          sampler_name: profile.samplerName,
          scheduler: profile.scheduler,
          denoise: facedetailer.denoise,
          feather: 5,
          noise_mask: true,
          force_inpaint: true,
          bbox_threshold: 0.5,
          bbox_dilation: 10,
          bbox_crop_factor: 3,
          // SAM hint: center-1 picks the largest connected mask around
          // the bbox center → produces a clean face-shaped mask.
          sam_detection_hint: 'center-1',
          sam_dilation: 0,
          sam_threshold: 0.93,
          sam_bbox_expansion: 0,
          sam_mask_hint_threshold: 0.7,
          sam_mask_hint_use_negative: 'False',
          drop_size: 10,
          cycle: 1,
          // Empty wildcard = use the InstantID-modified positive prompt
          // as-is. Don't override — the InstantID conditioning is
          // already there, we just want to refine the existing face.
          wildcard: facedetailer.wildcard,
          inpaint_model: false,
          noise_mask_feather: 20,
        },
      },
    };
  }

  /**
   * Returns the 5 InstantID ComfyUI nodes:
   *   40  LoadImage (the reference)
   *   41  InstantIDFaceAnalysis (loads InsightFace; returns face analyzer)
   *   42  InstantIDModelLoader (loads the InstantID adapter weights)
   *   43  ControlNetLoader (loads the InstantID ControlNet)
   *   44  ApplyInstantID (combines everything; outputs MODEL, POS, NEG)
   *
   * KSampler consumes ApplyInstantID's outputs — so model/positive/negative
   * of the sampler all come from `['44', 0]`, `['44', 1]`, `['44', 2]`.
   */
  private instantidNodes(
    spec: InstantIDSpec,
    modelInput: [string, number],
    positiveInput: [string, number],
    negativeInput: [string, number],
  ): Record<string, unknown> {
    return {
      '40': { class_type: 'LoadImage', inputs: { image: spec.referenceFilename } },
      '41': {
        class_type: 'InstantIDFaceAnalysis',
        // Provider can be CPU/CUDA/ROCM. CUDA on a discrete GPU is fastest;
        // CPU works as fallback when no compatible GPU is found.
        inputs: { provider: 'CUDA' },
      },
      '42': {
        class_type: 'InstantIDModelLoader',
        inputs: { instantid_file: spec.instantidModel },
      },
      '43': {
        class_type: 'ControlNetLoader',
        inputs: { control_net_name: spec.controlnetModel },
      },
      '44': {
        class_type: 'ApplyInstantIDAdvanced',
        inputs: {
          instantid: ['42', 0],
          insightface: ['41', 0],
          control_net: ['43', 0],
          image: ['40', 0],
          model: modelInput,
          positive: positiveInput,
          negative: negativeInput,
          ip_weight: spec.weight,
          cn_strength: spec.cnStrength,
          start_at: 0.0,
          end_at: spec.endAt,
          noise: 0.35,
          combine_embeds: 'average',
        },
      },
    };
  }

  /**
   * Upload an image to ComfyUI's `input/` folder via its `/upload/image`
   * endpoint. Returns the filename ComfyUI assigned (may differ from the
   * requested name if ComfyUI sanitizes it).
   */
  private async uploadImage(bytes: Buffer, filename: string): Promise<string> {
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), filename);
    form.append('overwrite', 'true');
    const res = await fetch(`${this.options.baseUrl.replace(/\/$/, '')}/upload/image`, {
      method: 'POST',
      body: form,
    });
    if (!res.ok) {
      throw new TransientError(`ComfyUI upload failed (${res.status})`);
    }
    const body = (await res.json()) as { name: string };
    if (!body.name) throw new TransientError('ComfyUI upload response missing name');
    return body.name;
  }

  private buildWorkflow(
    input: ImageGenerationInput,
    identity: IdentityRef | undefined,
    ipadapter: IPAdapterSpec | undefined,
    instantid: InstantIDSpec | undefined,
    facedetailer: FaceDetailerSpec | undefined,
    hiresfix: HiResFixSpec | undefined,
  ): Record<string, unknown> {
    const [width, height] = sdxlDims(input.aspect);
    const seed = input.seed ?? Math.floor(Math.random() * 2 ** 31);
    const ckpt = this.options.model ?? DEFAULT_CHECKPOINT;
    const batch = Math.max(1, input.count);
    const profileName = this.options.profile ?? 'sdxl';
    const profile = this.sampling();
    const negative =
      input.negativePrompt ?? this.options.defaultNegativePrompt ?? DEFAULT_NEGATIVE;
    // If an identity was passed but neither IPAdapter nor InstantID could
    // resolve, warn so the operator knows generation will be text-only.
    if (identity?.referenceImages?.length && !ipadapter && !instantid) {
      this.options.logger?.warn(
        { visualIdentityId: identity.visualIdentityId },
        'identity dropped: configure COMFYUI_IPADAPTER_* or COMFYUI_INSTANTID_* to use it',
      );
    }

    // Refiner pass is opt-in. We refuse to mix refiner with the turbo profile
    // (Turbo is designed for cfg=1, few steps; the refiner pass assumes
    // standard SDXL sampling).
    const refinerActive =
      this.options.refinerModel !== undefined && profileName !== 'turbo';
    if (this.options.refinerModel && profileName === 'turbo') {
      this.options.logger?.warn(
        { profile: profileName },
        'refiner model configured but profile is turbo; refiner skipped',
      );
    }

    const lora: LoraSpec | undefined = this.options.lora
      ? { name: this.options.lora, strength: clampLoraStrength(this.options.loraStrength ?? 0.8) }
      : undefined;

    // One line per image with what this image really uses, so the operator
    // can check in the console that the settings in .env were picked up.
    this.options.logger?.info(
      {
        model: ckpt,
        profile: profileName,
        steps: profile.steps,
        cfg: profile.cfg,
        sampler: profile.samplerName,
        scheduler: profile.scheduler,
        size: `${width}x${height}`,
        refiner: refinerActive ? (this.options.refinerModel as string) : 'off',
        lora: lora?.name ?? 'off',
        instantid: instantid !== undefined,
        ipadapter: ipadapter !== undefined,
        hiresfix: hiresfix !== undefined,
        facedetailer: facedetailer !== undefined,
      },
      'ComfyUI: generating image',
    );

    // FaceDetailer mode: InstantID is applied ONCE upstream of the body
    // KSampler (canonical pattern from community workflows and cubiq). The body
    // is generated with InstantID-modified MODEL+POSITIVE+NEGATIVE — the
    // persona's identity is baked in at low resolution. FaceDetailer then
    // refines the face region using the same InstantID-modified outputs,
    // so identity stays in place. The body composition is allowed to
    // "release" from the reference framing by setting `cn_strength` low
    // (0.3-0.5) and `end_at` early (0.4-0.5) on InstantID — that lets
    // the model freely compose the body in the second half of sampling.
    //
    // Without InstantID the FaceDetailer still runs: it then uses the
    // checkpoint (or LoRA) model and the conditioning of the prompt.
    const passOneInstantID = instantid;

    // Model and conditioning for the stages after pass 1 (hi-res fix and
    // FaceDetailer). When InstantID is active they come from node 44;
    // otherwise from the LoRA/checkpoint chain and the prompt encoders.
    const stageModel: [string, number] = instantid
      ? ['44', 0]
      : lora
        ? ['12', 0]
        : ['1', 0];
    const stagePositive: [string, number] = instantid ? ['44', 1] : ['2', 0];
    const stageNegative: [string, number] = instantid ? ['44', 2] : ['3', 0];

    let workflow: Record<string, unknown>;
    if (refinerActive) {
      workflow = this.buildRefinerWorkflow({
        ckpt,
        refiner: this.options.refinerModel as string,
        prompt: input.prompt,
        negative,
        width,
        height,
        batch,
        seed,
        profile,
        ratio: clampRatio(this.options.refinerRatio ?? 0.2),
        ...(lora && { lora }),
        ...(ipadapter && { ipadapter }),
        ...(passOneInstantID && { instantid: passOneInstantID }),
      });
    } else {
      workflow = this.buildBasicWorkflow({
        ckpt,
        prompt: input.prompt,
        negative,
        width,
        height,
        batch,
        seed,
        profile,
        ...(lora && { lora }),
        ...(ipadapter && { ipadapter }),
        ...(passOneInstantID && { instantid: passOneInstantID }),
      });
    }

    // Hi-res fix: append upscale + re-sample stage between pass-1's
    // VAEDecode (node 6) and the final consumer. Reuses the same
    // model+conditioning so InstantID identity persists at higher res.
    // Output stays in node 6 conceptually — we replace what node 6
    // produces by routing FaceDetailer/SaveImage through node 63.
    let imageSource: [string, number] = ['6', 0];
    if (hiresfix) {
      // Hi-res KSampler uses the same model+conditioning as pass 1.
      workflow['60'] = {
        class_type: 'ImageScaleBy',
        inputs: {
          image: ['6', 0],
          // Lanczos = high-quality resampling. Other options (bilinear,
          // nearest) lose detail.
          upscale_method: 'lanczos',
          scale_by: hiresfix.scale,
        },
      };
      workflow['61'] = {
        class_type: 'VAEEncode',
        inputs: { pixels: ['60', 0], vae: ['1', 2] },
      };
      workflow['62'] = {
        class_type: 'KSampler',
        inputs: {
          // Different seed than pass 1 so the re-sample doesn't return
          // the cached output of an identical workflow.
          seed: (seed + 2) % 2 ** 31,
          steps: hiresfix.steps,
          cfg: profile.cfg,
          sampler_name: profile.samplerName,
          scheduler: profile.scheduler,
          denoise: hiresfix.denoise,
          model: stageModel,
          positive: stagePositive,
          negative: stageNegative,
          latent_image: ['61', 0],
        },
      };
      workflow['63'] = {
        class_type: 'VAEDecode',
        inputs: { samples: ['62', 0], vae: ['1', 2] },
      };
      imageSource = ['63', 0];
    }

    if (facedetailer) {
      // With InstantID, FaceDetailer reuses pass-1's InstantID-modified
      // MODEL+POS+NEG (nodes 44 outputs) — that's the canonical pattern.
      // Without it, it uses the same model and conditioning as pass 1.
      // The image input is whatever the upstream stage produced (pass-1
      // VAEDecode or hi-res VAEDecode).
      const clipInput: [string, number] = lora ? ['12', 1] : ['1', 1];
      Object.assign(
        workflow,
        this.faceDetailerNodes({
          facedetailer,
          imageInput: imageSource,
          modelInput: stageModel,
          positiveInput: stagePositive,
          negativeInput: stageNegative,
          clipInput,
          vaeInput: ['1', 2],
          seed,
          profile,
        }),
      );
      imageSource = ['51', 0];
    }

    // Final SaveImage routing — only override the default node 7 (which
    // points at ['6', 0]) if a downstream stage produced a new image.
    if (facedetailer || hiresfix) {
      workflow['7'] = {
        class_type: 'SaveImage',
        inputs: { filename_prefix: 'aivg', images: imageSource },
      };
    }

    return workflow;
  }

  /**
   * Standard 7-node single-stage workflow. Used when no refiner is configured
   * or when the profile is `turbo`. When `lora` is provided, an extra
   * `LoraLoader` node (id '12') is inserted between the checkpoint and the
   * encoders/sampler.
   */
  private buildBasicWorkflow(args: {
    ckpt: string;
    prompt: string;
    negative: string;
    width: number;
    height: number;
    batch: number;
    seed: number;
    profile: ProfileSettings;
    lora?: LoraSpec;
    ipadapter?: IPAdapterSpec;
    instantid?: InstantIDSpec;
  }): Record<string, unknown> {
    const { ckpt, prompt, negative, width, height, batch, seed, profile, lora, ipadapter, instantid } = args;
    // Model source chain: Checkpoint → (LoRA?) → (IPAdapter? | InstantID?)
    // IPAdapter and InstantID are mutually exclusive (caller enforces).
    // InstantID's ApplyInstantID node ALSO outputs new positive/negative
    // conditioning, so the KSampler takes those from node '44' instead of
    // the CLIPTextEncode nodes when InstantID is active.
    const loraOrCkptModel: [string, number] = lora ? ['12', 0] : ['1', 0];
    let sampleModel: [string, number] = loraOrCkptModel;
    let samplePositive: [string, number] = ['2', 0];
    let sampleNegative: [string, number] = ['3', 0];
    if (instantid) {
      sampleModel = ['44', 0];
      samplePositive = ['44', 1];
      sampleNegative = ['44', 2];
    } else if (ipadapter) {
      sampleModel = ['13', 0];
    }
    const clipSrc: [string, number] = lora ? ['12', 1] : ['1', 1];
    const workflow: Record<string, unknown> = {
      '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: ckpt } },
      '2': { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: clipSrc } },
      '3': { class_type: 'CLIPTextEncode', inputs: { text: negative, clip: clipSrc } },
      '4': { class_type: 'EmptyLatentImage', inputs: { width, height, batch_size: batch } },
      '5': {
        class_type: 'KSampler',
        inputs: {
          seed,
          steps: profile.steps,
          cfg: profile.cfg,
          sampler_name: profile.samplerName,
          scheduler: profile.scheduler,
          denoise: 1.0,
          model: sampleModel,
          positive: samplePositive,
          negative: sampleNegative,
          latent_image: ['4', 0],
        },
      },
      '6': { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
      '7': { class_type: 'SaveImage', inputs: { filename_prefix: 'aivg', images: ['6', 0] } },
    };
    if (lora) {
      workflow['12'] = {
        class_type: 'LoraLoader',
        inputs: {
          lora_name: lora.name,
          strength_model: lora.strength,
          strength_clip: lora.strength,
          model: ['1', 0],
          clip: ['1', 1],
        },
      };
    }
    if (instantid) {
      Object.assign(
        workflow,
        this.instantidNodes(instantid, loraOrCkptModel, ['2', 0], ['3', 0]),
      );
    } else if (ipadapter) {
      Object.assign(workflow, this.ipadapterNodes(ipadapter, loraOrCkptModel));
    }
    return workflow;
  }

  /**
   * Returns the IPAdapter ComfyUI nodes:
   *   14  IPAdapterModelLoader
   *   15  CLIPVisionLoader
   *   16..16+N-1  LoadImage (one per reference)
   *   30..30+N-2  ImageBatch chain (combines all references into one batch)
   *   13  IPAdapterAdvanced (KSampler consumes its output as `model`)
   *
   * `modelInput` is the model source the IPAdapter wraps (checkpoint or
   * LoraLoader output).
   *
   * For multi-image, `combine_embeds: 'average'` makes IPAdapter average the
   * per-image CLIP embeddings into one identity vector — best for "this
   * person across multiple shots" use cases. With `'concat'` the model would
   * try to satisfy each image as a separate hint, which dilutes the identity.
   */
  private ipadapterNodes(
    ipadapter: IPAdapterSpec,
    modelInput: [string, number],
  ): Record<string, unknown> {
    const filenames = ipadapter.referenceFilenames;
    if (filenames.length === 0) return {};

    const nodes: Record<string, unknown> = {
      '14': {
        class_type: 'IPAdapterModelLoader',
        inputs: { ipadapter_file: ipadapter.ipadapterModel },
      },
      '15': {
        class_type: 'CLIPVisionLoader',
        inputs: { clip_name: ipadapter.clipVisionModel },
      },
    };

    // One LoadImage per reference (ids 16, 17, 18, ...).
    for (let i = 0; i < filenames.length; i++) {
      nodes[String(16 + i)] = {
        class_type: 'LoadImage',
        inputs: { image: filenames[i] },
      };
    }

    // Combine the N LoadImage outputs into a single image batch by
    // chaining ImageBatch nodes (each ImageBatch takes 2 images).
    let batchOutput: [string, number] = ['16', 0];
    for (let i = 1; i < filenames.length; i++) {
      const batchNodeId = String(30 + i - 1);
      nodes[batchNodeId] = {
        class_type: 'ImageBatch',
        inputs: {
          image1: batchOutput,
          image2: [String(16 + i), 0],
        },
      };
      batchOutput = [batchNodeId, 0];
    }

    nodes['13'] = {
      // `IPAdapterAdvanced` keeps explicit clip_vision input + richer knobs
      // than the simple `IPAdapter` node (which dropped clip_vision in the
      // current cubiq plus version).
      class_type: 'IPAdapterAdvanced',
      inputs: {
        model: modelInput,
        ipadapter: ['14', 0],
        image: batchOutput,
        clip_vision: ['15', 0],
        weight: ipadapter.weight,
        weight_type: 'linear',
        // 'average' for multi-ref identity transfer; 'concat' would fight
        // between images. With a single image, both behave the same.
        combine_embeds: filenames.length > 1 ? 'average' : 'concat',
        start_at: 0.0,
        end_at: 1.0,
        embeds_scaling: 'V only',
      },
    };

    return nodes;
  }

  /**
   * Two-stage refiner workflow (11 nodes, 12 with LoRA). Base model runs
   * steps 0..baseEnd, leaves leftover noise; refiner picks up from there and
   * finishes the remaining steps. The LoRA is applied only to the base
   * stage — refiner CLIP/UNet stay clean. Standard SDXL recipe. The VAE used
   * at decode time is the base model's VAE — refiner VAE is intentionally
   * unused (better color consistency in practice).
   */
  private buildRefinerWorkflow(args: {
    ckpt: string;
    refiner: string;
    prompt: string;
    negative: string;
    width: number;
    height: number;
    batch: number;
    seed: number;
    profile: ProfileSettings;
    ratio: number;
    lora?: LoraSpec;
    ipadapter?: IPAdapterSpec;
    instantid?: InstantIDSpec;
  }): Record<string, unknown> {
    const { ckpt, refiner, prompt, negative, width, height, batch, seed, profile, ratio, lora, ipadapter, instantid } = args;
    const total = profile.steps;
    const baseEnd = Math.max(1, Math.min(total - 1, Math.round(total * (1 - ratio))));
    const loraOrCkptModel: [string, number] = lora ? ['12', 0] : ['1', 0];
    // Base sampler sources. InstantID changes model/positive/negative;
    // IPAdapter only model; bare LoRA only model. Refiner stage is never
    // touched by IPAdapter or InstantID — that's the canonical recipe.
    let baseModelSrc: [string, number] = loraOrCkptModel;
    let basePositiveSrc: [string, number] = ['2', 0];
    let baseNegativeSrc: [string, number] = ['3', 0];
    if (instantid) {
      baseModelSrc = ['44', 0];
      basePositiveSrc = ['44', 1];
      baseNegativeSrc = ['44', 2];
    } else if (ipadapter) {
      baseModelSrc = ['13', 0];
    }
    const baseClipSrc: [string, number] = lora ? ['12', 1] : ['1', 1];

    const workflow: Record<string, unknown> = {
      '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: ckpt } },
      '2': { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: baseClipSrc } },
      '3': { class_type: 'CLIPTextEncode', inputs: { text: negative, clip: baseClipSrc } },
      '4': { class_type: 'EmptyLatentImage', inputs: { width, height, batch_size: batch } },
      '5': {
        class_type: 'KSamplerAdvanced',
        inputs: {
          add_noise: 'enable',
          noise_seed: seed,
          steps: total,
          cfg: profile.cfg,
          sampler_name: profile.samplerName,
          scheduler: profile.scheduler,
          start_at_step: 0,
          end_at_step: baseEnd,
          return_with_leftover_noise: 'enable',
          model: baseModelSrc,
          positive: basePositiveSrc,
          negative: baseNegativeSrc,
          latent_image: ['4', 0],
        },
      },
      '8': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: refiner } },
      '9': { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['8', 1] } },
      '10': { class_type: 'CLIPTextEncode', inputs: { text: negative, clip: ['8', 1] } },
      '11': {
        class_type: 'KSamplerAdvanced',
        inputs: {
          add_noise: 'disable',
          noise_seed: 0,
          steps: total,
          cfg: profile.cfg,
          sampler_name: profile.samplerName,
          scheduler: profile.scheduler,
          start_at_step: baseEnd,
          end_at_step: total,
          return_with_leftover_noise: 'disable',
          model: ['8', 0],
          positive: ['9', 0],
          negative: ['10', 0],
          latent_image: ['5', 0],
        },
      },
      '6': { class_type: 'VAEDecode', inputs: { samples: ['11', 0], vae: ['1', 2] } },
      '7': { class_type: 'SaveImage', inputs: { filename_prefix: 'aivg', images: ['6', 0] } },
    };
    if (lora) {
      workflow['12'] = {
        class_type: 'LoraLoader',
        inputs: {
          lora_name: lora.name,
          strength_model: lora.strength,
          strength_clip: lora.strength,
          model: ['1', 0],
          clip: ['1', 1],
        },
      };
    }
    if (instantid) {
      Object.assign(
        workflow,
        this.instantidNodes(instantid, loraOrCkptModel, ['2', 0], ['3', 0]),
      );
    } else if (ipadapter) {
      Object.assign(workflow, this.ipadapterNodes(ipadapter, loraOrCkptModel));
    }
    return workflow;
  }

  private async fetch(path: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs);
    try {
      return await fetch(`${this.options.baseUrl.replace(/\/$/, '')}${path}`, {
        ...init,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Sampling steps: a whole number from 1 to 150. More than that only adds
 * time. `fallback` is the value of the profile.
 */
function clampSteps(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(150, Math.max(1, Math.round(value)));
}

/**
 * CFG scale, from 0 to 30. Most SDXL models want 3 to 8; Turbo and
 * Lightning models want 1 to 2. `fallback` is the value of the profile.
 */
function clampCfg(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(30, Math.max(0, value));
}

/**
 * Clamp the refiner ratio to a safe range. Below 0.05 the refiner barely
 * fires; above 0.5 the base model can't establish composition properly.
 */
function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return 0.2;
  return Math.min(0.5, Math.max(0.05, value));
}

/**
 * Clamp LoRA strength to a sane practical range. Negative values invert the
 * LoRA's effect (useful for some workflows); ±2 is the highest meaningful
 * magnitude — beyond that the model is unusable.
 */
function clampLoraStrength(value: number): number {
  if (!Number.isFinite(value)) return 0.8;
  return Math.min(2, Math.max(-2, value));
}

/**
 * IPAdapter weight bounds: 0 disables, 1.0 is "full identity" but starts
 * over-locking and ignoring the prompt. 0.5–0.85 is the practical sweet
 * spot for SDXL.
 */
function clampIPAdapterWeight(value: number): number {
  if (!Number.isFinite(value)) return 0.7;
  return Math.min(1.5, Math.max(0, value));
}

/**
 * InstantID weight bounds: similar to IPAdapter, 0.6–1.0 is typical.
 */
function clampInstantIDWeight(value: number): number {
  if (!Number.isFinite(value)) return 0.8;
  return Math.min(2, Math.max(0, value));
}

/**
 * InstantID ControlNet strength bounds. 0.5–0.8 is typical. Higher = more
 * strictly follows the reference face geometry; lower = more pose freedom.
 */
function clampCnStrength(value: number): number {
  if (!Number.isFinite(value)) return 0.65;
  return Math.min(1, Math.max(0, value));
}

/**
 * InstantID end_at bounds. 1.0 = full duration (default for single-pass).
 * 0.4–0.5 is canonical for FaceDetailer mode (release body composition).
 */
function clampEndAt(value: number): number {
  if (!Number.isFinite(value)) return 1.0;
  return Math.min(1, Math.max(0.05, value));
}

/**
 * Hi-res fix scale bounds. 1.05 minimum (anything below isn't an upscale);
 * 2.5 maximum (above this VRAM usage explodes on most GPUs). Default 1.5.
 */
function clampHiresfixScale(value: number): number {
  if (!Number.isFinite(value)) return 1.5;
  return Math.min(2.5, Math.max(1.05, value));
}


/**
 * FaceDetailer denoise bounds. 0 keeps the original pixels; 1 fully
 * regenerates. 0.3–0.6 is the practical range for identity inpainting:
 * enough to lock the face to InstantID, not so much that the boundary
 * becomes obvious.
 */
function clampDenoise(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0.05, value));
}

/**
 * SDXL-friendly dimensions (multiples of 8, total area near 1024×1024).
 * The nominal 1080×1920 vertical produces poor results on SDXL Turbo because
 * it was trained at lower resolutions; 768×1344 keeps the 9:16 ratio while
 * staying in-distribution. Operators who want true 1080×1920 should generate
 * at the SDXL-friendly size and upscale separately (out of scope for this
 * adapter).
 */
function sdxlDims(aspect: string): [number, number] {
  switch (aspect) {
    case '9:16':
      return [768, 1344];
    case '1:1':
      return [1024, 1024];
    case '16:9':
      return [1344, 768];
    case '4:5':
      return [832, 1024];
    case '2:3':
      return [832, 1216];
    default:
      return [1024, 1024];
  }
}
