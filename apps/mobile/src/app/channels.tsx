import { useRouter } from 'expo-router'

import { ChannelsScreen } from '../screens/ChannelsScreen'

export default function ChannelsRoute() {
    const router = useRouter()
    return <ChannelsScreen onClose={() => router.back()} />
}
