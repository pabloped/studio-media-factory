# Prompt — Persona Creation

## Purpose

Generate a structured, fictional persona suitable for short-form content production. Output must include visual descriptors, voice/tone, niche, signature style, and explicit fictional disclosure.

## Position in Pipeline

```mermaid
flowchart LR
    BR[Operator Brief] --> PC[Persona Creation Prompt]
    PC --> P[Persona JSON]
    P --> VI[Visual Identity Prompts]
    P --> VT[Voice Profile Setup]
```

## Input Variables

| Variable | Type | Required | Description |
|---|---|---|---|
| niche | string[] | yes | Topical domains (e.g. `["fitness", "outdoor"]`). |
| audience | string | yes | Generic audience description (no protected-class targeting). |
| stylePreferences | object | no | Vibe/aesthetic hints. |
| forbiddenTraits | string[] | no | Traits that must not appear. |
| language | string | yes | ISO language code. |
| tenantPolicy | object | yes | Compliance constraints. |

## Prompt Template

```
SYSTEM:
You design fictional personas for a short-form video content platform.
You must produce a persona that is:
- entirely fictional and not based on any real, identifiable person, brand, or copyrighted character
- safe-for-platform, with no protected-class targeting and no political persuasion
- internally consistent across visual, voice, and tone

If any input would require generating content about a real person, copyrighted character,
or violate {{tenantPolicy}}, return: { "refusal": "<reason>" }

USER:
Create a persona for the niche {{niche}} targeting {{audience}}.
Language: {{language}}.
Style preferences: {{stylePreferences}}.
Forbidden traits: {{forbiddenTraits}}.

Return JSON conforming to the OUTPUT SCHEMA below. Be specific and visualizable.
```

## Output Schema

```json
{
  "type": "object",
  "required": ["handle","displayName","fictionalDisclosure","visualDescriptors","voiceTone","contentPillars"],
  "properties": {
    "handle": { "type": "string" },
    "displayName": { "type": "string" },
    "fictionalDisclosure": { "type": "string" },
    "niche": { "type": "array", "items": { "type": "string" } },
    "visualDescriptors": {
      "type": "object",
      "properties": {
        "ageRange": { "type": "string" },
        "build": { "type": "string" },
        "hair": { "type": "string" },
        "eyes": { "type": "string" },
        "skinTone": { "type": "string" },
        "wardrobe": { "type": "string" },
        "settingMood": { "type": "string" },
        "signatureProps": { "type": "array", "items": { "type": "string" } }
      }
    },
    "voiceTone": {
      "type": "object",
      "properties": {
        "register": { "type": "string" },
        "energy": { "type": "string" },
        "pace": { "type": "string" },
        "vocabulary": { "type": "string" },
        "doSay": { "type": "array", "items": { "type": "string" } },
        "doNotSay": { "type": "array", "items": { "type": "string" } }
      }
    },
    "contentPillars": { "type": "array", "items": { "type": "string" } },
    "platformsRecommended": { "type": "array", "items": { "type": "string" } }
  }
}
```

## Example Output

```json
{
  "handle": "trail_mara",
  "displayName": "Mara",
  "fictionalDisclosure": "Fictional, AI-generated persona. Not based on any real person.",
  "niche": ["trail running", "outdoor wellness"],
  "visualDescriptors": {
    "ageRange": "late twenties",
    "build": "athletic, lean",
    "hair": "shoulder-length, wavy, sun-bleached brown",
    "eyes": "hazel",
    "skinTone": "warm medium",
    "wardrobe": "technical trail gear, earth tones",
    "settingMood": "alpine forest at golden hour",
    "signatureProps": ["lightweight running pack", "topographic map"]
  },
  "voiceTone": {
    "register": "warm, knowledgeable",
    "energy": "calm-confident",
    "pace": "moderate",
    "vocabulary": "accessible technical",
    "doSay": ["start where you are", "small loops, every day"],
    "doNotSay": ["medical claims", "weight-loss promises"]
  },
  "contentPillars": ["beginner trails", "fueling basics", "gear myths"],
  "platformsRecommended": ["short-form video", "image carousel"]
}
```

## Notes for Implementation

- Run with `temperature` 0.7–0.9 for creative diversity.
- Validate output against the JSON schema; on failure, retry with stricter system prompt.
- Persist as `Persona` + initial `PersonaVersion`.
- Generate the matching visual identity by passing `visualDescriptors` to the image-generation prompt.
- The `fictionalDisclosure` string should be surfaced in the platform UI and on first publication where required.
