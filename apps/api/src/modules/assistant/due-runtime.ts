import { randomUUID } from 'node:crypto'

import type {
    AssistantDueEvent,
    AssistantDueLease,
    AssistantDueRecoverableRun,
    AssistantDueStore,
} from '@postdot/db'

import {
    assistantDueMaxAttempts,
    decideStaleDueRun,
    type AssistantDueRecoveryDecision,
} from './due-recovery'

/**
 * The parts of the Assistant runtime the due scheduler drives. A due run is a
 * normal conversation turn, so only the runtime that owns the conversation can
 * claim, resume or retire it.
 */
export interface AssistantDueRunner {
    enabled(): boolean
    /** Whether a scheduled browser turn can be admitted now, without spending an attempt. */
    ready(): Promise<boolean>
    /** Claims one due event and dispatches its scheduled turn. */
    wake(event: AssistantDueEvent, lease: AssistantDueLease): Promise<void>
    /** Resumes a claimed run that never admitted an assistant turn. */
    resume(
        event: AssistantDueEvent,
        conversationId: string,
        lease: AssistantDueLease
    ): Promise<void>
    /** Applies a recovery decision to a run whose owner is gone. */
    retire(run: AssistantDueRecoverableRun, decision: AssistantDueRecoveryDecision): Promise<void>
}

export function createAssistantDueRuntime(options: {
    store: AssistantDueStore
    current: () => AssistantDueRunner | undefined
    enabled: () => boolean | Promise<boolean>
    onError: (error: unknown) => void
    now?: () => number
    intervalMs?: number
    leaseMs?: number
    instanceId?: string
}) {
    const now = options.now ?? Date.now
    const intervalMs = options.intervalMs ?? 15_000
    const leaseMs = options.leaseMs ?? 60_000
    const owner = options.instanceId ?? randomUUID()
    const lease = (): AssistantDueLease => ({ owner, until: now() + leaseMs })
    let timer: ReturnType<typeof setInterval> | undefined
    let running: Promise<void> | undefined
    let enabled = false

    /**
     * One pass: renew this server's leases, recover runs whose server stopped,
     * then claim what became due. A recovery runs before a claim so a stale run
     * becomes needs_attention before anything can resume its browser work.
     */
    async function pass(next: AssistantDueRunner) {
        await options.store.heartbeat(owner, lease().until)
        for (const run of await options.store.recoverable()) {
            if (!enabled || !(await options.enabled())) return
            const event = await options.store.pendingEvent(run.eventId, run.conversationId)
            const decision = decideStaleDueRun({
                state: run.state,
                attempts: run.attempts,
                submitStartedAt: run.submitStartedAt,
                stillDue: event !== undefined,
                maxAttempts: assistantDueMaxAttempts,
            })
            if (decision.kind === 'resume' && event !== undefined) {
                // A takeover spends an attempt, so readiness comes first: an outage
                // must leave the claim for a later pass, not exhaust its budget.
                if (!(await next.ready())) return
                // Only the server that wins the takeover may create and dispatch.
                if (!(await options.store.takeOver(run, lease(), assistantDueMaxAttempts))) continue
                await next.resume(event, run.conversationId, lease())
                continue
            }
            await next.retire(run, decision)
        }
        for (const event of await options.store.due()) {
            if (!enabled || !(await options.enabled())) return
            await next.wake(event, lease())
        }
    }

    function wake(): Promise<void> {
        if (running) return running
        if (!enabled) return Promise.resolve()
        running = (async () => {
            if (!(await options.enabled())) return
            const runtime = options.current()
            if (!runtime?.enabled()) return
            await pass(runtime)
        })()
            .catch(options.onError)
            .finally(() => {
                running = undefined
            })
        return running
    }

    return {
        start() {
            if (timer !== undefined) return
            enabled = true
            timer = setInterval(() => void wake(), intervalMs)
            timer.unref()
            void wake()
        },
        wake,
        async stop() {
            enabled = false
            clearInterval(timer)
            timer = undefined
            await running
            // A graceful stop releases its runs now, so the next leader recovers
            // them instead of waiting for the lease to run out.
            await options.store.expireLeases(owner).catch(options.onError)
        },
    }
}
