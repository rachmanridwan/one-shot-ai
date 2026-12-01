# One image for all three processes: API, worker, and the static SPA.
#
# Deliberately a single stage. The app runs from TypeScript source through tsx
# (see server "start"), which keeps the image honest about what runs and avoids a
# second build system for a self-hosted, single-user tool.

FROM node:24-bookworm

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV CI=true

RUN corepack enable

# Chromium runtime libraries — Remotion renders frames in headless Chromium, which
# needs these even though the browser itself ships via @remotion/renderer.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates \
    fonts-liberation \
    fonts-dejavu-core \
    libasound2 \
    libatk-bridge2.0-0 \
    libatk1.0-0 \
    libatspi2.0-0 \
    libcairo2 \
    libcups2 \
    libdbus-1-3 \
    libdrm2 \
    libgbm1 \
    libglib2.0-0 \
    libgtk-3-0 \
    libnspr4 \
    libnss3 \
    libpango-1.0-0 \
    libx11-6 \
    libxcb1 \
    libxcomposite1 \
    libxdamage1 \
    libxext6 \
    libxfixes3 \
    libxkbcommon0 \
    libxrandr2 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Manifests first so dependency install is cached independently of source edits.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/server/package.json ./apps/server/
COPY apps/web/package.json ./apps/web/
COPY packages/shared/package.json ./packages/shared/
COPY packages/video/package.json ./packages/video/

RUN pnpm install --frozen-lockfile

COPY . .

RUN pnpm --filter @cg/web build

# Bake the headless browser in so a cold start never waits on a 140 MB download.
RUN pnpm exec remotion browser ensure

ENV NODE_ENV=production
ENV STORAGE_DIR=/data

EXPOSE 8787

CMD ["pnpm", "--filter", "@cg/server", "start"]
