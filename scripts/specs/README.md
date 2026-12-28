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
  "durationTargetSec": 180,           // target length. The video lasts as long as the narration: see the tips below
  "ideaTitle": "Title for browse UI", // operator-defined; not used in video
  "ideaSummary": "One or two sentences on the idea.", // required; for browse only
  "ideaThemes": ["tag1", "tag2"],     // optional; for browse only

  "structure": {
    "hook": "First sentence the narrator reads.",
    "beats": [
      "Each beat is one sentence.",
      "Narrator reads them in order, no pause."
    ],
    "cta": "Closing call to action.",

    // Output format
    "aspect": "16:9",          // "9:16" (Shorts, default) | "16:9" (YouTube) | "1:1"
    "useIdentity": false,      // false = pure SDXL B-roll (no persona face)
                               // true  = the persona's face on every shot (default)
    "language": "en",          // narration language. Default: the language of the persona's voice

    // Image quality. All optional
    "stylePreference": "clean flat vector illustration", // one visual style for every shot
    "elaborateImagePrompts": true,  // the local LLM expands each imagePrompt. Default false
    "refineImages": true,           // a second pass cleans each image; slower. Default false

    // Captions. "classic" (default) | "tiktok-yellow" | "tiktok-cyan" | "tiktok-green" | "none"
    // The three tiktok styles are word by word and need the whisper service.
    // Without it the app refuses the spec, before anything is generated.
    "captionStyle": "classic",

    // Music. Optional. Picks a track from your music library, if one is set up
    "musicMood": "modern electronic, upbeat tech",
    "musicVolume": 0.15,       // 0 to 1, relative to the voice. Default 0.15

    // The visual timeline. Give each shot the seconds its part of the narration takes.
    "shots": [
      {
        "order": 0,             // starts at 0, no gaps
        "imagePrompt": "Full SDXL prompt — scene, lighting, framing, style.",
        "durationSec": 8,       // 0.5 to 60
        "startsAt": "hook",     // optional: the part of the narration the shot starts with.
                                // "hook" | "beat:1", "beat:2"… | "cta". Give it to every shot or to none
        "motion": "zoom-in",    // "static" (default) | "zoom-in" | "zoom-out" | "pan-left" | "pan-right"
        "transitionIn": "cut"   // "cut" (default) | "fade" (needs ffmpeg 4.3 or later)
      },
      // ...
    ]
  }
}
```

Required: `personaHandle`, `durationTargetSec` (5 to 1800), `ideaTitle`, and `hook`, `beats` and `cta` inside `structure`. Everything else is optional. An unknown field makes the import fail.

The persona named in `personaHandle` must exist and have a voice. The examples use `mara`; create it with `create-persona.sh` or change the handle.

## Provided examples

| File | Topic | Aspect | useIdentity | Persona |
|---|---|---|---|---|
| `example-tech-en.json` | Why Rust is taking over backend | 16:9 | false (B-roll only) | mara (voice only) |
| `example-tech-es.json` | TypeScript en 2026: lo bueno y lo malo | 16:9 | false (B-roll only) | mara (voice only) |
| `example-talking-head-es.json` | Persona habla, modo Shorts | 9:16 | true (mara face every shot) | mara |
| `example-full-quality-en.json` | Why Rust is taking over backend, with every quality option on: motion, fades, music, word-by-word captions | 16:9 | false (B-roll only) | mara (voice only) |
| `example-generated-en.json` | Agent observability, 3 minutes. Written by an LLM with the spec generator in [`prompts/`](../../prompts/README.md), not by hand | 16:9 | false (B-roll only) | mara (voice only) |
| `vid-2.json` | A short test of about 40 seconds, also from the spec generator | 16:9 | false (B-roll only) | mara (voice only) |
| `example-project-intro-en.json` | What this project is, in about 40 seconds and six images, with fades between them | 16:9 | false (B-roll only) | mara (voice only) |

## Tips for writing your own

1. **Narration first**. Write `hook + beats + cta` as if reading them out loud.
   Count words: 130 words a minute, a little over 2 words a second. The pace
   changes from one run to the next: the example voice read 108 words in 49
   seconds in one run (132 words a minute) and 99 words in 40 seconds in the
   next (150). It also depends on the cloned voice. The narration is never
   cut: the video lasts as long as the voice, so more words give a longer
   video. For 180 s write about 390 words across hook+beats+cta.

2. **Then shots**. One shot = one image. The best way to time them is to
   say where in the narration each one starts, with `"startsAt"`: `"hook"`
   for the first shot, then `"beat:2"`, `"beat:4"`, `"cta"` and so on, in
   order. Each shot is then shown when its sentence begins in the recorded
   narration. The cloned voice reads up to a fifth faster or slower from
   one run to the next, and the shots follow it. `durationSec` is still
   required and is then only an estimate. Give `startsAt` to every shot or
   to none; `example-project-intro-en.json` uses it.

   Without `startsAt`, give each shot the seconds its part of the narration
   takes, and leave the last one a few seconds long. The video lasts as
   long as the narration, and the shots are fitted to it:
   - Narration that ends while the last shot is on screen: your durations
     are used as they are, and the last shot is cut short where the voice
     ends. This is the case to aim for: each shot stays with its sentence.
   - Narration longer than the shots: every shot is lengthened in the same
     proportion, so no sentence is lost.
   - Narration so short that the last shot would not appear: every shot is
     shortened in the same proportion, so all of them are shown.
   - Each `"transitionIn": "fade"` takes half a second from the total. Six
     shots that add up to 45 s, with five fades, cover 42.5 s.
   - The app writes `composite: scene durations fitted to the narration`
     in its log when it changes the durations. To time the shots yourself,
     compare the length of the `.wav` in the `voice` folder of the run
     with your durations, and adjust.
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

6. **Iterate cheap**: to skip a shot between iterations, remove it from the
   `shots` array and renumber `order`.
