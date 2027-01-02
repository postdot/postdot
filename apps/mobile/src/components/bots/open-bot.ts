import type { Dot } from '@postdot/core/bot-conversation'
import type { useRouter } from 'expo-router'

/** Opens a conversation, on the first line that was not read. */
export const openBot = (
    router: Pick<ReturnType<typeof useRouter>, 'push'>,
    { id, unread }: Pick<Dot, 'id' | 'unread'>
) =>
    router.push({
        pathname: '/bots/[botId]',
        params: { botId: id, ...(unread === null ? {} : { line: String(unread.lineId) }) },
    })
