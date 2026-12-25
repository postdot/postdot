import type { PastPostsUnsupported } from '@postdot/core'

import type { HistoryReader } from './history-contract'

/** The networks that let an account read its own posts through the connection it already has. */
export const providerHistoryReaders: readonly HistoryReader[] = []

/** The others, and why there is no button. A network that is not named gives no reliable list. */
const withoutHistory: Readonly<Record<string, PastPostsUnsupported>> = {}

export function historyReader(
    network: string | null,
    readers: readonly HistoryReader[] = providerHistoryReaders
): HistoryReader | PastPostsUnsupported {
    if (network === null) return 'no_reliable_history'
    return (
        readers.find(reader => reader.id === network) ??
        withoutHistory[network] ??
        'no_reliable_history'
    )
}
