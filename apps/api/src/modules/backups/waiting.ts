import type { BackupProgress } from '@postdot/db'

/**
 * Answers while a restore runs before the server exists. Studio reads the progress and waits;
 * a health check sees a living process and does not kill it in the middle.
 */
export function serveRestoreInProgress(port: number) {
    let progress: BackupProgress | null = null
    let server: Bun.Server<undefined> | undefined
    try {
        server = Bun.serve({
            port,
            fetch(request) {
                const { pathname } = new URL(request.url)
                if (pathname === '/health') return Response.json({ status: 'ok' })
                const body = {
                    error: {
                        code: 'restoring',
                        message: 'Postdot is restoring a backup and will be back in a moment',
                    },
                    progress:
                        progress === null
                            ? null
                            : { doneBytes: progress.doneBytes, totalBytes: progress.totalBytes },
                }
                const headers = { 'retry-after': '2', 'cache-control': 'no-store' }
                return pathname.startsWith('/api/')
                    ? Response.json(body, { status: 503, headers })
                    : new Response(body.error.message, { status: 503, headers })
            },
        })
    } catch (error) {
        // The restore matters, not who can watch it.
        console.warn('[postdot-restore] the port is not free yet', error)
    }
    return {
        report(next: BackupProgress) {
            progress = next
        },
        async stop() {
            await server?.stop(true)
        },
    }
}
