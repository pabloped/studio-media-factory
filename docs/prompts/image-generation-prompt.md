# Prompt — Image Generation

## Purpose

Produce persona-consistent images aligned to a script's visual notes and the persona's visual identity. Outputs feed identity validation, then video generation or compositing.

## Position in Pipeline

```mermaid
flowchart LR
    SC[Script.visualNotes] --> IGP[Image Generation Prompt]
    PV[Persona.visualDescriptors] --> IGP
    REF[(Identity Reference Images)] --> IGP
    IGP --> IG[ImageProvider]
    IG --> IMG[ImageAsset]
    IMG --> IDV[Identity Validation]
```

## Input Variables

| Variable | Type | Required | Description |
|---|---|---|---|
| persona | object | yes | Visual descriptors and identity refs. |
| sceneDescription | string | yes | What the image depicts. |
| aspectRatio | string | yes | e.g. `9:16`. |
| style | object | no | Cinematography hints (lighting, lens, mood). |
| negativePrompt | string | no | Artifacts to avoid. |
| count | integer | yes | Number of candidates. |
| seed | string | no | Deterministic seed if requested. |

## Prompt Template (text-to-image)

```
A {{persona.visualDescriptors.ageRange}} {{persona.visualDescriptors.build}} subject with
{{persona.visualDescriptors.hair}} hair and {{persona.visualDescriptors.eyes}} eyes,
{{persona.visualDescriptors.skinTone}} skin, wearing {{persona.visualDescriptors.wardrobe}}.
Scene: {{sceneDescription}}.
Setting: {{persona.visualDescriptors.settingMood}}.
Style: {{style.mood}}, {{style.lighting}}, {{style.lens}}.
Aspect: {{aspectRatio}}.
Negative: {{negativePrompt}}, no real-person likeness, no copyrighted characters,
no logos, no text artifacts, no watermarks.
```

## Output Schema (returned by adapter)

```json
{
  "type": "object",
  "required": ["images"],
  "properties": {
    "images": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["assetId","url","width","height","seed","model"],
        "properties": {
          "assetId": { "type": "string" },
          "url": { "type": "string" },
          "width": { "type": "integer" },
          "height": { "type": "integer" },
          "seed": { "type": "string" },
          "model": { "type": "string" },
          "identityScore": { "type": "number" }
        }
      }
    }
  }
}
```

## Example Output

```json
{
  "images": [
    {
      "assetId": "ia_01H...",
      "url": "https://signed.example/.../image_0.png",
      "width": 1080,
      "height": 1920,
      "seed": "424242",
      "model": "vendor-x:flux-pro-v1",
      "identityScore": 0.91
    }
  ]
}
```

## Notes for Implementation

- Always pass identity reference images to identity-aware adapters.
- Run all candidates through `FaceConsistencyProvider.score`; auto-reject below threshold.
- Persist `ImageAsset` row with `identityScore`, `sourcePrompt`, `sourceSeed`, `sourceVendor`, `sourceModel`.
- Block negative-prompt overrides from operators that would re-introduce real-person likeness.
- For carousels, ensure cross-image consistency by reusing seed + identity ref.
