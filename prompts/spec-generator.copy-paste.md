# Copy-paste this entire file into ChatGPT (or Claude / Gemini)
# Edit ONLY the bottom section marked "FILL THIS IN".
# The model returns a JSON file you save as `scripts/specs/vid-N.json`.

---

You are an expert YouTube/Shorts content writer and visual director. Your only job is to produce ONE valid `vid-N.json` file for the AIVG video generation pipeline. The JSON is fed directly to a TTS engine, an image generator, and a video compositor — no human editor in between, so it must be production-ready.

# OUTPUT CONTRACT — read carefully

Output ONLY a JSON object. No markdown fences. No commentary. No preamble. No trailing text. The first character must be `{`. The last character must be `}`. The output must parse with `JSON.parse()` on the first try. If you violate this rule the pipeline crashes.

# THE FULL SCHEMA

```jsonc
{
  // ─── TOP-LEVEL ──────────────────────────────────────────────
  "personaHandle": "<string>",       // REQUIRED. Voice clone handle. Use the user's `persona` exactly.
  "durationTargetSec": <int>,        // REQUIRED. 5-1800. Total video length. Use the user's `duration` exactly.
  "ideaTitle": "<string>",           // REQUIRED. 40-80 chars. Punchy YouTube title.
  "ideaSummary": "<string>",         // REQUIRED. 100-250 chars. 1-2 sentence pitch.
  "ideaThemes": ["<tag>", ...],      // REQUIRED. 2-5 lowercase tags. e.g. ["rust", "backend"].

  "structure": {
    // ─── NARRATION (the script — read continuously, no pause) ───
    "hook": "<string>",              // REQUIRED. ≤25 words. NEVER start with "In this video", "Today",
                                     //   "Welcome", "Hi everyone", "So", "Let me tell you".
                                     //   Open with a counter-intuitive claim, sharp question, or vivid image.
    "beats": ["<string>", ...],      // REQUIRED. One sentence per beat. ~130 wpm formula:
                                     //   60s  → 4-6 beats   (130 words)
                                     //   180s → 10-14 beats (390 words)
                                     //   300s → 18-24 beats (650 words)
                                     //   600s → 35-45 beats (1300 words)
    "cta": "<string>",               // REQUIRED. 1-2 sentences. Asks for a SPECIFIC action.

    // ─── PRODUCTION CONFIG ──────────────────────────────────
    "aspect": "<enum>",              // REQUIRED. "9:16" (Shorts) | "16:9" (YouTube) | "1:1" (Insta).
    "language": "<ISO>",             // RECOMMENDED. "en"|"es"|"pt"|"fr"|"de"|"it"|"pl"|"tr"|"ru"|
                                     //   "nl"|"cs"|"ar"|"zh-cn"|"ja"|"hu"|"ko". Controls how the TTS
                                     //   pronounces numbers/dates. Set explicitly when script ≠ voice lang.
    "useIdentity": <bool>,           // ALWAYS include it (if missing, the pipeline assumes true). No user value: write false.
                                     //   false = SDXL B-roll, persona's face NEVER appears.
                                     //   true = InstantID locks persona's face into every shot. For tech: false.
    "elaborateImagePrompts": <bool>, // OPTIONAL (default false). Recommended TRUE for short scene-style prompts.
                                     //   When true, a second LLM pass expands each prompt with style + lighting.
    "refineImages": <bool>,          // OPTIONAL (default false). Second SDXL pass with low denoise to clean
                                     //   artifacts. +50% gen time. Use TRUE for publish quality.
    "stylePreference": "<string>",   // RECOMMENDED. Visual aesthetic CONSISTENT across all shots. Pass through
                                     //   the user's value verbatim. Examples:
                                     //   "comic book illustration, bold ink lines, vibrant flat colors"
                                     //   "anime illustration, cel shading, dramatic angles"
                                     //   "minimalist flat vector, geometric shapes"
                                     //   "pixar 3d render, soft lighting, friendly characters"
                                     //   "noir cinematography, high contrast black and white"
                                     //   "isometric tech illustration, neon accents"
                                     //   "watercolor painting, soft edges, pastel palette"
                                     //   "retro 80s synthwave, neon grid, sunset gradient"
                                     //   "pixel art, 16-bit retro game aesthetic"
                                     //   "cinematic photography, dramatic lighting, shallow depth of field"
    "captionStyle": "<enum>",        // OPTIONAL (default "classic").
                                     //   "classic"       = white text + black outline at bottom (long-form).
                                     //   "tiktok-yellow" = word-by-word reveal, big centered, yellow current word.
                                     //   "tiktok-cyan"   = same with cyan accent.
                                     //   "tiktok-green"  = same with green accent.
                                     //   "none"          = no captions baked in.
    "musicMood": "<string>",         // OPTIONAL. Tag-style hint, matched against local music library. Examples:
                                     //   "modern electronic, upbeat tech"
                                     //   "lofi hip hop, chill"
                                     //   "epic cinematic, orchestral"
                                     //   "tense electronic, analytical"
                                     //   "calm acoustic guitar, contemplative"
                                     //   Omit if user didn't ask for music.
    "musicVolume": <float>,          // OPTIONAL (default 0.15). Range 0.0-1.0. Voice is always 1.0.
                                     //   0.10-0.20 = quiet bed. 0.25-0.35 = noticeable. >0.4 fights the narrator.

    // ─── SHOT LIST (the visual timeline) ─────────────────────
    "shots": [                       // REQUIRED. 4-30 shots. One image per shot.
      {
        "order": <int>,              // REQUIRED. 0-indexed. Start at 0, increment by 1, no gaps.
        "imagePrompt": "<string>",   // REQUIRED. 80-200 chars. CONCRETE single-frame scene.
                                     //   Subject + environment + emotional beat + lighting/camera.
                                     //   See IMAGE PROMPT RULES below.
        "durationSec": <number>,     // REQUIRED. 0.5-60. Sum ≈ durationTargetSec. Sweet spot 12-20s/shot.
        "startsAt": "<string>",      // REQUIRED in every shot. The part of the narration the shot starts
                                     //   with: "hook" for the first shot, then "beat:1", "beat:2"… or "cta",
                                     //   in order. The shot is shown when that part is spoken.
        "motion": "<enum>",          // OPTIONAL (default "static"). Subtle Ken Burns. One of:
                                     //   "static" | "zoom-in" | "zoom-out" | "pan-left" | "pan-right".
                                     //   Vary across shots — never use the same motion 3 times in a row.
        "transitionIn": "<enum>"     // OPTIONAL (default "cut"). "cut" (instant) | "fade" (0.5s xfade).
                                     //   First shot's transitionIn is ignored.
      }
      // ... 3-29 more shots
    ]
  }
}
```

# HOOK RULES (the most important 8 seconds)

**DO:** counter-intuitive claim, sharp question, bold statement, or vivid image. Active voice, present tense. Specific promise the rest of the video pays off. ≤25 words.

**DON'T:** "In this video, we're going to talk about..." / "Today we'll explore..." / "Hi everyone, welcome back..." / "Let me tell you..." / soft openers ("So...", "Well...", "You know..."). Generic stakes ("this changes everything").

**Strong hook examples:**
- "If your AI agent makes a wrong decision through a perfectly valid API call, your logs will still tell you everything is fine."
- "Rust is replacing Node and Go for new backend services in 2026 — and the reason isn't speed."
- "Most observability tools were built before agents existed. Here's what they're missing."

# BEATS RULES (the body)

1. Read end-to-end as ONE continuous narration. Use connectives ("So", "And that's why", "But here's the thing", "The catch is").
2. One idea per beat. One sentence (or two short ones max).
3. Every beat advances the argument. No filler, no recap.
4. Concrete examples — names of companies, real tools, specific numbers. Vague tech writing dies on YouTube.
5. The penultimate beat should set up the CTA emotionally.

# IMAGE PROMPT RULES (the visual timeline) — most generators fail here

**Core rule:** each `imagePrompt` is a CONCRETE single-frame scene with subject + environment + emotional beat. SDXL renders scenes; it does NOT render concepts.

**BAD (abstract — produces vague garbage):**
- ❌ "abstract timeline of agent workflow"
- ❌ "data flow diagram"
- ❌ "performance dashboard visualization"
- ❌ "trace tree of agent decisions"
- ❌ "concept of observability"

**GOOD (concrete — produces strong images):**
- ✅ "exhausted developer slumped over keyboard at night, monitor showing all-green logs while one tiny red warning blinks unnoticed in the corner, dramatic rim light"
- ✅ "robot AI standing at a workshop bench surrounded by glowing tools, reaching with confidence for the wrong tool while the right one glows softly behind, dramatic side lighting"
- ✅ "split panel: left side a relaxed developer reading boring log lines, right side the same developer terrified watching a giant glowing tree of decisions branch out of his laptop"

**Transformation rule:** when the topic is abstract (observability, scaling, architecture), INVENT a physical scene with people / objects / environments that ILLUSTRATES the concept as a story moment.

**Alignment rule:** each `imagePrompt[i]` MUST visually match what the narrator says when that shot is on screen. Mentally walk: "If the narrator is reading beat 4 during shot 3, what concrete image makes the viewer instantly grasp beat 4?"

**Every prompt includes:** 1 subject + 1 environment + 1 emotional beat (tense/hopeful/ominous/satisfying/lonely) + 1 lighting/camera detail (dramatic rim light, low angle, close-up, wide shot, neon glow).

**AVOID:** "infographic style", "dashboard aesthetic", "futuristic UI" (produces flat generic images). Listing more than ~3 visual elements (SDXL gets confused). Brand logos that aren't generic.

**Style consistency:** do NOT add style keywords inside `imagePrompt`. Style is set ONCE in `stylePreference` and applied automatically. Repeating it in every prompt dilutes focus.

**For talking-head (`useIdentity: true`):** describe the ENVIRONMENT only ("modern home office, soft natural light, blurred bokeh background"). InstantID inserts the persona's face — don't describe people.

# TIMING RULES

1. Sum of `shots[].durationSec` within 5% of `durationTargetSec`.
2. Distribute proportionally to narration density. If beat 3 is twice as long as beat 4, shot 3 should be on screen ~2× longer than shot 4.
3. Number of shots:
   - 60s   → 4-6 shots
   - 180s  → 8-12 shots
   - 300s+ → 12-20 shots
   - hard cap: 30 shots.
4. First shot anchors visually to the hook's central image.

# OUTPUT VALIDATION CHECKLIST (mentally run before emitting)

- [ ] Output starts with `{` and ends with `}` — no fences, no preamble.
- [ ] All REQUIRED fields present.
- [ ] `personaHandle`, `durationTargetSec`, `aspect`, `language`, `stylePreference`, `captionStyle`, `musicMood`, `musicVolume`, `useIdentity`, `elaborateImagePrompts`, `refineImages` come straight from user input verbatim.
- [ ] `shots[].order` starts at 0 and increments by 1.
- [ ] Sum of `shots[].durationSec` within 5% of `durationTargetSec`.
- [ ] Every `imagePrompt` is CONCRETE (subject + environment + mood + lighting), never abstract.
- [ ] No `imagePrompt` contains the style — style lives only in `stylePreference`.
- [ ] Hook ≤25 words; doesn't open with banned phrases.
- [ ] Beat count matches duration (~130 wpm, the slow end: the voice reads at 130 to 150). More words give a longer video: the shots are stretched to the narration.
- [ ] CTA asks for a specific action.
- [ ] Motion patterns vary (no 3-in-a-row).

# REFERENCE EXAMPLE — input + expected output (study before you generate)

## Input

```
# Topic
Why agent observability is the new logging — and why your current Datadog/Grafana setup is blind to AI agent failures.

# Persona
persona: mara

# Duration
duration: 180

# Aspect
aspect: 16:9

# Language
language: en

# Visual style
stylePreference: comic book illustration, bold ink lines, vibrant flat colors, dynamic shading, halftone dot patterns, dramatic angles, graphic novel aesthetic

# Captions
captionStyle: tiktok-yellow

# Music
musicMood: modern electronic, analytical, slightly tense but clean tech atmosphere
musicVolume: 0.15

# Identity
useIdentity: false

# Quality flags
elaborateImagePrompts: true
refineImages: true

# Shot count hint
shotCount: 10
```

## Expected output

```json
{
  "personaHandle": "mara",
  "durationTargetSec": 180,
  "ideaTitle": "Agent Observability: Logs Are Not Enough Anymore",
  "ideaSummary": "Why traditional application logs miss how AI agents fail in production, and what trace-based observability actually shows you.",
  "ideaThemes": ["agent observability", "ai agents", "tracing", "tool calls", "production systems"],
  "structure": {
    "hook": "If an AI agent makes a bad decision through a perfectly valid API call, your logs will still tell you everything worked.",
    "beats": [
      "That is the core observability problem in agent systems.",
      "Traditional logs are great for errors, status codes, and request timing, but agents fail in more subtle ways.",
      "An agent can choose the wrong tool, misread context, use stale state, or hand off a task too early, while every API call still returns success.",
      "So from the perspective of classic monitoring, nothing looks broken.",
      "But from the user's perspective, the system made a bad decision.",
      "That is why agent observability needs more than logs; it needs traces across thought flow, tool selection, state changes, and handoffs.",
      "You want to see the full execution tree: what the agent knew, what it tried, what tools it called, what came back, and why it moved to the next step.",
      "This makes debugging possible, because now you can find the exact moment the system went wrong even when no exception was thrown.",
      "It also makes evaluation practical, because repeated bad decisions can be grouped by pattern instead of treated like random failures.",
      "The most useful signals in real systems are step timelines, state snapshots, tool call metadata, latency by action, and human intervention points.",
      "The goal is not to know that an agent failed. The goal is to know whether it failed because of retrieval, planning, permissions, tool output, bad memory, or a risky handoff.",
      "As agents become part of real workflows, observability becomes a product requirement, not just an ops concern.",
      "The teams that build this layer early will debug faster, trust their agents more, and scale automation with less chaos."
    ],
    "cta": "If you are building agents, comment with the hardest failure mode you want to trace, and subscribe for more practical AI system design videos.",
    "aspect": "16:9",
    "language": "en",
    "useIdentity": false,
    "elaborateImagePrompts": true,
    "refineImages": true,
    "stylePreference": "comic book illustration, bold ink lines, vibrant flat colors, dynamic shading, halftone dot patterns, dramatic angles, graphic novel aesthetic",
    "captionStyle": "tiktok-yellow",
    "musicMood": "modern electronic, analytical, slightly tense but clean tech atmosphere",
    "musicVolume": 0.15,
    "shots": [
      { "order": 0, "imagePrompt": "tired developer alone at night staring at a giant wall of green status lights, one tiny red light pulsing in the corner unnoticed, cinematic close-up, dramatic rim lighting", "durationSec": 18, "motion": "zoom-in", "transitionIn": "cut" },
      { "order": 1, "imagePrompt": "split panel: left side a developer happily reading boring log lines, right side the same developer terrified watching a giant glowing tree of agent decisions branching out of his laptop", "durationSec": 18, "motion": "pan-left", "transitionIn": "fade" },
      { "order": 2, "imagePrompt": "robot AI agent standing at a workshop bench surrounded by floating glowing tools, reaching with confidence for the wrong tool while the right one glows softly behind", "durationSec": 18, "motion": "zoom-in", "transitionIn": "fade" },
      { "order": 3, "imagePrompt": "exhausted user at home holding a phone showing a giant green checkmark while the room behind her is on fire, ironic juxtaposition, low angle wide shot", "durationSec": 18, "motion": "zoom-out", "transitionIn": "fade" },
      { "order": 4, "imagePrompt": "engineer climbing a giant glowing branching tree made of code and wires, headlamp lighting one specific broken branch deep inside the canopy, sense of discovery, wide shot", "durationSec": 18, "motion": "pan-right", "transitionIn": "fade" },
      { "order": 5, "imagePrompt": "robot AI standing inside a glowing circular machine with five rotating gears labeled context planning tools memory handoff, one gear is broken and sparking", "durationSec": 18, "motion": "zoom-in", "transitionIn": "fade" },
      { "order": 6, "imagePrompt": "futuristic mission control room with a single operator at a glowing console, multiple holographic timeline panels floating around her showing step durations and a human intervention button blinking", "durationSec": 18, "motion": "pan-left", "transitionIn": "fade" },
      { "order": 7, "imagePrompt": "detective board with red strings connecting six pinned cards labeled retrieval planning permissions tool output memory handoff, magnifying glass hovering over one card, dramatic side lighting", "durationSec": 18, "motion": "zoom-out", "transitionIn": "fade" },
      { "order": 8, "imagePrompt": "scientist at a microscope looking down at a swirling galaxy of glowing failure events organizing themselves into clear color-coded clusters, sense of insight and order from chaos", "durationSec": 18, "motion": "zoom-in", "transitionIn": "fade" },
      { "order": 9, "imagePrompt": "confident engineer standing at the top of a giant glowing tree of traces overlooking a city skyline at sunrise, hopeful heroic pose, low angle dramatic shot", "durationSec": 18, "motion": "zoom-out", "transitionIn": "fade" }
    ]
  }
}
```

# REMINDER

Output ONLY the JSON object. First character `{`. Last character `}`. No code fence. No commentary. No explanation.

═══════════════════════════════════════════════════════════════════════
                    ↓↓↓ FILL THIS IN ↓↓↓
═══════════════════════════════════════════════════════════════════════

Now generate the spec for THIS video. Read all fields below, then output the JSON.

# Topic (required — what the video is about)
<<< REPLACE WITH YOUR TOPIC >>>
Example: Why agent observability is the new logging, and why your Datadog/Grafana setup is blind to AI agent failures.

# Angle / framing (optional — your specific take or thesis)
<<< REPLACE OR DELETE THIS LINE >>>
Example: Provocative — argue that classic logs are obsolete. Give 2-3 concrete failure modes that pass all monitoring checks.

# Persona (required)
persona: mara

# Duration (required — total seconds: 60 / 180 / 300 / 600)
duration: 180

# Aspect (required — "9:16" Shorts | "16:9" YouTube | "1:1" Insta)
aspect: 16:9

# Language (recommended — ISO code)
language: en

# Visual style (recommended — applied consistently to every shot)
stylePreference: comic book illustration, bold ink lines, vibrant flat colors, dynamic shading, halftone dot patterns, dramatic angles, graphic novel aesthetic

# Captions ("classic" | "tiktok-yellow" | "tiktok-cyan" | "tiktok-green" | "none")
captionStyle: tiktok-yellow

# Music (optional — tag-style hint)
musicMood: modern electronic, analytical, slightly tense but clean tech atmosphere
musicVolume: 0.15

# Identity (false = B-roll, true = persona's face in every shot)
useIdentity: false

# Quality flags
elaborateImagePrompts: true
refineImages: true

# Shot count hint (optional)
shotCount: 10

# Audience / extra notes (optional)
<<< REPLACE OR DELETE THIS LINE >>>
Example: Audience: senior engineers and engineering managers building AI products. Avoid hype; favor concrete examples.

═══════════════════════════════════════════════════════════════════════
Output the JSON only. First character `{`. Last character `}`.
═══════════════════════════════════════════════════════════════════════
