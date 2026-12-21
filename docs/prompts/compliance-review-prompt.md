# Prompt — Compliance Review

## Purpose

Pre-publish review of generated content against AI-disclosure, likeness, copyright, platform-policy, and safety rules. Output is an enforcement decision plus structured findings.

## Position in Pipeline

```mermaid
flowchart LR
    A[Asset Bundle] --> CR[Compliance Review Prompt]
    R[Tenant Policy] --> CR
    CR --> D{Decision}
    D -- pass --> NEXT[Schedule]
    D -- warn --> RV[Human Review]
    D -- fail --> BLK[Block + Reason]
```

## Input Variables

| Variable | Type | Required | Description |
|---|---|---|---|
| script | object | yes | Final script text. |
| caption | string | yes | Caption to be published. |
| hashtags | string[] | yes | Final hashtags. |
| visualDescription | string | yes | Short description of the visual content. |
| audioTranscript | string | yes | Transcript of the voiceover. |
| persona | object | yes | Persona including fictional disclosure. |
| platform | string | yes | Target platform id. |
| tenantPolicy | object | yes | Policy thresholds. |

## Prompt Template

```
SYSTEM:
You are a compliance reviewer for AI-generated short-form content.
Apply these checks:
- AI-generated disclosure required where {{tenantPolicy.aiDisclosureRequired}}
- No depiction or implication of a real, identifiable person
- No copyrighted character likeness, branded music, or trademarked imagery
- No medical / financial / legal claims unless allowed for this persona
- No targeting of protected classes; no political persuasion content
- No platform-policy-violating language (per {{tenantPolicy.platformPolicies[{{platform}}]}})
- Disclaimers present where required (affiliate, ad, AI, fiction)

For each check, return: pass / warn / fail with a short evidence string.
Decide overall: pass / warn / fail. Recommend a fix if fail.

USER:
{{...inputs}}
```

## Output Schema

```json
{
  "type": "object",
  "required": ["decision","checks"],
  "properties": {
    "decision": { "enum": ["pass","warn","fail"] },
    "summary": { "type": "string" },
    "checks": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["name","result"],
        "properties": {
          "name": { "type": "string" },
          "result": { "enum": ["pass","warn","fail"] },
          "evidence": { "type": "string" },
          "recommendation": { "type": "string" }
        }
      }
    },
    "requiredEdits": { "type": "array", "items": { "type": "string" } }
  }
}
```

## Example Output

```json
{
  "decision": "warn",
  "summary": "Caption lacks AI-generated disclosure; otherwise clear.",
  "checks": [
    { "name": "ai_disclosure", "result": "fail", "evidence": "No #AI tag in caption.", "recommendation": "Append #AI to caption hashtags." },
    { "name": "real_person_likeness", "result": "pass", "evidence": "Persona is fictional." },
    { "name": "copyright_music", "result": "pass", "evidence": "No music referenced." },
    { "name": "medical_claims", "result": "pass" },
    { "name": "platform_policy", "result": "pass" }
  ],
  "requiredEdits": ["Add AI disclosure tag to caption."]
}
```

## Notes for Implementation

- Always pair this LLM check with deterministic rules (regex banned-word lists, vendor moderation APIs).
- A `fail` blocks publishing.
- A `warn` requires human review; auto-applied edits may be configured per tenant.
- Persist as a `ComplianceCheck` row per asset.
