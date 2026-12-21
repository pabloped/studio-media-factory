# Prompt — Analytics Review

## Purpose

Diagnose performance for a persona over a period, identify what worked and what didn't, and propose concrete next experiments.

## Position in Pipeline

```mermaid
flowchart LR
    AS[Analytics Snapshots] --> AGG[Aggregator]
    AGG --> ARP[Analytics Review Prompt]
    PV[Prior Experiments] --> ARP
    ARP --> REP[Diagnosis JSON]
    REP --> OPT[Optimization Loop]
```

## Input Variables

| Variable | Type | Required | Description |
|---|---|---|---|
| persona | object | yes | Persona summary. |
| period | string | yes | E.g. `7d`, `30d`. |
| metricsRollup | object | yes | Aggregated metrics by post / platform / format / hook. |
| priorExperiments | array | no | Past experiments and outcomes. |
| objective | string | yes | E.g. `views`, `watch_time`, `conversions`. |

## Prompt Template

```
SYSTEM:
You are a performance analyst for a short-form video platform.
You produce structured diagnoses, not narrative essays.
Cite specific posts, hooks, formats, and times when describing patterns.
Avoid generalities. If data is insufficient, say so explicitly.

USER:
Persona: {{persona}}
Period: {{period}}
Objective: {{objective}}
Rollup: {{metricsRollup}}
Prior experiments: {{priorExperiments}}

Return JSON.
```

## Output Schema

```json
{
  "type": "object",
  "required": ["summary","whatWorked","whatDidnt","hypotheses","nextExperiments"],
  "properties": {
    "summary": { "type": "string" },
    "whatWorked": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["pattern","evidence"],
        "properties": {
          "pattern": { "type": "string" },
          "evidence": { "type": "array", "items": { "type": "string" } }
        }
      }
    },
    "whatDidnt": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "pattern": { "type": "string" },
          "evidence": { "type": "array", "items": { "type": "string" } }
        }
      }
    },
    "hypotheses": { "type": "array", "items": { "type": "string" } },
    "nextExperiments": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["dimension","variantA","variantB","successMetric"],
        "properties": {
          "dimension": { "enum": ["hook","format","length","schedule","caption"] },
          "variantA": { "type": "string" },
          "variantB": { "type": "string" },
          "successMetric": { "type": "string" },
          "minSampleSize": { "type": "integer" }
        }
      }
    }
  }
}
```

## Example Output

```json
{
  "summary": "Watch-time on talking-head clips declined 18% w/w; b-roll voiceover format outperformed talking-head on the same hooks.",
  "whatWorked": [
    {
      "pattern": "Hooks that begin with a numeric claim (e.g. 'Three…')",
      "evidence": ["post:p_123 retention 62%","post:p_141 retention 58%"]
    }
  ],
  "whatDidnt": [
    {
      "pattern": "Closing CTA exceeding 3s",
      "evidence": ["post:p_198 dropoff at 0:27"]
    }
  ],
  "hypotheses": [
    "B-roll voiceover lifts watch-time vs. talking-head on tutorial topics."
  ],
  "nextExperiments": [
    {
      "dimension": "format",
      "variantA": "talking_head",
      "variantB": "b_roll_voiceover",
      "successMetric": "avg_watch_time_pct",
      "minSampleSize": 12
    }
  ]
}
```

## Notes for Implementation

- Always pass *aggregated*, not raw, metrics — keeps token cost predictable.
- Convert recommendations into `Experiment` + `ExperimentVariant` rows; do not auto-launch.
- Reviewer must approve experiment launch unless tenant policy allows auto-launch.
