import { useLocalSearchParams, useRouter } from 'expo-router'

import { ChannelRulesScreen } from '../screens/ChannelRulesScreen'

/** `?channelId=` names the channel whose posts follow these rules. */
export default function ChannelRulesRoute() {
    const router = useRouter()
    const { channelId } = useLocalSearchParams<{ channelId?: string }>()
    return <ChannelRulesScreen channelId={channelId ?? ''} onClose={() => router.back()} />
}
