const LIMIT = 100
const COALESCE_MS = 700

export interface HistoryState<T> {
    readonly past: readonly T[]
    readonly present: T
    readonly future: readonly T[]
}

/**
 * A document and its undo stack. A gesture (drag, scrub, color, typing) opens
 * with `begin`, moves the document with `preview`, and becomes one undo step when
 * it ends with `commit`. One-off changes use `update`; repeats sharing a `key`
 * within a moment (arrow keys) join the same step.
 */
export function createHistory<T extends object>(initial: T) {
    type Change = (current: T) => T
    let state: HistoryState<T> = { past: [], present: initial, future: [] }
    let gesture: T | null = null
    let last: { key: string; at: number } | null = null
    const listeners = new Set<() => void>()

    const set = (next: HistoryState<T>) => {
        state = next
        for (const listener of listeners) listener()
    }
    const commit = () => {
        const before = gesture
        if (before === null) return
        gesture = null
        last = null
        const { past, present } = state
        if (before === present) return
        set({ past: [...past.slice(1 - LIMIT), before], present, future: [] })
    }
    const preview = (change: Change) => set({ ...state, present: change(state.present) })
    const update = (change: Change, key?: string) => {
        commit()
        const { past, present } = state
        const next = change(present)
        if (next === present) return
        const now = Date.now()
        const joins = key !== undefined && last?.key === key && now - last.at < COALESCE_MS
        last = key === undefined ? null : { key, at: now }
        set({
            past: joins ? past : [...past.slice(1 - LIMIT), present],
            present: next,
            future: [],
        })
    }
    return {
        state: () => state,
        subscribe: (listener: () => void) => {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
        /** The document right now, for event handlers that outlive a render. */
        read: () => state.present,
        /** Whether a gesture is under way. */
        busy: () => gesture !== null,
        begin: () => {
            commit()
            gesture = state.present
        },
        preview,
        /** Inside a gesture this previews; outside, it is a step of its own. */
        apply: (change: Change, key?: string) =>
            gesture === null ? update(change, key) : preview(change),
        /** What the document was when the gesture began. */
        origin: () => gesture ?? state.present,
        commit,
        cancel: () => {
            if (gesture) set({ ...state, present: gesture })
            gesture = null
        },
        update,
        /** Goes back to a document of the stack as if nothing had followed it. */
        rewind: (target: T) => {
            gesture = null
            last = null
            const index = state.past.lastIndexOf(target)
            if (index < 0) return
            set({ past: state.past.slice(0, index), present: target, future: [] })
        },
        undo: () => {
            commit()
            last = null
            const { past, present, future } = state
            const previous = past.at(-1)
            if (previous)
                set({
                    past: past.slice(0, -1),
                    present: previous,
                    future: [present, ...future],
                })
        },
        redo: () => {
            commit()
            last = null
            const { past, present, future } = state
            const [next, ...rest] = future
            if (next) set({ past: [...past, present], present: next, future: rest })
        },
    }
}

export type HistoryStore<T extends object> = ReturnType<typeof createHistory<T>>
