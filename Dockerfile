FROM node:24.24.0-bookworm-slim AS web-build
WORKDIR /app
COPY package*.json ./
COPY packages/document-engine/package.json packages/document-engine/package.json
RUN npm ci
COPY index.html vite.config.ts tsconfig.json ./
COPY src src
COPY packages/document-engine packages/document-engine
COPY apps/engine-worker apps/engine-worker
RUN npm run build && npm prune --omit=dev

FROM golang:1.26.12-alpine AS api-build
WORKDIR /build
COPY apps/api/go.* ./
RUN go mod download
COPY apps/api .
RUN CGO_ENABLED=0 go build -trimpath -o /visual-workspace ./cmd/server

FROM node:24.24.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=api-build /visual-workspace /usr/local/bin/visual-workspace
COPY --from=web-build /app/node_modules node_modules
COPY --from=web-build /app/packages/document-engine packages/document-engine
COPY --from=web-build /app/apps/engine-worker apps/engine-worker
COPY --from=web-build /app/dist dist
ENV VISUAL_WORKSPACE_ENGINE_ENTRY=/app/apps/engine-worker/src/main.ts \
    VISUAL_WORKSPACE_WEB_DIR=/app/dist \
    VISUAL_WORKSPACE_API_ADDR=0.0.0.0:8080
USER node
EXPOSE 8080
CMD ["visual-workspace"]
