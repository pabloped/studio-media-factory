# Spec files for `run-from-spec.sh`

Each `.json` here is a **complete pre-baked video definition** — narration
text + per-shot image prompts + duration + aspect ratio + identity flag.
**No LLM is called.** The operator (you) wrote everything.

Run any of them with:

```bash
./scripts/run-from-spec.sh scripts/specs/<file>.json
```

## Spec schema

```jsonc
{
  "personaHandle": "mara",            // persona handle for voice clone
  "durationTargetSec": 180,           // total — composite trims to audio
  "ideaTitle": "Title for browse UI", // operator-defined; not used in video
  "ideaSummary": "...",               // optional; for browse only
  "ideaThemes": ["tag1", "tag2"],     // optional; for browse only

  "structure": {
    "hook": "First sentence the narrator reads.",
    "beats": [
      "Each beat is one sentence.",
      "Narrator reads them in order, no pause."
    ],
    "cta": "Closing call to action.",

    // Output format
    "aspect": "16:9",          // "9:16" (Shorts) | "16:9" (YouTube) | "1:1"
    "useIdentity": false,      // false = pure SDXL B-roll (no persona face)
                               // true  = InstantID locks persona's face on every shot

    // Optional. Picks a track from your music library, if one is set up
    "musicMood": "modern electronic, upbeat tech",

    // The visual timeline. Sum of durationSec ≈ narration audio length.
    "shots": [
      {
        "order": 0,
        "imagePrompt": "Full SDXL prompt — scene, lighting, framing, style.",
        "durationSec": 8,
        "transitionIn": "cut"   // "cut" (default) | "fade" (needs ffmpeg 4.3 or later)
      },
      // ...
    ]
  }
}
```

## Provided examples

| File | Topic | Aspect | useIdentity | Persona |
|---|---|---|---|---|
| `example-tech-en.json` | Why Rust is taking over backend | 16:9 | false (B-roll only) | mara (voice only) |
| `example-tech-es.json` | TypeScript en 2026: lo bueno y lo malo | 16:9 | false (B-roll only) | mara (voice only) |
| `example-talking-head-es.json` | Persona habla, modo Shorts | 9:16 | true (mara face every shot) | mara |
| `example-full-quality-en.json` | Why Rust is taking over backend, with every quality option on: motion, fades, music, word-by-word captions | 16:9 | false (B-roll only) | mara (voice only) |
| `example-generated-en.json` | Agent observability, 3 minutes. Written by an LLM with the spec generator in [`prompts/`](../../prompts/README.md), not by hand | 16:9 | false (B-roll only) | mara (voice only) |
| `vid-2.json` | A short 18-second test, also from the spec generator | 16:9 | false (B-roll only) | mara (voice only) |

## Tips for writing your own

1. **Narration first**. Write `hook + beats + cta` as if reading them out loud.
   Count words: ~150 words/min. So 180 s ≈ 450 words across hook+beats+cta.

2. **Then shots**. One shot = one image. Sum of `durationSec` ≈ narration length.
   For tech: 6-12 shots over 3 min works (avg 15-30 s each so the eye can read).
   For dynamic content: 15-25 shots over 3 min (faster cuts).

3. **imagePrompt in English** — SDXL responds best to English. Narration stays in
   `language` (Spanish narration is fine).

4. **For tech B-roll**, use `useIdentity: false` and write prompts like:
   - "minimalist illustration of [concept], modern tech aesthetic, dark background, neon accents, 16:9"
   - "code editor screenshot showing [language] code, vscode dark theme, soft focus"
   - "abstract diagram of [system], clean infographic style, monochrome with one accent color"
   - "modern developer setup with multiple monitors showing [thing]"
   - "logos of [company1], [company2], [company3] in a clean grid layout"

5. **For talking-head**, use `useIdentity: true` (default) and prompts like:
   - "modern office, soft natural light, blurred bokeh background"
   - "outdoor cafe, warm golden hour, casual setting"
   - SDXL renders the persona's face into each via InstantID.

6. **Iterate cheap**: comment-out shots with `"_disabled": true` in JSON to skip them
   between iterations (TODO — not implemented; today: edit shots array).
