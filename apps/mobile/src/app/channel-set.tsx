import { useLocalSearchParams, useRouter } from 'expo-router'

import { ChannelSetScreen } from '../screens/ChannelSetScreen'

/** `?setId=` edits one set of channels; without it, this makes one. */
export default function ChannelSetRoute() {
    const router = useRouter()
    const { setId } = useLocalSearchParams<{ setId?: string }>()
    return <ChannelSetScreen setId={setId ?? null} onClose={() => router.back()} />
}
