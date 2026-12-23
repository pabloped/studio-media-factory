# syntax=docker/dockerfile:1.6
#
# ComfyUI sandboxed for Studio Media Factory.
# - CUDA runtime base. PyTorch brings its own CUDA libraries, so the host only
#   needs a recent NVIDIA driver.
# - ComfyUI is cloned at build time; pin a SHA via --build-arg COMFYUI_REF.
# - Runs as a non-root user; drops every Linux capability via compose.
# - Exposes only port 8188; bind locally in compose.
#
FROM nvidia/cuda:12.1.1-runtime-ubuntu22.04

ARG COMFYUI_REF=master

ENV DEBIAN_FRONTEND=noninteractive \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 python3-pip python3-venv python3-dev git ca-certificates \
        build-essential \
        libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

# Non-root user; matches typical UID/GID in WSL so bind-mounted volumes write
# files owned by your host user instead of root.
ARG UID=1000
ARG GID=1000
RUN groupadd -g ${GID} comfy && useradd -m -u ${UID} -g ${GID} comfy

USER comfy
WORKDIR /home/comfy

RUN git clone https://github.com/comfyanonymous/ComfyUI.git ComfyUI \
    && cd ComfyUI \
    && git checkout ${COMFYUI_REF}

WORKDIR /home/comfy/ComfyUI

# PyTorch from PyPI (the Linux build includes CUDA), pinned to the version
# tested with the ComfyUI revision in docker-compose.yml. Update both together.
# Do not point this at a fixed index such as cu121: those stop getting
# releases, and a newer ComfyUI then fails at start with an error from
# torch.library.infer_schema.
RUN pip install --user torch==2.14.1 torchvision torchaudio
RUN pip install --user -r requirements.txt

# InstantID runtime deps. Baked into the image so they survive container
# rebuilds — without these the InstantIDFaceAnalysis node fails to load.
# onnxruntime-gpu is meant to give InsightFace CUDA kernels. In the image as
# built today the CPU package onnxruntime is installed too and is the one
# Python loads, so InsightFace runs on the CPU. See step 2 of InstantID in
# docs/setup/improving-image-generation-quality.md.
RUN pip install --user insightface onnxruntime-gpu

# Impact-Pack + Impact-Subpack runtime deps (FaceDetailer two-pass workflow).
# - piexif, dill, segment-anything, transformers: Impact-Pack base requirements.
# - ultralytics: Impact-Subpack — provides the YOLO bbox detector loader.
# Skipped: facebookresearch/sam2 (heavy; only needed for SAM-mask Detailer
# variants, not the bbox-only FaceDetailer we use).
RUN pip install --user piexif dill segment-anything transformers ultralytics

ENV PATH="/home/comfy/.local/bin:${PATH}"

EXPOSE 8188

# Bind to 0.0.0.0 inside the container; compose maps only 127.0.0.1 on the host.
CMD ["python3", "main.py", "--listen", "0.0.0.0", "--port", "8188"]
