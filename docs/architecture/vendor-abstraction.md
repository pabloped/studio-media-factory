# Vendor Abstraction

## Goal

The platform must treat every external AI capability as a **swappable adapter** behind a stable interface. No business logic should ever import a vendor SDK directly. Vendors are wired in via a registry; routing is declarative.

## Architectural Pattern

```mermaid
flowchart LR
    BL[Business Logic / Workers] --> R[Capability Router]
    R --> A1[Adapter: Vendor A]
    R --> A2[Adapter: Vendor B]
    R --> A3[Adapter: Vendor C]
    A1 & A2 & A3 --> EXT[(External APIs)]
    R --> COST[Cost Ledger]
    R --> OBS[Observability]
```

- **Capability** = "what the system needs" (e.g. `image.generate`).
- **Adapter** = "how a vendor provides it" (e.g. `flux`, `stable-diffusion`, `replicate-sdxl`).
- **Router** = picks an adapter per call by policy: priority, cost ceiling, quality tier, fallback chain.
- Cost and telemetry are recorded automatically by the router wrapper.

## Capability Interfaces

All interfaces below are **language-neutral specifications**. Implementations follow the same shape regardless of stack.

---

### LLMProvider

**Responsibilities:** text generation, structured output, classification.

**Methods:**
- `generateText(input)` → text completion.
- `generateStructured(input, schema)` → JSON conforming to a schema.
- `classify(input, labels)` → one of N labels with confidence.

**Inputs:** prompt, system prompt, model hint, temperature, max tokens, schema (optional), tenant id, persona id (for cost attribution).

**Outputs:** content, finish reason, token counts, model used, latency, cost.

**Errors:** `RateLimited`, `ContextOverflow`, `ContentRefused`, `Transient`, `Validation`, `Fatal`.

**Fallback:** ordered list (e.g. primary → secondary). Router may downgrade quality tier on cost breach.

**Cost hook:** record input/output tokens × unit price.

**Example vendors (illustrative only):** OpenAI, Claude, Gemini.

---

### ImageProvider

**Responsibilities:** generate stills from text prompts, optionally conditioned on a reference identity.

**Methods:**
- `generateImage(input)` → image artifact.
- `generateImageWithIdentity(input, identityRef)` → identity-consistent image.

**Inputs:** prompt, negative prompt, aspect ratio, seed, identity reference id, persona id, count.

**Outputs:** array of `{ assetId, url, width, height, seed, model, cost }`.

**Errors:** standard set above + `IdentityNotSupported`.

**Fallback:** route to a non-identity model with post-hoc identity transfer.

**Example vendors (illustrative only):** Flux, Stable Diffusion variants, hosted runtimes (Replicate, RunPod).

---

### FaceConsistencyProvider

**Responsibilities:** verify or enforce a target identity in generated stills/video.

**Methods:**
- `embed(image)` → identity vector.
- `score(image, identityRef)` → similarity score in `[0,1]`.
- `transfer(image, identityRef)` → image with identity swapped/locked to reference.

**Inputs:** image artifact, identity reference, threshold.

**Outputs:** score, optional transformed asset, model used, cost.

**Errors:** `LowConfidence`, `MultipleFacesDetected`, `NoFaceDetected`.

**Fallback:** secondary embedder; manual review if both fail.

---

### VoiceProvider

**Responsibilities:** synthesize speech aligned to a persona voice profile.

**Methods:**
- `synthesize(input)` → audio artifact.
- `cloneVoice(samples)` → voice profile id (when supported and permitted).

**Inputs:** text, voice id / profile id, speed, pitch, format, language, persona id.

**Outputs:** `{ assetId, url, durationMs, format, sampleRate, model, cost }`.

**Errors:** `VoiceNotFound`, `LanguageUnsupported`, `ContentRefused`, standard set.

**Fallback:** secondary TTS with closest matching voice.

**Example vendors (illustrative only):** ElevenLabs, hosted open-source TTS.

---

### VideoProvider

**Responsibilities:** generate video clips from prompts, images, or storyboards.

**Methods:**
- `generateFromPrompt(input)`.
- `generateFromImage(image, motionInput)`.
- `generateFromStoryboard(frames, motionInput)`.

**Inputs:** prompt, source image(s), duration, fps, aspect ratio, seed, persona id.

**Outputs:** `{ assetId, url, durationMs, fps, model, cost }`.

**Errors:** `DurationUnsupported`, standard set.

**Fallback:** alternate model with closer duration cap; downgrade fps/quality tier.

**Example vendors (illustrative only):** Luma, Kling, Runway.

---

### AvatarLipsyncProvider

**Responsibilities:** render a speaking avatar driven by an audio track and a reference identity.

**Methods:**
- `renderTalkingHead(input)` → video artifact.

**Inputs:** audio asset id, identity reference (image or persona), background, framing.

**Outputs:** `{ assetId, url, durationMs, model, cost }`.

**Errors:** `AudioTooLong`, `IdentityRejected`, standard set.

**Fallback:** alternate provider; static image + waveform if all fail.

**Example vendors (illustrative only):** HeyGen, equivalents.

---

### SubtitleProvider

**Responsibilities:** transcribe audio and produce subtitle tracks.

**Methods:**
- `transcribe(audioRef)` → time-coded transcript.
- `renderSubtitles(videoRef, transcript, style)` → subtitled video or sidecar file.

**Inputs:** audio/video asset, language, style template.

**Outputs:** `{ srtUrl, vttUrl, burnedInVideoUrl?, cost }`.

**Errors:** `LanguageUnsupported`, standard set.

**Example vendors (illustrative only):** Captions, hosted Whisper.

---

### EditingProvider

**Responsibilities:** compose final deliverables from individual assets.

**Methods:**
- `composite(timeline)` → finished video.

**Inputs:** structured timeline (clips, audio tracks, overlays, transitions, captions).

**Outputs:** `{ assetId, url, durationMs, format, cost }`.

**Errors:** `AssetMissing`, `UnsupportedFormat`, standard set.

**Fallback:** local renderer (e.g. ffmpeg) when remote rendering unavailable.

---

### PublishingProvider

**Responsibilities:** publish finished assets to a target platform under a configured account.

**Methods:**
- `publishPost(input)` → platform post id.
- `getPostStatus(postId)` → status.

**Inputs:** asset reference, caption, hashtags, scheduling time, account id, platform-specific options.

**Outputs:** `{ platformPostId, postedAt, url }`.

**Errors:** `AuthExpired`, `RateLimited`, `PolicyRejected`, standard set.

**Fallback:** retry with exponential backoff; alert on `AuthExpired`.

**Example targets (illustrative only):** TikTok, Instagram, YouTube Shorts.

---

### AnalyticsProvider

**Responsibilities:** pull or receive performance metrics for published posts.

**Methods:**
- `pullMetrics(postId)` → snapshot.
- `subscribeWebhook(accountId)` → webhook config.

**Inputs:** platform post id, account id, time window.

**Outputs:** normalized snapshot — `{ impressions, views, watchTimeSec, likes, comments, shares, saves, follows, conversions }`.

**Errors:** `NotYetAvailable`, `AuthExpired`, standard set.

---

### StorageProvider

**Responsibilities:** persist binary artifacts and produce signed URLs.

**Methods:**
- `put(path, bytes, contentType)`.
- `get(path)`.
- `signedUrl(path, ttl)`.
- `delete(path)`.

**Inputs / Outputs:** standard object-storage semantics.

**Errors:** `NotFound`, `Forbidden`, `Transient`.

**Example backends (illustrative only):** S3-compatible object stores.

---

## Common Adapter Contract

Every adapter implements:

- A `capabilities()` descriptor (supported features, limits).
- A `healthCheck()` for the router circuit breaker.
- A `costEstimate(input)` that returns expected cost before executing.
- Telemetry hooks: `onStart`, `onSuccess`, `onError` invoked by the router.
- A configuration shape parsed from environment plus an admin-configurable JSON.

## Routing Policy

A capability call is routed by:

1. **Tenant policy** — allowed vendors per tenant.
2. **Quality tier** — `draft`, `standard`, `premium` mapped to vendor lists.
3. **Cost ceiling** — skip vendors whose `costEstimate` exceeds the per-asset budget.
4. **Health** — skip vendors flagged unhealthy by recent error rate.
5. **Fallback chain** — try each in order on transient/policy errors.

## Error Handling

Adapters MUST translate vendor errors to the canonical taxonomy:

- `RateLimited`, `Transient`, `Validation`, `ContentRefused`, `AuthExpired`, `PolicyRejected`, `NotFound`, `Fatal`.

The router only retries on `RateLimited`/`Transient`. Other errors short-circuit fallback or surface to the operator.

## Cost Tracking Hooks

Every successful or failed call writes a `CostRecord` with:

- `tenantId`, `personaId?`, `pipelineRunId?`, `assetId?`
- `capability`, `vendor`, `model`
- `inputUnits`, `outputUnits`, `unitType` (tokens, seconds, frames, calls)
- `costUSD`, `currency`, `latencyMs`
- `errorClass?` if applicable

Aggregations are precomputed nightly by persona, tenant, capability, and vendor.

## Configuration Shape (illustrative)

```json
{
  "capabilities": {
    "llm": {
      "default": "vendor-a",
      "fallback": ["vendor-b", "vendor-c"],
      "tiers": { "draft": "vendor-c", "standard": "vendor-a", "premium": "vendor-b" }
    },
    "image": { "default": "vendor-x", "fallback": ["vendor-y"] },
    "voice": { "default": "vendor-v", "fallback": ["vendor-w"] }
  },
  "budgets": {
    "perAssetUSD": 0.5,
    "perPersonaDailyUSD": 25,
    "tenantMonthlyUSD": 1000
  }
}
```

## Testing

- **Contract tests** per capability run against every registered adapter (live or recorded).
- **Mock adapters** support full pipeline tests without external calls.
- **Replay tests** verify deterministic behavior given recorded responses.
