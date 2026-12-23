import { useLocalSearchParams, useRouter } from 'expo-router'

import { ComposeScreen } from '../screens/ComposeScreen'

/**
 * Compose is an action, not a destination: it opens as its own stack route
 * from the create button, the calendar or a post. Calendar passes the
 * day it was showing as `?date=YYYY-MM-DD`, so the schedule starts there; a
 * caller with a channel in hand may pass `?channelId=…` to preselect it.
 */
export default function Compose() {
    const router = useRouter()
    const { date, channelId, postId, start, shared } = useLocalSearchParams<{
        date?: string
        channelId?: string
        postId?: string
        start?: string
        shared?: string
    }>()
    const initialDate = typeof date === 'string' && date.length > 0 ? date : null
    const initialChannelId =
        typeof channelId === 'string' && channelId.length > 0 ? channelId : null
    const initialPostId = typeof postId === 'string' && postId.length > 0 ? postId : null
    return (
        <ComposeScreen
            initialDate={initialDate}
            initialChannelId={initialChannelId}
            initialPostId={initialPostId}
            startWithCamera={start === 'camera'}
            shared={shared ?? null}
            onClose={() => router.back()}
            onCreated={() => router.back()}
        />
    )
}
