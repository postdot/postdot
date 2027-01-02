/**
 * Isolated one-shot subprocess worker for `explore_sources`.
 *
 * Launched by `source-shell.ts` with stripped environment variables, a hard wall-clock
 * timeout, and an RSS memory watchdog. `just-bash` is imported ONLY here so the main
 * Postdot API process never loads it into memory when the feature is off.
 *
 * Security invariants:
 * - Virtual in-memory filesystem wrapped in a read-only proxy (writes throw EROFS).
 * - Host filesystem (`/etc/passwd`, project files, etc.) is completely invisible.
 * - No network (`network` unset), no Python, no JavaScript execution.
 * - Output capped to `maxOutputChars` bytes/characters.
 */
import { setPriority } from 'node:os'

import { Bash, InMemoryFs } from 'just-bash'

// Run at lower scheduling priority than the API server when the OS allows it.
try {
    setPriority(0, 10)
} catch {
    // Ignore when priority adjustment is not permitted.
}

interface WorkerRequest {
    readonly command: string
    readonly files: Readonly<Record<string, string>>
    readonly maxOutputChars: number
}

interface WorkerResponse {
    readonly stdout: string
    readonly stderr: string
    readonly exitCode: number
    readonly truncated: boolean
}

function makeReadOnlyFs(fs: InMemoryFs): InMemoryFs {
    const blockedWrites = new Set([
        'writeFile',
        'appendFile',
        'rm',
        'mkdir',
        'mv',
        'cp',
        'chmod',
        'symlink',
        'link',
        'utimes',
    ])
    return new Proxy(fs, {
        get(target, prop, receiver) {
            if (typeof prop === 'string' && blockedWrites.has(prop)) {
                return () => {
                    throw new Error('EROFS: read-only file system')
                }
            }
            const value = Reflect.get(target, prop, receiver)
            return typeof value === 'function' ? value.bind(target) : value
        },
    })
}

async function main() {
    const raw = await new Response(Bun.stdin.stream()).text()
    const request = JSON.parse(raw) as WorkerRequest
    const maxOutput = Math.max(256, Math.min(32_000, request.maxOutputChars || 12_000))

    const baseFs = new InMemoryFs(request.files)
    const readOnlyFs = makeReadOnlyFs(baseFs)

    const bash = new Bash({
        fs: readOnlyFs,
        cwd: '/sources',
        env: {
            HOME: '/sources',
            PATH: '/usr/bin:/bin',
        },
        executionLimits: {
            maxCallDepth: 32,
            maxCommandCount: 200,
            maxLoopIterations: 2_000,
            maxAwkIterations: 2_000,
            maxSedIterations: 2_000,
            maxStringLength: 2 * 1024 * 1024,
        },
    })

    let stdout = ''
    let stderr = ''
    let exitCode = 0
    try {
        const result = await bash.exec(request.command)
        stdout = result.stdout ?? ''
        stderr = result.stderr ?? ''
        exitCode = result.exitCode ?? 0
    } catch (error) {
        stderr = error instanceof Error ? error.message : String(error)
        exitCode = 1
    }

    let truncated = false
    if (stdout.length > maxOutput) {
        stdout = stdout.slice(0, maxOutput)
        truncated = true
    }
    const stderrBudget = Math.max(256, maxOutput - stdout.length)
    if (stderr.length > stderrBudget) {
        stderr = stderr.slice(0, stderrBudget)
        truncated = true
    }

    const response: WorkerResponse = { stdout, stderr, exitCode, truncated }
    process.stdout.write(JSON.stringify(response))
}

main().catch(error => {
    const message = error instanceof Error ? error.message : String(error)
    process.stdout.write(
        JSON.stringify({ stdout: '', stderr: message, exitCode: 1, truncated: false })
    )
    process.exit(0)
})
