import { useCallback, useEffect, useState } from 'react'

import { handoffKey, keepHandoff, savedHandoff, type Handoff } from '../handoff'

/**
 * The post being published by hand in this window. The worker writes to it too, when the person
 * presses the icon on their published post.
 */
export function useHandoff(windowId: number) {
    const [handoff, setHandoff] = useState<Handoff | null>(null)
    useEffect(() => {
        const key = handoffKey(windowId)
        void savedHandoff(windowId).then(setHandoff)
        const follow = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
            const change = changes[key]
            if (area === 'session' && change !== undefined)
                setHandoff((change.newValue as Handoff | undefined) ?? null)
        }
        chrome.storage.onChanged.addListener(follow)
        return () => chrome.storage.onChanged.removeListener(follow)
    }, [windowId])
    const change = useCallback(
        (next: Handoff | null) => {
            setHandoff(next)
            void keepHandoff(windowId, next)
        },
        [windowId]
    )
    return [handoff, change] as const
}
