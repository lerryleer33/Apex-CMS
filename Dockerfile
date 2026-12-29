# syntax=docker/dockerfile:1
#
# Modern Headless CMS — single-container production image.
#
# One container serves everything on port 3000:
#   • /api/*      Go (Gin) REST API
#   • /uploads/*  media stored on disk (mount a volume at /app/uploads)
#   • /*          the built SPA (dist/) with client-side routing fallback
#
# Build context is the repository root.

# ---------- Stage 1: frontend (Vite → dist/) ----------
FROM node:24-alpine AS web
WORKDIR /web

# Aktifkan pnpm sesuai versi lockfile agar build di Dockerfile konsisten.
RUN corepack enable && corepack prepare pnpm@10.18.2 --activate

# Dependencies first so the pnpm layer caches across source edits.
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY index.html vite.config.ts tsconfig.json ./
COPY src ./src
COPY docs ./docs
COPY sdk/README.md ./sdk/README.md
COPY sdk-go/README.md ./sdk-go/README.md
COPY sdk-php/README.md ./sdk-php/README.md
COPY sdk-python/README.md ./sdk-python/README.md
COPY public ./public

# No build-time secrets: the SPA talks to the API on the same origin.
RUN pnpm run build


# ---------- Stage 2: backend (Go → static binary) ----------
FROM golang:1.27-alpine AS api
WORKDIR /src

# Module cache layer.
COPY cms-go/go.mod cms-go/go.sum ./
RUN go mod download

COPY cms-go ./
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/cms-server .


# ---------- Stage 3: runtime ----------
FROM alpine:3.22

# ca-certificates: outbound HTTPS (webhooks, AI providers).
# tzdata: correct local-time rendering of publishAt/deletedAt values.
RUN apk add --no-cache ca-certificates tzdata \
 && addgroup -S app \
 && adduser -S -G app -h /app app

WORKDIR /app
COPY --from=api /out/cms-server ./cms-server
COPY --from=web /web/dist ./dist

# Uploaded media lives here. Mount a volume at /app/uploads or every redeploy
# wipes the media library.
RUN mkdir -p /app/uploads && chown -R app:app /app

ENV UPLOAD_DIR=/app/uploads
EXPOSE 3000

USER app

HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["./cms-server"]
