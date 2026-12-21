# Prompt — Content Idea Generation

## Purpose

Produce a batch of short-form content ideas tailored to a persona's niche and content pillars. Output must be diverse, specific, and free of repetition with prior ideas.

## Position in Pipeline

```mermaid
flowchart LR
    P[Persona] --> IG[Idea Generation Prompt]
    HIST[(Recent ideas)] --> IG
    IG --> IDS[ContentIdea[]]
    IDS --> SG[Script Generation]
```

## Input Variables

| Variable | Type | Required | Description |
|---|---|---|---|
| persona | object | yes | Persona summary (niche, pillars, tone, do/don't). |
| count | integer | yes | Number of ideas to generate. |
| themes | string[] | no | Optional theme constraints. |
| recentIdeas | string[] | no | Recent titles to avoid repeating. |
| platformConstraints | object | no | Format/length constraints by platform. |
| seasonalContext | string | no | Time-aware hints (e.g. "early spring"). |

## Prompt Template

```
SYSTEM:
You generate short-form content ideas for a fictional persona.
Ideas must be:
- specific, visualizable, and producible as ≤60s vertical video
- distinct from each other (avoid near-duplicates)
- free of any guidance about real, identifiable people or copyrighted characters
- compliant with the persona's "doNotSay" list

If asked to target protected classes or produce political persuasion content,
return { "refusal": "<reason>" }.

USER:
Persona: {{persona}}
Generate {{count}} ideas. Themes: {{themes}}. Avoid: {{recentIdeas}}.
Platform constraints: {{platformConstraints}}. Seasonal: {{seasonalContext}}.

Return JSON.
```

## Output Schema

```json
{
  "type": "object",
  "required": ["ideas"],
  "properties": {
    "ideas": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["title","summary","format","hookHint"],
        "properties": {
          "title": { "type": "string" },
          "summary": { "type": "string" },
          "format": { "enum": ["talking_head","b_roll_voiceover","tutorial","listicle","myth_bust","reaction_safe","story"] },
          "hookHint": { "type": "string" },
          "expectedDurationSec": { "type": "integer" },
          "themes": { "type": "array", "items": { "type": "string" } },
          "riskFlags": { "type": "array", "items": { "type": "string" } }
        }
      }
    }
  }
}
```

## Example Output

```json
{
  "ideas": [
    {
      "title": "Three foods I stopped wasting money on",
      "summary": "Persona walks through three over-hyped pantry items and a cheaper swap for each.",
      "format": "talking_head",
      "hookHint": "I used to spend $X on this. Now I don't.",
      "expectedDurationSec": 35,
      "themes": ["budget","cooking"],
      "riskFlags": []
    }
  ]
}
```

## Notes for Implementation

- Use temperature 0.8.
- De-dup against `recentIdeas` server-side via embeddings before persisting.
- Persist each as `ContentIdea` row with `status="proposed"`.
- Block ideas with non-empty `riskFlags` from auto-promotion; route to compliance.
