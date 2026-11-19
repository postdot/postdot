<!-- cspell:ignore pinojs BLRP -->

# OpenTelemetry export on Bun (OPS-706)

Date: 2026-11-20
Status: research complete
Spec: [SPEC-016 Diagnosing a running installation](../specs/SPEC-016-diagnosing-a-running-installation.md), Part 3
Runtime verified: Bun 1.4.4 (`linux-x64`), Elysia `2.0.0-exp.64`, Pino `10.3.1`

## Question

What is the cheapest reliable way to add an optional OpenTelemetry export (traces for HTTP requests, scheduled work, and outgoing platform calls; logs) configured only with the standard `OTEL_*` environment variables, off by default, on Bun?

## Summary recommendation

Skip `@opentelemetry/sdk-node`, `@opentelemetry/auto-instrumentations-node`, `@elysiajs/opentelemetry`, `@elysia/opentelemetry`, and `pino-opentelemetry-transport`. None of the Node hook-based auto-instrumentations cover `Bun.serve()`, Bun's native `fetch()`, or static ESM imports in Postdot's single-file production bundle (`/app/postdot.js`), and the third-party wrappers either fail on Elysia 2.0 or break when bundled without `node_modules`.

Instead, use the small core OpenTelemetry packages (`@opentelemetry/api`, `@opentelemetry/sdk-trace`, `@opentelemetry/sdk-logs`, `@opentelemetry/exporter-trace-otlp-http`, `@opentelemetry/exporter-logs-otlp-http`, `@opentelemetry/exporter-trace-otlp-proto`, `@opentelemetry/exporter-logs-otlp-proto`, `@opentelemetry/resources`, `@opentelemetry/context-async-hooks`, and `@opentelemetry/core`) with four thin manual integration points (~110 lines of application code total):

1. A lazy startup initializer that checks `OTEL_SDK_DISABLED` and `OTEL_EXPORTER_OTLP_ENDPOINT` (plus `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` and `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`) and returns immediately when unset, registering no providers, processors, or hooks.
2. A 34-line Elysia plugin using `.wrap()` and `.transform()` for incoming HTTP server spans and W3C `traceparent` extraction.
3. A 25-line wrapper at Postdot's two outbound HTTP choke points (`createNodeHttpRequester` in `packages/custom-http/src/node-requester.ts` and `effectFetcher` in `apps/api/src/modules/workflow/providers/effect-fetcher.ts`, plus the provider runtime fetchers) for outgoing platform client spans and `traceparent` injection.
4. A 25-line in-process Pino `DestinationStream` wrapper in `apps/api/src/plugins/logger.ts` and a 16-line helper around background scheduler runs (`NextEventScheduler` / worker batches).

---

## 1. `@opentelemetry/sdk-node` and Node auto-instrumentations on Bun

### Packages tested

- `@opentelemetry/api@1.10.0` ([open-telemetry/opentelemetry-js](https://github.com/open-telemetry/opentelemetry-js))
- `@opentelemetry/sdk-node@0.301.2` ([open-telemetry/opentelemetry-js](https://github.com/open-telemetry/opentelemetry-js/tree/main/experimental/packages/opentelemetry-sdk-node))
- `@opentelemetry/auto-instrumentations-node@0.83.1` ([open-telemetry/opentelemetry-js-contrib](https://github.com/open-telemetry/opentelemetry-js-contrib/tree/main/metapackages/auto-instrumentations-node))
- `@opentelemetry/instrumentation-http@0.301.2`
- `@opentelemetry/instrumentation-undici@0.35.1`
- `@opentelemetry/instrumentation-pino@0.71.0`
- `@opentelemetry/sdk-trace@3.1.1` (replaces `@opentelemetry/sdk-trace-base` and `@opentelemetry/sdk-trace-node` in the v3 SDK line paired with `@opentelemetry/api@1.10.0`)

### Verification results from running code on Bun 1.4.4

A throwaway probe started `NodeSDK` with `InMemorySpanExporter`, `SimpleSpanProcessor({ exporter })`, and `getNodeAutoInstrumentations()`, then exercised `AsyncLocalStorage`, `Bun.serve()`, `Elysia.listen()`, global `fetch()`, `node:http.request()`, `node:http.createServer()`, and `pino`.

| Capability | Result on Bun 1.4.4 | Root cause verified by probe |
| --- | --- | --- |
| `AsyncLocalStorage` context propagation (`@opentelemetry/context-async-hooks@3.1.1`) | **Works** | Active span IDs propagate across `async`/`await`, `Bun.sleep()`, `setTimeout`, and nested `tracer.startActiveSpan()` calls. |
| Incoming requests to `Bun.serve()` and Elysia | **Does not work (0 spans)** | `Bun.serve()` uses Bun's native HTTP server rather than `node:http.Server`. `@opentelemetry/instrumentation-http` never sees incoming requests. |
| Outgoing `globalThis.fetch()` | **Does not work (0 spans, no `traceparent` header)** | `@opentelemetry/instrumentation-undici` subscribes to Node's `diagnostics_channel` (`undici:request:create`). Bun's native `fetch()` does not use `undici` and does not emit those events. |
| Outgoing `node:http.request` via static ESM `import { request } from 'node:http'` or dynamic `await import('node:http')` | **Does not work (0 spans, no `traceparent` header)** | `@opentelemetry/instrumentation-http` relies on `require-in-the-middle` / `import-in-the-middle`. Under Bun, ESM imports of `node:http` (as used in [`packages/custom-http/src/node-requester.ts`](../../packages/custom-http/src/node-requester.ts)) are not monkey-patched. |
| Outgoing `node:http.request` via CJS `require('node:http')` called *after* `sdk.start()` | **Works only in unbundled CJS** | `require-in-the-middle` intercepts CJS `require('node:http')` after `sdk.start()`, creating a `CLIENT` span and injecting `traceparent`. However, Postdot uses ESM (`"type": "module"`) and bundles `apps/api` into a single file (`bun build --target bun`), where module-loader hooks do not run. |
| `@opentelemetry/instrumentation-pino` with ESM `import pino from 'pino'` | **Does not work** | `import pino from 'pino'` (as used in [`apps/api/src/plugins/logger.ts`](../../apps/api/src/plugins/logger.ts)) is not intercepted by `require-in-the-middle`; no `trace_id` or `span_id` fields are injected unless `pino` is loaded via CJS `require('pino')` after `sdk.start()`. |

---

## 2. Elysia's official OpenTelemetry plugin

### Package status and versions

The plugin repository ([elysiajs/opentelemetry](https://github.com/elysiajs/opentelemetry)) has been published under two npm package names following Elysia's scope migration (matching `@elysia/static@2.0.0-beta.2` vs `@elysiajs/openapi@2.0.0-exp.0` in [`apps/api/package.json`](../../apps/api/package.json)):

1. **`@elysiajs/opentelemetry`**: latest version is `1.4.11` (published 2026-04-03), peer dependency `"elysia": ">= 1.4.0"`.
2. **`@elysia/opentelemetry`**: latest stable tag is `1.4.12`, and the Elysia 2.0 pre-release tag is `2.0.0-rc.0` (published 2026-10-19), peer dependency `"elysia": ">= 2.0.0-rc.0"`. Both depend directly on `@opentelemetry/api@^1.9.0`, `@opentelemetry/sdk-node@^0.200.0`, and `@opentelemetry/instrumentation@^0.200.0`.

### Compatibility and behavior with `elysia@2.0.0-exp.64`

Both packages were executed against Postdot's exact `elysia@2.0.0-exp.64`:

1. **`@elysiajs/opentelemetry@1.4.11` crashes immediately on Elysia 2.0**:
   - Elysia 2.0 requires the trace capability (`import { trace } from 'elysia/trace'`) before calling `.trace()`. Mounting `@elysiajs/opentelemetry@1.4.11` throws `Error: [Elysia] .trace() requires the trace capability: import { trace } from 'elysia/trace' and .use(trace())`.
   - Even when `.use(trace())` is mounted manually beforehand, `@elysiajs/opentelemetry@1.4.11` uses the Elysia 1.x `.wrap((fn, request) => ...)` signature; in Elysia 2.0 `.wrap(fn => request => ...)` is a higher-order wrapper invoked at router compile time, so `request` is `undefined` and startup crashes with `TypeError: undefined is not an object (evaluating 'request.headers')`.
   - Furthermore, `@elysiajs/opentelemetry@1.4.11` unconditionally records all request headers, cookies, raw request bodies (`http.request.body`), and raw response bodies (`http.response.body`) as span attributes, violating SPEC-016's privacy rule that secrets and post content never leave the instance.

2. **`@elysia/opentelemetry@2.0.0-rc.0` runs on `elysia@2.0.0-exp.64`, but has four defects for Postdot**:
   - **Hard dependency on `@opentelemetry/sdk-node`**: It imports `NodeSDK` from `@opentelemetry/sdk-node` at top level and auto-starts `new NodeSDK(...).start()` if no global `TracerProvider` delegate is registered (`shouldStartNodeSDK`), pulling the full `NodeSDK` dependency tree into the bundle.
   - **Wrong status code and span name on early responses**: When a `.request()` hook returns a `Response` early (such as Postdot's `503 recovery_hold` in [`apps/api/src/app.ts`](../../apps/api/src/app.ts)) or when an auth `.macro({ auth: { derive } })` short-circuits via `status(401, ...)` (in [`apps/api/src/plugins/auth.ts`](../../apps/api/src/plugins/auth.ts)), `@elysia/opentelemetry@2.0.0-rc.0` reads `context.set.status ?? 200` instead of the returned `Response.status`. In our probe, a `503` response from `.request()` was recorded as span name `"Root"` with `"http.response.status_code": 200` and `status.code: 0` (unset/OK).
   - **Lifecycle span noise and `.trace()` overhead**: It enables Elysia's `.trace('global', ...)` capability across all routes and emits separate child spans for internal Elysia lifecycle hooks (`Request`, `Parse`, `Transform`, `BeforeHandle`, `Handle`, `AfterHandle`, `MapResponse`, `AfterResponse`, `Error`) on every HTTP request.
   - **Private OpenTelemetry context mutation**: Its `setParent` helper mutates `context.active()._currentContext?.set(...)` directly instead of scoping spans with `context.with(...)`.

---

## 3. Pino logs to OTLP on Bun

### Packages tested

- `pino-opentelemetry-transport@5.0.0` ([pinojs/pino-opentelemetry-transport](https://github.com/pinojs/pino-opentelemetry-transport), peer dependency `"pino": "^10.0.0"`)
- `@opentelemetry/sdk-logs@3.1.1` + `@opentelemetry/exporter-logs-otlp-http@0.301.2` + `@opentelemetry/exporter-logs-otlp-proto@0.301.2` ([open-telemetry/opentelemetry-js](https://github.com/open-telemetry/opentelemetry-js))

### Why `pino-opentelemetry-transport` fails in Postdot's architecture

Running `pino-opentelemetry-transport@5.0.0` with `pino@10.3.1` on Bun 1.4.4 exposed four concrete incompatibilities:

1. **Breaks in Postdot's single-file production bundle**: [`Dockerfile`](../../Dockerfile) builds `apps/api/dist/index.js` with `bun build ./src/index.ts --outdir ./dist --target bun --minify` and copies only `/out/postdot.js` into the `oven/bun:1.4.4-slim` runtime image without `node_modules`. `pino.transport({ target: 'pino-opentelemetry-transport' })` uses `thread-stream` to spawn a worker thread from disk (`thread-stream/lib/worker.js`) and dynamically resolve `'pino-opentelemetry-transport'`. Running a `bun build --target bun --minify` bundle outside `node_modules` failed immediately in our probe (`Bundled pino.transport error: The object can not be cloned`).
2. **Cannot be called in-process as a destination stream**: Calling `await pinoOtelTransport(opts)` directly without `pino.transport()` fails with `Error: This transport is not compatible with the current version of pino` because `pino-opentelemetry-transport` passes `expectPinoConfig: true` to `pino-abstract-transport`, which requires `workerData.workerData.pinoWillSendConfig === true` from a `thread-stream` worker handshake.
3. **Throws `TypeError: Invalid input type` on Postdot's ISO timestamps**: [`createPostdotLogger`](../../apps/api/src/plugins/logger.ts) uses `timestamp: pino.stdTimeFunctions.isoTime` (producing `"time":"2026-11-19T..."`). `pino-opentelemetry-transport`'s `toOpenTelemetry()` forwards `sourceObject.time` unmodified to `logger.emit({ timestamp: time })`. `@opentelemetry/core`'s `timeInputToHrTime()` only accepts `number`, `Date`, or `[number, number]` (`HrTime`), throwing `TypeError: Invalid input type` inside the worker when given an ISO string unless `ignoreTimestamp: true` is configured.
4. **Loses active trace context across the worker boundary**: Because `thread-stream` runs in a separate worker thread, `api.context.active()` inside `pino-opentelemetry-transport` has no access to the main thread's `AsyncLocalStorage` span context (`traceId: undefined, spanId: undefined`). It only attaches trace correlation if `trace_id`, `span_id`, and `trace_flags` were already serialized into the JSON log line.

### Why a direct in-process `@opentelemetry/sdk-logs` bridge works cleanly

An in-process Pino `DestinationStream` wrapper (or Pino `hooks.logMethod`) around `@opentelemetry/sdk-logs` (`LoggerProvider` + `BatchLogRecordProcessor` + `OTLPLogExporter`) was verified on Bun 1.4.4:

- It writes each log line to `process.stdout` (preserving Postdot's existing JSON or pretty stdout logs unchanged) and emits a structured OpenTelemetry `LogRecord` in the same synchronous `write(line)` call.
- Because `otelLogger.emit({ ..., context: context.active() })` runs synchronously on the request or worker thread while the span is active in `AsyncLocalStorage`, `@opentelemetry/sdk-logs` automatically populates `spanContext.traceId`, `spanContext.spanId`, and `spanContext.traceFlags` on the exported OTLP log record without polluting stdout JSON unless desired.
- It converts ISO timestamp strings via `Date.parse(time)` so `timeInputToHrTime()` succeeds.
- It bundles cleanly into a single file via `bun build --target bun --minify` with no worker threads and no external files on disk.

---

## 4. Manual spans with `@opentelemetry/api` alone

Because `AsyncLocalStorageContextManager` (`@opentelemetry/context-async-hooks`) and `W3CTraceContextPropagator` (`@opentelemetry/core`) work on Bun 1.4.4, manual spans using `@opentelemetry/api` require very little code at Postdot's existing architectural boundaries. All three snippets below were verified together in a single running probe.

### A. Incoming HTTP requests in Elysia (~34 lines)

In [`apps/api/src/app.ts`](../../apps/api/src/app.ts), an Elysia plugin using `.wrap()` and `.transform()` covers every route, early `.request()` responses (such as the `503` recovery hold), auth macro rejections (`401`/`403`/`404`), Better Auth `.mount()`, and matched route templates (`http.route`):

```ts
function createHttpTracingPlugin(enabled: boolean) {
    if (!enabled) return new Elysia({ name: 'postdot-otel-http-disabled' })
    const tracer = trace.getTracer('postdot-api')
    return new Elysia({ name: 'postdot-otel-http' })
        .wrap(fn => request => {
            const url = new URL(request.url)
            if (url.pathname === '/health' || url.pathname === '/ready') return fn(request)
            const parentCtx = propagation.extract(
                context.active(),
                Object.fromEntries(request.headers.entries())
            )
            return tracer.startActiveSpan(
                `${request.method} ${url.pathname}`,
                {
                    kind: SpanKind.SERVER,
                    attributes: {
                        'http.request.method': request.method,
                        'url.path': url.pathname,
                        'url.scheme': url.protocol.replace(':', ''),
                    },
                },
                parentCtx,
                async span => {
                    try {
                        const response = await fn(request)
                        span.setAttribute('http.response.status_code', response.status)
                        if (response.status >= 500) span.setStatus({ code: SpanStatusCode.ERROR })
                        return response
                    } catch (error) {
                        span.recordException(error instanceof Error ? error : String(error))
                        span.setStatus({ code: SpanStatusCode.ERROR })
                        throw error
                    } finally {
                        span.end()
                    }
                }
            )
        })
        .transform(({ request, route }) => {
            if (!route) return
            const span = trace.getActiveSpan()
            span?.updateName(`${request.method} ${route}`)
            span?.setAttribute('http.route', route)
        })
        .as('global')
}
```

### B. Outgoing platform HTTP calls (~25 lines)

Postdot routes outgoing platform HTTP calls through two shared primitives:
- [`createNodeHttpRequester`](../../packages/custom-http/src/node-requester.ts) in `@postdot/custom-http` (used by `createNetworkControlledFetcher`, `createNetworkControlledBinaryFetcher`, `createCustomHttpTransport`, Mastodon, Instagram, project webhooks, media URL imports, and identity image fetches).
- [`effectFetcher`](../../apps/api/src/modules/workflow/providers/effect-fetcher.ts) in `apps/api` (used by all 9 built-in provider publication workers: Bluesky, Dev.to, Discord, Facebook, Instagram, LinkedIn, Mastodon, Telegram, and X), plus the provider OAuth/comments/analytics fetchers in [`apps/api/src/index.ts`](../../apps/api/src/index.ts).

Wrapping a `fetch`-compatible function or `CustomHttpRequester` with `@opentelemetry/api` takes ~25 lines, records only safe attributes (`http.request.method`, `server.address`, `url.path` without query string or credentials, `http.response.status_code`), and attaches the child span to the enclosing HTTP request or scheduler span via `AsyncLocalStorage`:

```ts
export function wrapFetcherWithOtel(
    baseFetcher: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
    provider?: string
): typeof fetch {
    const tracer = trace.getTracer('postdot-http-client')
    return (async (input: string | URL | Request, init?: RequestInit) => {
        const req = input instanceof Request ? input : new Request(input.toString(), init)
        const url = new URL(req.url)
        return tracer.startActiveSpan(
            `${req.method} ${url.hostname}`,
            {
                kind: SpanKind.CLIENT,
                attributes: {
                    'http.request.method': req.method,
                    'server.address': url.hostname,
                    'url.path': url.pathname,
                    ...(provider ? { 'postdot.provider': provider } : {}),
                },
            },
            async span => {
                try {
                    const response = await baseFetcher(input, init)
                    span.setAttribute('http.response.status_code', response.status)
                    if (response.status >= 500) span.setStatus({ code: SpanStatusCode.ERROR })
                    return response
                } catch (error) {
                    span.recordException(error instanceof Error ? error : String(error))
                    span.setStatus({ code: SpanStatusCode.ERROR })
                    throw error
                } finally {
                    span.end()
                }
            }
        )
    }) as typeof fetch
}
```

Note on outgoing `traceparent` headers: injecting `traceparent` into requests sent to third-party social platforms (Mastodon, Bluesky, X, LinkedIn, Meta, Discord, Telegram, Dev.to) or user-configured webhooks exposes internal trace and span IDs to external servers and can trip strict CORS or header allowlists. Outgoing platform calls should create `SpanKind.CLIENT` spans **without** injecting `traceparent` into external third-party requests.

### C. Scheduled work runs (~16 lines)

Wrapping each due work item in [`createPublicationWorker`](../../apps/api/src/modules/workflow/worker.ts) (`publication`, `manual-due`, `reply`, `first-comment`), [`createWebhookDeliveryRuntime`](../../apps/api/src/modules/webhooks/runtime.ts), [`createNotificationEmailRuntime`](../../apps/api/src/modules/notifications/email-runtime.ts), [`createMediaReconciliationRuntime`](../../apps/api/src/modules/media/runtime.ts), and [`createVideoPosterRuntime`](../../apps/api/src/video-posters.ts) takes one helper:

```ts
export async function withScheduledWorkSpan<T>(
    name: string,
    attributes: Record<string, string | number | boolean>,
    work: () => Promise<T>
): Promise<T> {
    return trace.getTracer('postdot-worker').startActiveSpan(
        name,
        { kind: SpanKind.INTERNAL, attributes },
        async span => {
            try {
                return await work()
            } catch (error) {
                span.recordException(error instanceof Error ? error : String(error))
                span.setStatus({ code: SpanStatusCode.ERROR })
                throw error
            } finally {
                span.end()
            }
        }
    )
}
```

In our verification probe, calling `tracedFetch()` inside `withScheduledWorkSpan('worker.publication.deliver', ...)` automatically linked the outgoing `POST` client span (`parentSpanId: "429786debcb7fb9e"`) to the enclosing `worker.publication.deliver` span (`spanId: "429786debcb7fb9e"`).

---

## 5. Package weight, container image impact, and startup cost when off

### Container architecture context

In [`Dockerfile`](../../Dockerfile), the final `oven/bun:1.4.4-slim` stage does **not** copy `node_modules`. It copies only `/out/postdot.js` (produced by `bun build ./src/index.ts --outdir ./dist --target bun --minify`), SQL migrations, web assets, and `postdot-poster`. In [`scripts/measure-footprint.ts`](../../scripts/measure-footprint.ts), the API bundle budget is 15 MiB (`API_ARTIFACT_BUDGET_BYTES = 15 * 1024 * 1024`), idle RSS target is 150 MiB, and hard ceiling is 250 MiB.

### Measured bundle weight and `node_modules` size

Each configuration was bundled with `Bun.build({ target: 'bun', minify: true })` on Bun 1.4.4 and measured:

| Configuration | Transitive npm packages in build stage | `node_modules` disk size (build stage) | Added to `/app/postdot.js` (minified) | Added to `/app/postdot.js` (gzip) |Cold start median (standalone micro-bundle, export off) |
| --- | --- | --- | --- | --- | --- |
| Baseline (no OTel) | 0 | 0 MiB | 0 KiB | 0 KiB | 3.04 ms |
| `@opentelemetry/api` only | 1 | 0.65 MiB | +11.3 KiB (11,549 B) | +3.6 KiB (3,723 B) | 4.25 ms |
| **Recommended minimal OTel stack** (`http/json` only) | 12 | 13.08 MiB | **+79.0 KiB** (80,857 B) | **+23.2 KiB** (23,723 B) | 15.82 ms (standalone) / +3.84 ms (on top of Elysia + Pino + `node:http`) |
| **Recommended minimal OTel stack** (`http/protobuf` + `http/json`) | 14 | 13.52 MiB | **+91.5 KiB** (93,696 B) | **+26.1 KiB** (26,698 B) | +4.10 ms (on top of Elysia + Pino + `node:http`) |
| `@opentelemetry/sdk-node` | 67 | 38.40 MiB | +604.6 KiB (619,066 B) | +162.5 KiB (166,412 B) | 31.44 ms |
| `@opentelemetry/sdk-node` + `@opentelemetry/auto-instrumentations-node` | 243+ | 214.15 MiB | +1,880.4 KiB (1,925,536 B) | +349.9 KiB (358,339 B) | 76.27 ms |

### Startup and runtime cost when export is off (`OTEL_EXPORTER_OTLP_ENDPOINT` unset)

1. **Container image size**: Adding the minimal OTel stack increases `/app/postdot.js` by **81 to 94 KiB** (0.6% of the 15 MiB API artifact budget). Because `@opentelemetry/exporter-trace-otlp-proto` and `@opentelemetry/exporter-logs-otlp-proto` use `@opentelemetry/otlp-transformer`'s self-contained binary encoder rather than `protobufjs`, supporting both `http/protobuf` (the OpenTelemetry specification default) and `http/json` costs only 12.5 KiB extra.
2. **Startup and runtime cost when off**:
   - When `OTEL_SDK_DISABLED=true` or none of `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, or `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` is set in the environment:
     - No `AsyncLocalStorageContextManager`, `TracerProvider`, `LoggerProvider`, `BatchSpanProcessor`, `BatchLogRecordProcessor`, `OTLPTraceExporter`, `OTLPLogExporter`, or resource detectors are instantiated.
     - No background timers, batch queues, or HTTP connections are created.
     - `createHttpTracingPlugin(false)` returns an empty `new Elysia({ name: 'postdot-otel-http-disabled' })`, adding zero lifecycle hooks or wrapper closures to Elysia's compiled router.
     - `createPostdotLogger` uses its existing stdout stream directly without the OTel log bridge stream.
     - Outgoing fetchers are passed through unwrapped (or if `NoopTracer.startActiveSpan` in `@opentelemetry/api` is called directly, our 1,000,000-iteration benchmark measured **118.5 nanoseconds per call** and zero heap allocations after warmup).
3. **Standard `OTEL_*` environment variables verified**:
   - Running `OTLPTraceExporter`, `OTLPLogExporter`, and `detectResources({ detectors: [envDetector] })` against a local `Bun.serve()` OTLP collector confirmed native support for `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS` (including URL-encoded values such as `Authorization=Basic%20...`), `OTEL_EXPORTER_OTLP_TIMEOUT`, `OTEL_SERVICE_NAME`, `OTEL_RESOURCE_ATTRIBUTES`, `OTEL_BSP_*`, and `OTEL_BLRP_*`.
   - For Studio's Diagnostics / Settings display (SPEC-016 Owner Decision 3: "Studio shows whether export is on"), a small pure helper in `apps/api/src/config.ts` can expose `{ enabled: boolean, endpoint: string | null, protocol: 'http/protobuf' | 'http/json', serviceName: string }` without ever exposing `OTEL_EXPORTER_OTLP_HEADERS` (which often carries collector bearer tokens or Basic auth credentials).

---

## Recommendation, effort estimate, and risks

### Recommended implementation for OPS-706

1. **Dependencies in `apps/api/package.json`**:
   Add only:
   - `@opentelemetry/api@1.10.0`
   - `@opentelemetry/context-async-hooks@3.1.1`
   - `@opentelemetry/core@3.1.1`
   - `@opentelemetry/resources@3.1.1`
   - `@opentelemetry/sdk-trace@3.1.1`
   - `@opentelemetry/sdk-logs@3.1.1`
   - `@opentelemetry/exporter-trace-otlp-http@0.301.2`
   - `@opentelemetry/exporter-logs-otlp-http@0.301.2`
   - `@opentelemetry/exporter-trace-otlp-proto@0.301.2`
   - `@opentelemetry/exporter-logs-otlp-proto@0.301.2`
   (Update `THIRD_PARTY_NOTICES.md` with the Apache-2.0 notice for `@opentelemetry/*`.)

2. **Activation rule (`apps/api/src/config.ts` and `apps/api/src/telemetry.ts`)**:
   - Export is **off** unless `OTEL_SDK_DISABLED !== 'true'` and at least one of `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, or `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` is a non-empty valid `http:` or `https:` URL.
   - Select the protobuf (`*-otlp-proto`) or JSON (`*-otlp-http`) exporter according to `OTEL_EXPORTER_OTLP_PROTOCOL` (defaulting to `http/protobuf` per the OTLP specification).
   - Register a shutdown hook in `createShutdownDependencies` ([`apps/api/src/index.ts`](../../apps/api/src/index.ts)) so `tracerProvider.shutdown()` and `loggerProvider.shutdown()` flush pending batches on `SIGINT`/`SIGTERM` with a bounded timeout.

3. **Four instrumentation points (~110 lines total)**:
   - **HTTP server requests**: 34-line Elysia `.wrap()` + `.transform()` plugin in `apps/api/src/plugins/telemetry.ts`, skipping `/health` and `/ready` probes to avoid collector noise from Docker `HEALTHCHECK` every 30 seconds.
   - **Pino logs**: 25-line destination stream wrapper in [`apps/api/src/plugins/logger.ts`](../../apps/api/src/plugins/logger.ts) that tee-writes to stdout (or pretty stream) and emits an OpenTelemetry `LogRecord` with `context: context.active()` when OTel logging is active. Note: when `OTEL_*` export is enabled, request/error logging should emit to the OTel `Logger` even if `LOG_LEVEL` stdout logging is configured conservatively.
   - **Scheduled work**: 16-line `withScheduledWorkSpan` wrapper around job execution in [`apps/api/src/modules/workflow/worker.ts`](../../apps/api/src/modules/workflow/worker.ts) (`publication`, `manual-due`, `reply`, `first-comment`) and the background runtimes (`webhookRuntime`, `emailRuntime`, `mediaMaintenance`, `posterRuntime`).
   - **Outgoing platform HTTP calls**: 25-line span wrapper around [`createNodeHttpRequester`](../../packages/custom-http/src/node-requester.ts) and [`effectFetcher`](../../apps/api/src/modules/workflow/providers/effect-fetcher.ts) (plus provider OAuth/analytics fetchers), recording `http.request.method`, `server.address`, `url.path` (never query strings or path secrets such as Telegram bot tokens or custom-HTTP path secrets!), and `http.response.status_code`.

### Effort estimate

- **1 to 1.5 engineering days** total:
  - ~0.5 day for `apps/api/src/telemetry.ts`, `config.ts` parsing/redacted status summary, shutdown flush, and `THIRD_PARTY_NOTICES.md`.
  - ~0.5 day for the Elysia HTTP plugin, Pino log stream bridge, worker/scheduler spans, and outgoing HTTP requester/fetcher spans (with path-secret scrubbing for Telegram `/bot<token>/...` and custom-HTTP secret path segments).
  - ~0.5 day for unit and integration tests using a local `Bun.serve()` mock OTLP collector verifying traces, parent-child propagation, log-to-trace correlation, and zero-overhead no-op behavior when `OTEL_EXPORTER_OTLP_ENDPOINT` is unset.

### Risks and mitigations

1. **Path secrets in outgoing URLs (Telegram and Custom HTTP path auth)**:
   - *Risk*: Telegram Bot API URLs contain `/bot<token>/<method>`, and custom HTTP channels support `authentication.kind === 'path'` ([`packages/custom-http/src/transport.ts`](../../packages/custom-http/src/transport.ts)). Recording raw `url.path` or `url.full` on outgoing client spans would leak credentials to the operator's collector.
   - *Mitigation*: Record only `http.request.method`, `server.address`, `postdot.provider`, and `http.response.status_code` on outgoing client spans, or redact `/bot[^/]+/` and secret path segments before setting `url.path`. Never record `url.query`, request headers, or request/response bodies.
2. **`OTEL_EXPORTER_OTLP_HEADERS` secret exposure in Studio or Diagnostics report**:
   - *Risk*: Operators authenticating to managed collectors (Grafana Cloud, SigNoz Cloud, Honeycomb) put API tokens in `OTEL_EXPORTER_OTLP_HEADERS`.
   - *Mitigation*: Studio and the shareable diagnostics report must only show whether OpenTelemetry export is enabled and the sanitized collector origin/host, never `OTEL_EXPORTER_OTLP_HEADERS` or URL userinfo.
3. **Collector unreachable or slow during shutdown**:
   - *Risk*: `BatchSpanProcessor.shutdown()` and `BatchLogRecordProcessor.shutdown()` wait up to `OTEL_EXPORTER_OTLP_TIMEOUT` (default 10s) to flush, which could delay container stop if the collector is down.
   - *Mitigation*: Bound the telemetry flush during shutdown with a short timeout (for example 2,000 ms) so process drain cannot hang on a dead collector.
4. **OpenTelemetry JS v3 experimental package versioning**:
   - *Risk*: In the OpenTelemetry JS repository, `@opentelemetry/sdk-trace@3.1.1` and `@opentelemetry/sdk-logs@3.1.1` pair with `@opentelemetry/exporter-*-otlp-*@0.301.2` and `@opentelemetry/api@1.10.0`. Mixing v2 (`2.x` / `0.200.x`) and v3 (`3.x` / `0.301.x`) packages causes peer dependency mismatches or constructor signature differences (in v3, `SimpleSpanProcessor` and `BatchSpanProcessor` take `{ exporter }` rather than `(exporter)`).
   - *Mitigation*: Pin exact versions from the matching release train (`1.10.0` / `3.1.1` / `0.301.2`) in `apps/api/package.json`.
