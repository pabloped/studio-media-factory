# Current State — What's Actually Working

> Snapshot of the platform as it stands today. Updated alongside meaningful
> changes. The roadmap document describes the full plan; this document
> describes what is **wired, tested, and producing output right now**.

---

## TL;DR

A single-operator can:

1. Create a persona (face + voice) once.
2. Run `./scripts/generate-video.sh "<theme>"` and 3–5 minutes later get a 9:16 mp4
   with still images, the persona's cloned voice reading a coherent
   short-form script in the voice profile's language, and burned-in
   captions matching that audio.
3. Optionally run `./scripts/batch-videos.sh themes.txt` to do that across
   N topics unattended.

Everything runs **locally on a single laptop** (8 GB VRAM). Lipsync (talking-head)
is wired but unstable on CPU; everything else is reliable.

---

## Local Infra (all bound to 127.0.0.1)

| Container | Port | Role | Notes |
|---|---|---|---|
| `aivg-postgres` | 5433 | Persistence | Postgres 16, hybrid bundle (see below) |
| `aivg-comfyui` | 8188 | Image generation | SDXL + InstantID, GPU |
| `aivg-xtts` | 8020 | Voice cloning | XTTS-v2, CPU |
| `aivg-ollama` | 11434 | LLM (idea + script) | `llama3.2:3b` default, CPU |
| `aivg-lipsync` | 8021 | Talking-head | Wav2Lip + FastAPI wrapper, CPU |

Each lives under `infra/<name>/` with `docker-compose.yml` and
`scripts/{start,stop,logs,test}.sh`. The host suite (`services/api`,
`services/worker`) talks to all of them over loopback HTTP.

---

## Pipeline (end-to-end, currently wired)

```
POST /content-ideas
   → idea-generation worker (Ollama, structured JSON)
       → ContentIdea {title, summary, themes}
POST /content-ideas/:id/approve
POST /scripts
   → script-generation worker (Ollama, structured JSON)
       → Script {hook, beats[], cta}
POST /scripts/:id/approve
POST /render-jobs
   ├── image-generation         → ImageAsset (ComfyUI: SDXL+InstantID)
   │     └→ identity-validation  → score (mock: always 0.95)
   ├── voice-generation          → AudioAsset (XTTS clone)
   ├── lipsync-render            → VideoAsset stage='lipsync' (Wav2Lip; best-effort)
   ├── composite-render          → VideoAsset stage='composite' (ffmpeg)
   │     • prefers `lipsync` VideoAsset over static image (auto-fallback)
   └── subtitle                  → VideoAsset stage='subtitle' (ffmpeg burn-in)
                                    • caption timing distributed proportionally
                                      across audio duration (no STT)
```

**Final deliverable**: `subtitle/sub_*.mp4` in the storage backend, in
the folder set by `LOCAL_ASSET_STORAGE_PATH`, under
`tenants/<tenant>/personas/<persona>/<runId>/subtitle/`. There is no
default folder: without that setting no real files are saved.

**Typical timings** (single persona, 8 GB VRAM laptop, CPU for everything except image):

| Stage | Time |
|---|---|
| idea (Ollama 3B JSON-mode) | 15–25 s |
| script (Ollama 3B JSON-mode) | 20–35 s |
| image (SDXL + InstantID) | 60–90 s |
| voice (XTTS, ~70 words ES) | 30–60 s |
| lipsync (Wav2Lip CPU, when it succeeds) | 30–90 s |
| composite (ffmpeg image+audio→mp4) | 5–10 s |
| subtitle (ffmpeg burn-in) | 3–5 s |
| **Total per video** | **~3–5 min** |

---

## Persistence

With `DATABASE_URL` set, every record is in Postgres: 25 tables, from
`tenants` and `personas` to `audit_log`, `cost_records`, `model_calls`,
`prompt_versions` and `review_tasks`. Only the job queue is in memory, so
jobs that are waiting are lost on restart, and the API and the workers run in
one process (`npm run dev:all`). The app refuses `QUEUE_BACKEND=redis`, which
is not built, and warns when it is started without its workers.

Without `DATABASE_URL` everything is in memory, which is what the tests and a
first look at the API use. The same contract tests run against both.

The app applies pending migrations when it starts
(`DATABASE_AUTO_MIGRATE`, on by default).

---

## Capabilities & Adapters

Single integration point in `packages/runtime/src/bootstrap.ts`. Routing
follows `default → fallback chain` (see
[`docs/architecture/vendor-abstraction.md`](architecture/vendor-abstraction.md)).

| Capability | Real adapter | File | Status |
|---|---|---|---|
| `llm` | `local-ollama` | `packages/providers/src/local/ollama-llm.ts` | ✅ working |
| `image` | `local-comfy` | `packages/providers/src/local/comfyui-image.ts` | ✅ working |
| `voice` | `local-xtts` | `packages/providers/src/local/xtts-voice.ts` | ✅ working |
| `editing` (composite) | `local-ffmpeg` | `packages/providers/src/local/ffmpeg-editing.ts` | ✅ working |
| `subtitle` | `local-ffmpeg-subtitle` | `packages/providers/src/local/ffmpeg-subtitle.ts` | ✅ working |
| `lipsync` | `local-wav2lip` | `packages/providers/src/local/wav2lip-lipsync.ts` | ⚠️ CPU-flaky |
| `storage` | `local-fs` | `packages/providers/src/local/local-storage.ts` | ✅ working |
| `publishing` | `manual-export` | `packages/providers/src/local/manual-export-publishing.ts` | ✅ exports to disk |
| `face-consistency` | — | (mock 0.95) | ❌ no real adapter |
| `video` (gen) | — | (mock) | ❌ no real adapter, no worker call |
| `analytics` | — | (mock) | ❌ no real adapter |

The router (`packages/routing/src/router.ts`) handles fallback chains,
circuit breaker, retry, and cost ledger. Swapping any capability =
new adapter file + 1 env var. **No business logic touches a vendor SDK directly.**

---

## Personas

A persona is the unit of identity. One persona (`mara`) is currently set
up locally with:

- `VisualIdentity` — 1+ reference photos (used by InstantID at runtime).
- `VoiceProfile` — one 10–30 s WAV cloned via XTTS.

Adding a new persona is one command (`scripts/create-persona.sh`),
about 30 s end-to-end. Each persona's identity is reused on every
render — no re-upload needed.

The system supports multiple personas in the data model, but the
pipeline today processes one persona per render-job. There is no
multi-persona-in-one-video router yet.

---

## Operator Tooling (host-side scripts)

| Script | Purpose |
|---|---|
| `scripts/create-persona.sh <handle> <displayName> <faces> <voice> [niche...]` | One-time persona setup |
| `scripts/generate-video.sh "<theme>" [persona]` | Single video, end-to-end |
| `scripts/batch-videos.sh <themes.txt> [persona] [gap]` | N videos from a themes file (one per line) |
| `scripts/run-batch.sh <prompts.txt>` | Image-only batch (legacy; for iterating SDXL prompts) |
| `scripts/agent.sh "<goal>"` | Gives the agent a goal and prints each step it takes. See [the agent guide](setup/agent.md) |
| `scripts/check-containers.sh` | Says whether each container sees the folders of the repository. Under WSL a container can start with empty folders after Docker Desktop restarts |
| `scripts/mcp-server.sh` | Started by an MCP client, or with `--http` by you for a client that connects to an address: gives an AI assistant tools over the API, with the operator key and a level of autonomy. See [the MCP guide](setup/mcp-server.md) |

`generate-video.sh` writes the final mp4 to the configured
`LOCAL_ASSET_STORAGE_PATH`. No automatic copy to Desktop or anywhere
else — output stays in storage.

---

## Output Quality (today)

| Aspect | State |
|---|---|
| Spanish narration (XTTS clone) | ✅ Coherent; persona voice consistent across runs |
| Generated script (Ollama 3B) | ✅ Reasonable; not award-winning |
| Persona identity in image | ✅ Strong (InstantID) |
| Pose/framing (front-facing, face visible) | ✅ Enforced via prompt prelude + negative prompt |
| Burned-in subtitles | ✅ White text, black outline, vertical-friendly position |
| Lipsync (mouth movement) | ⚠️ Wav2Lip CPU fails ~50 % of attempts; pipeline degrades to static-image gracefully |
| Background variety (scenes) | ❌ SDXL invents a generic background each time |
| Motion | 🟡 Zoom and pan over still images; no generated footage |
| Music / SFX | 🟡 Music from a local library, when the script sets `musicMood`; no SFX |
| Multi-shot (cuts within one video) | ✅ From a spec file with `shots`; one shot when the LLM writes the script |
| Multi-persona (multiple speakers in one video) | ❌ Single persona per render |

---

## Compliance / Review

- `/reviews` endpoints exist (list, approve, reject).
- The composite worker creates a `ReviewTask` automatically per asset.
- Publishing is gated: a video whose review is pending or rejected cannot be
  scheduled or published (`services/worker/src/workers/publish.ts`).
- **There is no UI**; reviews are approved through the API.
- NSFW / celebrity-likeness / IP detection: not implemented (mock).

This is intentionally MVP. Production needs the workflow per
[`docs/compliance/compliance-and-platform-risk.md`](compliance/compliance-and-platform-risk.md).

---

## Stack

- TypeScript monorepo, npm workspaces, `strict` + `exactOptionalPropertyTypes`.
- Fastify (HTTP), pino (logs), Zod (schemas), vitest (tests), ESLint.
- Drizzle ORM for Postgres MVP slice.
- Worker process separate from API; share config via `.env`.
- All providers are HTTP clients to local Docker containers.

Verify state at any time:
```bash
npm run typecheck     # tsc -b across workspace
npx vitest run        # 8 tests, all green today
npm run lint          # ESLint
```

---

## Roadmap Position

By the phases in [`docs/implementation/implementation-roadmap.md`](implementation/implementation-roadmap.md):

| Phase | Status | What's done / missing |
|---|---|---|
| P1 — Docs | ✅ Done | All `/docs` content present |
| P2 — Backend & data model | ✅ Done | Every record in Postgres (25 tables); the job queue is in memory |
| P3 — Vendor abstraction | ✅ Done | Registry + router + fallback + circuit breaker + cost ledger |
| P4 — Prompt system | ✅ Done | Templates + render + seed prompts. Versions are stored in Postgres and each model call records the version it used |
| P5 — Asset generation workers | ✅ Done (with caveat) | `face-consistency` (identity-validation) is mock — score is always 0.95 |
| P6 — Video rendering pipeline | 🟡 Partial | `composite` and `subtitle` are real; `video-generation` and `lipsync` exist as stubs (lipsync wired with Wav2Lip CPU but unstable; video-gen has no real adapter) |
| P7 — Review workflow | 🟡 Skeleton | Routes exist; no real reject→regenerate, sampling, or SLAs |
| P8 — Scheduling & publishing | 🟡 Skeleton | Only `manual-export` real; no platform integration |
| P9 — Analytics & optimization | ❌ Not started | Mock providers only |
| P10 — Hardening, multi-persona scaling | ❌ Not started | — |

---

## Known Limits Today

1. **No GPU rental wired in** — image gen is bound to local 8 GB VRAM,
   which makes one shot 60–90 s. Real video gen is not viable on this
   hardware. See [`current-state.md`](current-state.md) "What's next"
   below for the path.
2. **Wav2Lip on CPU is unreliable** — succeeds maybe half the time;
   `audio.melspectrogram` patched for librosa 0.10 (issue #465 in the
   upstream Wav2Lip repo) but quality on CPU is borderline acceptable.
3. **Single shot by default** — scripts written by the LLM use one image.
   Multi-shot needs a spec file with `shots` (see `scripts/specs/`).
4. **Single persona per video** — pipeline assumes one `personaId` per
   render. No router for "which persona speaks in which shot".
5. **No LoRA per persona** — identity is enforced at runtime by
   InstantID using reference photos. There is no fine-tuned model
   *of* the persona yet.
6. **Idea → script summary chain has variance** — Ollama 3B with
   `format:'json'` occasionally emits malformed structures. The script
   worker now parses leniently (missing CTA → fallback, beats overflow
   → slice to 5) but the underlying LLM is the quality ceiling.

---

## Quality features (Sprints A-F, all wired)

The 6 quality sprints from
[`docs/implementation/quality-improvements.md`](implementation/quality-improvements.md)
are **implemented**. Activate per-script via the spec:

```jsonc
{
  "structure": {
    "elaborateImagePrompts": true,    // Sprint C — Ollama enriches each shot's prompt
    "refineImages": true,              // Sprint F — hi-res-fix pass on every image
    "captionStyle": "tiktok-yellow",   // Sprint D — ASS karaoke + whisper.cpp
    "musicMood": "modern electronic upbeat tech",   // Sprint B — local library
    "musicVolume": 0.18,
    "shots": [
      { "imagePrompt": "...", "motion": "zoom-in", "transitionIn": "fade" }
      // Sprint A — Ken Burns + xfade
    ]
  }
}
```

`VOICE_POSTPROCESS_ENABLED=true` in `.env` activates Sprint E (loudnorm + compressor + EQ).
See [`scripts/specs/example-full-quality-en.json`](../scripts/specs/example-full-quality-en.json)
for a full demo spec exercising every feature.

New infra containers introduced by these sprints:
- `infra/whisper/` — whisper.cpp STT for word-level caption timing (Sprint D)
- `infra/music/library/` — drop CC0/royalty-free tracks here for Sprint B

## What's Next (concrete options)

Beyond that:

| Option | Effort | Spend | Payoff |
|---|---|---|---|
| **Train a LoRA** for a persona on a rented GPU (RunPod 4090, ~$5) | 1 weekend | $5 one-shot | Big jump in image fidelity for that persona |
| **Swap lipsync to D-ID API** (cloud, $5/mo trial) | 1 day | $5–30/mo | Reliable talking-head, ends Wav2Lip CPU pain |
| **Wire Image-to-Video** (LTX-Video / Wan 2.1 on rented RunPod) | 1 week | ~$5/mo at 30 h GPU | Adds motion to the persona shot |
| **Real publishing** (Postiz self-host or YouTube Data API direct) | 2–3 days | $0 | Closes the loop end-to-end |

Per the established convention: each new capability is a new adapter
file + a routing entry + (optionally) a new infra container. Business
logic does not change.
