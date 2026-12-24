# syntax=docker/dockerfile:1.7
#
# The application: API and workers in one process.
# NEW AND NOT YET TESTED. See infra/app/README.md.
#
# Build from the root of the repository (infra/app/scripts/start.sh does it):
#   docker build -f infra/docker/Dockerfile -t aivg/app:local .

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY packages packages
COPY services services
RUN --mount=type=cache,target=/root/.npm npm ci
RUN npm run build

FROM node:24-bookworm-slim AS runtime
# ffmpeg assembles the videos; the DejaVu fonts are used for the captions.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
# Inside a container the API has to listen on every interface to be reachable
# through a published port. Publish that port on 127.0.0.1 only.
ENV HOST=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /app /app
# Runs as the unprivileged "node" user (uid 1000).
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "services/api/dist/main.js"]
