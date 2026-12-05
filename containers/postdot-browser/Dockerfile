# cspell:ignore xauth
FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates chromium fonts-liberation iptables xauth xvfb \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY *.mjs entrypoint.sh ./
ENTRYPOINT ["/bin/sh", "/app/entrypoint.sh"]
