import type { NotificationInbox } from '@postdot/client'
import { useCallback } from 'react'

import { listUserNotifications } from '../../lib/api'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'

/** What happened in every project of the person: the bell and its page read the same. */
export function useNotices() {
    const { client } = useApp()
    const load = useCallback(
        async (signal: AbortSignal): Promise<NotificationInbox | null> =>
            client === null ? null : listUserNotifications(client, { limit: 50, signal }),
        [client]
    )
    return useCachedQuery(client === null ? null : queryKeys.notices(), load)
}
