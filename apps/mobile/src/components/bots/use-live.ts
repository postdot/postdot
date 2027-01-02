import { useEffect, useRef, useState } from 'react'

import { isAuthenticationError, MobileApiError, type SharedConnection } from '../../lib/api'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'

/** Something a conversation shows live: read again when the conversation moves. */
export function useLive<Value>(
    key: string,
    read: (connection: SharedConnection) => Promise<Value>,
    moved: unknown
) {
    const { connection, expireSession } = useApp()
    const [pending, setPending] = useState(false)
    /** The code of what went wrong; null when nothing did. */
    const [failed, setFailed] = useState<string | null>(null)
    const query = useCachedQuery(connection === null ? null : key, () => read(connection!))
    const seen = useRef(moved)
    const { refresh } = query
    useEffect(() => {
        if (seen.current === moved) return
        seen.current = moved
        void refresh()
    }, [moved, refresh])
    return {
        value: query.data,
        missing: query.error !== null && query.data === undefined,
        pending,
        failed,
        async change(work: (connection: SharedConnection) => Promise<Value>): Promise<boolean> {
            if (pending || connection === null) return false
            setPending(true)
            setFailed(null)
            try {
                query.mutate(await work(connection))
                return true
            } catch (caught) {
                if (isAuthenticationError(caught)) void expireSession()
                else setFailed(caught instanceof MobileApiError ? caught.code : '')
                await refresh()
                return false
            } finally {
                setPending(false)
            }
        },
    }
}
