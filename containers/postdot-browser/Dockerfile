# cspell:ignore xauth
FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates chromium fonts-liberation fonts-noto-color-emoji fonts-noto-core fonts-noto-cjk iptables xauth xvfb \
    && rm -f /usr/share/fonts/opentype/noto/NotoSerifCJK* \
    && rm -rf /var/lib/apt/lists/*
RUN groupadd --gid 65000 postdot-browser \
    && useradd --uid 65000 --gid 65000 --no-create-home --home-dir /run/chromium --shell /usr/sbin/nologin postdot-browser \
    && groupadd --gid 65100 postdot-proxy \
    && useradd --uid 65100 --gid 65100 --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin postdot-proxy \
    && mkdir -p /profiles /run/chromium \
    && chown 65000:65000 /profiles /run/chromium \
    && chmod 0700 /profiles /run/chromium
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY *.mjs entrypoint.sh ./
ENTRYPOINT ["/bin/sh", "/app/entrypoint.sh"]
