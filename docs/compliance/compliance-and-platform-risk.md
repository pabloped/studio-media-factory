# Compliance and Platform Risk

## Scope

This document describes practical risk areas the platform must address and the corresponding controls. Tone is operational, not moralizing. Where regulations or platform terms are referenced, treat them as configurable per tenant — the platform enforces what is configured.

## Risk Surface Map

```mermaid
flowchart TB
    subgraph Content
      D[AI Disclosure]
      L[Likeness]
      C[Copyright]
      M[Music/Licensed Assets]
      A[Adult/Borderline]
      P[Political]
      H[Harassment/Abuse]
      MI[Misinformation]
    end
    subgraph Distribution
      PP[Platform Policy]
    end
    subgraph Privacy
      PD[User Data]
      PR[PII Handling]
    end
    subgraph Process
      RV[Human Review]
      AU[Audit Trail]
    end
    Content --> RV
    Distribution --> RV
    Privacy --> RV
    RV --> AU
```

## Control Surfaces

```mermaid
flowchart LR
    PRMT[Prompt Guardrails] --> GEN[Generation]
    DET[Deterministic Rules] --> GEN
    MOD[Vendor Moderation APIs] --> GEN
    GEN --> CR[Compliance Review LLM]
    CR --> HR[Human Review Gate]
    HR --> PUB[Publishing]
    PUB --> AU[(Audit Log)]
```

---

## AI-Generated Content Disclosure

- **Rule:** when tenant policy or platform requires it, every published asset must carry an AI-generated disclosure (caption tag, on-screen badge, or platform-native AI label).
- **Control:**
  - Caption template enforces an AI tag where required.
  - Compositor optionally burns an "AI-generated" badge.
  - Compliance review fails posts missing required disclosures.

## Avoiding Impersonation

- **Rule:** do not generate or publish content that depicts or implies a real, identifiable person without a documented release.
- **Controls:**
  - Persona-creation prompt mandates fictional disclosure.
  - Image/video adapters receive negative prompts blocking real-person likeness.
  - Identity validation rejects generations matching a configurable celebrity-face deny-list.
  - Voice cloning is disabled by default and requires a documented consent flow.

## Real-Person Likeness Risk

- **Rule:** generated faces must not match identifiable real individuals.
- **Controls:**
  - Embed and compare against a deny-list (faces of real people).
  - Reject above similarity threshold; escalate to manual review.
  - Face swapping is not part of this project.

## Copyright Risk

- **Rule:** do not generate or use copyrighted characters, branded imagery, or trademarked logos.
- **Controls:**
  - Negative prompts include "no logos, no copyrighted characters, no trademarked imagery."
  - A regex/moderation pass over prompts blocks known copyrighted IP names.
  - Reviewer training material lists common red flags.

## Music / Licensed Asset Risk

- **Rule:** all music and stock assets used in compositing must be either AI-generated, original, or licensed for the platform of publication.
- **Controls:**
  - Asset library tags every track with license type and territory.
  - Platform-aware rules (e.g. some platforms allow native libraries only) are enforced at publishing.
  - Platform fingerprint/copyright systems return strikes back into the audit log.

## Platform Policy Risk

- **Rule:** content must comply with each target platform's published policies.
- **Controls:**
  - Tenant policy holds a per-platform policy summary, kept up to date by operators.
  - Compliance review prompt receives the relevant platform policy snippet.
  - Failed publish responses with policy reasons are recorded; repeat failures trigger a soft pause on the persona for that platform.

## Adult / Borderline Content Risk

- **Rule:** adult or sexually explicit content is not supported. There is no setting that enables it.
- **Controls:**
  - Default deny across image, video, voice prompts.
  - Minors' likeness is permanently blocked; embedding-based detection rejects underage-appearing outputs.

## Political Content Risk

- **Rule:** persuasion or campaigning content is **off** by default.
- **Controls:**
  - Prompts refuse on detected political-persuasion intent.
  - Tenant opt-in (where legal) requires explicit configuration and a higher-touch review path.

## Harassment / Abuse Risk

- **Rule:** no targeted harassment, threats, or hateful content.
- **Controls:**
  - Banned-phrase deterministic rules.
  - Vendor moderation passes on scripts and captions.
  - Reviewer training and reporting channel.

## Misinformation Risk

- **Rule:** no medical, financial, or legal claims unless flagged safe per persona; no fabricated statistics.
- **Controls:**
  - Script prompt explicitly forbids these claims unless `personaPolicy.allowsClaims=true`.
  - Citations required for any factual claim above a threshold.
  - Compliance review flags un-cited claims.

## User Data / Privacy Risk

- **Rule:** PII is minimized, encrypted in transit and at rest, and not sent to vendors that haven't been approved for that data class.
- **Controls:**
  - PII inputs (e.g. operator-uploaded reference images) are tagged and scoped.
  - Vendors are tagged with allowed data classes; the router refuses sending PII to non-approved vendors.
  - Right-to-deletion endpoints remove user data and rotate references.

## Human Review Requirements

| Risk Class | Default Review |
|---|---|
| New persona | Manual approval |
| Likeness threshold breach | Manual |
| Compliance `warn` | Manual |
| Compliance `fail` | Block |
| First publish to a new platform | Manual |
| After 3 platform rejections / 14 days | Manual on next 10 assets |

## Audit Trail

Every asset retains:
- All prompts (template id, version, rendered).
- All vendor calls and outputs.
- All compliance check results.
- Reviewer decisions and timestamps.
- Publishing platform responses (including rejections).

Audit data is retained per tenant retention policy (default 24 months).

## Incident Response

```mermaid
flowchart LR
    SIG[Signal: takedown / strike / complaint] --> TR[Triage]
    TR --> RP[Reproduce from audit]
    RP --> RC[Root cause]
    RC --> FIX[Fix: prompt / rule / vendor / persona]
    FIX --> COMM[Comms: tenant notification]
    COMM --> POST[Post-mortem in audit log]
```
