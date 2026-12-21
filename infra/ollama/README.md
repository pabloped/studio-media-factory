# Sandboxed Ollama (local LLM)

Ollama running in Docker — used by the suite for **idea generation** and
**script generation** (replacing the mock LLM that produces gibberish like
"beat 1, beat 2"). Same vendor-abstraction pattern as ComfyUI/XTTS:
HTTP API, easy swap to OpenAI/Anthropic later.

## Quickstart

```bash
cd infra/ollama
./scripts/start.sh
```

First run pulls the default model `llama3.2:3b` (~2 GB) — takes 1-3 min.
Subsequent starts: <10 s. When ready you'll see `Ollama ready:
http://127.0.0.1:11434` and a smoke-test response like "Hello there!".

## Day-to-day

| Command | What it does |
|---|---|
| `./scripts/start.sh` | Start container + pull default model on first run |
| `./scripts/stop.sh` | Stop, keep model cache |
| `./scripts/logs.sh` | Tail logs |
| `./scripts/list.sh` | List models present in the local cache |
| `./scripts/pull.sh <model>` | Pull another model (e.g. `qwen2.5:7b`) |
| `./scripts/test.sh ["custom prompt"]` | Quick smoke test against the default model |

## Activate in the suite

In the project root `.env`:

```bash
LOCAL_LLM_PROVIDER_ENABLED=true
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_MODEL=llama3.2:3b
LLM_DEFAULT_VENDOR=local-ollama   # (else mock keeps winning the routing fallback)
```

Restart the suite. Idea + script workers route to Ollama instead of mock.
The audio you generate via the voice worker will now read coherent
scripts instead of `beat 1, beat 2, beat 3`.

## Choosing a model

Defaults shoot for "good enough on CPU + low VRAM contention". For
short-form video scripts, even small models do the job.

| Model | Size | RAM/VRAM | Speed (CPU) | Notes |
|---|---|---|---|---|
| `llama3.2:1b` | 0.8 GB | 1 GB | ~5 s/script | Fastest. English-strong; lower coherence. |
| **`llama3.2:3b`** (default) | 2 GB | 2.5 GB | ~15 s/script | Sweet spot. Good English, decent ES. |
| `qwen2.5:3b` | 2 GB | 2.5 GB | ~15 s/script | **Best multilingual incl. ES** |
| `qwen2.5:7b` | 4.5 GB | 5 GB | ~45 s/script | Higher quality, viable if RAM is plentiful. |
| `mistral:7b` | 4.4 GB | 5 GB | ~45 s/script | Balanced. |

Switch the default in your project root `.env` (`OLLAMA_MODEL=qwen2.5:3b`)
and pull it:

```bash
./scripts/pull.sh qwen2.5:3b
```

## CPU vs GPU

The compose file defaults to **CPU mode** (no GPU passthrough). Rationale:
on 8 GB cards (RTX 4060 Laptop / 3060 8GB), ComfyUI's SDXL+InstantID
stack already saturates VRAM. CPU is slow (~15 s for a 3 B-model script)
but viable, and avoids contention. To enable GPU on cards with VRAM
headroom (12 GB+):

1. Uncomment the `deploy` + `environment` blocks in
   [`docker-compose.yml`](docker-compose.yml).
2. `docker compose up -d --force-recreate`.
3. Verify GPU is in use: `docker exec aivg-ollama nvidia-smi` should
   show ollama as a process consuming VRAM.

## Folder layout

```
infra/ollama/
├── docker-compose.yml
├── .gitignore                  # excludes ./data/
├── README.md                   # this file
├── scripts/                    # operational helpers
└── data/                       # model cache (NOT in git)
```

## Reset / cleanup

```bash
docker compose down              # remove only the container
rm -rf data/                     # WIPE the model cache
```

## Path to scale (cloud LLMs)

The adapter contract is small (`generateText` / `generateStructured` /
`classify`). Drop-in swaps when you need higher quality:

| Service | When |
|---|---|
| **OpenAI** (gpt-4o-mini, gpt-4o) | Best generalist; ~$0.15-2.50/1M tokens |
| **Anthropic** (Claude Sonnet) | Best instruction-following; similar pricing |
| **Groq** | Llama / Mistral hosted; very fast, cheap |
| **Ollama Cloud** | Same models as local, hosted |

Implement under
`packages/providers/src/<vendor>/<vendor>-llm.ts` matching the
`LLMProvider` interface, register in
[`packages/runtime/src/bootstrap.ts`](../../packages/runtime/src/bootstrap.ts),
and swap `LLM_DEFAULT_VENDOR` in `.env`.
