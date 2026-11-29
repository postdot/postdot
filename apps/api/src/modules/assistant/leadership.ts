import { Database } from 'bun:sqlite'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import type { AssistantRuntime } from './runtime'

export type AssistantUnavailableReason = 'handover' | 'leader_unreachable' | 'runtime_unavailable'

export const assistantHostErrors = {
    address: 'Could not publish the Assistant leader address.',
    locked: 'The conversation directory is locked by another server.',
    directory: 'Could not open the Assistant conversation directory.',
    runtime: 'The Assistant reported a conversation runtime error.',
    close: 'A conversation database failed to close. Restart this server to restore the Assistant.',
    relay: 'This server could not reach the Assistant leader.',
} as const

type AssistantHostError = keyof typeof assistantHostErrors

export interface AssistantHostState {
    readonly ready: boolean
    readonly reason?: AssistantUnavailableReason
    readonly lastError?: AssistantHostError | undefined
}

/** A lock on the volume survives loss of the PostgreSQL session until the writer drains or exits. */
async function lockAssistantDirectory(directory: string): Promise<(() => void) | null> {
    await mkdir(directory, { recursive: true })
    // Keep this file in place. Removing it could let two processes lock different files.
    const lock = new Database(join(directory, '.leader.sqlite'), { create: true })
    try {
        lock.exec('BEGIN EXCLUSIVE')
        return () => lock.close()
    } catch (error) {
        lock.close()
        if (error instanceof Error && 'code' in error && error.code === 'SQLITE_BUSY') return null
        throw error
    }
}

interface AssistantLeadershipOptions {
    readonly configured: () => boolean
    readonly directory: string
    readonly isLeader: () => boolean
    readonly createRuntime: () => AssistantRuntime
    readonly publishAddress: () => Promise<boolean>
    readonly retryMs?: number
}

export function createAssistantLeadership(options: AssistantLeadershipOptions) {
    let runtime: AssistantRuntime | undefined
    let release: (() => void) | undefined
    let reason: AssistantUnavailableReason = 'handover'
    let lastError: AssistantHostError | undefined
    let stopping = false
    let startWork: Promise<void> | undefined
    let stopWork: Promise<void> | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let published = false

    const canLead = () => !stopping && options.isLeader()

    const canStart = () => canLead() && options.configured()

    async function start() {
        if (!canStart() || runtime !== undefined) return
        try {
            if (!published) {
                if (!(await options.publishAddress())) return
                published = true
            }
        } catch {
            reason = 'runtime_unavailable'
            lastError = 'address'
            return
        }
        if (!canStart()) return
        try {
            const unlock = await lockAssistantDirectory(options.directory)
            if (unlock === null) {
                reason = 'handover'
                lastError = 'locked'
                return
            }
            if (!canStart()) {
                unlock()
                return
            }
            release = unlock
            runtime = options.createRuntime()
        } catch {
            release?.()
            release = undefined
            reason = 'runtime_unavailable'
            lastError = 'directory'
        }
    }

    function acquired() {
        if (!canStart() || startWork !== undefined || runtime !== undefined) return
        clearTimeout(retry)
        startWork = start().finally(() => {
            startWork = undefined
            if (canStart() && runtime === undefined)
                retry = setTimeout(acquired, options.retryMs ?? 2_000)
        })
    }

    function stop() {
        if (stopWork !== undefined) return stopWork
        stopping = true
        clearTimeout(retry)
        const previous = runtime
        runtime = undefined
        stopWork = (async () => {
            await startWork
            // A failed close keeps the volume locked until process exit.
            await previous?.close()
            release?.()
            release = undefined
        })()
        return stopWork
    }

    return {
        acquired,
        stop,
        current: () => (canLead() ? runtime : undefined),
        state(): AssistantHostState {
            if (!canLead()) return { ready: false, reason: 'handover', lastError }
            if (runtime === undefined) return { ready: false, reason, lastError }
            if (!runtime.healthy())
                return { ready: false, reason: 'runtime_unavailable', lastError: 'close' }
            return { ready: true, lastError }
        },
        recordError() {
            lastError = 'runtime'
        },
    }
}

export type AssistantLeadership = ReturnType<typeof createAssistantLeadership>
