import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { ProjectSourceStore } from '@postdot/db'

/**
 * Runs a single read-only shell command over a project's source reading copies
 * inside an isolated, short-lived subprocess (`source-shell-worker.ts`).
 *
 * Isolation properties:
 * - Separate OS process, killed immediately after the single command finishes.
 * - Server environment variables are stripped (`PATH`, `HOME`, `LANG` only).
 * - Hard wall-clock time limit (`timeoutMs`, default 10s) -> SIGKILL.
 * - Physical memory (RSS) watchdog on Linux (`/proc/<pid>/status`) -> SIGKILL if
 *   RSS exceeds `maxMemoryMb` (default 256 MiB).
 * - Output capped (`maxOutputChars`, default 12,000).
 * - No network, no Python, no JavaScript, read-only virtual filesystem.
 */

export interface SourceShellLimits {
    readonly timeoutMs: number
    readonly maxMemoryMb: number
    readonly maxOutputChars: number
    readonly maxPayloadBytes: number
}

export const defaultSourceShellLimits: SourceShellLimits = {
    timeoutMs: 10_000,
    maxMemoryMb: 256,
    maxOutputChars: 12_000,
    maxPayloadBytes: 16 * 1024 * 1024,
}

export interface SourceShellResult {
    readonly stdout: string
    readonly stderr: string
    readonly exitCode: number
    readonly truncated: boolean
    readonly timedOut: boolean
    readonly memoryExceeded: boolean
    readonly durationMs: number
    readonly peakRssKb: number
}

const defaultWorkerSourcePath = fileURLToPath(new URL('./source-shell-worker.ts', import.meta.url))

/**
 * How to run the isolated source shell worker, or null where it is not shipped.
 * In the production container image, `POSTDOT_SOURCE_SHELL_DIR` points to the
 * prebuilt `worker.js` folder beside `/usr/local/bin/postdot`, run by the image's
 * Bun binary so `just-bash` is never compiled into the API binary.
 */
export function sourceShellCommand(
    directory: string | undefined = process.env.POSTDOT_SOURCE_SHELL_DIR,
    sources: string = defaultWorkerSourcePath,
    bun: string | null = Bun.which('bun')
): readonly string[] | null {
    if (directory === 'off' || bun === null) return null
    const program = resolve(directory === undefined ? sources : join(directory, 'worker.js'))
    return existsSync(program) ? [bun, program] : null
}

function sanitizeSegment(name: string): string {
    return (
        name
            .toLowerCase()
            .replace(/[^a-z0-9._-]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 60) || 'source'
    )
}

/** Reads physical RSS in KiB on Linux; returns 0 on platforms without `/proc`. */
async function readProcessRssKb(pid: number): Promise<number> {
    try {
        const status = await readFile(`/proc/${pid}/status`, 'utf8')
        const match = /^VmRSS:\s+(\d+)\s+kB$/m.exec(status)
        return match === null ? 0 : Number.parseInt(match[1]!, 10)
    } catch {
        return 0
    }
}

/** Builds the `/sources/<source-slug>/<doc-path>` virtual file map for one project. */
export function buildVirtualSourceFiles(
    documents: readonly {
        readonly sourceId: string
        readonly sourceName: string
        readonly path: string
        readonly address: string
        readonly title: string
        readonly body: string
    }[],
    maxPayloadBytes: number
): Record<string, string> {
    const files: Record<string, string> = {}
    const slugBySource = new Map<string, string>()
    const usedSlugs = new Set<string>()
    let totalBytes = 0

    for (const doc of documents) {
        let slug = slugBySource.get(doc.sourceId)
        if (slug === undefined) {
            const base = sanitizeSegment(doc.sourceName)
            slug = base
            let suffix = 2
            while (usedSlugs.has(slug)) {
                slug = `${base}-${suffix++}`
            }
            usedSlugs.add(slug)
            slugBySource.set(doc.sourceId, slug)
        }
        const safePath = doc.path.replace(/^\/+/, '').replace(/\.\./g, '_')
        const fullPath = `/sources/${slug}/${safePath}`
        const content = `<!-- source: ${doc.sourceName} | address: ${doc.address} -->\n${doc.body}`
        const size = Buffer.byteLength(content, 'utf8')
        if (totalBytes + size > maxPayloadBytes) break
        files[fullPath] = content
        totalBytes += size
    }
    return files
}

export async function runIsolatedSourceShell(options: {
    readonly command: string
    readonly files: Readonly<Record<string, string>>
    readonly limits?: Partial<SourceShellLimits>
    readonly workerCommand?: readonly string[] | null
    readonly signal?: AbortSignal
}): Promise<SourceShellResult> {
    const limits: SourceShellLimits = { ...defaultSourceShellLimits, ...options.limits }
    const started = performance.now()
    const command =
        options.workerCommand === undefined ? sourceShellCommand() : options.workerCommand
    if (command === null || command.length === 0) {
        return {
            stdout: '',
            stderr: 'The source shell worker is not available on this installation.',
            exitCode: 1,
            truncated: false,
            timedOut: false,
            memoryExceeded: false,
            durationMs: 0,
            peakRssKb: 0,
        }
    }

    const payload = JSON.stringify({
        command: options.command,
        files: options.files,
        maxOutputChars: limits.maxOutputChars,
    })

    const emptyCwd = mkdtempSync(join(tmpdir(), 'postdot-source-shell-'))
    const proc = Bun.spawn([...command], {
        cwd: emptyCwd,
        stdin: new Blob([payload]),
        stdout: 'pipe',
        stderr: 'pipe',
        env: {
            PATH: '/usr/bin:/bin',
            HOME: emptyCwd,
            LANG: 'C.UTF-8',
        },
    })

    let timedOut = false
    let memoryExceeded = false
    let peakRssKb = 0
    const maxRssKb = limits.maxMemoryMb * 1024

    const killChild = () => {
        try {
            proc.kill(9)
        } catch {
            // Already exited
        }
    }

    const timer = setTimeout(() => {
        timedOut = true
        killChild()
    }, limits.timeoutMs)

    const onAbort = () => {
        timedOut = true
        killChild()
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })

    const rssInterval = setInterval(() => {
        void readProcessRssKb(proc.pid).then(rss => {
            if (rss > peakRssKb) peakRssKb = rss
            if (rss > maxRssKb) {
                memoryExceeded = true
                killChild()
            }
        })
    }, 50)

    try {
        const [rawStdout, rawStderr] = await Promise.all([
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
        ])
        await proc.exited
        const durationMs = Math.round(performance.now() - started)

        if (memoryExceeded) {
            return {
                stdout: '',
                stderr: `Command stopped: memory limit (${limits.maxMemoryMb} MiB) exceeded.`,
                exitCode: 137,
                truncated: false,
                timedOut: false,
                memoryExceeded: true,
                durationMs,
                peakRssKb,
            }
        }
        if (timedOut) {
            return {
                stdout: '',
                stderr: `Command stopped: time limit (${limits.timeoutMs} ms) exceeded.`,
                exitCode: 124,
                truncated: false,
                timedOut: true,
                memoryExceeded: false,
                durationMs,
                peakRssKb,
            }
        }

        try {
            const parsed = JSON.parse(rawStdout) as {
                stdout?: string
                stderr?: string
                exitCode?: number
                truncated?: boolean
            }
            return {
                stdout: parsed.stdout ?? '',
                stderr: parsed.stderr ?? '',
                exitCode: parsed.exitCode ?? 0,
                truncated: parsed.truncated ?? false,
                timedOut: false,
                memoryExceeded: false,
                durationMs,
                peakRssKb,
            }
        } catch {
            return {
                stdout: '',
                stderr: (rawStderr || 'The source shell exited unexpectedly.').slice(
                    0,
                    limits.maxOutputChars
                ),
                exitCode: 1,
                truncated: false,
                timedOut: false,
                memoryExceeded: false,
                durationMs,
                peakRssKb,
            }
        }
    } finally {
        clearTimeout(timer)
        clearInterval(rssInterval)
        options.signal?.removeEventListener('abort', onAbort)
        killChild()
        try {
            rmSync(emptyCwd, { recursive: true, force: true })
        } catch {
            // Ignore cleanup race
        }
    }
}

export async function runProjectSourceShell(options: {
    readonly privateSource?: (sourceId: string) => void
    readonly store: ProjectSourceStore
    readonly projectId: string
    readonly command: string
    readonly limits?: Partial<SourceShellLimits>
    readonly signal?: AbortSignal
}): Promise<SourceShellResult> {
    const limits: SourceShellLimits = { ...defaultSourceShellLimits, ...options.limits }
    const docs = await options.store.listAllProjectDocuments(options.projectId)
    for (const id of new Set(docs.filter(doc => doc.private).map(doc => doc.sourceId)))
        options.privateSource?.(id)
    const files = buildVirtualSourceFiles(docs, limits.maxPayloadBytes)
    return runIsolatedSourceShell({
        command: options.command,
        files,
        limits,
        signal: options.signal,
    })
}
