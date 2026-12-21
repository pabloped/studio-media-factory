# Examples — Video Spec Generator

Three full input → output pairs the LLM should learn from. Use these as few-shot examples in the same conversation, or include them inline in the system prompt for stricter alignment.

---

## Example 1 — Tech YouTube long-form (180 s, comic style)

### Input (user message)

```
Generate the video spec.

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

Output the JSON only.
```

### Output (the spec)

```json
{
  "personaHandle": "mara",
  "durationTargetSec": 180,
  "ideaTitle": "Agent Observability: Logs Are Not Enough Anymore",
  "ideaSummary": "This video explains why traditional application logs are not enough to understand how AI agents actually behave in production. It shows how traces, state transitions, tool calls, decisions, and handoffs create a new observability layer for agentic systems.",
  "ideaThemes": ["agent observability", "ai agents", "tracing", "tool calls", "production systems"],
  "structure": {
    "hook": "If an AI agent makes a bad decision through a perfectly valid API call, your logs may still tell you that everything worked.",
    "beats": [
      "That is the core observability problem in agent systems.",
      "Traditional logs are great for errors, status codes, and request timing, but agents fail in more subtle ways.",
      "An agent can choose the wrong tool, misread context, use stale state, or hand off a task too early, while every API call still returns success.",
      "So from the perspective of classic monitoring, nothing looks broken.",
      "But from the user's perspective, the system made a bad decision.",
      "That is why agent observability needs more than logs; it needs traces across thought flow, tool selection, state changes, and handoffs.",
      "You want to see the full execution tree: what the agent knew, what it tried, what tools it called, what came back, and why it moved to the next step.",
      "This makes debugging possible, because now you can find the exact moment the system went wrong even if no exception was thrown.",
      "It also makes evaluation more practical, because repeated bad decisions can be grouped by pattern instead of treated like random failures.",
      "In real systems, the most useful observability signals are step timelines, state snapshots, tool call metadata, latency by action, and human intervention points.",
      "The goal is not just to know that an agent failed.",
      "The goal is to know whether it failed because of retrieval, planning, permissions, tool output, bad memory, or a risky handoff.",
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
      {
        "order": 0,
        "imagePrompt": "tired developer alone at night staring at a giant wall of green status lights, one tiny red light pulsing in the corner unnoticed, cinematic close-up, dramatic rim lighting",
        "durationSec": 18,
        "motion": "zoom-in",
        "transitionIn": "cut"
      },
      {
        "order": 1,
        "imagePrompt": "split panel: left side a developer happily reading boring log lines, right side the same developer terrified watching a giant glowing tree of agent decisions branching out of his laptop",
        "durationSec": 18,
        "motion": "pan-left",
        "transitionIn": "fade"
      },
      {
        "order": 2,
        "imagePrompt": "robot AI agent standing at a workshop bench surrounded by floating glowing tools, reaching with confidence for the wrong tool while the right one glows softly behind",
        "durationSec": 18,
        "motion": "zoom-in",
        "transitionIn": "fade"
      },
      {
        "order": 3,
        "imagePrompt": "exhausted user at home holding a phone showing a giant green checkmark while the room behind her is on fire, ironic juxtaposition, low angle wide shot",
        "durationSec": 18,
        "motion": "zoom-out",
        "transitionIn": "fade"
      },
      {
        "order": 4,
        "imagePrompt": "engineer climbing a giant glowing branching tree made of code and wires, headlamp lighting one specific broken branch deep inside the canopy, sense of discovery, wide shot",
        "durationSec": 18,
        "motion": "pan-right",
        "transitionIn": "fade"
      },
      {
        "order": 5,
        "imagePrompt": "robot AI standing inside a glowing circular machine with five rotating gears labeled context planning tools memory handoff, one gear is broken and sparking",
        "durationSec": 18,
        "motion": "zoom-in",
        "transitionIn": "fade"
      },
      {
        "order": 6,
        "imagePrompt": "futuristic mission control room with a single operator at a glowing console, multiple holographic timeline panels floating around her showing step durations and a human intervention button blinking",
        "durationSec": 18,
        "motion": "pan-left",
        "transitionIn": "fade"
      },
      {
        "order": 7,
        "imagePrompt": "detective board with red strings connecting six pinned cards labeled retrieval planning permissions tool output memory handoff, magnifying glass hovering over one card, dramatic side lighting",
        "durationSec": 18,
        "motion": "zoom-out",
        "transitionIn": "fade"
      },
      {
        "order": 8,
        "imagePrompt": "scientist at a microscope looking down at a swirling galaxy of glowing failure events that are organizing themselves into clear color-coded clusters, sense of insight and order from chaos",
        "durationSec": 18,
        "motion": "zoom-in",
        "transitionIn": "fade"
      },
      {
        "order": 9,
        "imagePrompt": "confident engineer standing at the top of a giant glowing tree of traces overlooking a city skyline at sunrise, hopeful heroic pose, low angle dramatic shot",
        "durationSec": 18,
        "motion": "zoom-out",
        "transitionIn": "fade"
      }
    ]
  }
}
```

---

## Example 2 — Spanish Shorts (60 s, anime style, vertical)

### Input

```
Generate the video spec.

# Topic
Por qué TypeScript no te salva si no entendés tipos genéricos

# Persona
persona: mara

# Duration
duration: 60

# Aspect
aspect: 9:16

# Language
language: es

# Visual style
stylePreference: anime illustration, cel shading, dynamic angles, vibrant saturated colors

# Captions
captionStyle: tiktok-yellow

# Music
musicMood: upbeat electronic, energetic, modern lofi
musicVolume: 0.18

# Identity
useIdentity: false

# Quality flags
elaborateImagePrompts: true
refineImages: false

# Shot count hint
shotCount: 5

Output the JSON only.
```

### Output

```json
{
  "personaHandle": "mara",
  "durationTargetSec": 60,
  "ideaTitle": "TypeScript no te salva sin genéricos",
  "ideaSummary": "TypeScript se vende como 'JavaScript con tipos', pero sin entender genéricos seguís escribiendo código tan frágil como antes. Este short muestra el momento en el que un dev se da cuenta.",
  "ideaThemes": ["typescript", "generics", "developer experience", "type safety"],
  "structure": {
    "hook": "Pusiste TypeScript en tu proyecto y los bugs siguen apareciendo en producción.",
    "beats": [
      "El problema no es TypeScript, es que estás usándolo como si fuera JavaScript con anotaciones.",
      "Sin genéricos, cada función es una caja cerrada que solo funciona para un tipo de dato.",
      "Con genéricos, una sola función protege todos los tipos que pasen por ella, y el compilador caza los errores antes de que lleguen al usuario."
    ],
    "cta": "Si seguís escribiendo any en tu código, comentá por qué y te muestro cómo refactorizarlo.",
    "aspect": "9:16",
    "language": "es",
    "useIdentity": false,
    "elaborateImagePrompts": true,
    "refineImages": false,
    "stylePreference": "anime illustration, cel shading, dynamic angles, vibrant saturated colors",
    "captionStyle": "tiktok-yellow",
    "musicMood": "upbeat electronic, energetic, modern lofi",
    "musicVolume": 0.18,
    "shots": [
      {
        "order": 0,
        "imagePrompt": "young developer at her laptop late at night, surrounded by red error notifications floating in the air, frustrated expression, dramatic vertical framing",
        "durationSec": 12,
        "motion": "zoom-in",
        "transitionIn": "cut"
      },
      {
        "order": 1,
        "imagePrompt": "the same developer staring at a typescript file where every variable is labeled 'any' in glowing red, ironic tone, close-up over-the-shoulder shot",
        "durationSec": 12,
        "motion": "pan-left",
        "transitionIn": "fade"
      },
      {
        "order": 2,
        "imagePrompt": "magical sealed wooden box that only accepts one specific colored crystal, other crystals bouncing off, dramatic side lighting, vertical composition",
        "durationSec": 12,
        "motion": "zoom-out",
        "transitionIn": "fade"
      },
      {
        "order": 3,
        "imagePrompt": "the same character now confidently waving a glowing wand that transforms into a flexible shape accepting many different crystals, triumphant pose, vertical hero shot",
        "durationSec": 12,
        "motion": "zoom-in",
        "transitionIn": "fade"
      },
      {
        "order": 4,
        "imagePrompt": "developer pointing at the camera with a confident grin, cherry blossoms falling, vibrant pink sky background, anime hero closing shot, vertical composition",
        "durationSec": 12,
        "motion": "zoom-out",
        "transitionIn": "fade"
      }
    ]
  }
}
```

---

## Example 3 — Talking-head (persona face in every shot)

### Input

```
Generate the video spec.

# Topic
Por qué dejé de usar Notion y volví a Markdown plano

# Persona
persona: mara

# Duration
duration: 120

# Aspect
aspect: 9:16

# Language
language: es

# Visual style
stylePreference: cinematic photography, soft natural lighting, blurred bokeh background, warm color grade

# Captions
captionStyle: tiktok-yellow

# Music
musicMood: lofi hip hop, chill, contemplative
musicVolume: 0.10

# Identity
useIdentity: true

# Quality flags
elaborateImagePrompts: false
refineImages: true

# Shot count hint
shotCount: 6

Output the JSON only.
```

### Output

```json
{
  "personaHandle": "mara",
  "durationTargetSec": 120,
  "ideaTitle": "Por qué volví de Notion a Markdown plano",
  "ideaSummary": "Después de tres años usando Notion como cerebro externo, terminé con cinco workspaces caóticos y una factura de 16 dólares por mes. Volví a Markdown plano y mi productividad mejoró.",
  "ideaThemes": ["productividad", "notion", "markdown", "minimalismo digital"],
  "structure": {
    "hook": "Pasé tres años organizando mi vida en Notion y al final lo borré entero.",
    "beats": [
      "El problema no es Notion, es que te invita a sobre-organizar todo lo que tocás.",
      "Empecé con un workspace simple y terminé con cinco workspaces, treinta databases y una factura mensual que me hacía sentir productivo sin serlo.",
      "Volví a una carpeta con archivos markdown sincronizada por iCloud, y de repente todo el sistema cabe en una pantalla.",
      "Lo que perdí: vistas relacionales, filtros, embeds bonitos.",
      "Lo que gané: velocidad, búsqueda instantánea, control total sobre mis datos, y cero tentación de pasar el sábado reorganizando bases."
    ],
    "cta": "Si Notion te está absorbiendo más tiempo del que te ahorra, contame en los comentarios qué herramienta usás y te respondo con qué probaría yo.",
    "aspect": "9:16",
    "language": "es",
    "useIdentity": true,
    "elaborateImagePrompts": false,
    "refineImages": true,
    "stylePreference": "cinematic photography, soft natural lighting, blurred bokeh background, warm color grade",
    "captionStyle": "tiktok-yellow",
    "musicMood": "lofi hip hop, chill, contemplative",
    "musicVolume": 0.10,
    "shots": [
      {
        "order": 0,
        "imagePrompt": "modern home office, warm desk lamp, laptop closed on a clean wooden desk, end of the day mood",
        "durationSec": 20,
        "motion": "zoom-in",
        "transitionIn": "cut"
      },
      {
        "order": 1,
        "imagePrompt": "cozy cafe with a notebook and a cup of coffee on the table, warm golden hour light through the window, contemplative atmosphere",
        "durationSec": 20,
        "motion": "pan-left",
        "transitionIn": "fade"
      },
      {
        "order": 2,
        "imagePrompt": "bookshelf in soft natural light, plants and stacked notebooks, peaceful study corner",
        "durationSec": 20,
        "motion": "zoom-out",
        "transitionIn": "fade"
      },
      {
        "order": 3,
        "imagePrompt": "minimalist desk with a single open notebook and a fountain pen, late afternoon sunlight casting long shadows",
        "durationSec": 20,
        "motion": "pan-right",
        "transitionIn": "fade"
      },
      {
        "order": 4,
        "imagePrompt": "outdoor balcony at sunset, laptop on a small table, plants and city skyline blurred in the background",
        "durationSec": 20,
        "motion": "zoom-in",
        "transitionIn": "fade"
      },
      {
        "order": 5,
        "imagePrompt": "warm reading nook with a single armchair and soft lamp, intimate quiet moment, end-of-evening atmosphere",
        "durationSec": 20,
        "motion": "zoom-out",
        "transitionIn": "fade"
      }
    ]
  }
}
```

> Note: when `useIdentity: true`, the per-shot `imagePrompt` should describe the **environment** the persona will be in, not the persona itself — InstantID inserts the persona's face into every shot from their reference photos. Keep prompts about lighting, mood, and setting.
