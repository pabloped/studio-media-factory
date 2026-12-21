# Local LLM (Ollama)

Ollama running in Docker as the local LLM provider — used by the suite
for **idea generation** and **script generation** (the workers that turn
a persona + theme into the text the voice worker reads aloud). Replaces
the mock LLM that returns placeholder text like `beat 1, beat 2`.

> **Why this matters**: with the mock LLM, the audio your voice worker
> generates is gibberish. Plugging Ollama is the single biggest jump in
> output quality before any other tuning.

Adapter:
[`packages/providers/src/local/ollama-llm.ts`](../../packages/providers/src/local/ollama-llm.ts).
Image: official [`ollama/ollama:latest`](https://hub.docker.com/r/ollama/ollama).

## Quickstart

```bash
cd infra/ollama
./scripts/start.sh
```

First run: ~2 min (pulls `llama3.2:3b`, ~2 GB). Subsequent starts: <10 s.
You'll see:
```
[start] Ollama ready: http://127.0.0.1:11434
[start] Pulling default model 'llama3.2:3b' (~2 GB)…
[start] Quick smoke test (one-shot generate):
{"model":"llama3.2:3b","response":"Hello there!", ...}
```

## Activate in the suite

In the project root `.env`:

```bash
LOCAL_LLM_PROVIDER_ENABLED=true
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_MODEL=llama3.2:3b
LLM_DEFAULT_VENDOR=local-ollama   # so it's PRIMARY, not just a fallback
```

Restart the suite. The next time you generate a content idea or a
script, the audio coming out of the voice worker will read coherent
text instead of mock placeholders.

## Choosing a model

| Model | Size | RAM | CPU speed | Strengths |
|---|---|---|---|---|
| `llama3.2:1b` | 0.8 GB | 1 GB | ~5 s/script | Fastest. English-strong. Lower coherence. |
| **`llama3.2:3b`** (default) | 2 GB | 2.5 GB | ~15 s/script | Sweet spot. English good, ES decent. |
| `qwen2.5:3b` | 2 GB | 2.5 GB | ~15 s/script | **Best multilingual incl. ES** — recommended for non-English. |
| `qwen2.5:7b` | 4.5 GB | 5 GB | ~45 s/script | Higher quality. Viable if RAM > 16 GB. |
| `mistral:7b` | 4.4 GB | 5 GB | ~45 s/script | Balanced general-purpose. |

Switch model:
```bash
# Pull
cd infra/ollama
./scripts/pull.sh qwen2.5:3b

# Update .env
sed -i 's|^OLLAMA_MODEL=.*|OLLAMA_MODEL=qwen2.5:3b|' /path/to/repo/.env

# Restart suite
```

## CPU vs GPU

The compose file ships with **CPU mode** (no GPU passthrough). On 8 GB
cards (RTX 4060 Laptop / 3060 8GB), ComfyUI's SDXL+InstantID stack
already saturates VRAM and adding LLM on the same GPU causes
contention. CPU is slow but viable for short scripts (~15 s for a 3 B
model).

To enable GPU on cards with VRAM headroom (12 GB+):

1. Open [`infra/ollama/docker-compose.yml`](../../infra/ollama/docker-compose.yml)
   and uncomment the `deploy:` + `environment:` blocks.
2. `docker compose up -d --force-recreate`.
3. Verify GPU is in use:
   ```bash
   docker exec aivg-ollama nvidia-smi
   # ollama process should appear with VRAM usage
   ```

## Day-to-day

| Command | What it does |
|---|---|
| `./scripts/start.sh` | Start container (idempotent), pull default on first run |
| `./scripts/stop.sh` | Stop container, keep model cache |
| `./scripts/logs.sh` | Tail logs |
| `./scripts/list.sh` | Show pulled models |
| `./scripts/pull.sh <model>` | Pull a new model |
| `./scripts/test.sh ["prompt"]` | One-shot smoke test |
| `curl http://127.0.0.1:11434/api/tags` | List models via API |

## Troubleshooting

**`Ollama: model not found (status 404)`** — the model in your `.env`
isn't pulled. Run:
```bash
cd infra/ollama
./scripts/pull.sh llama3.2:3b   # or whatever OLLAMA_MODEL is set to
```

**Generations take > 2 min, then timeout** — bump
`OLLAMA_TIMEOUT_MS=300000` in `.env`. Common when running a 7 B model on
CPU. Or switch to a smaller model.

**`{"error": "model 'X' not found, try pulling it first"}`** in logs —
same as above; pull the model.

**Suite logs `vendor: "mock"` for LLM calls despite Ollama being up** —
either `LOCAL_LLM_PROVIDER_ENABLED=false` (or unset) in `.env`, OR
`LLM_DEFAULT_VENDOR=mock` (router picks default first). Set
`LLM_DEFAULT_VENDOR=local-ollama` to make Ollama primary.

**Out-of-memory error from Ollama** — model doesn't fit in available
RAM (or VRAM if GPU mode). Switch to a smaller model. On WSL2,
also check `~/.wslconfig` memory cap (default is 50% of host RAM).

## Path to scale (cloud LLMs)

Drop-in adapter swaps via the vendor-abstraction layer. Choose one:

| Service | Notes | Cost (input/output per 1M tokens) |
|---|---|---|
| **Ollama** (this) | Free, local, private | $0 |
| **Groq** | Same Llama / Qwen models, hosted, very fast | ~$0.15 / $0.20 |
| **OpenAI** (gpt-4o-mini) | Best quality / price | $0.15 / $0.60 |
| **Anthropic** (Claude Sonnet) | Best instruction-following | $3 / $15 |

The adapter contract is small (`generateText` / `generateStructured` /
`classify`). Swap by writing a new adapter under
`packages/providers/src/<vendor>/<vendor>-llm.ts`, registering in
[`packages/runtime/src/bootstrap.ts`](../../packages/runtime/src/bootstrap.ts),
and changing `LLM_DEFAULT_VENDOR` in `.env`.
