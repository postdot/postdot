# cspell:words buildconf ffbuild ffplay ffprobe avcodec avformat avfilter swscale demuxer mjpeg muxer buffersink hflip vflip
# Isolated from application sources so normal Postdot builds reuse this layer.
FROM oven/bun:1.5.0-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d AS poster
USER root
RUN apt-get update && apt-get install -y --no-install-recommends build-essential xz-utils curl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /src
RUN curl --fail --location --retry 3 --retry-all-errors --retry-delay 2 --retry-max-time 180 --connect-timeout 20 --max-time 120 https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz -o source.tar.xz \
    && echo '1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433  source.tar.xz' | sha256sum -c - \
    && tar -xf source.tar.xz
WORKDIR /src/ffmpeg-9.1
RUN ./configure --disable-everything --disable-autodetect --disable-doc --disable-debug --disable-network --disable-asm --disable-ffplay --disable-ffprobe \
    --enable-ffmpeg --enable-avcodec --enable-avformat --enable-avfilter --enable-swscale --enable-protocol=file,pipe \
    --enable-demuxer=mov --enable-decoder=h264 --enable-parser=h264 --enable-encoder=mjpeg --enable-muxer=image2pipe \
    --enable-filter=scale,format,buffer,buffersink,transpose,hflip,vflip --enable-small \
    && make -j4 \
    && ./ffmpeg -buildconf > /src/FFmpeg-build.txt 2>&1

# Package manifests only, so the catalog stage and the target build start from
# the same workspace layout without copying the sources twice.
FROM --platform=$BUILDPLATFORM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS manifests

WORKDIR /app

COPY package.json bun.lock turbo.json tsconfig.json bunfig.toml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/docs/package.json apps/docs/package.json
COPY apps/extension/package.json apps/extension/package.json
COPY apps/mobile/package.json apps/mobile/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/auth/package.json packages/auth/package.json
COPY packages/browser-errors/package.json packages/browser-errors/package.json
COPY packages/cli/package.json packages/cli/package.json
COPY packages/client/package.json packages/client/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/custom-http/package.json packages/custom-http/package.json
COPY packages/dailydev/package.json packages/dailydev/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/devto/package.json packages/devto/package.json
COPY packages/ghost/package.json packages/ghost/package.json
COPY packages/hashnode/package.json packages/hashnode/package.json
COPY packages/wordpress/package.json packages/wordpress/package.json
COPY packages/misskey/package.json packages/misskey/package.json
COPY packages/nostr/package.json packages/nostr/package.json
COPY packages/pixelfed/package.json packages/pixelfed/package.json
COPY packages/slack/package.json packages/slack/package.json
COPY packages/matrix/package.json packages/matrix/package.json
COPY packages/discourse/package.json packages/discourse/package.json
COPY packages/lemmy/package.json packages/lemmy/package.json
COPY packages/pinterest/package.json packages/pinterest/package.json
COPY packages/post-look/package.json packages/post-look/package.json
COPY packages/micropub/package.json packages/micropub/package.json
COPY packages/discord/package.json packages/discord/package.json
COPY packages/telegram/package.json packages/telegram/package.json
COPY packages/threads/package.json packages/threads/package.json
COPY packages/facebook/package.json packages/facebook/package.json
COPY packages/instagram/package.json packages/instagram/package.json
COPY packages/youtube/package.json packages/youtube/package.json
COPY packages/tiktok/package.json packages/tiktok/package.json
COPY packages/email/package.json packages/email/package.json
COPY packages/design-renderer/package.json packages/design-renderer/package.json
COPY packages/image-model/package.json packages/image-model/package.json
COPY packages/image-paint/package.json packages/image-paint/package.json
COPY packages/bluesky/package.json packages/bluesky/package.json
COPY packages/linkedin/package.json packages/linkedin/package.json
COPY packages/mastodon/package.json packages/mastodon/package.json
COPY packages/media/package.json packages/media/package.json
COPY packages/oauth/package.json packages/oauth/package.json
COPY packages/medium/package.json packages/medium/package.json
COPY packages/reddit/package.json packages/reddit/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY packages/x/package.json packages/x/package.json

# Compiling the message catalog is generated-code work, not target work: the
# output depends on the message files, not on the platform the image runs on.
# It is also expensive, because paraglide loads the project through inlang's
# lix repository, and lix's worker enforces fixed per-operation deadlines (30s
# to open, 60s to commit). Under QEMU a linux/arm64 build is slow enough that a
# single repository commit crosses its deadline, which lix reports as "the
# repository operation may have committed before its acknowledgement was lost"
# and fails. Compile once on the build platform and hand the catalog to every
# target platform.
FROM --platform=$BUILDPLATFORM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS catalog

WORKDIR /app

COPY --from=manifests /app ./
RUN HUSKY=0 bun install --frozen-lockfile --filter @postdot/web
# Only what `i18n:compile` reads: the message catalogs, the inlang project
# settings and the two scripts. Copying all of apps/web here would make every
# React or CSS edit invalidate the layer and pay for the Paraglide compile
# again, for output that cannot depend on them.
COPY apps/web/messages apps/web/messages
COPY apps/web/project.inlang apps/web/project.inlang
COPY scripts/i18n-compile.ts scripts/i18n-compile.ts
COPY scripts/i18n-split-locales.ts scripts/i18n-split-locales.ts
RUN bun run --cwd apps/web i18n:compile

FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS build

WORKDIR /app

COPY --from=manifests /app ./

# Install only the root tools and the api and web workspaces the builder
# compiles. The mobile workspace stays out of the server image entirely:
# no Expo or React Native install in the builder, and the frozen lockfile
# still validates because the filter only selects workspaces from it.
RUN HUSKY=0 bun install --frozen-lockfile --filter postdot --filter @postdot/api --filter @postdot/web

COPY . .

# Turbo's prebuild still runs i18n:compile. The copied stamp carries the digest
# the script recomputes here, so a matching catalog costs nothing; a missing or
# stale one recompiles on the spot, which fails the build rather than shipping
# output that disagrees with the message files.
COPY --from=catalog /app/apps/web/src/paraglide apps/web/src/paraglide
COPY --from=catalog /app/apps/web/src/locales apps/web/src/locales
COPY --from=catalog /app/apps/web/.i18n apps/web/.i18n

ARG POSTDOT_VERSION=
ARG POSTDOT_REVISION=
RUN POSTDOT_VERSION="$POSTDOT_VERSION" POSTDOT_REVISION="$POSTDOT_REVISION" bunx --no-install turbo run build --filter=@postdot/api --filter=@postdot/web
RUN mkdir -p /out/migrations /out/public
RUN cp -R packages/db/migrations/. /out/migrations/
RUN cp -R apps/web/dist/. /out/public/
# Compile the production binary (Bun 1.5 `--compile --aot` over the same
# `index.ts` assembly the bundled build uses). Capture freezes two fixed
# wildcard routes for Studio assets, which resolve files under the
# runtime-configured directory per request, so the captured route set
# cannot drift from the runtime one (#621). Compiling in-stage keeps the
# binary native to each target platform (amd64 here, arm64 under the CI
# QEMU leg).
RUN bun run --cwd apps/api build:aot && cp apps/api/dist-aot/postdot /out/postdot && chmod 0755 /out/postdot
# The renderer of designs runs in a process of its own, beside the server: a folder with its
# program, its drawing library and Studio's fonts.
RUN bun run --cwd packages/design-renderer build && cp -R packages/design-renderer/dist /out/renderer
# The optional project-sources shell worker runs in a short-lived process of its own, so
# just-bash stays out of the compiled API binary.
RUN bun run --cwd apps/api build:source-shell && cp -R apps/api/dist-source-shell /out/source-shell
# The PDF text worker likewise runs in a short-lived process of its own, so a
# large PDF neither blocks the server nor keeps its memory.
RUN bun run --cwd apps/api build:pdf-worker && cp -R apps/api/dist-pdf-worker /out/pdf-worker
# Mobile third-party notices ship with the mobile app, not the server image.
RUN rm -f licenses/JavaScript-mobile-dependencies.LICENSE

FROM oven/bun:1.5.0-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d

WORKDIR /app

COPY --from=poster /src/ffmpeg-9.1/ffmpeg /usr/local/bin/postdot-poster
COPY --from=poster /src/ffmpeg-9.1/COPYING.LGPLv2.1 ./licenses/FFmpeg.LICENSE
COPY --from=poster /src/source.tar.xz ./licenses/sources/ffmpeg-9.1.tar.xz
COPY --from=poster /src/FFmpeg-build.txt ./licenses/FFmpeg-build.txt
COPY --from=poster /src/ffmpeg-9.1/config.h ./licenses/FFmpeg-config.h
COPY --from=poster /src/ffmpeg-9.1/ffbuild/config.mak ./licenses/FFmpeg-config.mak
COPY --from=build --chown=bun:bun /app/LICENSE ./LICENSE
COPY --from=build --chown=bun:bun /app/THIRD_PARTY_NOTICES.md ./THIRD_PARTY_NOTICES.md
COPY --from=build --chown=bun:bun /out/postdot /usr/local/bin/postdot
COPY --from=build --chown=bun:bun /out/migrations ./migrations
COPY --from=build --chown=bun:bun /out/public ./public
COPY --from=build --chown=bun:bun /out/renderer ./renderer
COPY --from=build --chown=bun:bun /out/source-shell ./source-shell
COPY --from=build --chown=bun:bun /out/pdf-worker ./pdf-worker
COPY --from=build --chown=bun:bun /app/licenses/ ./licenses/

# Emoji, Chinese and Japanese, for the designs drawn on the server.
RUN apt-get update && apt-get install -y --no-install-recommends fonts-noto-color-emoji fonts-droid-fallback && rm -rf /var/lib/apt/lists/*

RUN dpkg-query -W -f '${binary:Package}\t${Version}\n' > /app/licenses/base-packages.tsv \
    && cp /etc/os-release /app/licenses/base-os-release \
    && mkdir -p /data && chown bun:bun /data

ARG POSTDOT_VERSION=
ARG POSTDOT_REVISION=
RUN POSTDOT_VERSION="$POSTDOT_VERSION" POSTDOT_REVISION="$POSTDOT_REVISION" bun -e 'await Bun.write("/usr/local/bin/release.json", JSON.stringify({version: process.env.POSTDOT_VERSION || null, revision: process.env.POSTDOT_REVISION || null}))' \
    && ln -s /usr/local/bin/release.json /app/release.json

ENV NODE_ENV=production
ENV PORT=3000
ENV DB_FILE_NAME=/data/postdot.sqlite
ENV POSTDOT_MIGRATIONS_DIR=/app/migrations
ENV POSTDOT_WEB_ASSETS_DIR=/app/public
ENV POSTDOT_DESIGN_RENDERER_DIR=/app/renderer
ENV POSTDOT_SOURCE_SHELL_DIR=/app/source-shell
ENV POSTDOT_PDF_WORKER_DIR=/app/pdf-worker

USER bun

STOPSIGNAL SIGTERM

VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 CMD ["bun", "-e", "if (!(await fetch(`http://127.0.0.1:${process.env.PORT || '3000'}/health`)).ok) process.exit(1)"]

# The compiled Bun 1.5 AOT binary is the entrypoint: `postdot.js` bundled
# JS is gone from the image. Bun itself stays in the base image for the
# healthcheck and operator `docker exec` probes. Studio assets are served
# from `/app/public` on disk (`POSTDOT_WEB_ASSETS_DIR` below), not embedded
# in the binary.
ENTRYPOINT ["/usr/local/bin/postdot"]
