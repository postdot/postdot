FROM oven/bun:1-alpine

WORKDIR /app

COPY relay.ts server.ts ./

RUN mkdir -p /data && chown -R bun:bun /app /data

USER bun

ENV PORT=8787
ENV HOST=0.0.0.0
ENV POSTDOT_RELAY_DB_PATH=/data/relay.sqlite

EXPOSE 8787

VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["bun", "run", "server.ts"]
