"""Thin FastAPI wrapper around Wav2Lip's inference.py.

Endpoints:
    GET  /health                — quick liveness/version check
    POST /lipsync               — sync; multipart {image, audio} → mp4 binary
    POST /lipsync/async         — async; returns {job_id}, mp4 written to /app/output
    GET  /lipsync/jobs/{id}     — poll status of an async job

Why two endpoints:
    On CPU a 5-second clip takes ~30-60s, longer than typical HTTP keep-
    alive behind a proxy. The async variant + GET /jobs lets the
    TypeScript worker poll without holding open a long connection, and
    the mp4 lands in a bind-mounted /output dir so the worker can read
    by path instead of streaming binary.

Implementation notes:
    Wav2Lip's repo is a CLI tool — `python inference.py --face <img>
    --audio <wav> --outfile <mp4>`. We invoke it via subprocess rather
    than importing its functions because its module structure was never
    designed to be embedded (it sets sys.path and reads argparse
    globals at import time).
"""
from __future__ import annotations

import asyncio
import os
import subprocess
import time
import uuid
from pathlib import Path
from typing import Dict, Optional

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse


WAV2LIP_DIR = Path("/app/Wav2Lip")
CHECKPOINT = WAV2LIP_DIR / "checkpoints" / "wav2lip_gan.pth"
OUTPUT_DIR = Path("/app/output")
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


# Job state for async mode. In-memory only — the container is single-
# instance and short-lived per generation; durability lives upstream.
JOBS: Dict[str, Dict[str, object]] = {}


app = FastAPI(title="aivg-wav2lip", version="0.1.0")


@app.get("/health")
async def health() -> JSONResponse:
    return JSONResponse(
        {
            "status": "ok",
            "model": "wav2lip_gan",
            "device": "cpu",  # we don't ship CUDA in this image
            "checkpoint_present": CHECKPOINT.exists(),
        }
    )


@app.post("/lipsync")
async def lipsync_sync(
    image: UploadFile = File(...),
    audio: UploadFile = File(...),
    pads: str = "0,10,0,0",
    fps: int = 25,
):
    """Run lipsync inline. Returns the mp4 as binary."""
    if not CHECKPOINT.exists():
        raise HTTPException(500, "Checkpoint missing — re-build the image or drop wav2lip_gan.pth in /app/Wav2Lip/checkpoints/")

    job_id = str(uuid.uuid4())
    job_dir = OUTPUT_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    image_path = job_dir / image.filename
    audio_path = job_dir / audio.filename
    output_path = job_dir / "result.mp4"

    image_path.write_bytes(await image.read())
    audio_path.write_bytes(await audio.read())

    rc, log = _run_wav2lip(image_path, audio_path, output_path, pads=pads, fps=fps)
    if rc != 0:
        raise HTTPException(500, f"Wav2Lip exit {rc}: {log[-1500:]}")

    return FileResponse(output_path, media_type="video/mp4", filename="result.mp4")


@app.post("/lipsync/async")
async def lipsync_async(
    image: UploadFile = File(...),
    audio: UploadFile = File(...),
    pads: str = "0,10,0,0",
    fps: int = 25,
):
    """Run lipsync in the background. Returns immediately with a job id."""
    if not CHECKPOINT.exists():
        raise HTTPException(500, "Checkpoint missing")

    job_id = str(uuid.uuid4())
    job_dir = OUTPUT_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    image_path = job_dir / image.filename
    audio_path = job_dir / audio.filename
    output_path = job_dir / "result.mp4"

    image_path.write_bytes(await image.read())
    audio_path.write_bytes(await audio.read())

    JOBS[job_id] = {
        "state": "queued",
        "created_at": time.time(),
        "output_path": str(output_path),
        "rel_output": f"{job_id}/result.mp4",
    }

    asyncio.create_task(_run_async(job_id, image_path, audio_path, output_path, pads, fps))
    return {"job_id": job_id, "rel_output": f"{job_id}/result.mp4"}


@app.get("/lipsync/jobs/{job_id}")
async def lipsync_status(job_id: str):
    job = JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "Unknown job_id")
    return job


async def _run_async(
    job_id: str,
    image_path: Path,
    audio_path: Path,
    output_path: Path,
    pads: str,
    fps: int,
) -> None:
    JOBS[job_id]["state"] = "running"
    JOBS[job_id]["started_at"] = time.time()
    loop = asyncio.get_running_loop()
    rc, log = await loop.run_in_executor(
        None,
        lambda: _run_wav2lip(image_path, audio_path, output_path, pads, fps),
    )
    JOBS[job_id]["finished_at"] = time.time()
    if rc == 0 and output_path.exists():
        JOBS[job_id]["state"] = "done"
        JOBS[job_id]["size_bytes"] = output_path.stat().st_size
    else:
        JOBS[job_id]["state"] = "error"
        JOBS[job_id]["error"] = (log or "")[-1500:]


def _run_wav2lip(
    image_path: Path,
    audio_path: Path,
    output_path: Path,
    pads: str = "0,10,0,0",
    fps: int = 25,
) -> tuple[int, str]:
    """Invoke Wav2Lip's inference.py. Returns (returncode, combined output).

    Pre-converts the audio to 16 kHz mono PCM s16le first — Wav2Lip's
    audio.py was written for librosa 0.7/0.8 and assumes 16 kHz mono
    input. Newer librosa (0.10+) and inputs at other sample rates
    (XTTS produces 24 kHz; ElevenLabs 22050; etc.) break
    `audio.melspectrogram()` with cryptic numpy errors. ffmpeg
    transcode upstream is a one-line, format-agnostic fix.
    """
    normalized_audio = audio_path.with_name(audio_path.stem + "_16k.wav")
    transcode = subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-i", str(audio_path),
            "-ar", "16000",          # Wav2Lip's expected sample rate
            "-ac", "1",              # mono
            "-c:a", "pcm_s16le",     # 16-bit PCM
            str(normalized_audio),
        ],
        capture_output=True,
        text=True,
        timeout=60,
    )
    if transcode.returncode != 0:
        return transcode.returncode, f"ffmpeg transcode failed: {transcode.stderr[-500:]}"

    cmd = [
        "python",
        str(WAV2LIP_DIR / "inference.py"),
        "--checkpoint_path",
        str(CHECKPOINT),
        "--face",
        str(image_path),
        "--audio",
        str(normalized_audio),
        "--outfile",
        str(output_path),
        "--pads",
        *pads.split(","),
        "--fps",
        str(fps),
        "--nosmooth",
    ]
    proc = subprocess.run(
        cmd,
        cwd=str(WAV2LIP_DIR),
        env={**os.environ, "PYTHONUNBUFFERED": "1"},
        capture_output=True,
        text=True,
        timeout=600,  # 10 min hard cap on a single generation
    )
    return proc.returncode, (proc.stdout or "") + "\n" + (proc.stderr or "")
