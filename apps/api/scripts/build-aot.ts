// Build the standalone Bun 1.5 AOT binary for `@postdot/api` (issue #572).
//
// One step: `elysia/plugin/aot/bun` imports `src/aot-entry.ts` in-process,
// captures the exported app's routes, TypeBox validators, and exact-mirror
// cleaners into a build-time manifest, and injects it at the entry. Bun then
// compiles the same entrypoints with `--compile --aot`, so the binary boots
// without running Elysia's JIT compilation (`new Function()`) on hot paths.
//
// Requires Bun >= 1.5.0 (the version CI and the Dockerfile already pin).
// Output: `dist-aot/postdot` (plus `.exe` on Windows). The binary runs the
// full production dispatch from `src/index.ts` (server, CLI commands, both
// database engines); it still needs a migrations directory and the Studio
// web build at runtime (`POSTDOT_MIGRATIONS_DIR`, `POSTDOT_WEB_ASSETS_DIR`)
// because compiled binaries cannot read either relative to
// `import.meta.url` — the Docker image ships both beside the binary.
//
// Usage: `bun run --cwd apps/api build:aot`

import { rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { aot } from 'elysia/plugin/aot/bun'

const versionParts = Bun.version.split('.').map(Number)
const major = versionParts[0] ?? 0
const minor = versionParts[1] ?? 0
if (major < 1 || (major === 1 && minor < 5)) {
    console.error(
        `[build:aot] Bun >= 1.5.0 is required for --compile --aot (found ${Bun.version}); ` +
            'use the Bun 1.5.0 binary CI runs'
    )
    process.exit(1)
}

const appRoot = fileURLToPath(new URL('..', import.meta.url))
// The plugin's generated manifest imports bare specifiers (`elysia/*`,
// `typebox/*`) that resolve from the apps/api workspace, so build from there
// regardless of the caller's cwd.
process.chdir(appRoot)

const entry = join(appRoot, 'src/aot-entry.ts')
const outdir = join(appRoot, 'dist-aot')
const outfile = join(outdir, process.platform === 'win32' ? 'postdot.exe' : 'postdot')
function compileTarget(): Bun.Build.CompileTarget {
    const { platform, arch } = process
    if (
        (platform === 'linux' || platform === 'darwin' || platform === 'win32') &&
        (arch === 'x64' || arch === 'arm64')
    ) {
        return `bun-${platform === 'win32' ? 'windows' : platform}-${arch}`
    }
    throw new Error(`[build:aot] unsupported compile target platform ${platform}-${arch}`)
}

const target = compileTarget()

await rm(outdir, { recursive: true, force: true })

const startedAt = performance.now()
let result
try {
    result = await Bun.build({
        entrypoints: [entry],
        outdir,
        plugins: [aot(entry)],
        compile: {
            target,
            outfile,
            aot: true,
        },
    })
} catch (error) {
    console.error('[build:aot] build threw:', error)
    process.exit(1)
}

if (!result.success) {
    for (const log of result.logs) console.error(log)
    console.error('[build:aot] build failed; see diagnostics above')
    process.exit(1)
}

const { size } = await stat(outfile)
const seconds = ((performance.now() - startedAt) / 1000).toFixed(1)
console.info(
    `[build:aot] built ${outfile} (${(size / 1024 / 1024).toFixed(1)} MiB, ${target}) in ${seconds}s`
)
