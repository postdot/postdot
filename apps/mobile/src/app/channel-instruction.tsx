import { useLocalSearchParams, useRouter } from 'expo-router'

import { ChannelInstructionScreen } from '../screens/ChannelInstructionScreen'

/** `?channelId=` names the channel whose posts the Assistant publishes. */
export default function ChannelInstructionRoute() {
    const router = useRouter()
    const { channelId } = useLocalSearchParams<{ channelId?: string }>()
    return <ChannelInstructionScreen channelId={channelId ?? ''} onClose={() => router.back()} />
}
