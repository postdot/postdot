import { useLocalSearchParams, useRouter } from 'expo-router'

import { ComposeScreen } from '../screens/ComposeScreen'

/**
 * Compose is an action, not a destination: it opens as its own stack route
 * from the queue, the calendar or the floating control. Calendar passes the
 * day it was showing as `?date=YYYY-MM-DD`, so the schedule starts there; a
 * caller with a channel in hand may pass `?channelId=…` to preselect it.
 */
export default function Compose() {
    const router = useRouter()
    const { date, channelId } = useLocalSearchParams<{ date?: string; channelId?: string }>()
    const initialDate = typeof date === 'string' && date.length > 0 ? date : null
    const initialChannelId =
        typeof channelId === 'string' && channelId.length > 0 ? channelId : null
    return (
        <ComposeScreen
            initialDate={initialDate}
            initialChannelId={initialChannelId}
            onClose={() => router.back()}
            onCreated={() => router.back()}
        />
    )
}
