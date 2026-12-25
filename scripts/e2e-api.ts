import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { isSafeE2EDataDirectory } from './e2e-runtime'

const dataDirectory = Bun.env.POSTDOT_E2E_DATA_DIRECTORY
const databaseFile = Bun.env.DB_FILE_NAME
const mediaDirectory = Bun.env.POSTDOT_MEDIA_DIRECTORY

if (
    !isSafeE2EDataDirectory(dataDirectory) ||
    databaseFile !== join(dataDirectory, 'postdot.sqlite') ||
    mediaDirectory !== join(dataDirectory, 'media')
) {
    throw new Error('The E2E API data directory is not safely configured')
}

const validatedDataDirectory = dataDirectory

await rm(validatedDataDirectory, { recursive: true, force: true })
await mkdir(validatedDataDirectory, { recursive: true })

const entrypoint =
    Bun.env.POSTDOT_E2E_SEPARATE_STUDIO === 'true'
        ? './apps/api/dist/index.js'
        : './apps/api/src/index.ts'
const server = Bun.spawn(['bun', '--preload', './scripts/e2e-network-preload.ts', entrypoint], {
    env: { ...Bun.env },
    stderr: 'inherit',
    stdout: 'inherit',
})

let cleanupPromise: Promise<void> | undefined

function cleanup() {
    cleanupPromise ??= rm(validatedDataDirectory, { recursive: true, force: true })
    return cleanupPromise
}

async function stop(signal: NodeJS.Signals) {
    server.kill(signal)
    await server.exited
    await cleanup()
    process.exit(0)
}

process.once('SIGINT', () => void stop('SIGINT'))
process.once('SIGTERM', () => void stop('SIGTERM'))

const exitCode = await server.exited
await cleanup()
process.exit(exitCode)
