# Prompts — how to use the spec generator with Claude / GPT / Gemini

This folder contains the prompts that turn a topic into a full `vid-N.json` spec. The spec is everything the local pipeline needs — narration, shots, style, music, captions, language. No human editing needed (though you can edit the JSON before running it).

## Files

| File | Purpose |
|---|---|
| [spec-generator.system.md](spec-generator.system.md) | The system prompt. Defines the contract and the schema. Goes into `system` (Anthropic / Gemini) or `messages[0].content` with `role: "system"` (OpenAI). |
| [spec-generator.user-template.md](spec-generator.user-template.md) | The user message template. Fill in topic + persona + duration + style and send. |
| [spec-generator.examples.md](spec-generator.examples.md) | Three full input → output examples. Include them as few-shot context for stricter alignment. |
| [spec-generator.copy-paste.md](spec-generator.copy-paste.md) | The system prompt and the user template in one file, for pasting into a chat. Edit only the bottom section and send it. |

Model names and costs in this file are examples from when it was written. Use the current models of each provider.

Save your own specs under a new name, such as `scripts/specs/my-video.json`. `vid-2.json` and the `example-*.json` files ship with the repository.

## Three ways to use them

### Option 1 — Paste in claude.ai / chat.openai.com / gemini.google.com (zero-code, fastest)

The shortest path is one file: paste [spec-generator.copy-paste.md](spec-generator.copy-paste.md) with its bottom section filled in, then go to step 4. With the separate files:

1. Open a new chat with Claude Sonnet 4.6, GPT-5/4o, or Gemini 2.5 Pro.
2. Copy the entire content of [spec-generator.system.md](spec-generator.system.md) and paste it as your first message.
3. Copy the template from [spec-generator.user-template.md](spec-generator.user-template.md), fill in your topic / persona / duration / style, and send it.
4. The model returns a JSON object. Save it to `scripts/specs/vid-N.json`.
5. Run `./scripts/run-from-spec.sh scripts/specs/vid-N.json`.

For higher consistency, paste the contents of [spec-generator.examples.md](spec-generator.examples.md) **between** the system prompt and your user request as additional context.

### Option 2 — Direct API call (cURL one-liners)

#### Anthropic (Claude Sonnet 4.6 — recommended for scripts)

```bash
SYSTEM=$(cat prompts/spec-generator.system.md)
USER=$(cat <<'EOF'
Generate the video spec.

# Topic
Why agent observability is the new logging — and why your current Datadog setup is blind.

# Persona
persona: mara

# Duration
duration: 180

# Aspect
aspect: 16:9

# Language
language: en

# Visual style
stylePreference: comic book illustration, bold ink lines, vibrant flat colors

# Captions
captionStyle: tiktok-yellow

# Music
musicMood: modern electronic, analytical
musicVolume: 0.15

# Identity
useIdentity: false

# Quality flags
elaborateImagePrompts: true
refineImages: true

# Shot count hint
shotCount: 10

Output the JSON only.
EOF
)

curl https://api.anthropic.com/v1/messages \
  -H "x-api-key: $ANTHROPIC_API_KEY" \
  -H "anthropic-version: 2023-06-01" \
  -H "content-type: application/json" \
  -d "$(jq -n \
    --arg sys "$SYSTEM" \
    --arg user "$USER" \
    '{
      model: "claude-sonnet-4-6",
      max_tokens: 8192,
      system: $sys,
      messages: [{role: "user", content: $user}]
    }')" \
  | jq -r '.content[0].text' \
  > scripts/specs/my-video.json
```

#### OpenAI (GPT-5 / GPT-4o)

For this example and the Gemini one, first fill in [spec-generator.user-template.md](spec-generator.user-template.md) and save the result as `prompts/my-request.txt`.

```bash
SYSTEM=$(cat prompts/spec-generator.system.md)
USER=$(cat prompts/my-request.txt)

curl https://api.openai.com/v1/chat/completions \
  -H "Authorization: Bearer $OPENAI_API_KEY" \
  -H "content-type: application/json" \
  -d "$(jq -n \
    --arg sys "$SYSTEM" \
    --arg user "$USER" \
    '{
      model: "gpt-4o",
      response_format: {type: "json_object"},
      messages: [
        {role: "system", content: $sys},
        {role: "user", content: $user}
      ]
    }')" \
  | jq -r '.choices[0].message.content' \
  > scripts/specs/my-video.json
```

> OpenAI's `response_format: {type: "json_object"}` guarantees valid JSON output.

#### Google (Gemini 2.5 Pro)

```bash
SYSTEM=$(cat prompts/spec-generator.system.md)
USER=$(cat prompts/my-request.txt)

curl "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent?key=$GEMINI_API_KEY" \
  -H "content-type: application/json" \
  -d "$(jq -n \
    --arg sys "$SYSTEM" \
    --arg user "$USER" \
    '{
      systemInstruction: {parts: [{text: $sys}]},
      contents: [{role: "user", parts: [{text: $user}]}],
      generationConfig: {responseMimeType: "application/json"}
    }')" \
  | jq -r '.candidates[0].content.parts[0].text' \
  > scripts/specs/my-video.json
```

### Option 3 — Native integration (when implemented in this repo)

When the cloud LLM providers land in `packages/providers/src/` (planned), the API will expose:

```bash
POST /scripts/generate-spec
{
  "topic": "...",
  "persona": "mara",
  "duration": 180,
  "aspect": "16:9",
  "language": "en",
  "stylePreference": "...",
  "captionStyle": "tiktok-yellow",
  "musicMood": "...",
  "musicVolume": 0.15,
  "useIdentity": false,
  "elaborateImagePrompts": true,
  "refineImages": true,
  "shotCount": 10
}
```

…and a wrapper:

```bash
./scripts/generate-spec.sh \
  --topic "Why agent observability matters" \
  --persona mara \
  --duration 180 \
  --aspect 16:9 \
  --style "comic book illustration, bold ink lines" \
  --captions tiktok-yellow \
  > scripts/specs/my-video.json
```

The provider used is selected by env var: `LLM_PROVIDER_FOR_script=anthropic-sonnet-4-6`.

## Which model to use

| Model | Strength | Cost/spec | When |
|---|---|---|---|
| **Claude Sonnet 4.6** | Best at instruction-following, hooks, tonal control | ~$0.05 | **Default. Best output for scripts.** |
| GPT-4o | Solid all-rounder, fastest of the top tier | ~$0.04 | When you already have OpenAI billing set up. |
| Gemini 2.5 Pro | Cheapest top-tier, huge context | ~$0.025 | High-volume, when cost matters. |
| Claude Haiku 4.5 | Fast, cheap, handles the schema OK | ~$0.015 | Iterating quickly on topic ideas. |
| Gemini 2.5 Flash | Cheapest viable option | ~$0.005 | Bulk generation. Quality OK but hooks weaker. |
| Llama 3.x local | Free | $0 | Avoid for scripts — hooks come out generic. OK for image prompt expansion only. |
| GPT-4o-mini | Cheap general-purpose | ~$0.003 | Bulk generation, basic topics. |

For your first video and any "publish-quality" run: **Claude Sonnet 4.6**. For 10+ topics in a single batch where you'll cherry-pick: **Gemini 2.5 Pro** or **Claude Haiku 4.5**.

## Validating the generated JSON

Before running the spec through the pipeline, sanity-check it:

```bash
# Valid JSON?
jq . scripts/specs/my-video.json > /dev/null && echo "✓ valid JSON"

# Sum of shot durations close to target?
jq '.structure.shots | map(.durationSec) | add' scripts/specs/my-video.json
jq '.durationTargetSec' scripts/specs/my-video.json

# Word count of narration matches duration?
jq -r '.structure | [.hook, (.beats | join(" ")), .cta] | join(" ")' scripts/specs/my-video.json | wc -w
# Should be roughly: durationTargetSec / 60 * 150
```

If the JSON fails to parse, re-run the LLM with the same input — usually it's a stray trailing token, and a retry fixes it. If it fails twice, paste the failing output back into the chat and ask the model to "fix the JSON, output only the corrected JSON". Don't manually patch — re-generation is cheaper than debugging malformed JSON.

## Editing the spec by hand

The generated spec is plain JSON — open it in your editor and tweak whatever you want before running:

- Sharpen the **hook** if it sounds soft.
- Replace any **imagePrompt** that didn't land — the LLM nailed 8 out of 10, you fix the other 2.
- Adjust **durationSec** per shot to give a beat more screen time.
- Change **motion** patterns if they feel monotonous.
- Reduce **shots** count if the cut rhythm feels too fast.

The pipeline doesn't care which fields came from the LLM and which from you.
