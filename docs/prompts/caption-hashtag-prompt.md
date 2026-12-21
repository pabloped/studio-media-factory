# Prompt — Caption & Hashtag Generation

## Purpose

Generate platform-appropriate captions and hashtag sets for a finished short-form video, in the persona's voice.

## Position in Pipeline

```mermaid
flowchart LR
    F[Finished Asset + Script] --> CH[Caption/Hashtag Prompt]
    P[Persona Tone] --> CH
    PL[Platform Conventions] --> CH
    CH --> SC[Schedule + Publish]
```

## Input Variables

| Variable | Type | Required | Description |
|---|---|---|---|
| script | object | yes | Approved script (hook/beats/cta). |
| persona | object | yes | Tone & do/don't. |
| platform | string | yes | Target platform id. |
| variants | integer | no | Number of caption variants. |
| maxLength | integer | yes | Platform character cap. |
| includeDisclosures | string[] | no | E.g. `["ai_generated","affiliate"]`. |
| hashtagCount | integer | yes | Total hashtags to produce. |

## Prompt Template

```
SYSTEM:
You write platform-native captions and hashtag sets for short-form video.
Constraints:
- Stay within {{maxLength}} characters.
- Match the persona's tone: {{persona.voiceTone}}.
- No claims of medical/financial/legal benefit unless explicitly allowed.
- Include required disclosures: {{includeDisclosures}}.
- Hashtags: mix of broad (40%), niche (40%), branded (20%); total {{hashtagCount}}.
- Avoid banned phrases. Avoid copying caption verbatim from script.

USER:
Script: {{script}}
Platform: {{platform}}
Generate {{variants}} caption variant(s) and one hashtag set.
```

## Output Schema

```json
{
  "type": "object",
  "required": ["captions","hashtags"],
  "properties": {
    "captions": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["text","disclosures"],
        "properties": {
          "text": { "type": "string" },
          "disclosures": { "type": "array", "items": { "type": "string" } }
        }
      }
    },
    "hashtags": {
      "type": "object",
      "required": ["broad","niche","branded"],
      "properties": {
        "broad": { "type": "array", "items": { "type": "string" } },
        "niche": { "type": "array", "items": { "type": "string" } },
        "branded": { "type": "array", "items": { "type": "string" } }
      }
    }
  }
}
```

## Example Output

```json
{
  "captions": [
    {
      "text": "Three pantry swaps that actually saved me money this year. Save & share before grocery day.",
      "disclosures": ["#ai"]
    }
  ],
  "hashtags": {
    "broad": ["#cooking","#kitchen","#budget"],
    "niche": ["#mealprep","#groceryhacks","#pantrytips"],
    "branded": ["#trailmara"]
  }
}
```

## Notes for Implementation

- Validate caption length per platform.
- Insert AI-generated disclosure tag where required by platform or tenant policy.
- Persist captions on the `PublishingSchedule` row (not the asset) so the same asset can be scheduled with different copy.
