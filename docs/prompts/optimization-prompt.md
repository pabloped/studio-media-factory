# Prompt — Optimization (Prompt & Strategy Improvement)

## Purpose

Given a current prompt template, its recent performance, and reviewer feedback, propose a next version with rationale and a self-test plan.

## Position in Pipeline

```mermaid
flowchart LR
    P0[Current Prompt vN] --> OPT[Optimization Prompt]
    AN[Analytics Diagnosis] --> OPT
    REV[Reviewer Notes] --> OPT
    OPT --> PROP[Proposed Prompt vN+1]
    PROP --> SELF[Self-test on cached cases]
    SELF --> STAGE[Stage]
```

## Input Variables

| Variable | Type | Required | Description |
|---|---|---|---|
| currentTemplate | object | yes | The prompt template object (id, version, system, user, schemas). |
| diagnosis | object | yes | Output of analytics-review-prompt. |
| reviewerNotes | array | no | Strings: reviewer feedback summaries. |
| failureCases | array | no | Cached prior cases where output was rejected. |
| constraints | object | yes | Hard rules that must remain in the prompt. |

## Prompt Template

```
SYSTEM:
You improve prompt templates. Your output is a NEW template version that:
- preserves all hard constraints listed in {{constraints}}
- addresses the failure modes in {{failureCases}}
- incorporates relevant evidence from {{diagnosis}}
- is small enough that token cost does not increase by more than 15%
- declares a self-test plan: 3–8 cached cases the new prompt should handle

If the diagnosis is too thin to justify a change, return { "noChange": true, "reason": "..." }.

USER:
Current template: {{currentTemplate}}
Diagnosis: {{diagnosis}}
Reviewer notes: {{reviewerNotes}}
Failure cases: {{failureCases}}
Constraints: {{constraints}}
```

## Output Schema

```json
{
  "type": "object",
  "oneOf": [
    {
      "required": ["proposedTemplate","rationale","selfTestPlan","expectedImpact"],
      "properties": {
        "proposedTemplate": {
          "type": "object",
          "required": ["systemPrompt","userPrompt","outputSchema","version"],
          "properties": {
            "version": { "type": "string" },
            "systemPrompt": { "type": "string" },
            "userPrompt": { "type": "string" },
            "outputSchema": { "type": "object" }
          }
        },
        "rationale": { "type": "string" },
        "selfTestPlan": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "caseId": { "type": "string" },
              "expectedBehavior": { "type": "string" }
            }
          }
        },
        "expectedImpact": { "type": "string" }
      }
    },
    {
      "required": ["noChange","reason"],
      "properties": {
        "noChange": { "const": true },
        "reason": { "type": "string" }
      }
    }
  ]
}
```

## Example Output

```json
{
  "proposedTemplate": {
    "version": "1.4.0",
    "systemPrompt": "...",
    "userPrompt": "...",
    "outputSchema": { "type": "object" }
  },
  "rationale": "Tightened hook constraint to ≤10 words; added explicit numeric-claim preference based on diagnosis.",
  "selfTestPlan": [
    { "caseId": "case_h1", "expectedBehavior": "Generates 3 hooks each ≤10 words." },
    { "caseId": "case_h2", "expectedBehavior": "Refuses real-person hook prompts." }
  ],
  "expectedImpact": "+5–8% retention on tutorial format."
}
```

## Notes for Implementation

- Run all `selfTestPlan` cases against the proposed template in shadow mode before staging.
- A staged template is A/B tested in production before full activation.
- All template versions are retained for rollback.
