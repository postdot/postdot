import { createHash } from 'node:crypto'

import type { ProjectBrowserSessionsStore } from '@postdot/db'

import { purgeBrowserArchive } from './browser'

export interface BrowserArchivePurgeResult {
    readonly purged: number
    readonly failed: number
}

export interface BrowserArchivePurger {
    purgePending(): Promise<BrowserArchivePurgeResult>
}

/**
 * The purge job for browser archives (SPEC-022 PR 2). Sign-outs, project
 * deletions, and the legacy profile migration queue their archives here
 * before their database rows go away, so an interrupted purge retries on
 * the next pass instead of stranding a credential-bearing archive in the
 * sidecar volume until nobody remembers why it is there.
 */
export function createBrowserArchivePurger(options: {
    readonly sessions: ProjectBrowserSessionsStore
    readonly origin: string
    readonly token: string
    readonly onError?: (error: unknown) => void
}): BrowserArchivePurger {
    let running: Promise<BrowserArchivePurgeResult> | undefined
    return {
        purgePending() {
            // One pass at a time: startup, the maintenance tick, and a
            // sign-out can all ask in the same moment.
            running ??= (async () => {
                let purged = 0
                let failed = 0
                for (const pending of await options.sessions.pendingPurges()) {
                    try {
                        await purgeBrowserArchive(
                            options.origin,
                            options.token,
                            pending.archiveId,
                            pending.profileKey ??
                                createHash('sha256').update(pending.archiveId).digest('hex'),
                            pending.projectId
                        )
                    } catch (error) {
                        options.onError?.(error)
                        await options.sessions.bumpPurgeAttempt(pending.archiveId)
                        failed++
                        continue
                    }
                    await options.sessions
                        .auditArchivePurged({
                            projectId: pending.projectId,
                            actorUserId: pending.actorUserId,
                            archiveId: pending.archiveId,
                            cause: pending.cause,
                        })
                        .catch(error => options.onError?.(error))
                    await options.sessions.removePurge(pending.archiveId)
                    purged++
                }
                return { purged, failed }
            })().finally(() => {
                running = undefined
            })
            return running
        },
    }
}
