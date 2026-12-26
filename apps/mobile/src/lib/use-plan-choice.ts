import { useCallback, useEffect, useMemo, useState } from 'react'
import { BackHandler } from 'react-native'

import { choiceItems, selectionOf, type PlanSelection } from './plan-selection'
import type { PostRow } from './post-rows'
import type { QueuePublication } from './queue'

const NOTHING: readonly QueuePublication[] = []

export interface PlanChoice {
    readonly choosing: boolean
    readonly chosen: ReadonlySet<string> | null
    /** The channels of the chosen posts, those that left the screen included. */
    readonly items: readonly QueuePublication[]
    readonly selection: PlanSelection
    readonly start: () => void
    readonly stop: () => void
    readonly toggle: (row: Pick<PostRow, 'postId'>) => void
    /** Adds these posts to the choice, or takes them out when all are in it. */
    readonly toggleAll: (postIds: readonly string[]) => void
}

/** The posts chosen in a list for one action. The list may change under the choice. */
export function usePlanChoice(
    projectId: string | null,
    shown: readonly QueuePublication[] | null
): PlanChoice {
    const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null)
    const [seen, setSeen] = useState<readonly QueuePublication[]>(NOTHING)
    const choosing = chosen !== null
    const stop = useCallback(() => setChosen(null), [])
    useEffect(() => stop, [projectId, stop])
    // The month turns while posts are being chosen: those left behind stay known.
    useEffect(() => {
        setSeen(before => (choosing ? choiceItems(before, shown ?? NOTHING) : NOTHING))
    }, [choosing, shown])
    // Back leaves the choice before it leaves the page.
    useEffect(() => {
        if (!choosing) return
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            stop()
            return true
        })
        return () => subscription.remove()
    }, [choosing, stop])

    const toggle = useCallback(({ postId }: Pick<PostRow, 'postId'>) => {
        setChosen(current => {
            const next = new Set(current)
            if (!next.delete(postId)) next.add(postId)
            return next
        })
    }, [])
    const toggleAll = useCallback((postIds: readonly string[]) => {
        setChosen(current => {
            const next = new Set(current)
            const all = postIds.every(id => next.has(id))
            for (const id of postIds) {
                if (all) next.delete(id)
                else next.add(id)
            }
            return next
        })
    }, [])
    const start = useCallback(() => setChosen(current => current ?? new Set()), [])
    const items = useMemo(() => choiceItems(seen, shown ?? NOTHING), [seen, shown])
    const selection = useMemo(() => selectionOf(items, chosen ?? new Set()), [items, chosen])
    return { choosing, chosen, items, selection, start, stop, toggle, toggleAll }
}
