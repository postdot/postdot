import { useState } from 'react'

import { isAuthenticationError } from '../../lib/api'
import { invalidateProjectQueries } from '../../lib/query-cache'
import { refusalWord } from '../../lib/refusals'
import { useApp } from '../../lib/state'
import type { StudioMessageKey } from '../../lib/studio-messages'
import { showToast } from '../Toast'

/** Runs one change of the project at a time, and says why one was refused. */
export function useProjectChange(refusal: (error: unknown) => StudioMessageKey = refusalWord) {
    const { say, projectId, expireSession } = useApp()
    const [busy, setBusy] = useState(false)
    async function change(work: () => Promise<void>) {
        if (projectId === null || busy) return
        setBusy(true)
        try {
            await work()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(say(refusal(caught)))
        } finally {
            invalidateProjectQueries(projectId)
            setBusy(false)
        }
    }
    return { busy, change }
}
