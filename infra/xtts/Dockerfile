# syntax=docker/dockerfile:1.6
#
# XTTS-v2 (Coqui voice cloning TTS) sandboxed for Studio Media Factory.
# - CUDA 11.8 base (matches PyTorch 2.1 + Coqui TTS 0.22.0 wheel reqs).
# - Builds daswer123/xtts-api-server from source (no public Docker image
#   exists at the time of writing).
# - Runs as a non-root user, drops every Linux capability via compose.
# - Exposes only port 8020; bind locally in compose.
#
FROM nvidia/cuda:11.8.0-cudnn8-runtime-ubuntu22.04

ARG XTTS_API_REF=main

ENV DEBIAN_FRONTEND=noninteractive \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 python3-pip python3-venv python3-dev git ca-certificates \
        build-essential \
        libgl1 libglib2.0-0 ffmpeg \
    && rm -rf /var/lib/apt/lists/*

# Non-root user; matches typical UID/GID in WSL so bind-mounted volumes
# write files owned by your host user instead of root.
ARG UID=1000
ARG GID=1000
RUN groupadd -g ${GID} xtts && useradd -m -u ${UID} -g ${GID} xtts

USER xtts
WORKDIR /home/xtts

ENV PATH="/home/xtts/.local/bin:${PATH}"

# Pin PyTorch to the CUDA 11.8 wheel that matches Coqui TTS 0.22.0's
# wheel requirements.
RUN pip install --user torch==2.1.1 torchvision==0.16.1 torchaudio==2.1.1 \
        --index-url https://download.pytorch.org/whl/cu118

# Coqui TTS 0.22.0 is the last release before the upstream archived
# the project — pinning here avoids surprise breakage.
RUN pip install --user TTS==0.22.0

# xtts-api-server pulls in PyAudio (used for streaming TTS playback,
# which we don't need in server-only mode but still in its install
# dependency tree). PyAudio compiles against PortAudio C headers from
# `portaudio19-dev`. Installed AFTER the heavy pip layers to keep them
# cached if this gets added later.
USER root
RUN apt-get update && apt-get install -y --no-install-recommends \
        portaudio19-dev libportaudio2 libasound2-dev \
    && rm -rf /var/lib/apt/lists/*
USER xtts

# DeepSpeed (optional ~2x speedup) is intentionally NOT installed:
#   - Requires `nvcc` at build time, which means switching to the
#     `nvidia/cuda:*-devel-*` base image (+3 GB).
#   - Adds ~1 GB of VRAM at runtime — costly on 8 GB cards that already
#     run SDXL + InstantID.
# To enable DeepSpeed: switch the base image to the devel variant
# (line 11) AND uncomment the line below AND add `--deepspeed` back to
# the CMD.
# RUN pip install --user deepspeed==0.11.2

# The actual HTTP wrapper. Pin a SHA via --build-arg XTTS_API_REF=<sha>
# for full reproducibility.
RUN pip install --user "git+https://github.com/daswer123/xtts-api-server.git@${XTTS_API_REF}"

# Default model location (will be auto-downloaded on first run if not
# pre-baked). The bind-mounted volume in compose persists this so subsequent
# starts don't re-download.
RUN mkdir -p /home/xtts/tts_models /home/xtts/speakers /home/xtts/output

WORKDIR /home/xtts

EXPOSE 8020

# xtts-api-server flags (this wrapper uses short-form flags, not GNU long):
#   -hs HOST            bind host (0.0.0.0 inside container; compose maps loopback)
#   -p  PORT            8020
#   -d  DEVICE          'cuda' (default) or 'cpu' — see the VRAM note below
#   -ms api|apiManual|local   model source ('local' = local cache; auto-downloads on first run)
#   -o  OUTPUT          where generated audio is written
#   -sf SPEAKER_FOLDER  where uploaded voice WAVs live
#   -mf MODEL_FOLDER    where XTTS-v2 weights are cached
#   --use-cache         reuse CLIP-encoded text across calls
#
# DEVICE = cpu by default. Rationale: on 8 GB GPUs (RTX 4060 Laptop /
# 3060 8GB) XTTS on CUDA fights ComfyUI's SDXL+InstantID stack for VRAM
# (combined > 9 GB) — symptoms are 10x slower image gen and eventual
# `CUDA error: unspecified launch failure`. CPU mode adds ~30 s to a
# 30 s line (was ~10 s on CUDA) but eliminates VRAM pressure entirely.
# To re-enable CUDA, change `-d cpu` to `-d cuda` below.
CMD ["python3", "-m", "xtts_api_server", \
     "-hs", "0.0.0.0", \
     "-p", "8020", \
     "-d", "cpu", \
     "-ms", "local", \
     "-o",  "/home/xtts/output", \
     "-sf", "/home/xtts/speakers", \
     "-mf", "/home/xtts/tts_models", \
     "--use-cache"]
