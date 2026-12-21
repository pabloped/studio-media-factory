# Wav2Lip lipsync server with a thin FastAPI wrapper.
#
# Why Wav2Lip and not SadTalker / MuseTalk:
#   - SadTalker's only HTTP wrapper is GPU-only and unmaintained.
#   - MuseTalk has no CPU mode (would compete with ComfyUI for VRAM).
#   - Wav2Lip is the only model with a viable CPU path on a laptop GPU
#     where ComfyUI already saturates 8 GB VRAM. Slower (~30-60 s per
#     5 s of output on CPU) but it produces real talking-head video.
#
# License: Wav2Lip (code and weights) is for personal, research and
# non-commercial use only. Same situation as XTTS-v2. Swap to a commercially
# licensed lipsync vendor (D-ID, HeyGen) for production.
#
# Image hygiene:
#   - Pinned to python 3.10 — newer Pythons hit librosa/numba conflicts.
#   - Wav2Lip repo pinned to a commit so a future force-push doesn't
#     break the build.
#   - Checkpoint downloaded at build time from the Hugging Face mirror
#     (Google Drive direct-download via gdown is rate-limited and flaky).

FROM python:3.10-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    DEBIAN_FRONTEND=noninteractive

# System deps: ffmpeg for I/O + libGL/libglib for opencv.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg git curl ca-certificates \
    libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Wav2Lip — shallow clone of master. The Rudrabha repo gets occasional
# cosmetic commits but the inference path is stable; for true repro
# pin a real SHA after the first successful build (`docker exec
# aivg-lipsync git -C /app/Wav2Lip rev-parse HEAD` only works if you
# remove `rm -rf .git` below). Trade-off: build determinism vs ~5 MB
# image bloat. Today: simplicity wins.
#
# Patch audio.py for librosa>=0.10 compatibility. Wav2Lip's last commit
# is 2020 and calls `librosa.filters.mel(hp.sample_rate, hp.n_fft, ...)`
# with positional args. librosa 0.10 (March 2023) made `sr` and
# `n_fft` keyword-only, so the original call dies with
# `TypeError: mel() takes 0 positional arguments but 2 were given`
# inside `audio.melspectrogram()`. The fix is a one-line keyword
# rewrite — no dep downgrade required, librosa 0.10.2 stays.
# Confirmed across Wav2Lip issues #465, #471, #489, #727 and PR #710.
RUN git clone --depth 1 https://github.com/Rudrabha/Wav2Lip.git /app/Wav2Lip \
    && rm -rf /app/Wav2Lip/.git \
    && sed -i 's/librosa\.filters\.mel(hp\.sample_rate, hp\.n_fft,/librosa.filters.mel(sr=hp.sample_rate, n_fft=hp.n_fft,/' /app/Wav2Lip/audio.py \
    && grep -q "sr=hp.sample_rate" /app/Wav2Lip/audio.py \
       || (echo "FATAL: librosa.filters.mel patch did not apply" && exit 1)

# Wav2Lip deps + the FastAPI wrapper deps. Versions chosen to coexist
# (numpy<2 because Wav2Lip's TF-1-era code relies on legacy numpy).
RUN pip install --no-cache-dir \
        "torch==2.2.2" "torchvision==0.17.2" \
        "numpy<2" \
        "opencv-python-headless==4.10.0.84" \
        "librosa==0.10.2" "numba==0.59.1" \
        "scipy==1.13.1" "tqdm==4.66.4" \
        "fastapi==0.115.0" "uvicorn==0.30.6" \
        "python-multipart==0.0.10" \
        "batch-face==1.4.0"

# Note: Wav2Lip checkpoints (wav2lip_gan.pth, s3fd.pth) are NOT baked
# into the image. The docker-compose bind mount `./checkpoints:/app/Wav2Lip/checkpoints`
# would shadow anything we put here at build time anyway — Docker bind
# mounts always let the host win. Instead, `scripts/start.sh` downloads
# the .pth files into the host's ./checkpoints/ before starting the
# container. This also makes the rebuild fast — no 440 MB re-downloaded
# on every Dockerfile change.
#
# The s3fd face detector lives at face_detection/detection/sfd/ inside
# the Wav2Lip repo (not in checkpoints/), so we bind-mount only the
# main checkpoint dir and copy s3fd.pth into the repo at start time.

VOLUME /app/Wav2Lip/checkpoints
VOLUME /app/output

COPY server.py /app/server.py

EXPOSE 8021
CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8021", "--workers", "1"]
