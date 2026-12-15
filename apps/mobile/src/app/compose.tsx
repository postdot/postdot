import { useLocalSearchParams, useRouter } from 'expo-router'

import { ComposeScreen } from '../screens/ComposeScreen'

/**
 * Compose is an action, not a destination: it opens as its own stack route
 * from the queue, the calendar or the floating control. Calendar passes the
 * day it was showing as `?date=YYYY-MM-DD`, so the schedule starts there.
 */
export default function Compose() {
    const router = useRouter()
    const { date } = useLocalSearchParams<{ date?: string }>()
    const initialDate = typeof date === 'string' && date.length > 0 ? date : null
    return (
        <ComposeScreen
            initialDate={initialDate}
            onClose={() => router.back()}
            onCreated={() => router.back()}
        />
    )
}
