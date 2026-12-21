"""Thin FastAPI wrapper around whisper.cpp's `whisper-cli` binary.

Endpoints:
    GET  /health        - liveness + model presence
    POST /transcribe    - multipart {audio} -> {words: [{w, start, end}]}

Implementation notes:
    whisper.cpp's CLI outputs JSON with `--output-json` containing
    segment-level timestamps. To get WORD-level timing we use
    `--max-len 1` which forces one token per segment (= per word for
    English). That's the cheap way to get word boundaries without
    needing the heavier `--word-thold` post-processing.

    We pre-convert audio to 16 kHz mono PCM via ffmpeg before feeding
    whisper.cpp — same lesson learned with Wav2Lip; the cli barfs on
    other sample rates.
"""
from __future__ import annotations

import json
import os
import subprocess
import uuid
from pathlib import Path
from typing import List, Dict, Any

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import JSONResponse


WHISPER_DIR = Path("/app/whisper.cpp")
WHISPER_BIN = WHISPER_DIR / "build" / "bin" / "whisper-cli"
MODELS_DIR = WHISPER_DIR / "models"
OUTPUT_DIR = Path("/app/output")
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

DEFAULT_MODEL = os.environ.get("WHISPER_MODEL", "ggml-medium.en.bin")


app = FastAPI(title="aivg-whisper", version="0.1.0")


def _model_path() -> Path:
    return MODELS_DIR / DEFAULT_MODEL


@app.get("/health")
async def health() -> JSONResponse:
    p = _model_path()
    return JSONResponse(
        {
            "status": "ok",
            "model": DEFAULT_MODEL,
            "model_present": p.exists(),
            "model_size_mb": (p.stat().st_size // (1024 * 1024)) if p.exists() else 0,
        }
    )


@app.post("/transcribe")
async def transcribe(
    audio: UploadFile = File(...),
    language: str = "en",
) -> JSONResponse:
    """Run whisper.cpp with word-level timestamps.

    Returns a flat list of words with start/end times in milliseconds.
    """
    if not _model_path().exists():
        raise HTTPException(
            500,
            f"Model {DEFAULT_MODEL} missing — drop the .bin into ./models/ "
            f"or run scripts/start.sh which downloads it.",
        )

    job_id = str(uuid.uuid4())
    job_dir = OUTPUT_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    raw_audio = job_dir / (audio.filename or "input.wav")
    pcm16k = job_dir / "input-16k.wav"
    json_out = job_dir / "input-16k.wav.json"  # whisper.cpp appends .json

    raw_audio.write_bytes(await audio.read())

    # 1. Convert to 16 kHz mono PCM (whisper.cpp's expected format).
    transcode = subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-i", str(raw_audio),
            "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le",
            str(pcm16k),
        ],
        capture_output=True, text=True, timeout=120,
    )
    if transcode.returncode != 0:
        raise HTTPException(500, f"ffmpeg transcode failed: {transcode.stderr[-500:]}")

    # 2. Run whisper.cpp with --max-len 1 for word-level segments.
    #    The CLI writes <audio>.json next to the input.
    cli = subprocess.run(
        [
            str(WHISPER_BIN),
            "-m", str(_model_path()),
            "-f", str(pcm16k),
            "-l", language,
            "--max-len", "1",     # one word per segment
            "--output-json",
            "--no-prints",
        ],
        capture_output=True, text=True, timeout=600,
    )
    if cli.returncode != 0:
        raise HTTPException(500, f"whisper-cli exit {cli.returncode}: {cli.stderr[-500:]}")

    if not json_out.exists():
        raise HTTPException(500, f"whisper-cli did not produce {json_out}")

    parsed = json.loads(json_out.read_text())
    words: List[Dict[str, Any]] = []
    for seg in parsed.get("transcription", []):
        # Each segment is now ~one word due to --max-len 1.
        # whisper.cpp gives "offsets" in milliseconds.
        offsets = seg.get("offsets", {})
        text = (seg.get("text") or "").strip()
        if not text:
            continue
        start_ms = int(offsets.get("from", 0))
        end_ms = int(offsets.get("to", start_ms + 200))
        words.append({"w": text, "start": start_ms, "end": end_ms})

    return JSONResponse({
        "language": parsed.get("result", {}).get("language", language),
        "model": DEFAULT_MODEL,
        "words": words,
    })
