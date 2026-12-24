import { createHistory, type ImageDocument } from '@postdot/image-model'
import { useState, useSyncExternalStore } from 'react'

/** The undo stack of an open document, for the stage and the trays that change it. */
export function useHistory<T extends object>(initial: T) {
    const [store] = useState(() => createHistory(initial))
    const [saved, markSaved] = useState(initial)
    const { past, present, future } = useSyncExternalStore(
        store.subscribe,
        store.state,
        store.state
    )
    return {
        ...store,
        document: present,
        canUndo: past.length > 0,
        canRedo: future.length > 0,
        dirty: present !== saved,
        /** What is stored elsewhere now: undoing past it makes the document differ again. */
        markSaved,
    }
}

export type EditorHistory = ReturnType<typeof useHistory<ImageDocument>>
