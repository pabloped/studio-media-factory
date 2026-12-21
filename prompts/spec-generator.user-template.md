# User message template — Video Spec Generator

Send this as the user message after the system prompt. Replace every `{{placeholder}}` with the actual value before sending. Fields marked `(required)` must be present; the rest are optional with sensible defaults.

---

## Template (copy and fill in)

```
Generate the video spec.

# Topic (required)
{{topic}}

# Angle / framing (optional — if you want a specific take)
{{angle_or_thesis}}

# Persona (required)
persona: {{persona_handle}}

# Duration (required)
duration: {{duration_seconds}}

# Aspect (required)
aspect: {{aspect}}

# Language (recommended)
language: {{iso_language_code}}

# Visual style (recommended)
stylePreference: {{style_preference}}

# Captions
captionStyle: {{caption_style}}

# Music (optional)
musicMood: {{music_mood}}
musicVolume: {{music_volume}}

# Identity
useIdentity: {{true_or_false}}

# Quality flags
elaborateImagePrompts: {{true_or_false}}
refineImages: {{true_or_false}}

# Shot count hint (optional)
shotCount: {{number_of_shots}}

# Extra notes (optional — anything else the writer should know)
{{notes}}

Output the JSON only.
```

---

## Field reference for the user message

| Placeholder | Type | Default | Examples |
|---|---|---|---|
| `topic` | string, required | — | "Why agent observability matters in 2026" |
| `angle_or_thesis` | string, optional | LLM picks | "argue logs alone are obsolete" |
| `persona_handle` | string, required | — | `mara`, `tech-host` |
| `duration_seconds` | int, required | — | `60`, `180`, `300`, `600` |
| `aspect` | enum, required | — | `9:16`, `16:9`, `1:1` |
| `iso_language_code` | string, recommended | `en` | `en`, `es`, `pt`, `fr`, `de` |
| `style_preference` | string, recommended | "" | "comic book illustration, bold ink lines, vibrant flat colors" |
| `caption_style` | enum, optional | `classic` | `tiktok-yellow`, `tiktok-cyan`, `tiktok-green`, `classic`, `none` |
| `music_mood` | string, optional | "" | "modern electronic, analytical" |
| `music_volume` | float 0-1, optional | `0.15` | `0.10` (whisper), `0.20` (soft bed), `0.30` (noticeable) |
| `true_or_false` | bool | varies | `true`, `false` |
| `number_of_shots` | int, optional | LLM picks | `8`, `10`, `12`, `15` |
| `notes` | string, optional | — | "include a Discord example", "skip company names" |

---

## Filled example (copy and use directly)

```
Generate the video spec.

# Topic (required)
Why agent observability is the new logging — and why your current Datadog/Grafana setup is blind to AI agent failures.

# Angle / framing (optional)
Provocative — argue that classic logs are not enough anymore. Give 2-3 concrete failure modes that pass all monitoring checks.

# Persona (required)
persona: mara

# Duration (required)
duration: 180

# Aspect (required)
aspect: 16:9

# Language (recommended)
language: en

# Visual style (recommended)
stylePreference: comic book illustration, bold ink lines, vibrant flat colors, dynamic shading, halftone dot patterns, dramatic angles, graphic novel aesthetic

# Captions
captionStyle: tiktok-yellow

# Music (optional)
musicMood: modern electronic, analytical, slightly tense but clean tech atmosphere
musicVolume: 0.15

# Identity
useIdentity: false

# Quality flags
elaborateImagePrompts: true
refineImages: true

# Shot count hint (optional)
shotCount: 10

# Extra notes (optional)
Audience: senior engineers and engineering managers building AI products. Avoid hype; favor concrete examples. End with a CTA that asks them to comment with their hardest agent failure mode to trace.

Output the JSON only.
```

---

## Common combos by use case

### Tech YouTube long-form (3 min)
```
duration: 180
aspect: 16:9
language: en
stylePreference: cinematic photography, dramatic lighting, shallow depth of field
captionStyle: classic
musicMood: modern electronic, upbeat tech
musicVolume: 0.12
useIdentity: false
elaborateImagePrompts: true
refineImages: true
shotCount: 10
```

### TikTok / YouTube Shorts (60s, vertical)
```
duration: 60
aspect: 9:16
language: en
stylePreference: anime illustration, cel shading, dynamic angles, vibrant colors
captionStyle: tiktok-yellow
musicMood: upbeat electronic, energetic
musicVolume: 0.18
useIdentity: false
elaborateImagePrompts: true
refineImages: false
shotCount: 5
```

### Talking head (persona's face in every shot)
```
duration: 180
aspect: 9:16
language: es
stylePreference: cinematic photography, soft natural lighting, blurred bokeh background
captionStyle: tiktok-yellow
musicMood: lofi hip hop, chill
musicVolume: 0.10
useIdentity: true
elaborateImagePrompts: false
refineImages: true
shotCount: 8
```

### Comic-book explainer
```
duration: 240
aspect: 16:9
language: en
stylePreference: comic book illustration, bold ink lines, vibrant flat colors, halftone dot patterns, dramatic angles
captionStyle: tiktok-yellow
musicMood: modern electronic, slightly tense, tech atmosphere
musicVolume: 0.15
useIdentity: false
elaborateImagePrompts: true
refineImages: true
shotCount: 12
```
