export interface RefreshScope {
    readonly full: boolean
    readonly includePublicationEditors: boolean
}

export interface RealtimeRefreshQueueOptions {
    /**
     * How long a signal waits for company before the pass runs. A startup burst of channel and
     * publication events used to run one full invalidation per event (sixteen queries each), so a
     * single Overview load re-read every dataset four times. Merging the burst into one pass keeps
     * the final state exact while each dataset is read once. Zero keeps the immediate behaviour
     * tests and other callers rely on.
     */
    readonly settleMs?: number
}

/** Merge overlapping signals, then replay if state changed during an in-flight read. */
export function createRealtimeRefreshQueue(
    run: (key: string, scope: RefreshScope) => Promise<void>,
    options: RealtimeRefreshQueueOptions = {}
) {
    const settleMs = options.settleMs ?? 0
    const pending = new Map<
        string,
        { scope: RefreshScope; revision: number; operation: Promise<void> }
    >()

    return (key: string, full = false, includePublicationEditors = false): Promise<void> => {
        const existing = pending.get(key)
        if (existing) {
            existing.scope = {
                full: existing.scope.full || full,
                includePublicationEditors:
                    existing.scope.includePublicationEditors || includePublicationEditors,
            }
            existing.revision++
            return existing.operation
        }

        const entry = {
            scope: { full, includePublicationEditors },
            revision: 0,
            operation: Promise.resolve(),
        }
        pending.set(key, entry)
        entry.operation = Promise.resolve()
            .then(async () => {
                let revision: number
                do {
                    if (settleMs > 0) {
                        await new Promise<void>(resolve => setTimeout(resolve, settleMs))
                    }
                    // Everything that arrived up to now is covered by this pass; only a signal
                    // that lands while the read is in flight earns a second one.
                    revision = entry.revision
                    await run(key, entry.scope)
                } while (revision !== entry.revision)
            })
            .finally(() => pending.delete(key))
        return entry.operation
    }
}
