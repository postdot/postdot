import { useLocalSearchParams, useRouter } from 'expo-router'

import { ChannelsScreen } from '../screens/ChannelsScreen'

export default function ChannelsRoute() {
    const router = useRouter()
    const { connect } = useLocalSearchParams<{ connect?: string }>()
    return (
        <ChannelsScreen
            {...(typeof connect === 'string' && connect !== '' ? { connect } : {})}
            onClose={() => router.back()}
        />
    )
}
