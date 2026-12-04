# syntax=docker/dockerfile:1

# MES bug-reports MCP service — production image.
# Build context: mcp/ (see docker/pod-up.sh).
#
# Mirrors the backend image: a deps stage that installs only the production
# dependencies, and a slim runtime stage that carries no build tooling. The
# service reads its whole configuration (API endpoint, agent credential) from
# the environment at startup, so the image holds no credential of its own.

# --- deps: install only what the running service needs ----------------------
FROM docker.io/oven/bun:1.4.2 AS deps
WORKDIR /app/mcp
# No typescript or @types/bun in the runtime image.
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# --- runtime ----------------------------------------------------------------
FROM docker.io/oven/bun:1.4.2-slim AS runtime
WORKDIR /app/mcp

ENV NODE_ENV=production

COPY --from=deps /app/mcp/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY README.md ./README.md

USER bun

# stdio only: a client on the same host speaks MCP over the container's stdin
# and stdout (`podman exec -i mcp bun run start`). No port is published.
CMD ["bun", "run", "start"]