# Prompt — Video Generation

## Purpose

Generate a base video clip from a script's visual notes, an image, or a storyboard. Output is then optionally lipsynced and composited.

## Position in Pipeline

```mermaid
flowchart LR
    SC[Script.visualNotes] --> VGP[Video Generation Prompt]
    IMG[Reference ImageAsset] --> VGP
    VGP --> VID[VideoProvider]
    VID --> VA[VideoAsset]
    VA --> LS[Lipsync]
    VA --> CMP[Composite]
```

## Modes

```mermaid
flowchart TB
    M[mode] --> M1[text2video]
    M --> M2[image2video]
    M --> M3[storyboard2video]
    M --> M4[lipsync_avatar]
```

## Input Variables

| Variable | Type | Required | Description |
|---|---|---|---|
| mode | enum | yes | `text2video`, `image2video`, `storyboard2video`, `lipsync_avatar`. |
| persona | object | yes | Visual descriptors and identity refs. |
| script | object | conditional | Required for text2video and lipsync_avatar. |
| referenceImage | string | conditional | Required for image2video, lipsync_avatar. |
| storyboard | array | conditional | Required for storyboard2video. |
| audioAssetId | string | conditional | Required for lipsync_avatar. |
| durationSec | integer | yes | Target duration. |
| aspectRatio | string | yes | E.g. `9:16`. |
| fps | integer | no | Default 30. |
| motion | object | no | Camera motion hints. |
| seed | string | no | Deterministic seed. |

## Prompt Template (text2video)

```
Subject: {{persona.visualDescriptors}}.
Scene: {{script.visualNotes}}.
Action: subtle, natural motion appropriate to a short-form vertical clip.
Camera: {{motion.camera}}.
Lighting: {{motion.lighting}}.
Aspect: {{aspectRatio}}, fps {{fps}}, duration {{durationSec}}s.
No real-person likeness. No copyrighted characters. No watermarks. No on-screen captions.
```

## Output Schema

```json
{
  "type": "object",
  "required": ["video"],
  "properties": {
    "video": {
      "type": "object",
      "required": ["assetId","url","durationMs","width","height","fps","model"],
      "properties": {
        "assetId": { "type": "string" },
        "url": { "type": "string" },
        "durationMs": { "type": "integer" },
        "width": { "type": "integer" },
        "height": { "type": "integer" },
        "fps": { "type": "integer" },
        "model": { "type": "string" },
        "identityScoreSampled": { "type": "number" },
        "lipsyncScore": { "type": "number" }
      }
    }
  }
}
```

## Example Output

```json
{
  "video": {
    "assetId": "va_01H...",
    "url": "https://signed.example/.../video.mp4",
    "durationMs": 31000,
    "width": 1080,
    "height": 1920,
    "fps": 30,
    "model": "vendor-vid:gen-2",
    "identityScoreSampled": 0.88,
    "lipsyncScore": 0.92
  }
}
```

## Notes for Implementation

- For `lipsync_avatar`, send `audioAssetId` + identity reference; expect a lipsynced clip.
- Sample N frames and run identity validation; reject if mean score below threshold.
- For `image2video`, the reference image should already be identity-validated.
- Persist `VideoAsset` with `durationMs`, `fps`, dimensions, and source metadata.
- If the vendor returns shorter than `durationSec`, the compositor will pad with held last frame or a transition; if longer, trim.
