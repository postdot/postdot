import { useCallback, useMemo, useRef, useState } from 'react'

import type { ImageDocument } from './image-document'

const LIMIT = 100
const COALESCE_MS = 700

interface History {
    past: ImageDocument[]
    present: ImageDocument
    future: ImageDocument[]
}

type Change = (current: ImageDocument) => ImageDocument

/**
 * The document and its undo stack. A gesture (drag, scrub, color, typing) opens
 * with `begin`, moves the document with `preview`, and becomes one undo step when
 * it ends with `commit`. One-off changes use `update`; repeats sharing a `key`
 * within a moment (arrow keys) join the same step.
 */
export function useDocumentHistory(initial: ImageDocument) {
    const [history, setHistory] = useState<History>({ past: [], present: initial, future: [] })
    const latest = useRef(history)
    const saved = useRef(initial)
    const gesture = useRef<ImageDocument | null>(null)
    const last = useRef<{ key: string; at: number } | null>(null)

    const set = useCallback((next: History) => {
        latest.current = next
        setHistory(next)
    }, [])

    const actions = useMemo(() => {
        const commit = () => {
            const before = gesture.current
            if (before === null) return
            gesture.current = null
            last.current = null
            const { past, present } = latest.current
            if (before === present) return
            set({ past: [...past.slice(1 - LIMIT), before], present, future: [] })
        }
        const preview = (change: Change) =>
            set({ ...latest.current, present: change(latest.current.present) })
        const update = (change: Change, key?: string) => {
            commit()
            const { past, present } = latest.current
            const next = change(present)
            if (next === present) return
            const now = performance.now()
            const joins =
                key !== undefined &&
                last.current?.key === key &&
                now - last.current.at < COALESCE_MS
            last.current = key === undefined ? null : { key, at: now }
            set({
                past: joins ? past : [...past.slice(1 - LIMIT), present],
                present: next,
                future: [],
            })
        }
        return {
            /** The document right now, for event handlers that outlive a render. */
            read: () => latest.current.present,
            begin: () => {
                commit()
                gesture.current = latest.current.present
            },
            preview,
            /** Inside a gesture this previews; outside, it is a step of its own. */
            apply: (change: Change, key?: string) =>
                gesture.current === null ? update(change, key) : preview(change),
            /** What the document was when the gesture began. */
            origin: () => gesture.current ?? latest.current.present,
            commit,
            cancel: () => {
                if (gesture.current) set({ ...latest.current, present: gesture.current })
                gesture.current = null
            },
            update,
            /** Goes back to a document of the stack as if nothing had followed it. */
            rewind: (target: ImageDocument) => {
                gesture.current = null
                last.current = null
                const index = latest.current.past.lastIndexOf(target)
                if (index < 0) return
                set({ past: latest.current.past.slice(0, index), present: target, future: [] })
            },
            undo: () => {
                commit()
                last.current = null
                const { past, present, future } = latest.current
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
                last.current = null
                const { past, present, future } = latest.current
                const [next, ...rest] = future
                if (next) set({ past: [...past, present], present: next, future: rest })
            },
        }
    }, [set])

    return {
        ...actions,
        document: history.present,
        canUndo: history.past.length > 0,
        canRedo: history.future.length > 0,
        dirty: history.present !== saved.current,
    }
}

export type DocumentHistory = ReturnType<typeof useDocumentHistory>
