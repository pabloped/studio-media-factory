# Implementation Prompt — Phase 6: Video Rendering Pipeline

## Context

You will add the video, lipsync, subtitle, and compositing workers, completing the path from approved script to finished short-form video.

Before coding, read:

- `/docs/architecture/jobs-and-workers.md`
- `/docs/pipeline/content-generation-pipeline.md`
- `/docs/prompts/video-generation-prompt.md`

## Goal

Produce a 9:16 finished video deliverable from a script, persona, image, and voice. Identity must remain validated; subtitles burned in or sidecar; final asset cost-tracked and review-ready.

## Queues to Implement

- `video-generation` → `video.generate`
- `lipsync-render` → `video.lipsync`
- `subtitle` → `subtitle.render`
- `composite-render` → `render.compose`

## Constraints

- GPU-heavy queues run with low per-worker concurrency (1–2) and many processes.
- Compose timeline is a serializable JSON document. Reuse a small set of templates.
- Subtitles are derived from the audio asset's transcript; persisted as both SRT and burned-in variant when configured.
- Identity validation is sampled across N keyframes of the produced video; mean below threshold rejects the asset.
- Compositor uses the `EditingProvider` (e.g. ffmpeg adapter or remote service).

## Files to Create

- `/services/worker/src/workers/video.ts`
- `/services/worker/src/workers/lipsync.ts`
- `/services/worker/src/workers/subtitle.ts`
- `/services/worker/src/workers/composite.ts`
- `/services/worker/src/lib/timeline-templates/` — JSON timeline templates.
- `/services/worker/test/workers/render.*.test.ts`

## Files to Modify

- Orchestrator: chain `video → lipsync → subtitle → composite → review`.
- API: `POST /assets/video` accepts `mode` per `/docs/prompts/video-generation-prompt.md`.

## Expected Behavior

- A finished video has correct aspect ratio, duration within target ±10%, embedded or sidecar subtitles, and identity-validated keyframes.
- Long jobs report progress via heartbeats.
- DLQ contains failed renders with full inputs.

## Acceptance Criteria

- E2E pipeline produces a finished asset against mock adapters.
- Real adapter run produces a finished asset that passes all automated QA checks.
- Cost per asset reported correctly across all stages.
- Replays produce identical artifact keys when given the same inputs.

## Testing Requirements

- Worker unit tests with mocked adapters.
- Timeline serialization round-trip test.
- Subtitle alignment test against a known transcript.
- E2E pipeline test producing a real video file via local ffmpeg adapter.

## What NOT to Do

- Do not bypass review gates configured per persona.
- Do not exceed configured per-asset budgets — fail fast.
- Do not embed copyrighted music or assets.
- Do not let the compositor read raw secrets — use signed URLs only.
