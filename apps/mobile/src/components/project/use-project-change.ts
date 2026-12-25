import { useState } from 'react'

import { isAuthenticationError } from '../../lib/api'
import { invalidateProjectQueries } from '../../lib/query-cache'
import { refusalWord } from '../../lib/refusals'
import { useApp } from '../../lib/state'
import type { StudioMessageKey } from '../../lib/studio-messages'
import { showToast } from '../Toast'

/** Runs one change at a time, says why one was refused, and has the lists read again after it. */
export function useChange(
    readAgain: () => void,
    refusal: (error: unknown) => StudioMessageKey = refusalWord
) {
    const { say, expireSession } = useApp()
    const [busy, setBusy] = useState(false)
    /** Tells whether it went through. Without `report`, a refusal is said over the page. */
    async function change(
        work: () => Promise<void>,
        report: (message: string) => void = showToast
    ): Promise<boolean> {
        if (busy) return false
        setBusy(true)
        try {
            await work()
            return true
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else report(say(refusal(caught)))
            return false
        } finally {
            readAgain()
            setBusy(false)
        }
    }
    return { busy, change }
}

/** One change of the project at a time. */
export function useProjectChange(refusal?: (error: unknown) => StudioMessageKey) {
    const { projectId } = useApp()
    const { busy, change } = useChange(() => {
        if (projectId !== null) invalidateProjectQueries(projectId)
    }, refusal)
    return {
        busy,
        change: async (work: () => Promise<void>) => {
            if (projectId !== null) await change(work)
        },
    }
}
