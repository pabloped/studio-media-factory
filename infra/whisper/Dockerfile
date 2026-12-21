# whisper.cpp speech-to-text server with a thin FastAPI wrapper.
#
# Use case: word-level timestamps for ASS karaoke subtitles
# (TikTok-style word-by-word reveal). The default ggml-medium.en
# model gives strong accuracy on clean XTTS-generated narration in
# under 30 s for 3 min of audio on an 8-core CPU.
#
# Image hygiene:
#   - Pinned whisper.cpp commit so the build is reproducible.
#   - CPU-only (no CUDA). XTTS, ComfyUI and lipsync share the host
#     resources; whisper.cpp is fast enough on CPU to not need GPU.
#   - Models are NOT baked in — they're bind-mounted from
#     ./models/ (downloaded by start.sh on first run).

FROM python:3.10-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    DEBIAN_FRONTEND=noninteractive

# System deps: build toolchain for whisper.cpp + ffmpeg for input
# format conversion + curl for healthcheck.
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential cmake git curl ca-certificates ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Build whisper.cpp from source. Pinned to a known-good commit; bump
# explicitly after reviewing upstream changes.
ARG WHISPER_REF=v1.7.4
RUN git clone https://github.com/ggerganov/whisper.cpp.git /app/whisper.cpp \
    && cd /app/whisper.cpp \
    && git checkout ${WHISPER_REF} \
    && cmake -B build \
    && cmake --build build --config Release -j$(nproc) \
    && rm -rf /app/whisper.cpp/.git

# FastAPI wrapper deps.
RUN pip install --no-cache-dir \
    "fastapi==0.115.0" "uvicorn==0.30.6" \
    "python-multipart==0.0.10"

# Mount points for runtime overrides.
VOLUME /app/whisper.cpp/models
VOLUME /app/output

COPY server.py /app/server.py

EXPOSE 8022
CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8022", "--workers", "1"]
