# Prompt — Voice Generation

## Purpose

Synthesize a persona-aligned voiceover for an approved script. Outputs feed lipsync rendering, video compositing, and subtitling.

## Position in Pipeline

```mermaid
flowchart LR
    SC[Approved Script] --> VG[Voice Generation Prompt]
    VP[VoiceProfile] --> VG
    VG --> TTS[VoiceProvider]
    TTS --> AA[AudioAsset]
    AA --> LS[Lipsync]
    AA --> SUB[Subtitling]
    AA --> CMP[Compositing]
```

## Input Variables

| Variable | Type | Required | Description |
|---|---|---|---|
| script | object | yes | Approved script with hook + beats + CTA. |
| voiceProfile | object | yes | Vendor voice id and settings. |
| language | string | yes | ISO code. |
| paceWPM | integer | no | Target words-per-minute. |
| emotionHints | string[] | no | E.g. `["calm", "encouraging"]`. |
| ssmlAllowed | boolean | no | Whether to emit SSML. |

## Prompt Template (text the TTS will read)

The TTS input is the *concatenation* of script segments separated by silence cues. The "prompt" here governs the rendering of that text:

```
Read the following short-form script in a {{voiceProfile.settings.style}} tone,
{{emotionHints}} energy, at approximately {{paceWPM}} words per minute,
in {{language}}.

[HOOK] {{script.hook}}
[BEAT 1] {{script.beats[0]}}
[BEAT 2] {{script.beats[1]}}
[BEAT 3] {{script.beats[2]}}
[CTA] {{script.cta}}
{{disclaimer_if_any}}
```

If `ssmlAllowed`, emit pauses with `<break time="200ms"/>` between sections.

## Output Schema (from adapter)

```json
{
  "type": "object",
  "required": ["audio"],
  "properties": {
    "audio": {
      "type": "object",
      "required": ["assetId","url","durationMs","format","sampleRate","model"],
      "properties": {
        "assetId": { "type": "string" },
        "url": { "type": "string" },
        "durationMs": { "type": "integer" },
        "format": { "type": "string" },
        "sampleRate": { "type": "integer" },
        "model": { "type": "string" },
        "transcript": { "type": "string" }
      }
    }
  }
}
```

## Example Output

```json
{
  "audio": {
    "assetId": "aa_01H...",
    "url": "https://signed.example/.../voice.mp3",
    "durationMs": 31200,
    "format": "audio/mpeg",
    "sampleRate": 44100,
    "model": "vendor-v:tts-pro",
    "transcript": "Three foods I stopped buying this year. ..."
  }
}
```

## Notes for Implementation

- Run a peak/RMS check on the rendered audio; reject if clipping or near-silence.
- Persist `AudioAsset` with `durationMs`, `transcript`, `sourceVendor`, `sourceModel`.
- If `durationMs` exceeds the script's target, request a faster pace and regenerate once.
- Voice cloning is only enabled where the persona's `VoiceProfile` was created with documented consent or fully fictional source samples.
