# Build stage
FROM oven/bun:1.4.0-slim AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --production
COPY src ./src
COPY tsconfig.json ./
# Lightpanda 1.0.x: 0.3.x skips iframes, so the hCaptcha challenge never loads.
COPY --from=lightpanda/browser:1.0.6 /usr/bin/lightpanda /usr/bin/lightpanda
RUN test -x /usr/bin/lightpanda

# Runtime stage: oven/bun slim (debian glibc, lightpanda links against glibc).
FROM oven/bun:1.4.0-slim AS runtime
WORKDIR /app
# Copy binary from build stage
COPY --from=build /usr/bin/lightpanda /usr/bin/lightpanda

# Copy production artifacts
COPY --from=build /app/src ./src
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./

ENV PORT=8787
ENV HOST=0.0.0.0
ENV POOL_SIZE=1
ENV LIGHTPANDA_PATH=/usr/bin/lightpanda
ENV LIGHTPANDA_DISABLE_TELEMETRY=1
# Bun aborts fetch after 300s idle by default. NVIDIA queues reasoning models
# for minutes, so raise the ceiling past UPSTREAM_HEADERS_TIMEOUT_MS.
ENV BUN_CONFIG_HTTP_IDLE_TIMEOUT=900
EXPOSE 8787

USER bun
CMD ["bun", "src/index.ts"]
