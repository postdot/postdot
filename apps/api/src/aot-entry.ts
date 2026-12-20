// Capture and runtime entry for the Bun 1.5 compiled-binary build (`build:aot`).
//
// `elysia/plugin/aot/bun` imports this module in-process at build time (with
// `ELYSIA_AOT_BUILD=1`), finds the exported `app`, and freezes its routes,
// TypeBox validators, and exact-mirror cleaners into a build-time manifest.
// The same module is the compiled binary's entrypoint: at runtime it runs
// the identical production dispatch as the bundled-JS entry (`index.ts`) —
// CLI commands, runtime lock, migrations, every runtime, and graceful
// shutdown — through `runProductionMain`. Both entries share one assembly
// factory (`assembleProductionApp` in `index.ts`), so the frozen routes are
// the served routes and the binary keeps full feature parity: SQLite and
// PostgreSQL, Studio web assets, telemetry, assistant and browser runtimes,
// and every built-in provider.
//
// Capture is the only branch that differs: it must not touch a real database
// or require deployment secrets, so it builds the identical configuration
// shape from a synthetic environment (`:memory:` database, fixture secrets,
// a temporary media directory, production mode so the Studio web-assets
// plugin is part of the captured routes). The plugin sets
// `ELYSIA_AOT_BUILD` itself; nothing else may rely on it.
//
// Studio web assets are served from the filesystem directory baked into the
// captured routes at build time (the `@elysia/static` plugin resolves files
// under the directory it scanned during capture), not embedded in the
// binary. The production image therefore ships the web build at the same
// absolute path the Docker builder captured from (`/app/apps/web/dist`,
// symlinked to `/app/public`). A standalone binary built on a machine
// without a web build captures a minimal fixture shell instead: API routes
// are unaffected, but Studio assets then bake to the fixture path — build
// `apps/web` first for a working Studio. Capture and runtime assemble the
// identical app (including the plugin mount); routes added after the
// freeze cannot be served by the frozen router, so neither side diverges.
//
// Runtime environment is the production server's (`createPostdotConfig` via
// `runProductionMain`), plus `POSTDOT_MIGRATIONS_DIR` for the migrations
// directory shipped or mounted alongside the binary: a compiled binary
// cannot read migrations relative to `import.meta.url`.

import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createDatabase, createLocalCoordination, runMigrations } from '@postdot/db'

import { createPostdotConfig } from './config'
import type { EnvironmentSource } from './environment'
import { assembleProductionApp, runProductionMain, type AssembledProductionApp } from './index'
import { createRecoveryService } from './recovery'
import { createShutdownDependencies } from './shutdown'
import { initializeTelemetry } from './telemetry'

const capturing = process.env.ELYSIA_AOT_BUILD === '1'

/**
 * The app the AOT plugin freezes at build time and binds frozen routes to at
 * runtime. Capture assigns it from the synthetic assembly; a runtime server
 * start reassigns it through `onAssembled` when the production dispatch
 * assembles the real app. CLI invocations never assign it — help and
 * offline commands must not load configuration or open storage.
 */
export let app: AssembledProductionApp['app'] | undefined

function captureWebAssetsDirectory(): string {
    const configured = process.env.POSTDOT_WEB_ASSETS_DIR
    if (configured !== undefined) return configured
    const built = fileURLToPath(new URL('../../../apps/web/dist', import.meta.url))
    if (existsSync(join(built, 'index.html'))) return built
    const fixture = mkdtempSync(join(tmpdir(), 'postdot-aot-capture-web-'))
    mkdirSync(join(fixture, 'assets'))
    writeFileSync(
        join(fixture, 'index.html'),
        '<!doctype html><title>Postdot</title><div id="root"></div>'
    )
    return fixture
}

/**
 * Fixture environment for build-time capture only. Every value is discarded
 * with the capture process; the compiled binary never sees these secrets.
 */
function captureEnvironment(): EnvironmentSource {
    return {
        NODE_ENV: 'production',
        POSTDOT_MIGRATIONS_DIR:
            process.env.POSTDOT_MIGRATIONS_DIR ??
            fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)),
        POSTDOT_WEB_ASSETS_DIR: captureWebAssetsDirectory(),
        DB_FILE_NAME: ':memory:',
        POSTDOT_MEDIA_DIRECTORY: mkdtempSync(join(tmpdir(), 'postdot-aot-capture-media-')),
        BETTER_AUTH_SECRET: 'postdot-aot-capture-secret-at-least-32-characters',
        POSTDOT_MEDIA_PUBLIC_URL_SECRET: 'postdot-aot-capture-media-secret-32-characters',
        POSTDOT_PUBLISHER_ENCRYPTION_KEY: '09'.repeat(32),
        POSTDOT_PUBLISHER_ENCRYPTION_KEY_ID: 'aot-capture-v1',
    }
}

if (capturing) {
    const captureSource = captureEnvironment()
    const config = createPostdotConfig(captureSource)
    if (config.database.engine !== 'sqlite') {
        throw new Error('[postdot-aot-entry] capture requires the synthetic SQLite configuration')
    }
    const database = createDatabase(config.database.fileName)
    await runMigrations(database, config.database.migrationsDirectory)
    const resumeRuntimes: { current?: () => Promise<void> } = {}
    const recovery = createRecoveryService(config.database.fileName, () => {
        const resume = resumeRuntimes.current
        if (resume !== undefined) {
            void resume().catch(error =>
                console.error('[postdot-aot-entry] runtime resume failed', error)
            )
        }
    })
    const assembled = await assembleProductionApp(
        config,
        database,
        {
            coordination: createLocalCoordination(),
            topology: {
                engine: 'sqlite',
                media: config.media.driver,
                instances: 'single',
            },
            // Leadership is never taken during capture, so this never fires.
            lose: () => {},
        },
        createShutdownDependencies(
            () => true,
            () => {}
        ),
        {
            telemetry: await initializeTelemetry({ env: captureSource }),
            shutdownRequested: () => false,
            recovery,
        }
    )
    app = assembled.app
} else if (import.meta.main) {
    await runProductionMain(Bun.argv.slice(2), {
        onAssembled: assembledApp => {
            app = assembledApp
        },
    })
}
