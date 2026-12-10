import type { UsagePulseService } from './pulse'

const defaultUsagePulseCheckIntervalMs = 60 * 60 * 1000

export interface UsagePulseRuntime {
    start(): void
    stop(): Promise<void>
}

export interface UsagePulseRuntimeOptions {
    readonly intervalMs?: number
    readonly onError?: (error: unknown) => void
}

/**
 * Leader-started weekly pulse check, following the media reconciliation runtime:
 * the timer only wakes the service, which itself decides (switch, endpoint,
 * seven-day spacing) whether a pulse goes out.
 */
export function createUsagePulseRuntime(
    service: Pick<UsagePulseService, 'attemptSend'>,
    options: UsagePulseRuntimeOptions = {}
): UsagePulseRuntime {
    const intervalMs = options.intervalMs ?? defaultUsagePulseCheckIntervalMs
    if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0) {
        throw new Error('Usage pulse check interval must be a positive safe integer')
    }
    const onError =
        options.onError ??
        ((error: unknown) => console.error('[postdot-usage-pulse] check failed', error))

    let timer: ReturnType<typeof setInterval> | undefined
    let active: Promise<void> | null = null

    const check = (): Promise<void> => {
        if (active !== null) return active
        active = (async () => {
            try {
                await service.attemptSend()
            } catch (error) {
                onError(error)
            } finally {
                active = null
            }
        })()
        return active
    }

    return {
        start() {
            if (timer !== undefined) return
            void check()
            timer = setInterval(() => void check(), intervalMs)
        },
        stop() {
            if (timer !== undefined) clearInterval(timer)
            timer = undefined
            return active ?? Promise.resolve()
        },
    }
}
