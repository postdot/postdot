import type { AssistantDueStore } from '@postdot/db'

import type { AssistantRuntime } from './runtime'

export function createAssistantDueRuntime(options: {
    store: AssistantDueStore
    current: () => AssistantRuntime | undefined
    enabled: () => boolean | Promise<boolean>
    onError: () => void
}) {
    let timer: ReturnType<typeof setInterval> | undefined
    let running: Promise<void> | undefined
    let enabled = false

    function wake() {
        if (running || !enabled) return
        running = (async () => {
            if (!(await options.enabled())) return
            const runtime = options.current()
            if (!runtime?.enabled()) return
            for (const event of await options.store.due()) {
                if (!enabled || !(await options.enabled())) return
                await runtime.wake(event)
            }
        })()
            .catch(options.onError)
            .finally(() => {
                running = undefined
            })
    }

    return {
        start() {
            if (timer !== undefined) return
            enabled = true
            timer = setInterval(wake, 15_000)
            timer.unref()
            wake()
        },
        wake,
        async stop() {
            enabled = false
            clearInterval(timer)
            timer = undefined
            await running
        },
    }
}
