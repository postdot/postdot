import { useEffect, useState } from 'react'

import { countTabs } from '@/lib/open-tabs'
import * as m from '@/paraglide/messages.js'

/**
 * What to say while a read has had no answer: nothing for the first seconds,
 * then that it is taking longer than usual, and, over plain HTTP with many
 * tabs open, that some should be closed.
 */
export function useSlowLoadingText(delayMs = 8_000): string | null {
    const [slow, setSlow] = useState(false)
    const [open, setOpen] = useState(0)
    useEffect(() => {
        const timer = setTimeout(() => setSlow(true), delayMs)
        return () => clearTimeout(timer)
    }, [delayMs])
    useEffect(() => {
        if (!slow) return
        let live = true
        void countTabs().then(count => {
            if (live) setOpen(count)
        })
        return () => {
            live = false
        }
    }, [slow])
    if (!slow) return null
    const many = open >= 4 ? ` ${m.loading_many_tabs_message({ count: open })}` : ''
    return `${m.loading_slow_message()}${many}`
}

/** A loading line that finds its words when the answer is long coming. */
export function SlowLoading({ className }: { readonly className?: string }) {
    const slow = useSlowLoadingText()
    return (
        <p role="status" className={className ?? 'text-sm text-muted-foreground'}>
            {slow ?? m.common_loading()}
        </p>
    )
}
