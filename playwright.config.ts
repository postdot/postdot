import { createServer } from 'node:net'
import { basename, join, resolve } from 'node:path'

import { defineConfig, devices } from '@playwright/test'

import { createE2ERuntimeResources } from './scripts/e2e-runtime'

const rootDirectory = process.cwd()
// A developer's own opt-out would lock the telemetry switch the specs exercise.
delete process.env.DO_NOT_TRACK
const productionWeb = process.env.POSTDOT_E2E_PRODUCTION_WEB === 'true'
const separateStudio = process.env.POSTDOT_E2E_SEPARATE_STUDIO === 'true'
const nativeSession = process.env.POSTDOT_E2E_NATIVE_SESSION === 'true'
const authIp = process.env.POSTDOT_E2E_AUTH_IP === 'true'
const cloudflareStudio = process.env.POSTDOT_E2E_CLOUDFLARE_STUDIO === 'true'
const useMailpit = process.env.POSTDOT_E2E_MAILPIT === 'true'
const tlsProxy = process.env.POSTDOT_E2E_TLS_PROXY === 'true'
const realtimeAcceptance = process.env.POSTDOT_E2E_REALTIME_ACCEPTANCE === 'true'
// Extensions need the full Chromium: the headless shell of the other tests cannot load one.
const extension = process.env.POSTDOT_E2E_EXTENSION === 'true'
const experienceAudit = process.env.POSTDOT_EXPERIENCE_AUDIT === 'true'
if (cloudflareStudio && (!separateStudio || nativeSession || authIp))
    throw new Error('Cloudflare Studio acceptance requires its own isolated production Studio mode')
if (authIp && (!separateStudio || nativeSession))
    throw new Error('Authentication IP acceptance requires its own isolated production API mode')
if (nativeSession && !separateStudio)
    throw new Error('Native session acceptance requires the isolated production API mode')
if (separateStudio && (!productionWeb || !tlsProxy))
    throw new Error('Separate Studio acceptance requires production web assets and the TLS proxy')
if (tlsProxy && !realtimeAcceptance && !separateStudio)
    throw new Error('The TLS proxy requires isolated realtime acceptance')
const runtime = await createE2ERuntimeResources()
const { apiOrigin, apiPort, dataDirectory, mediaDirectory, webOrigin, webPort } = runtime
const receiverPort = await allocateTestPort('POSTDOT_E2E_RECEIVER_PORT', [apiPort, webPort])
if (receiverPort !== undefined) process.env.POSTDOT_E2E_RECEIVER_PORT = String(receiverPort)
const tlsProxyPort = tlsProxy
    ? await allocateTestPort('POSTDOT_E2E_TLS_PROXY_PORT', [
          apiPort,
          webPort,
          ...(receiverPort === undefined ? [] : [receiverPort]),
      ])
    : undefined
if (tlsProxyPort !== undefined) process.env.POSTDOT_E2E_TLS_PROXY_PORT = String(tlsProxyPort)
const cloudflareIngressPort = cloudflareStudio
    ? await allocateTestPort('POSTDOT_E2E_CLOUDFLARE_INGRESS_PORT', [
          apiPort,
          webPort,
          receiverPort!,
          tlsProxyPort!,
      ])
    : undefined
if (cloudflareIngressPort !== undefined)
    process.env.POSTDOT_E2E_CLOUDFLARE_INGRESS_PORT = String(cloudflareIngressPort)
const browserOrigin = tlsProxyPort === undefined ? webOrigin : `https://127.0.0.1:${tlsProxyPort}`
process.env.POSTDOT_E2E_ORIGIN = browserOrigin

async function allocateTestPort(variable: string, reserved: readonly number[]): Promise<number> {
    const configured = process.env[variable]
    if (configured !== undefined) {
        const port = Number(configured)
        if (!Number.isInteger(port) || port < 1 || port > 65_535 || reserved.includes(port))
            throw new Error(`Invalid isolated E2E port: ${variable}`)
        return port
    }
    const port = await new Promise<number>((resolvePort, reject) => {
        const socket = createServer()
        socket.once('error', reject)
        socket.listen(0, '127.0.0.1', () => {
            const address = socket.address()
            if (address === null || typeof address === 'string') {
                socket.close(() => reject(new Error('E2E port allocation failed')))
                return
            }
            socket.close(error => (error ? reject(error) : resolvePort(address.port)))
        })
    })
    return reserved.includes(port) ? allocateTestPort(variable, reserved) : port
}

if (useMailpit !== (runtime.mailpit !== undefined)) {
    throw new Error('Mailpit E2E resources are not configured consistently')
}

process.env.POSTDOT_E2E_API_PORT = String(apiPort)
process.env.POSTDOT_E2E_DATA_DIRECTORY = dataDirectory
process.env.POSTDOT_E2E_WEB_PORT = String(webPort)
if (runtime.mailpit !== undefined) {
    process.env.POSTDOT_E2E_MAILPIT_SMTP_PORT = String(runtime.mailpit.smtpPort)
    process.env.POSTDOT_E2E_MAILPIT_UI_PORT = String(runtime.mailpit.uiPort)
}

const apiEnvironment = {
    NODE_ENV: separateStudio ? 'production' : 'test',
    PORT: String(apiPort),
    DB_FILE_NAME: runtime.databaseFile,
    POSTDOT_E2E_DATA_DIRECTORY: dataDirectory,
    POSTDOT_MIGRATIONS_DIR: resolve(rootDirectory, 'packages/db/migrations'),
    POSTDOT_MEDIA_STORE: 'local',
    POSTDOT_MEDIA_DIRECTORY: mediaDirectory,
    POSTDOT_MEDIA_STORE_ID: 'e2e-local',
    POSTDOT_WEB_ENABLED: separateStudio ? 'false' : 'true',
    POSTDOT_E2E_SEPARATE_STUDIO: String(separateStudio),
    POSTDOT_TRUSTED_PROXIES: authIp || cloudflareStudio ? '127.0.0.1/32,::1/128' : '',
    ...(separateStudio
        ? { POSTDOT_WEB_ASSETS_DIR: join(dataDirectory, 'absent-studio-assets') }
        : {}),
    BETTER_AUTH_URL: tlsProxy ? browserOrigin : apiOrigin,
    BETTER_AUTH_SECRET: 'postdot-e2e-auth-secret-which-is-long-enough',
    POSTDOT_MEDIA_PUBLIC_URL_SECRET: 'postdot-e2e-media-secret-which-is-long-enough',
    POSTDOT_PUBLISHER_ENCRYPTION_KEY:
        '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    POSTDOT_PUBLISHER_ENCRYPTION_KEY_ID: 'e2e-v1',
    POSTDOT_WEB_ORIGIN: browserOrigin,
    POSTDOT_E2E_ALLOW_ADDITIONAL_SIGNUPS: 'true',
    LOG_LEVEL: 'silent',
    LOG_PRETTY: 'false',
    ...(receiverPort === undefined
        ? {}
        : {
              POSTDOT_OUTBOUND_PRIVATE_DESTINATIONS: JSON.stringify([
                  { kind: 'cidr', cidr: '127.0.0.1/32', port: receiverPort, schemes: ['http'] },
              ]),
          }),
    ...(runtime.mailpit === undefined
        ? {}
        : {
              POSTDOT_EMAIL_SMTP_HOST: '127.0.0.1',
              POSTDOT_EMAIL_SMTP_PORT: String(runtime.mailpit.smtpPort),
              POSTDOT_EMAIL_SMTP_SECURE: 'false',
              POSTDOT_EMAIL_FROM: 'Postdot <no-reply@postdot.local>',
          }),
} as const

export default defineConfig({
    testDir: './e2e',
    ...(separateStudio
        ? {
              testMatch: authIp
                  ? '**/auth-client-ip.spec.ts'
                  : nativeSession
                    ? '**/native-session.spec.ts'
                    : '**/separate-studio.spec.ts',
          }
        : {}),
    testIgnore: [
        ...(separateStudio
            ? []
            : [
                  '**/separate-studio.spec.ts',
                  '**/native-session.spec.ts',
                  '**/auth-client-ip.spec.ts',
              ]),
        ...(productionWeb ? ['**/editor-experiment.spec.ts'] : []),
        ...(useMailpit ? [] : ['**/access-219-password-reset.spec.ts']),
        ...(realtimeAcceptance ? [] : ['**/realtime-automatic-acceptance.spec.ts']),
        ...(extension ? [] : ['**/extension.spec.ts']),
        ...(experienceAudit ? [] : ['**/experience/**']),
    ],
    outputDir: join(rootDirectory, 'test-results', basename(dataDirectory)),
    metadata: {
        postdotE2eDataDirectory: dataDirectory,
    },
    // Shards split individual tests rather than whole multi-test files while
    // keeping one sequential worker per shard against the shared API/database.
    fullyParallel: true,
    forbidOnly: Boolean(process.env.CI),
    retries: 0,
    // All specs share one isolated API/database runtime; parallel workers can
    // mutate the instance bootstrap state and make otherwise independent flows
    // observe another test's project or session.
    workers: 1,
    reporter: process.env.CI ? 'github' : 'list',
    globalTeardown: './e2e/global-teardown.ts',
    use: {
        baseURL: browserOrigin,
        ignoreHTTPSErrors: tlsProxy,
        trace: {
            mode: 'retain-on-failure',
            screenshots: false,
            snapshots: true,
            sources: false,
        },
        screenshot: 'only-on-failure',
        video: 'off',
        ...devices['Desktop Chrome'],
    },
    webServer: [
        ...(receiverPort === undefined
            ? []
            : [
                  {
                      command: 'bun ./scripts/e2e-realtime-receiver.ts',
                      url: `http://127.0.0.1:${receiverPort}/ready`,
                      reuseExistingServer: false,
                      gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 10_000 },
                      env: {
                          ...apiEnvironment,
                          NODE_ENV: 'test',
                          POSTDOT_E2E_RECEIVER_PORT: String(receiverPort),
                      },
                  },
              ]),
        {
            command: 'bun ./scripts/e2e-api.ts',
            url: `${apiOrigin}/ready`,
            timeout: 120_000,
            reuseExistingServer: false,
            gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
            env: apiEnvironment,
        },
        {
            command: cloudflareStudio
                ? 'bun ./scripts/e2e-cloudflare-studio.ts'
                : productionWeb
                  ? `bun run --cwd apps/web --bun vite preview --configLoader native --host 127.0.0.1 --port ${webPort} --strictPort --bypass-lock`
                  : `bun run --cwd apps/web i18n:compile && bun run --cwd apps/web --bun vite --configLoader native --host 127.0.0.1 --port ${webPort} --strictPort --bypass-lock`,
            url: cloudflareStudio ? webOrigin.replace('http:', 'https:') : webOrigin,
            ignoreHTTPSErrors: cloudflareStudio,
            timeout: 120_000,
            reuseExistingServer: false,
            gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
            env: {
                ...(cloudflareStudio
                    ? {
                          ...apiEnvironment,
                          POSTDOT_E2E_CLOUDFLARE_STUDIO: 'true',
                          POSTDOT_E2E_API_PORT: String(apiPort),
                          POSTDOT_E2E_WEB_PORT: String(webPort),
                          POSTDOT_E2E_TLS_PROXY_PORT: String(tlsProxyPort),
                          POSTDOT_E2E_CLOUDFLARE_INGRESS_PORT: String(cloudflareIngressPort),
                      }
                    : {}),
                POSTDOT_API_ORIGIN: apiOrigin,
                POSTDOT_VERSION: '',
                POSTDOT_REVISION: '',
                NODE_ENV: 'test',
            },
        },
        ...(tlsProxyPort === undefined
            ? []
            : [
                  {
                      command: 'bun ./scripts/e2e-realtime-tls-proxy.ts',
                      url: `${browserOrigin}/__realtime_tls_ready`,
                      ignoreHTTPSErrors: true,
                      reuseExistingServer: false,
                      gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 10_000 },
                      env: {
                          ...apiEnvironment,
                          NODE_ENV: 'test',
                          POSTDOT_E2E_REALTIME_ACCEPTANCE: 'true',
                          POSTDOT_E2E_TLS_PROXY: 'true',
                          POSTDOT_E2E_TLS_PROXY_PORT: String(tlsProxyPort),
                          POSTDOT_E2E_TLS_PROXY_TARGET: cloudflareStudio
                              ? webOrigin.replace('http:', 'https:')
                              : webOrigin,
                      },
                  },
              ]),
    ],
})
