# Prompt — Script Generation

## Purpose

Produce a structured short-form script (hook + beats + CTA + visual notes) from an approved idea, in the persona's voice and within a target duration.

## Position in Pipeline

```mermaid
flowchart LR
    I[Approved Idea] --> SG[Script Generation Prompt]
    P[Persona Tone] --> SG
    SG --> SC[Script JSON]
    SC --> IM[Image / Video planning]
    SC --> VG[Voice Generation]
```

## Input Variables

| Variable | Type | Required | Description |
|---|---|---|---|
| idea | object | yes | Approved idea object. |
| persona | object | yes | Persona summary including tone & do/don't. |
| durationTargetSec | integer | yes | Target duration. |
| platform | string | yes | Primary platform target. |
| variants | integer | no | Number of script variants (default 1). |
| brandSafety | object | no | Disclaimer/disclosure requirements. |

## Prompt Template

```
SYSTEM:
You write short-form video scripts in the persona's voice.
Constraints:
- Total runtime within {{durationTargetSec}} seconds (±10%).
- Include: hook (≤2s read), 3–5 beats, CTA.
- No medical, financial, or legal claims unless flagged safe.
- No real-person impersonation. No copyrighted dialogue.
- Output strictly conforms to the schema.

If the request would require unsafe content, return { "refusal": "<reason>" }.

USER:
Idea: {{idea}}
Persona tone: {{persona.voiceTone}}
Platform: {{platform}}
Brand safety: {{brandSafety}}
Generate {{variants}} variant(s).
```

## Output Schema

```json
{
  "type": "object",
  "required": ["scripts"],
  "properties": {
    "scripts": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["hook","beats","cta","onScreenText","visualNotes","estimatedDurationSec"],
        "properties": {
          "hook": { "type": "string" },
          "beats": { "type": "array", "items": { "type": "string" } },
          "cta": { "type": "string" },
          "onScreenText": { "type": "array", "items": { "type": "string" } },
          "visualNotes": { "type": "array", "items": { "type": "string" } },
          "estimatedDurationSec": { "type": "integer" },
          "disclaimers": { "type": "array", "items": { "type": "string" } }
        }
      }
    }
  }
}
```

## Example Output

```json
{
  "scripts": [
    {
      "hook": "Three foods I stopped buying this year.",
      "beats": [
        "Item one and the cheaper swap.",
        "Item two and why I switched.",
        "Item three with a one-line tip."
      ],
      "cta": "Save this for your next grocery run.",
      "onScreenText": ["Stop buying this", "Try this instead", "Save & share"],
      "visualNotes": ["Persona in kitchen", "Close-up on swap items", "Final card with summary"],
      "estimatedDurationSec": 32,
      "disclaimers": ["This is general information, not nutrition advice."]
    }
  ]
}
```

## Notes for Implementation

- Compute estimated duration assuming ~2.5 words/sec; reject if outside ±15%.
- Validate hooks against a banned-phrases list.
- Persist each variant as a `Script` row; reviewers can pick the best variant.
- The optimization loop will rank variants by retention later.
