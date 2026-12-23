import { useCallback, useState } from 'react'

import { formatApiError } from '@/lib/api'
import { useOptionalProjectAccess } from '@/lib/project-access'
import { useActionError } from '@/lib/use-action-error'

/** Action feedback belongs to the feature invoking the mutation. */
export function useProjectAction() {
    const access = useOptionalProjectAccess()
    const [pending, setPending] = useState(false)
    const [error, setError] = useActionError()
    const runAction = useCallback(
        async (
            action: () => Promise<void>,
            /** Tells the person about a failure this feature has no place to show. */
            announce?: (message: string) => void
        ): Promise<boolean> => {
            if (access !== null && !access.canWrite()) return false
            setError(null)
            setPending(true)
            try {
                await action()
                return true
            } catch (caughtError) {
                access?.reportRefusal(caughtError)
                const message = formatApiError(caughtError)
                setError(message)
                announce?.(message)
                return false
            } finally {
                setPending(false)
            }
        },
        [access, setError]
    )
    /** A dialog about to open starts clean: the last failure belonged to another action. */
    const clearError = useCallback(() => setError(null), [setError])
    return { pending, error, clearError, setError, setPending, runAction }
}
