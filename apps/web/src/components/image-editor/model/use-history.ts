import { createHistory } from '@postdot/image-model'
import { useState, useSyncExternalStore } from 'react'

/** The undo stack of an open document, for the panels that show and change it. */
export function useHistory<T extends object>(initial: T) {
    const [store] = useState(() => createHistory(initial))
    const [saved] = useState(initial)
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
    }
}

export type History<T extends object> = ReturnType<typeof useHistory<T>>
